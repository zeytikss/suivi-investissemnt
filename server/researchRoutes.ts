import dns from 'dns/promises';
import net from 'net';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { extractText } from 'unpdf';
import type YahooFinance from 'yahoo-finance2';
import type { DeepDiveHistoricalPoint, TranscriptSearchResult } from '../src/types/app';

const AI_MODEL = 'gemini-helium';
const SYMBOL_REGEX = /^[A-Z0-9.\-^=]{1,24}$/;
const MAX_FETCH_BYTES = 50 * 1024 * 1024; // 50 Mo max (inclut les gros rapports annuels & earnings PDF)
const MAX_EXTRACTED_CHARS = 120_000;
const FETCH_TIMEOUT_MS = 25_000;

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRate(ip: string, limit = 25): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    if (rateBuckets.size > 500) {
      for (const [k, v] of rateBuckets) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isPrivateIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (v === 6) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80:')) return true;
    if (low.startsWith('::ffff:')) {
      return isPrivateIp(low.slice(7));
    }
    return false;
  }
  return true;
}

async function validatePublicHttpsUrl(raw: string): Promise<URL | null> {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return null;
    }
    if (net.isIP(host)) {
      return isPrivateIp(host) ? null : parsed;
    }
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records || records.length === 0) return null;
    for (const r of records) {
      if (isPrivateIp(r.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function htmlToReadableText(html: string): string {
  // Essayer d'extraire prioritairement <article> ou <main> s'ils existent et sont substantiels
  let scope = html;
  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (articleMatch && articleMatch[1].length > 1500) {
    scope = articleMatch[1];
  } else {
    const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    if (mainMatch && mainMatch[1].length > 1500) {
      scope = mainMatch[1];
    }
  }

  return scope
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|br|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&mdash;|&ndash;/gi, '–')
    .replace(/&#\d+;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

function guessPaywall(text: string): boolean {
  if (text.length > 4500) return false;
  const sample = text.toLowerCase();
  return (
    sample.includes('subscribe to read') ||
    sample.includes('sign in to continue reading') ||
    sample.includes('create a free account to read') ||
    sample.includes('premium members only') ||
    sample.includes('verify you are human') ||
    sample.includes('enable javascript and cookies') ||
    sample.includes('just a moment...')
  );
}

function safeHostname(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function extractGroundingUrls(interaction: { steps?: unknown[] }): Array<{ url: string; title: string }> {
  const seen = new Set<string>();
  const out: Array<{ url: string; title: string }> = [];
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as { type?: string; content?: unknown[] };
    if (s.type !== 'model_output' || !Array.isArray(s.content)) continue;
    for (const block of s.content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as { type?: string; annotations?: unknown[] };
      if (b.type !== 'text' || !Array.isArray(b.annotations)) continue;
      for (const ann of b.annotations) {
        if (!ann || typeof ann !== 'object') continue;
        const a = ann as { type?: string; url?: string; title?: string };
        if (a.type !== 'url_citation' || typeof a.url !== 'string') continue;
        if (!a.url.startsWith('https://')) continue;
        if (seen.has(a.url)) continue;
        seen.add(a.url);
        out.push({
          url: a.url,
          title: (a.title || safeHostname(a.url)).trim().slice(0, 140),
        });
      }
    }
  }
  return out;
}

function buildFallbackSearchLinks(
  companyName: string,
  ticker: string,
  quarter: string
): TranscriptSearchResult[] {
  const qLabel = quarter ? ` ${quarter}` : '';
  const query = encodeURIComponent(`${companyName} ${ticker}${qLabel} earnings call transcript`);
  const irQuery = encodeURIComponent(`${companyName} investor relations quarterly results${qLabel}`);
  return [
    {
      title: `Rechercher le transcript ${companyName}${qLabel} sur Motley Fool`,
      source: 'fool.com',
      url: `https://www.google.com/search?q=site:fool.com+${query}`,
      quarter: quarter || 'Derniers trimestres',
      docType: 'transcript',
      snippet: 'Transcripts complets gratuits des sociétés US et internationales cotées aux États-Unis.',
      scrapeable: false,
    },
    {
      title: `Rechercher sur Quartr (presentations & earnings calls)`,
      source: 'quartr.com',
      url: `https://www.google.com/search?q=site:quartr.com+${encodeURIComponent(`${companyName} ${ticker}${qLabel}`)}`,
      quarter: quarter || 'Derniers trimestres',
      docType: 'presentation',
      snippet: 'Présentations investisseurs, diapositives et comptes-rendus de conférences trimestrielles.',
      scrapeable: false,
    },
    {
      title: `Rechercher le communiqué officiel Investor Relations`,
      source: 'Investor Relations',
      url: `https://www.google.com/search?q=${irQuery}`,
      quarter: quarter || 'Derniers trimestres',
      docType: 'release',
      snippet: 'Communiqués de résultats trimestriels et rapports financiers directement sur le site émetteur.',
      scrapeable: false,
    },
    {
      title: `Rechercher les transcripts sur Seeking Alpha`,
      source: 'seekingalpha.com',
      url: `https://www.google.com/search?q=site:seekingalpha.com+${query}`,
      quarter: quarter || 'Derniers trimestres',
      docType: 'transcript',
      snippet: 'Accès direct aux transcripts de conference calls (copier-coller si paywall actif).',
      scrapeable: false,
    },
  ];
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&mdash;|&ndash;/gi, '–')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const n = parseInt(dec, 10);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function inferQuarter(text: string, fallback?: string): string | undefined {
  const m = text.match(/\b([QT][1-4]\s*(?:FY)?\s*20\d{2}|FY\s*20\d{2}|20\d{2}\s*[QT][1-4])\b/i);
  if (m) return m[1].replace(/\s+/g, ' ').toUpperCase();
  return fallback || undefined;
}

function inferDocType(
  title: string,
  url: string,
  defaultType: TranscriptSearchResult['docType'] = 'release'
): TranscriptSearchResult['docType'] {
  const hay = `${title} ${url}`.toLowerCase();
  if (hay.includes('transcript') || hay.includes('earnings_call') || hay.includes('call-transcript')) {
    return 'transcript';
  }
  if (hay.includes('presentation') || hay.includes('slide') || hay.includes('quartr')) {
    return 'presentation';
  }
  if (hay.includes('10-q') || hay.includes('10-k') || hay.includes('8-k') || hay.includes('20-f') || hay.includes('sec.gov')) {
    return 'filing';
  }
  if (hay.includes('results') || hay.includes('earnings') || hay.includes('communiqu') || hay.includes('press release')) {
    return 'release';
  }
  return defaultType;
}

function isLikelyPaywalledHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h.includes('seekingalpha.com') ||
    h.includes('barrons.com') ||
    h.includes('ft.com') ||
    h.includes('wsj.com') ||
    h.includes('bloomberg.com')
  );
}

const YAHOO_TO_SA_EXCHANGE: Record<string, string> = {
  PA: 'epa',
  AS: 'ams',
  BR: 'ebr',
  LI: 'eli',
  DE: 'etr',
  L: 'lon',
  MI: 'bit',
  MC: 'bme',
  SW: 'swx',
  TO: 'tsx',
  HK: 'hkg',
  T: 'tyo',
  ST: 'sto',
  CO: 'cph',
  OL: 'osl',
  HE: 'hel',
};

function buildStockAnalysisTranscriptsUrl(ticker: string): string | null {
  const clean = ticker.trim().toUpperCase();
  if (!clean) return null;
  const parts = clean.split('.');
  if (parts.length === 1) {
    return `https://stockanalysis.com/stocks/${parts[0].toLowerCase()}/transcripts/`;
  }
  const suffix = parts[parts.length - 1];
  const base = parts.slice(0, -1).join('-');
  const exch = YAHOO_TO_SA_EXCHANGE[suffix];
  if (!exch) return null;
  return `https://stockanalysis.com/quote/${exch}/${base}/transcripts/`;
}

async function searchStockAnalysisTranscripts(
  ticker: string,
  name: string,
  quarterFilter: string
): Promise<TranscriptSearchResult[]> {
  const listUrl = buildStockAnalysisTranscriptsUrl(ticker);
  if (!listUrl) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(listUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return [];
    const html = await res.text();

    const basePathMatch = listUrl.match(/https:\/\/stockanalysis\.com(\/[^?]+)/i);
    const basePath = basePathMatch ? basePathMatch[1].replace(/\/$/, '') : '';
    const hrefRegex = new RegExp(`href="(${basePath}/[0-9a-zA-Z\\-_]+/?)"[^>]*>([\\s\\S]*?)</a>`, 'gi');

    const seen = new Set<string>();
    const out: TranscriptSearchResult[] = [];
    let match: RegExpExecArray | null;
    while ((match = hrefRegex.exec(html)) !== null) {
      const rel = match[1].replace(/\/?$/, '/');
      const fullUrl = `https://stockanalysis.com${rel}`;
      if (seen.has(fullUrl)) continue;
      seen.add(fullUrl);

      const slug = rel.split('/').filter(Boolean).pop() || '';
      const rawInner = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '));
      const prettySlug = slug
        .replace(/^\d+-/, '')
        .replace(/-/g, ' ')
        .replace(/\b(q[1-4]|fy)\b/gi, (m) => m.toUpperCase());

      const inferredQ = inferQuarter(`${prettySlug} ${rawInner}`);
      if (quarterFilter) {
        const qNorm = quarterFilter.toLowerCase().replace(/^t/, 'q').replace(/\s+/g, '');
        const candidateNorm = `${prettySlug} ${rawInner}`.toLowerCase().replace(/\s+/g, '');
        if (!candidateNorm.includes(qNorm) && out.length >= 2) {
          // On garde quand même les plus récents en tête si l'utilisateur veut comparer
          continue;
        }
      }

      // Chercher une date proche dans les 180 caractères suivant le lien
      const tail = html.slice(match.index, Math.min(html.length, match.index + 320));
      const dateMatch = tail.match(
        /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+20\d{2}|20\d{2}-\d{2}-\d{2})\b/i
      );
      let isoDate: string | undefined;
      if (dateMatch?.[1]) {
        const parsed = new Date(dateMatch[1]);
        if (!Number.isNaN(parsed.getTime())) isoDate = parsed.toISOString().slice(0, 10);
      }

      const labelTitle =
        rawInner && rawInner.length >= 6 && !/^read$/i.test(rawInner)
          ? rawInner.slice(0, 140)
          : `${name || ticker} — Transcript ${prettySlug.replace(/\b\w/g, (c) => c.toUpperCase())}`;

      out.push({
        title: labelTitle,
        source: 'stockanalysis.com',
        url: fullUrl,
        date: isoDate,
        quarter: inferredQ || undefined,
        docType: 'transcript',
        snippet: `Transcript intégral gratuit et extractible directement en un clic (${ticker}).`,
        scrapeable: true,
      });

      if (out.length >= 6) break;
    }

    return out;
  } catch (err) {
    console.warn('[searchStockAnalysisTranscripts]', err instanceof Error ? err.message : err);
    return [];
  }
}

async function searchGoogleNewsRss(
  query: string,
  fallbackQuarter: string
): Promise<TranscriptSearchResult[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
    const res = await fetch(rssUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/rss+xml,application/xml,text/xml',
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return [];
    const xml = await res.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    const out: TranscriptSearchResult[] = [];
    for (const block of items.slice(0, 8)) {
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
      const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
      const url = (linkMatch?.[1] || '').trim();
      if (!/^https:\/\//i.test(url)) continue;
      const title = decodeHtmlEntities(titleMatch?.[1] || '').slice(0, 160);
      const sourceName = decodeHtmlEntities(sourceMatch?.[1] || safeHostname(url));
      let isoDate: string | undefined;
      if (pubMatch?.[1]) {
        const d = new Date(pubMatch[1]);
        if (!Number.isNaN(d.getTime())) isoDate = d.toISOString().slice(0, 10);
      }
      out.push({
        title,
        source: sourceName,
        url,
        date: isoDate,
        quarter: inferQuarter(title, fallbackQuarter),
        docType: inferDocType(title, url),
        snippet: `Actualité / publication référencée via ${sourceName}${isoDate ? ` (${isoDate})` : ''}.`,
        scrapeable: false, // Les liens Google News passent par une redirection JS
      });
    }
    return out;
  } catch (err) {
    console.warn('[searchGoogleNewsRss]', err instanceof Error ? err.message : err);
    return [];
  }
}

async function searchYahooFinanceNews(
  ticker: string,
  name: string,
  fallbackQuarter: string
): Promise<TranscriptSearchResult[]> {
  try {
    const cleanTicker = ticker.replace(/\.[A-Z]+$/, '');
    const query = cleanTicker || name;
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&newsCount=12&quotesCount=0`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return [];
    const data = (await res.json()) as {
      news?: Array<{
        title?: string;
        publisher?: string;
        link?: string;
        providerPublishTime?: number;
      }>;
    };
    const out: TranscriptSearchResult[] = [];
    for (const item of data.news || []) {
      if (!item?.link || !/^https:\/\//i.test(item.link)) continue;
      const title = String(item.title || '').slice(0, 160);
      const isEarningsRelated = /earning|quarter|q[1-4]|t[1-4]|result|transcript|guidance|call|outlook|revenue|fiscal/i.test(
        `${title} ${item.link}`
      );
      if (!isEarningsRelated && out.length >= 2) continue;
      const host = safeHostname(item.link);
      const isoDate =
        typeof item.providerPublishTime === 'number'
          ? new Date(item.providerPublishTime * 1000).toISOString().slice(0, 10)
          : undefined;
      out.push({
        title,
        source: item.publisher || host,
        url: item.link,
        date: isoDate,
        quarter: inferQuarter(title, fallbackQuarter),
        docType: inferDocType(title, item.link),
        snippet: `Publication financière sur ${item.publisher || host}${isoDate ? ` · ${isoDate}` : ''}.`,
        scrapeable: !isLikelyPaywalledHost(host),
      });
      if (out.length >= 5) break;
    }
    return out;
  } catch (err) {
    console.warn('[searchYahooFinanceNews]', err instanceof Error ? err.message : err);
    return [];
  }
}

function numOrUndef(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object' && 'raw' in v && typeof (v as { raw?: unknown }).raw === 'number') {
    const r = (v as { raw: number }).raw;
    return Number.isFinite(r) ? r : undefined;
  }
  return undefined;
}

export function registerResearchRoutes(app: Express, yf: InstanceType<typeof YahooFinance>) {
  // 1. Recherche web multi-sources (DuckDuckGo Lite + Yahoo Finance + Google News RSS + enrichissement Gemini optionnel)
  app.post('/api/documents/search-transcripts', async (req: Request, res: Response) => {
    if (!checkRate(req.ip || 'unknown', 25)) {
      res.status(429).json({ error: 'Trop de recherches lancées. Patientez une minute.' });
      return;
    }

    const ticker =
      typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase().slice(0, 24) : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : ticker;
    const quarter =
      typeof req.body?.quarter === 'string' ? req.body.quarter.trim().slice(0, 30) : '';
    const docFilter = typeof req.body?.docType === 'string' ? req.body.docType : 'all';

    if (!ticker && !name) {
      res.status(400).json({ error: 'Entreprise manquante.' });
      return;
    }

    const baseTicker = ticker.replace(/\.[A-Z]+$/, '');
    const companyQuery = name && name !== ticker ? name : baseTicker;
    const quickLinks = buildFallbackSearchLinks(companyQuery, ticker, quarter);

    const newsQuery = `${companyQuery} ${quarter} ${
      docFilter === 'presentation'
        ? 'earnings presentation'
        : docFilter === 'release'
          ? 'quarterly results'
          : 'earnings call transcript'
    }`.trim();

    const [saSettled, yfSettled, rssSettled] = await Promise.allSettled([
      searchStockAnalysisTranscripts(ticker, companyQuery, quarter),
      searchYahooFinanceNews(ticker, companyQuery, quarter),
      searchGoogleNewsRss(newsQuery, quarter),
    ]);

    const seen = new Set<string>();
    const results: TranscriptSearchResult[] = [];
    const pushUnique = (item: TranscriptSearchResult) => {
      const normalized = item.url.replace(/\/$/, '').toLowerCase();
      if (seen.has(normalized)) return;
      seen.add(normalized);
      results.push(item);
    };

    // Priorité 1 : transcripts officiels complets & 100% extractibles (StockAnalysis US + Europe)
    if (saSettled.status === 'fulfilled') {
      for (const r of saSettled.value) pushUnique(r);
    }
    // Priorité 2 : Yahoo Finance news / communiqués earnings
    if (yfSettled.status === 'fulfilled') {
      for (const r of yfSettled.value) pushUnique(r);
    }
    // Priorité 3 : Google News RSS (utile pour repérer les dates/titres récents)
    if (rssSettled.status === 'fulfilled') {
      for (const r of rssSettled.value.slice(0, 4)) {
        if (results.length >= 16) break;
        pushUnique(r);
      }
    }

    // Trier : transcripts extractibles en premier !
    results.sort((a, b) => {
      const score = (x: TranscriptSearchResult) =>
        (x.source === 'stockanalysis.com' ? 30 : 0) +
        (x.scrapeable ? 12 : 0) +
        (x.docType === 'transcript' ? 8 : x.docType === 'release' ? 4 : x.docType === 'presentation' ? 3 : 2);
      return score(b) - score(a);
    });

    const trimmed = results.slice(0, 12);

    // Si vraiment zéro résultat (cas rarissime), tenter Gemini google_search en secours
    if (trimmed.length === 0) {
      const ai = getAiClient();
      if (ai) {
        try {
          const interaction = await ai.interactions.create({
            model: AI_MODEL,
            system_instruction:
              'Ne retourne que des URL HTTPS réellement trouvées via google_search.',
            input: `Trouve les earnings call transcripts et communiqués trimestriels récents pour ${companyQuery} (${ticker}) ${quarter}.`,
            tools: [{ type: 'google_search' }],
            generation_config: { thinking_level: 'low' },
            store: false,
          });
          for (const g of extractGroundingUrls(interaction).slice(0, 6)) {
            const host = safeHostname(g.url);
            trimmed.push({
              title: g.title,
              source: host,
              url: g.url,
              quarter: quarter || undefined,
              docType: inferDocType(g.title, g.url),
              snippet: `Source trouvée via recherche web (${host}).`,
              scrapeable: !isLikelyPaywalledHost(host),
            });
          }
        } catch (err) {
          console.warn('[search-transcripts gemini fallback]', err instanceof Error ? err.message : err);
        }
      }
    }

    const scrapeableCount = trimmed.filter((r) => r.scrapeable).length;
    res.json({
      results: trimmed,
      quickLinks,
      webGrounded: trimmed.length > 0,
      note:
        trimmed.length > 0
          ? `${trimmed.length} source${trimmed.length > 1 ? 's' : ''} trouvée${trimmed.length > 1 ? 's' : ''} (${scrapeableCount} extractible${scrapeableCount > 1 ? 's' : ''} directement). Les pages Seeking Alpha / paywall peuvent demander un copier-coller.`
          : 'Aucun lien direct retourné pour cette requête. Essayez sans préciser le trimestre ou utilisez les raccourcis ci-dessous.',
    });
  });

  // 2. Extraction sécurisée (scraping HTML léger) d'une URL publique choisie par l'utilisateur
  app.post('/api/documents/fetch-url', async (req: Request, res: Response) => {
    if (!checkRate(req.ip || 'unknown', 20)) {
      res.status(429).json({ error: 'Trop de requêtes. Patientez une minute.' });
      return;
    }

    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const safeUrl = await validatePublicHttpsUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).json({
        error: 'URL non autorisée. Utilisez uniquement une adresse publique en https://.',
      });
      return;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      const browserHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,fr-FR;q=0.8,fr;q=0.7',
      };

      const response = await fetch(safeUrl.toString(), {
        redirect: 'manual',
        headers: browserHeaders,
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      // Gérer une redirection unique en re-validant la cible contre le SSRF
      let finalRes = response;
      let finalUrl = safeUrl.toString();
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const loc = response.headers.get('location');
        if (!loc) {
          res.status(502).json({ error: 'Redirection invalide depuis la page source.' });
          return;
        }
        const resolvedLoc = new URL(loc, safeUrl).toString();
        const safeLoc = await validatePublicHttpsUrl(resolvedLoc);
        if (!safeLoc) {
          res.status(400).json({ error: 'Redirection vers une adresse non autorisée bloquée.' });
          return;
        }
        finalUrl = safeLoc.toString();
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), FETCH_TIMEOUT_MS);
        finalRes = await fetch(finalUrl, {
          redirect: 'manual',
          headers: browserHeaders,
          signal: c2.signal,
        }).finally(() => clearTimeout(t2));
      }

      if (finalRes.status === 401 || finalRes.status === 403) {
        res.status(422).json({
          error:
            'Ce site bloque la lecture automatique (protection anti-bot ou accès abonné). Ouvrez la page et copiez-collez le texte dans « Coller du texte ».',
        });
        return;
      }

      if (!finalRes.ok) {
        res.status(502).json({
          error: `Impossible de lire la page source (HTTP ${finalRes.status}).`,
        });
        return;
      }

      const contentType = (finalRes.headers.get('content-type') || '').toLowerCase();
      const isPdf =
        contentType.includes('application/pdf') ||
        /\.pdf($|\?)/i.test(finalUrl);

      if (
        !isPdf &&
        !contentType.includes('html') &&
        !contentType.includes('text/plain') &&
        !contentType.includes('xml')
      ) {
        res.status(422).json({
          error:
            'Cette URL ne renvoie pas une page HTML, texte ou PDF exploitable. Téléchargez le fichier puis importez-le dans le coffre.',
        });
        return;
      }

      const buffer = await finalRes.arrayBuffer();
      if (buffer.byteLength > MAX_FETCH_BYTES) {
        res.status(413).json({
          error: 'Document trop volumineux pour l’extraction directe (> 50 Mo).',
        });
        return;
      }

      let pageTitle = safeHostname(finalUrl);
      let plain = '';

      if (isPdf) {
        try {
          const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
          plain = (text || '')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          const urlName = decodeURIComponent(new URL(finalUrl).pathname.split('/').pop() || '');
          pageTitle = urlName
            ? urlName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 140)
            : `Document PDF — ${safeHostname(finalUrl)}`;
        } catch (pdfErr) {
          console.warn('[api/documents/fetch-url pdf]', pdfErr instanceof Error ? pdfErr.message : pdfErr);
          res.status(422).json({
            error:
              'PDF illisible automatiquement (document scanné ou protégé). Ouvrez-le et importez-le dans le coffre.',
          });
          return;
        }
      } else {
        const rawText = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
        const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        if (titleMatch?.[1]) {
          pageTitle = decodeHtmlEntities(titleMatch[1]).slice(0, 140) || pageTitle;
        }
        plain = contentType.includes('html') ? htmlToReadableText(rawText) : rawText.trim();
      }

      if (plain.length < 180 || guessPaywall(plain)) {
        res.status(422).json({
          error:
            'Contenu protégé par un paywall ou trop court. Ouvrez la page dans un nouvel onglet puis copiez-collez le texte.',
        });
        return;
      }

      res.json({
        title: pageTitle,
        url: finalUrl,
        source: safeHostname(finalUrl),
        charCount: plain.length,
        truncated: plain.length > MAX_EXTRACTED_CHARS,
        text: plain.slice(0, MAX_EXTRACTED_CHARS),
      });
    } catch (err) {
      console.error('[api/documents/fetch-url]', err instanceof Error ? err.message : err);
      res.status(502).json({
        error: 'Lecture impossible (délai dépassé ou site inaccessible). Essayez le copier-coller ou l’import PDF.',
      });
    }
  });

  // 2b. Découverte & scraping direct de la page Investor Relations officielle de l'entreprise
  app.post('/api/documents/search-ir', async (req: Request, res: Response) => {
    if (!checkRate(req.ip || 'unknown', 20)) {
      res.status(429).json({ error: 'Trop de recherches IR lancées. Patientez une minute.' });
      return;
    }

    const ticker =
      typeof req.body?.ticker === 'string' ? req.body.ticker.trim().toUpperCase().slice(0, 24) : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : ticker;
    const customIrUrl =
      typeof req.body?.irUrl === 'string' ? req.body.irUrl.trim().slice(0, 300) : '';
    const quarter =
      typeof req.body?.quarter === 'string' ? req.body.quarter.trim().slice(0, 30) : '';
    const docFilter = typeof req.body?.docType === 'string' ? req.body.docType : 'all';

    if (!ticker && !name && !customIrUrl) {
      res.status(400).json({ error: 'Entreprise ou URL Investor Relations manquante.' });
      return;
    }

    const browserHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,fr-FR;q=0.8,fr;q=0.7',
    };

    const safeFetchHtml = async (
      rawUrl: string,
      timeoutMs = 5000
    ): Promise<{ url: string; html: string } | { error: string }> => {
      const safe = await validatePublicHttpsUrl(rawUrl);
      if (!safe) return { error: 'URL invalide ou non publique' };
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), timeoutMs);
        const r = await fetch(safe.toString(), {
          redirect: 'follow',
          headers: browserHeaders,
          signal: controller.signal,
        }).finally(() => clearTimeout(t));
        if (!r.ok) return { error: `HTTP ${r.status} (protection anti-bot / accès refusé)` };
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('html') && !ct.includes('xml')) {
          return { error: `Type de contenu inattendu (${ct || 'inconnu'})` };
        }
        const finalSafe = await validatePublicHttpsUrl(r.url || safe.toString());
        if (!finalSafe) return { error: 'Redirection non autorisée' };
        const html = await r.text();
        if (html.length < 400) return { error: 'Page vide (rendu JavaScript requis)' };
        if (html.length > 5_000_000) return { error: 'Page trop volumineuse (> 5 Mo)' };
        return { url: finalSafe.toString(), html };
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        if (/abort/i.test(msg)) return { error: 'Délai dépassé (site lent ou pare-feu anti-bot)' };
        return { error: 'Connexion bloquée par le serveur distant' };
      }
    };

    const fetchRenderedMarkdownFallback = async (
      rawUrl: string,
      timeoutMs = 6500
    ): Promise<Array<{ href: string; text: string; context: string }>> => {
      const safe = await validatePublicHttpsUrl(rawUrl);
      if (!safe) return [];
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), timeoutMs);
        const r = await fetch(`https://r.jina.ai/${safe.toString()}`, {
          headers: {
            Accept: 'text/plain',
            'X-Return-Format': 'markdown',
          },
          signal: controller.signal,
        }).finally(() => clearTimeout(t));
        if (!r.ok) return [];
        const md = await r.text();
        if (md.length < 300) return [];
        const out: Array<{ href: string; text: string; context: string }> = [];
        const seen = new Set<string>();
        // Liens markdown [Texte](https://...)
        const mdLinkRe = /\[([^\]]{2,180})\]\((https?:\/\/[^\s)]+)\)/gi;
        let m: RegExpExecArray | null;
        while ((m = mdLinkRe.exec(md)) !== null) {
          const href = m[2].replace(/^http:\/\//i, 'https://');
          if (seen.has(href)) continue;
          seen.add(href);
          const ctx = md.slice(Math.max(0, m.index - 80), Math.min(md.length, m.index + m[0].length + 120));
          out.push({ href, text: m[1].replace(/\s+/g, ' ').trim(), context: ctx });
          if (out.length > 500) break;
        }
        // URLs PDF brutes éventuelles
        const pdfRe = /https?:\/\/[^\s"')\]<>]+\.pdf(?:\?[^\s"')\]<>]*)?/gi;
        while ((m = pdfRe.exec(md)) !== null) {
          const href = m[0].replace(/^http:\/\//i, 'https://');
          if (seen.has(href)) continue;
          seen.add(href);
          const ctx = md.slice(Math.max(0, m.index - 100), Math.min(md.length, m.index + m[0].length + 100));
          out.push({ href, text: '', context: ctx });
          if (out.length > 600) break;
        }
        return out;
      } catch {
        return [];
      }
    };

    const extractAnchors = (baseUrl: string, html: string): Array<{ href: string; text: string; context: string }> => {
      const anchors: Array<{ href: string; text: string; context: string }> = [];
      const seen = new Set<string>();
      const pushLink = (rawHref: string, rawText: string, ctx: string) => {
        const cleanedHref = rawHref.replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim();
        if (!cleanedHref || /^(javascript:|mailto:|tel:|data:|#)/i.test(cleanedHref)) return;
        let abs = '';
        try {
          abs = new URL(cleanedHref, baseUrl).toString();
        } catch {
          return;
        }
        if (abs.startsWith('http://')) abs = abs.replace(/^http:\/\//i, 'https://');
        if (!abs.startsWith('https://')) return;
        const normKey = abs.split('#')[0];
        if (seen.has(normKey)) return;
        seen.add(normKey);
        anchors.push({
          href: normKey,
          text: decodeHtmlEntities(rawText.replace(/<[^>]+>/g, ' ')).slice(0, 180),
          context: decodeHtmlEntities(ctx.replace(/<[^>]+>/g, ' ')).slice(0, 260),
        });
      };

      // 1. Balises <a> classiques (sans exclure # dans le href)
      const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(html)) !== null) {
        const start = Math.max(0, m.index - 80);
        const end = Math.min(html.length, m.index + m[0].length + 140);
        pushLink(m[1] || '', m[2] || '', html.slice(start, end));
        if (anchors.length > 700) break;
      }

      // 2. Attributs data-href / data-url / data-download / data-file (composants JS / AEM / Q4 Inc.)
      const dataAttrRe = /<(?:a|button|div|li)\b[^>]*\bdata-(?:href|url|download|file|link)=["']([^"']+)["'][^>]*>([\s\S]{0,220}?)<\/(?:a|button|div|li)>/gi;
      while ((m = dataAttrRe.exec(html)) !== null) {
        const href = m[1] || '';
        if (!/\.pdf|download|release|report|presentation|transcript|filing/i.test(href)) continue;
        pushLink(href, m[2] || '', m[0]);
        if (anchors.length > 850) break;
      }

      // 3. URLs .pdf intégrées dans des scripts JSON (__NEXT_DATA__, Nuxt, Q4 Inc., etc.)
      const pdfAbsRe = /(?:https?:(?:\\\/\\\/|\/\/)|\/)[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%\\-]+\.pdf(?:\?[a-zA-Z0-9._~&=%+-]*)?/gi;
      while ((m = pdfAbsRe.exec(html)) !== null) {
        const candidate = m[0].replace(/\\\//g, '/').replace(/[\\'",)\]]+$/, '');
        if (candidate.length < 10 || candidate.length > 400) continue;
        const start = Math.max(0, m.index - 120);
        const end = Math.min(html.length, m.index + m[0].length + 120);
        const ctx = html.slice(start, end);
        const titleHintMatch = ctx.match(/"(?:title|label|name|heading|displayName)"\s*:\s*"([^"]{4,140})"/i);
        pushLink(candidate, titleHintMatch?.[1] || '', ctx);
        if (anchors.length > 1000) break;
      }

      return anchors;
    };

    const rootDomain = (urlStr: string): string => {
      try {
        const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
        const parts = host.split('.');
        if (parts.length <= 2) return host;
        if (parts.length >= 3 && ['co', 'com', 'org', 'net'].includes(parts[parts.length - 2])) {
          return parts.slice(-3).join('.');
        }
        return parts.slice(-2).join('.');
      } catch {
        return '';
      }
    };

    const parseDateHint = (text: string): string | undefined => {
      const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
      if (iso?.[1]) return iso[1];
      const dmy = text.match(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+20\d{2})\b/i);
      if (dmy?.[1]) {
        const d = new Date(dmy[1]);
        if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
      }
      const fr = text.match(/\b(\d{1,2}\s+(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+20\d{2})\b/i);
      if (fr?.[1]) {
        const months: Record<string, string> = {
          janvier: '01', février: '02', mars: '03', avril: '04', mai: '05', juin: '06',
          juillet: '07', août: '08', septembre: '09', octobre: '10', novembre: '11', décembre: '12',
        };
        const p = fr[1].toLowerCase().split(/\s+/);
        if (p.length === 3 && months[p[1]]) {
          return `${p[2]}-${months[p[1]]}-${p[0].padStart(2, '0')}`;
        }
      }
      const yr = text.match(/\b(202[0-7])\b/);
      return yr ? yr[1] : undefined;
    };

    const isIrNoise = (href: string, text: string): boolean => {
      const hay = `${href} ${text}`.toLowerCase();
      return /cookie|privacy|legal|terms|career|jobs|linkedin\.com|twitter\.com|x\.com|facebook\.com|youtube\.com|instagram\.com|login|sign-in|subscribe|rss\.xml|favicon|mailto:|#top|stock-quote|dividend-calculator|email-alert|contact-us|bilateral-contacts|code-of-conduct|whistleblow|tax-policy|modern-slavery|accessibility/.test(
        hay
      );
    };

    // Helper SEC EDGAR officiel pour les communiqués 8-K / 6-K (US & ADR — zéro blocage 403 !)
    const fetchSecOfficialReleases = async (sym: string): Promise<TranscriptSearchResult[]> => {
      try {
        const baseTicker = sym.replace(/\.[A-Z]+$/, '');
        if (!baseTicker) return [];
        const c1 = new AbortController();
        const t1 = setTimeout(() => c1.abort(), 3500);
        const mapRes = await fetch('https://www.sec.gov/files/company_tickers.json', {
          headers: { 'User-Agent': 'PilotageInvestissement research@pilotage.app' },
          signal: c1.signal,
        }).finally(() => clearTimeout(t1));
        if (!mapRes.ok) return [];
        const hasForeignSuffix = /\.[A-Z]{1,3}$/.test(sym);
        const nameTokens: string[] = String(name || '')
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter(
            (w: string) =>
              w.length >= 3 &&
              !['inc', 'corp', 'corporation', 'ltd', 'plc', 'group', 'holding', 'holdings', 'the', 'and', 'com', 'adr', 'nv', 'sa', 'se', 'ag'].includes(w)
          );
        const map = (await mapRes.json()) as Record<string, { cik_str: number; ticker: string; title?: string }>;
        const hit = Object.values(map).find((e) => {
          if (e.ticker.toUpperCase() !== baseTicker) return false;
          if (!hasForeignSuffix) return true;
          const secTitle = (e.title || '').toLowerCase();
          return nameTokens.length > 0 && nameTokens.some((tok: string) => secTitle.includes(tok));
        });
        if (!hit) return [];
        const cik = String(hit.cik_str).padStart(10, '0');
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), 3500);
        const subRes = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
          headers: { 'User-Agent': 'PilotageInvestissement research@pilotage.app' },
          signal: c2.signal,
        }).finally(() => clearTimeout(t2));
        if (!subRes.ok) return [];
        const data = (await subRes.json()) as {
          filings?: {
            recent?: {
              form?: string[];
              filingDate?: string[];
              accessionNumber?: string[];
              primaryDocument?: string[];
              primaryDocDescription?: string[];
            };
          };
        };
        const rec = data.filings?.recent;
        if (!rec?.form) return [];
        const out: TranscriptSearchResult[] = [];
        const cikNum = String(hit.cik_str);
        for (let i = 0; i < Math.min(rec.form.length, 60); i++) {
          const form = rec.form[i];
          if (!['8-K', '6-K', '10-Q', '10-K', '20-F'].includes(form)) continue;
          const acc = (rec.accessionNumber?.[i] || '').replace(/-/g, '');
          const prim = rec.primaryDocument?.[i] || '';
          const fDate = rec.filingDate?.[i] || '';
          if (!acc || !prim) continue;
          const docUrl = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${acc}/${prim}`;
          const desc = rec.primaryDocDescription?.[i] || `${form} filing`;
          const docType: TranscriptSearchResult['docType'] =
            form === '8-K' || form === '6-K' ? 'release' : 'filing';
          if (docFilter !== 'all' && docType !== docFilter) continue;
          if (quarter) {
            const qNorm = quarter.toLowerCase().replace(/^t/, 'q').replace(/\s+/g, '');
            if (!`${desc} ${fDate}`.toLowerCase().replace(/\s+/g, '').includes(qNorm) && out.length >= 2) {
              continue;
            }
          }
          out.push({
            title: `${form} — ${desc} (${fDate})`,
            source: 'sec.gov · Officiel',
            url: docUrl,
            date: fDate,
            quarter: inferQuarter(desc, fDate ? fDate.slice(0, 4) : undefined),
            docType,
            snippet: `Dépôt / communiqué officiel archivé sur SEC EDGAR (${form}).`,
            scrapeable: true,
          });
          if (out.length >= 6) break;
        }
        return out;
      } catch {
        return [];
      }
    };

    try {
      // 1. Récupérer le site officiel via Yahoo (rapide, timeout 3s)
      let websiteUrl = '';
      if (ticker && SYMBOL_REGEX.test(ticker)) {
        const qs = await Promise.race([
          yf
            .quoteSummary(ticker, { modules: ['assetProfile'] }, { validateResult: false })
            .catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), 3000)),
        ]);
        const ap = (qs as { assetProfile?: { website?: string } } | null)?.assetProfile;
        if (ap?.website && /^https?:\/\//i.test(ap.website)) {
          websiteUrl = ap.website.replace(/^http:\/\//i, 'https://');
        }
      }

      const irSeedUrl = customIrUrl
        ? customIrUrl.startsWith('https://')
          ? customIrUrl
          : `https://${customIrUrl.replace(/^http:\/\//i, '')}`
        : '';
      const targetDomain = rootDomain(irSeedUrl || websiteUrl);
      const companyQuery = (name && name !== ticker ? name : ticker.replace(/\.[A-Z]+$/, '')).trim();

      // 2. Lancer EN PARALLÈLE : crawl IR direct + transcripts StockAnalysis + communiqués SEC EDGAR + flux officiel IR/Earnings
      const candidateIrPages: string[] = [];
      if (irSeedUrl) {
        candidateIrPages.push(irSeedUrl);
      } else if (websiteUrl) {
        try {
          const orig = new URL(websiteUrl).origin;
          const bare = new URL(websiteUrl).hostname.replace(/^www\./, '');
          candidateIrPages.push(
            `https://investor.${bare}/`,
            `https://investors.${bare}/`,
            `https://ir.${bare}/`,
            `${orig}/investors`,
            `${orig}/investor-relations`,
            `${orig}/en/investors`,
            `${orig}/fr/investisseurs`
          );
        } catch {
          // ignore
        }
      }

      const rssOfficialQuery = `${companyQuery} ${quarter} (results OR earnings OR "letter to shareholders" OR "press release" OR transcript OR "investor relations") when:1y`.trim();

      const [directIrSettled, saSettled, secSettled, rssSettled] = await Promise.allSettled([
        Promise.allSettled(candidateIrPages.slice(0, 6).map((u) => safeFetchHtml(u, irSeedUrl ? 6000 : 3500))),
        searchStockAnalysisTranscripts(ticker, companyQuery, quarter),
        fetchSecOfficialReleases(ticker),
        searchGoogleNewsRss(rssOfficialQuery, quarter),
      ]);

      const visited = new Set<string>();
      const seenDocUrls = new Set<string>();
      const scoredDocs: Array<{ item: TranscriptSearchResult; score: number }> = [];
      let detectedPrimaryIr: string | null = irSeedUrl || null;
      let directPdfCount = 0;
      let customIrError: string | null = null;
      let usedRenderedFallback = false;

      const addDoc = (item: TranscriptSearchResult, score: number) => {
        const norm = item.url.split('#')[0].replace(/\/$/, '').toLowerCase();
        if (seenDocUrls.has(norm)) return;
        if (docFilter !== 'all' && item.docType !== docFilter) return;
        seenDocUrls.add(norm);
        scoredDocs.push({ item, score });
      };

      const ingestAnchors = (pageUrl: string, anchors: Array<{ href: string; text: string; context: string }>, baseScore: number) => {
        let addedFromPage = 0;
        for (const a of anchors) {
          if (isIrNoise(a.href, a.text)) continue;
          const isPdf =
            /\.pdf($|\?|#)/i.test(a.href) ||
            /\/(?:file|media|download|assets)\/.*(?:pdf|release|report|presentation|earnings|q[1-4])/i.test(a.href);
          const hay = `${a.text} ${a.href} ${a.context}`.toLowerCase();
          const isGeneric =
            !a.text ||
            a.text.length < 6 ||
            /^(download|download pdf|pdf|read more|view|open|en|fr|click here|link|more|details|télécharger|voir|ouvrir)$/i.test(
              a.text.trim()
            );
          let fallbackName = '';
          try {
            fallbackName = decodeURIComponent(new URL(a.href).pathname.split('/').pop() || '')
              .replace(/\.pdf$/i, '')
              .replace(/[_-]+/g, ' ')
              .trim();
          } catch {
            fallbackName = '';
          }
          const titleClean = (!isGeneric ? a.text : fallbackName).slice(0, 160);
          if (!titleClean || titleClean.length < 5) continue;
          const relevant =
            isPdf ||
            /q[1-4]\s*20\d{2}|t[1-4]\s*20\d{2}|fy\s*20\d{2}|full[- ]?year|half[- ]?year|earnings|quarterly results|financial results|press release|communiqu|transcript|prepared remarks|presentation|investor day|annual report|urd|shareholder letter|10-[kq]|20-f|6-k|8-k/.test(
              hay
            );
          if (!relevant) continue;
          if (!isPdf && !/20\d{2}|transcript|press|release|earnings|quarterly|results|letter|presentation|report/i.test(titleClean)) {
            continue;
          }
          const docType = inferDocType(titleClean, a.href, isPdf ? 'filing' : 'release');
          const inferredQ = inferQuarter(`${titleClean} ${a.href} ${a.context}`);
          if (quarter) {
            const qNorm = quarter.toLowerCase().replace(/^t/, 'q').replace(/\s+/g, '');
            if (!`${titleClean} ${a.href} ${inferredQ || ''}`.toLowerCase().replace(/\s+/g, '').includes(qNorm)) {
              continue;
            }
          }
          if (isPdf) directPdfCount += 1;
          addedFromPage += 1;
          addDoc(
            {
              title: titleClean,
              source: `${safeHostname(a.href)}${isPdf ? ' · PDF' : ' · IR direct'}`,
              url: a.href,
              date: parseDateHint(`${titleClean} ${a.context}`),
              quarter: inferredQ,
              docType,
              snippet: `Document officiel extrait directement de ${safeHostname(pageUrl)}.`,
              scrapeable: true,
            },
            baseScore + (isPdf ? 25 : 0) + (/2026|2027/.test(hay) ? 14 : /2025/.test(hay) ? 10 : 0)
          );
        }
        return addedFromPage;
      };

      // Exploiter les pages IR accessibles directement (PDF + JSON + data-attrs + HTML !)
      if (directIrSettled.status === 'fulfilled') {
        const okPages: Array<{ url: string; html: string }> = [];
        for (const s of directIrSettled.value) {
          if (s.status === 'fulfilled' && s.value) {
            if ('html' in s.value) {
              const lower = `${s.value.url} ${s.value.html.slice(0, 45000)}`.toLowerCase();
              if (
                irSeedUrl ||
                /investor|earnings|quarterly|results|annual report|shareholder|investisseur|financial/.test(lower)
              ) {
                okPages.push(s.value);
              }
            } else if (irSeedUrl && !customIrError) {
              customIrError = s.value.error;
            }
          }
        }

        if (okPages.length > 0) {
          const primaryIr = okPages[0];
          detectedPrimaryIr = primaryIr.url;
          visited.add(primaryIr.url);

          const primaryAnchors = extractAnchors(primaryIr.url, primaryIr.html);
          ingestAnchors(primaryIr.url, primaryAnchors, irSeedUrl ? 95 : 70);

          // Vérifier jusqu'à 2 sous-pages IR clés si l'URL n'est pas déjà une page quarterly results riche en PDF
          if (!irSeedUrl || directPdfCount < 3) {
            const subCandidates: Array<{ url: string; score: number }> = [];
            const irDom = rootDomain(primaryIr.url) || targetDomain;
            for (const a of primaryAnchors) {
              if (isIrNoise(a.href, a.text) || /\.pdf($|\?)/i.test(a.href)) continue;
              const lDom = rootDomain(a.href);
              if (irDom && lDom && lDom !== irDom && !a.href.includes('sec.gov')) continue;
              const hay = `${a.href} ${a.text}`.toLowerCase();
              let sc = 0;
              if (/quarterly[- ]?results|earnings[- ]?releases?|financial[- ]?results/.test(hay)) sc += 30;
              if (/press[- ]?releases?|news[- ]?releases?|communiqu/.test(hay)) sc += 18;
              if (/presentations?|transcript/.test(hay)) sc += 20;
              if (sc >= 15 && !visited.has(a.href)) subCandidates.push({ url: a.href, score: sc });
            }
            subCandidates.sort((a, b) => b.score - a.score);
            const subPages = await Promise.allSettled(
              subCandidates.slice(0, 2).map((c) => safeFetchHtml(c.url, 3500))
            );
            for (const sp of subPages) {
              if (sp.status === 'fulfilled' && sp.value && 'html' in sp.value && !visited.has(sp.value.url)) {
                visited.add(sp.value.url);
                ingestAnchors(sp.value.url, extractAnchors(sp.value.url, sp.value.html), 75);
              }
            }
          }
        }
      }

      // Si l'utilisateur a fourni une URL précise et qu'aucun PDF direct n'a été trouvé (SPA JS ou blocage), tenter un rendu JS via Jina Reader
      if (irSeedUrl && directPdfCount === 0) {
        const renderedAnchors = await fetchRenderedMarkdownFallback(irSeedUrl, 6500);
        if (renderedAnchors.length > 0) {
          usedRenderedFallback = true;
          visited.add(irSeedUrl);
          ingestAnchors(irSeedUrl, renderedAnchors, 92);
        }
      }

      // Ajouter les communiqués officiels SEC EDGAR (8-K/6-K/10-Q/10-K/20-F)
      if (secSettled.status === 'fulfilled') {
        for (const item of secSettled.value) {
          addDoc(item, item.docType === 'release' ? 62 : 52);
        }
      }

      // Ajouter les transcripts complets officiels (StockAnalysis US & Europe — 100% extractibles !)
      if (saSettled.status === 'fulfilled') {
        for (const item of saSettled.value) {
          addDoc(item, 65);
        }
      }

      // Ajouter les communiqués/lettres aux actionnaires/earnings récents détectés via RSS
      if (rssSettled.status === 'fulfilled') {
        for (const item of rssSettled.value) {
          const isOfficialLike = /shareholder|letter|transcript|press release|results|earnings|quarter|fy|h1|h2/i.test(
            item.title
          );
          if (!isOfficialLike) continue;
          addDoc(item, 30);
        }
      }

      scoredDocs.sort((a, b) => b.score - a.score);
      const finalResults = scoredDocs.slice(0, 24).map((x) => x.item);

      const directCount = visited.size;
      const suggestedIrHome =
        detectedPrimaryIr ||
        (websiteUrl ? `https://investor.${new URL(websiteUrl).hostname.replace(/^www\./, '')}` : null);

      // Raccourcis rapides 1-clic pour récupérer les PDF même sur les portails protégés par Akamai/Cloudflare
      const irHost = (() => {
        try {
          return irSeedUrl ? new URL(irSeedUrl).hostname : targetDomain || '';
        } catch {
          return targetDomain || '';
        }
      })();
      const quickLinks: TranscriptSearchResult[] = [];
      if (irHost) {
        quickLinks.push({
          title: `PDF officiels sur ${irHost}`,
          source: 'Google PDF',
          url: `https://www.google.com/search?q=${encodeURIComponent(`site:${irHost} filetype:pdf ${quarter || 'results OR earnings OR presentation'}`)}`,
          docType: 'filing',
          snippet: 'Recherche directe des PDF indexés sur le domaine officiel.',
          scrapeable: false,
        });
      }
      if (suggestedIrHome) {
        quickLinks.push({
          title: 'Portail Investor Relations',
          source: 'Site IR',
          url: suggestedIrHome,
          docType: 'release',
          snippet: 'Ouvrir directement la page investisseurs officielle.',
          scrapeable: false,
        });
      }
      quickLinks.push(
        {
          title: `Transcripts ${companyQuery}`,
          source: 'Motley Fool / Web',
          url: `https://www.google.com/search?q=${encodeURIComponent(`"${companyQuery}" earnings call transcript ${quarter || ''}`.trim())}`,
          docType: 'transcript',
          snippet: 'Rechercher les transcripts publics.',
          scrapeable: false,
        },
        {
          title: `Résultats ${ticker}`,
          source: 'Seeking Alpha',
          url: `https://seekingalpha.com/symbol/${encodeURIComponent(ticker.replace(/\.[A-Z]+$/, ''))}/earnings/transcripts`,
          docType: 'transcript',
          snippet: 'Liste des derniers earnings calls.',
          scrapeable: false,
        }
      );

      let note = '';
      if (irSeedUrl && directPdfCount === 0) {
        note = customIrError
          ? `Impossible d'extraire les PDF de l'URL indiquée (${customIrError}). Les sites protégés bloquent la lecture automatique : utilisez « Google PDF » ci-dessous ou téléchargez le PDF puis déposez-le dans le coffre. ${finalResults.length > 0 ? `${finalResults.length} autres sources officielles (transcripts & SEC) affichées.` : ''}`
          : `Aucun lien PDF lisible n'a été détecté sur l'URL indiquée (tableau chargé dynamiquement ou accès protégé). Utilisez « Google PDF » ci-dessous ou importez le fichier PDF directement dans le coffre.`;
      } else if (finalResults.length > 0) {
        if (directPdfCount > 0) {
          note = `${directPdfCount} PDF extrait${directPdfCount > 1 ? 's' : ''} de la page IR${usedRenderedFallback ? ' (via rendu JS)' : ''}, complétés par SEC EDGAR et transcripts (${finalResults.length} résultats).`;
        } else if (directCount > 0) {
          note = `${finalResults.length} source${finalResults.length > 1 ? 's' : ''} trouvée${finalResults.length > 1 ? 's' : ''} (${safeHostname(detectedPrimaryIr || '')}, SEC EDGAR & transcripts).`;
        } else {
          note = `${finalResults.length} source${finalResults.length > 1 ? 's' : ''} officielle${finalResults.length > 1 ? 's' : ''} trouvée${finalResults.length > 1 ? 's' : ''} (SEC EDGAR, transcripts & communiqués — le portail IR direct protège son crawl automatique).`;
        }
      } else {
        note =
          "Aucun document direct retourné. Ouvrez le portail Investor Relations ou « Google PDF » ci-dessous, puis déposez le PDF dans le coffre.";
      }

      res.json({
        websiteUrl: websiteUrl || null,
        irUrl: suggestedIrHome,
        visitedPages: Array.from(visited),
        directPdfCount,
        directBlocked: Boolean(irSeedUrl && directPdfCount === 0),
        results: finalResults,
        quickLinks,
        note,
      });
    } catch (err) {
      console.error('[api/documents/search-ir]', err instanceof Error ? err.message : err);
      res.status(502).json({
        error: 'Impossible d’explorer la page Investor Relations pour le moment.',
      });
    }
  });

  // 3. Séries financières multi-sources (Yahoo fundamentalsTimeSeries + quoteSummary + SEC EDGAR XBRL)
  app.get('/api/market/financials', async (req: Request, res: Response) => {
    const sym = typeof req.query.ticker === 'string' ? req.query.ticker.trim().toUpperCase() : '';
    if (!SYMBOL_REGEX.test(sym)) {
      res.status(400).json({ error: 'Ticker invalide.' });
      return;
    }

    const dataSources: string[] = [];
    const byYear = new Map<string, DeepDiveHistoricalPoint>();
    const ensureYear = (y: string): DeepDiveHistoricalPoint => {
      let row = byYear.get(y);
      if (!row) {
        row = { period: y };
        byYear.set(y, row);
      }
      return row;
    };
    const toBn = (v: number) => Number((v / 1e9).toFixed(2));

    let currency = 'USD';
    let fd: Record<string, unknown> = {};
    let ks: Record<string, unknown> = {};
    let profile: {
      summary?: string;
      sector?: string;
      industry?: string;
      country?: string;
      city?: string;
      employees?: number;
      website?: string;
      ceo?: string;
    } | null = null;

    // Source A : Yahoo Finance quoteSummary (profil, LTM, historiques)
    const qsPromise = yf
      .quoteSummary(
        sym,
        {
          modules: [
            'incomeStatementHistory',
            'cashflowStatementHistory',
            'balanceSheetHistory',
            'financialData',
            'defaultKeyStatistics',
            'assetProfile',
          ],
        },
        { validateResult: false }
      )
      .catch(() => null);

    // Source B : Yahoo Finance fundamentalsTimeSeries (5 ans complets : GP, OpInc, NI, OCF, CapEx, FCF, Debt, Cash, Equity)
    const tsPromise = yf
      .fundamentalsTimeSeries(sym, {
        period1: `${new Date().getFullYear() - 5}-01-01`,
        type: 'annual',
        module: 'all',
      })
      .catch(() => [] as Array<Record<string, unknown>>);

    const [summaryRaw, tsRows] = await Promise.all([qsPromise, tsPromise]);

    const summary = summaryRaw as {
      incomeStatementHistory?: { incomeStatementHistory?: Array<Record<string, unknown>> };
      cashflowStatementHistory?: { cashflowStatements?: Array<Record<string, unknown>> };
      balanceSheetHistory?: { balanceSheetStatements?: Array<Record<string, unknown>> };
      financialData?: Record<string, unknown>;
      defaultKeyStatistics?: Record<string, unknown>;
      assetProfile?: Record<string, unknown>;
    } | null;

    if (summary) {
      dataSources.push('Yahoo Finance');
      fd = summary.financialData || {};
      ks = summary.defaultKeyStatistics || {};
      if (typeof fd.financialCurrency === 'string') currency = fd.financialCurrency;

      const ap = summary.assetProfile || {};
      const officers = Array.isArray(ap.companyOfficers)
        ? (ap.companyOfficers as Array<{ name?: string; title?: string }>)
        : [];
      const ceoObj =
        officers.find((o) => /ceo|chief executive|président|directeur général/i.test(o.title || '')) ||
        officers[0];

      if (ap.longBusinessSummary || ap.industry || ap.website) {
        profile = {
          summary:
            typeof ap.longBusinessSummary === 'string'
              ? ap.longBusinessSummary.slice(0, 700)
              : undefined,
          sector: typeof ap.sector === 'string' ? ap.sector : undefined,
          industry: typeof ap.industry === 'string' ? ap.industry : undefined,
          country: typeof ap.country === 'string' ? ap.country : undefined,
          city: typeof ap.city === 'string' ? ap.city : undefined,
          employees:
            typeof ap.fullTimeEmployees === 'number' ? ap.fullTimeEmployees : undefined,
          website: typeof ap.website === 'string' ? ap.website : undefined,
          ceo: ceoObj?.name,
        };
      }

      for (const row of summary.incomeStatementHistory?.incomeStatementHistory || []) {
        const endDate = row.endDate;
        const year =
          endDate instanceof Date
            ? String(endDate.getFullYear())
            : typeof endDate === 'string'
              ? endDate.slice(0, 4)
              : '';
        if (!year) continue;
        const target = ensureYear(year);
        const rev = numOrUndef(row.totalRevenue);
        const gp = numOrUndef(row.grossProfit);
        const op = numOrUndef(row.operatingIncome);
        const ni = numOrUndef(row.netIncome);
        if (rev !== undefined && rev !== 0) target.revenue = toBn(rev);
        if (gp !== undefined && gp !== 0) target.grossProfit = toBn(gp);
        if (op !== undefined && op !== 0) target.operatingIncome = toBn(op);
        if (ni !== undefined && ni !== 0) target.netIncome = toBn(ni);
      }

      for (const row of summary.cashflowStatementHistory?.cashflowStatements || []) {
        const endDate = row.endDate;
        const year =
          endDate instanceof Date
            ? String(endDate.getFullYear())
            : typeof endDate === 'string'
              ? endDate.slice(0, 4)
              : '';
        if (!year) continue;
        const target = ensureYear(year);
        const ocf = numOrUndef(row.totalCashFromOperatingActivities);
        const capex = numOrUndef(row.capitalExpenditures);
        if (ocf !== undefined) target.operatingCashFlow = toBn(ocf);
        if (capex !== undefined) target.capex = toBn(Math.abs(capex));
        if (ocf !== undefined && capex !== undefined) target.fcf = toBn(ocf - Math.abs(capex));
      }

      for (const row of summary.balanceSheetHistory?.balanceSheetStatements || []) {
        const endDate = row.endDate;
        const year =
          endDate instanceof Date
            ? String(endDate.getFullYear())
            : typeof endDate === 'string'
              ? endDate.slice(0, 4)
              : '';
        if (!year) continue;
        const target = ensureYear(year);
        const cash = numOrUndef(row.cash);
        const longDebt = numOrUndef(row.longTermDebt) ?? 0;
        const shortDebt = numOrUndef(row.shortLongTermDebt) ?? 0;
        const eq = numOrUndef(row.totalStockholderEquity);
        if (cash !== undefined) target.cash = toBn(cash);
        if (longDebt + shortDebt > 0) target.totalDebt = toBn(longDebt + shortDebt);
        if (eq !== undefined) target.equity = toBn(eq);
      }
    }

    if (Array.isArray(tsRows) && tsRows.length > 0) {
      if (!dataSources.includes('Yahoo Finance')) dataSources.push('Yahoo Finance');
      dataSources.push('Yahoo Time Series');
      for (const row of tsRows as Array<Record<string, unknown>>) {
        const d = row.date;
        const year =
          d instanceof Date
            ? String(d.getFullYear())
            : typeof d === 'string'
              ? d.slice(0, 4)
              : '';
        if (!year) continue;
        const target = ensureYear(year);
        const rev = numOrUndef(row.totalRevenue) ?? numOrUndef(row.operatingRevenue);
        const gp = numOrUndef(row.grossProfit);
        const op = numOrUndef(row.operatingIncome);
        const ebitda = numOrUndef(row.EBITDA) ?? numOrUndef(row.normalizedEBITDA);
        const ni = numOrUndef(row.netIncome);
        const ocf = numOrUndef(row.operatingCashFlow);
        const capex = numOrUndef(row.capitalExpenditure);
        const fcf = numOrUndef(row.freeCashFlow);
        const debt = numOrUndef(row.totalDebt);
        const cash =
          numOrUndef(row.cashAndCashEquivalents) ??
          numOrUndef(row.cashCashEquivalentsAndShortTermInvestments);
        const eq = numOrUndef(row.stockholdersEquity) ?? numOrUndef(row.totalEquityGrossMinorityInterest);

        if ((target.revenue === undefined || target.revenue === 0) && rev !== undefined && rev !== 0) target.revenue = toBn(rev);
        if ((target.grossProfit === undefined || target.grossProfit === 0) && gp !== undefined && gp !== 0) target.grossProfit = toBn(gp);
        if ((target.operatingIncome === undefined || target.operatingIncome === 0) && op !== undefined && op !== 0) target.operatingIncome = toBn(op);
        if (target.ebitda === undefined && ebitda !== undefined && ebitda !== 0) target.ebitda = toBn(ebitda);
        if ((target.netIncome === undefined || target.netIncome === 0) && ni !== undefined) target.netIncome = toBn(ni);
        if (target.operatingCashFlow === undefined && ocf !== undefined) target.operatingCashFlow = toBn(ocf);
        if (target.capex === undefined && capex !== undefined) target.capex = toBn(Math.abs(capex));
        if (target.fcf === undefined && fcf !== undefined) target.fcf = toBn(fcf);
        if (target.fcf === undefined && ocf !== undefined && capex !== undefined) {
          target.fcf = toBn(ocf - Math.abs(capex));
        }
        if (target.totalDebt === undefined && debt !== undefined) target.totalDebt = toBn(debt);
        if (target.cash === undefined && cash !== undefined) target.cash = toBn(cash);
        if (target.equity === undefined && eq !== undefined) target.equity = toBn(eq);
      }
    }

    // Source C : Complément officiel SEC EDGAR XBRL si des revenus manquent encore (sociétés US / ADR)
    const missingRevenueYears = Array.from(byYear.values()).some((r) => r.revenue === undefined);
    if (byYear.size === 0 || missingRevenueYears) {
      try {
        const baseTicker = sym.replace(/\.[A-Z]+$/, '');
        const tickersRes = await fetch('https://www.sec.gov/files/company_tickers.json', {
          headers: { 'User-Agent': 'PilotageInvestissement research@pilotage.app' },
        });
        if (tickersRes.ok) {
          const map = (await tickersRes.json()) as Record<
            string,
            { cik_str: number; ticker: string; title: string }
          >;
          const hasForeignSuffix = /\.[A-Z]{1,3}$/.test(sym);
          const websiteStem = (profile?.website || '')
            .toLowerCase()
            .replace(/^https?:\/\/(www\.)?/, '')
            .split('.')[0]
            .replace(/[^a-z0-9]/g, '');
          const hit = Object.values(map).find((e) => {
            if (e.ticker.toUpperCase() !== baseTicker) return false;
            if (!hasForeignSuffix) return true;
            const secTitle = (e.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
            return websiteStem.length >= 3 && secTitle.includes(websiteStem);
          });
          if (hit) {
            const cik = String(hit.cik_str).padStart(10, '0');
            const factsRes = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
              headers: { 'User-Agent': 'PilotageInvestissement research@pilotage.app' },
            });
            if (factsRes.ok) {
              const factsData = (await factsRes.json()) as {
                facts?: Record<string, Record<string, { units?: Record<string, Array<{ val?: number; fy?: number; fp?: string; form?: string; start?: string; end?: string }>> }>>;
              };
              const gaap = factsData.facts?.['us-gaap'] || factsData.facts?.['ifrs-full'] || {};
              const pickAnnual = (tags: string[], field: keyof DeepDiveHistoricalPoint) => {
                for (const tag of tags) {
                  const unitsObj = gaap[tag]?.units;
                  if (!unitsObj) continue;
                  const unitKey = Object.keys(unitsObj).find((k) => k === 'USD' || k === 'EUR' || k === 'GBP');
                  if (!unitKey) continue;
                  const entries = unitsObj[unitKey] || [];
                  const fyRows = entries.filter(
                    (e) =>
                      e.fp === 'FY' &&
                      (e.form === '10-K' || e.form === '20-F') &&
                      typeof e.val === 'number' &&
                      e.end
                  );
                  if (fyRows.length === 0) continue;
                  for (const e of fyRows) {
                    const yr = String(e.end).slice(0, 4);
                    if (Number(yr) < new Date().getFullYear() - 5) continue;
                    const t = ensureYear(yr);
                    if (t[field] === undefined) {
                      const signed =
                        field === 'netIncome' || field === 'operatingIncome' || field === 'operatingCashFlow'
                          ? (e.val as number)
                          : Math.abs(e.val as number);
                      (t as unknown as Record<string, number | string>)[field] = toBn(signed);
                    }
                  }
                  break;
                }
              };
              pickAnnual(
                ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'Revenue'],
                'revenue'
              );
              pickAnnual(['GrossProfit'], 'grossProfit');
              pickAnnual(['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'], 'operatingIncome');
              pickAnnual(['NetIncomeLoss', 'ProfitLoss'], 'netIncome');
              pickAnnual(['NetCashProvidedByUsedInOperatingActivities'], 'operatingCashFlow');
              pickAnnual(['PaymentsToAcquirePropertyPlantAndEquipment'], 'capex');
              dataSources.push('SEC EDGAR XBRL');
            }
          }
        }
      } catch (err) {
        console.warn('[sec xbrl fallback]', err instanceof Error ? err.message : err);
      }
    }

    // Calculer les ratios dérivés (marges % et dette nette) pour chaque exercice
    const historicalSeries = Array.from(byYear.values())
      .filter((r) => Number(r.period) >= new Date().getFullYear() - 5 || r.period === 'LTM')
      .map((r) => {
        if (r.fcf === undefined && r.operatingCashFlow !== undefined && r.capex !== undefined) {
          r.fcf = Number((r.operatingCashFlow - Math.abs(r.capex)).toFixed(2));
        }
        if (r.totalDebt !== undefined && r.cash !== undefined) {
          r.netDebt = Number((r.totalDebt - r.cash).toFixed(2));
        }
        if (r.revenue && r.revenue > 0) {
          if (r.grossProfit !== undefined) {
            r.grossMarginPct = Number(((r.grossProfit / r.revenue) * 100).toFixed(1));
          }
          if (r.operatingIncome !== undefined) {
            r.operatingMarginPct = Number(((r.operatingIncome / r.revenue) * 100).toFixed(1));
          }
          if (r.netIncome !== undefined) {
            r.netMarginPct = Number(((r.netIncome / r.revenue) * 100).toFixed(1));
          }
          if (r.fcf !== undefined) {
            r.fcfMarginPct = Number(((r.fcf / r.revenue) * 100).toFixed(1));
          }
        }
        return r;
      })
      .sort((a, b) => a.period.localeCompare(b.period));

    const revenue = numOrUndef(fd.totalRevenue);
    const profitMargin = numOrUndef(fd.profitMargins);
    const ocf = numOrUndef(fd.operatingCashflow);
    const fcf = numOrUndef(fd.freeCashflow);
    const ebitda = numOrUndef(fd.ebitda);
    const totalDebt = numOrUndef(fd.totalDebt);
    const totalCash = numOrUndef(fd.totalCash);

    if (historicalSeries.length === 0 && revenue !== undefined) {
      historicalSeries.push({
        period: 'LTM',
        revenue: toBn(revenue),
        netIncome: profitMargin !== undefined ? toBn(revenue * profitMargin) : undefined,
        operatingCashFlow: ocf !== undefined ? toBn(ocf) : undefined,
        fcf: fcf !== undefined ? toBn(fcf) : undefined,
        totalDebt: totalDebt !== undefined ? toBn(totalDebt) : undefined,
        cash: totalCash !== undefined ? toBn(totalCash) : undefined,
        operatingMarginPct:
          typeof fd.operatingMargins === 'number'
            ? Number((fd.operatingMargins * 100).toFixed(1))
            : undefined,
        grossMarginPct:
          typeof fd.grossMargins === 'number'
            ? Number((fd.grossMargins * 100).toFixed(1))
            : undefined,
      });
    }

    res.json({
      ticker: sym,
      currency,
      unit: 'Md',
      historicalSeries,
      profile,
      dataSources,
      ltm: {
        revenueBn: revenue !== undefined ? toBn(revenue) : null,
        netIncomeBn:
          revenue !== undefined && profitMargin !== undefined
            ? toBn(revenue * profitMargin)
            : null,
        ebitdaBn: ebitda !== undefined ? toBn(ebitda) : null,
        ocfBn: ocf !== undefined ? toBn(ocf) : null,
        fcfBn: fcf !== undefined ? toBn(fcf) : null,
        totalDebtBn: totalDebt !== undefined ? toBn(totalDebt) : null,
        totalCashBn: totalCash !== undefined ? toBn(totalCash) : null,
        grossMarginPct:
          typeof fd.grossMargins === 'number' ? Number((fd.grossMargins * 100).toFixed(1)) : null,
        operatingMarginPct:
          typeof fd.operatingMargins === 'number'
            ? Number((fd.operatingMargins * 100).toFixed(1))
            : null,
        roePct:
          typeof fd.returnOnEquity === 'number'
            ? Number((fd.returnOnEquity * 100).toFixed(1))
            : null,
        evToEbitda: numOrUndef(ks.enterpriseToEbitda) ?? null,
        priceToBook: numOrUndef(ks.priceToBook) ?? null,
      },
    });
  });

  // 4. Médias réels de l'entreprise & produits (logo, siège, équipements/produits) via Wikipedia / Wikimedia Commons
  app.get('/api/market/company-media', async (req: Request, res: Response) => {
    const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    const ticker = typeof req.query.ticker === 'string' ? req.query.ticker.trim().toUpperCase() : '';
    const queryBase = rawName || ticker.replace(/\.[A-Z]+$/, '');
    if (!queryBase) {
      res.status(400).json({ error: 'Nom ou ticker manquant.' });
      return;
    }

    const ua = 'PilotageInvestissement/1.0 (https://pilotage-investissement.local)';
    try {
      // 1. Rechercher le titre exact de l'article Wikipédia anglais (plus riche en médias d'entreprises mondiales)
      const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        queryBase
      )}&srlimit=3&format=json`;
      const sRes = await fetch(searchUrl, { headers: { 'User-Agent': ua } });
      if (!sRes.ok) {
        res.json({ title: queryBase, extract: '', pageUrl: '', logoUrl: null, images: [] });
        return;
      }
      const sJson = (await sRes.json()) as {
        query?: { search?: Array<{ title: string }> };
      };
      let bestTitle = sJson.query?.search?.[0]?.title;
      if (!bestTitle) {
        res.json({ title: queryBase, extract: '', pageUrl: '', logoUrl: null, images: [] });
        return;
      }

      // Résoudre d'éventuelles redirections Wikipédia (ex. "Apple Inc" -> "Apple Inc.")
      try {
        const redirRes = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(bestTitle)}&redirects=1&format=json`,
          { headers: { 'User-Agent': ua } }
        );
        if (redirRes.ok) {
          const rJson = (await redirRes.json()) as {
            query?: { pages?: Record<string, { title?: string }> };
          };
          const firstPage = Object.values(rJson.query?.pages || {})[0];
          if (firstPage?.title) bestTitle = firstPage.title;
        }
      } catch {
        // garder bestTitle initial
      }

      const encoded = encodeURIComponent(bestTitle.replace(/ /g, '_'));
      const [sumRes, mediaRes] = await Promise.allSettled([
        fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`, {
          headers: { 'User-Agent': ua },
        }),
        fetch(`https://en.wikipedia.org/api/rest_v1/page/media-list/${encoded}`, {
          headers: { 'User-Agent': ua },
        }),
      ]);

      let extract = '';
      let pageUrl = `https://en.wikipedia.org/wiki/${encoded}`;
      let thumbFallback: string | null = null;
      if (sumRes.status === 'fulfilled' && sumRes.value.ok) {
        const sum = (await sumRes.value.json()) as {
          extract?: string;
          content_urls?: { desktop?: { page?: string } };
          thumbnail?: { source?: string };
        };
        extract = (sum.extract || '').slice(0, 420);
        if (sum.content_urls?.desktop?.page) pageUrl = sum.content_urls.desktop.page;
        if (sum.thumbnail?.source) thumbFallback = sum.thumbnail.source;
      }

      let logoUrl: string | null = null;
      const images: Array<{ url: string; caption: string; sourceUrl: string }> = [];

      if (mediaRes.status === 'fulfilled' && mediaRes.value.ok) {
        const media = (await mediaRes.value.json()) as {
          items?: Array<{
            type?: string;
            title?: string;
            caption?: { text?: string };
            srcset?: Array<{ src?: string; scale?: string }>;
          }>;
        };
        const items = (media.items || []).filter((i) => i.type === 'image');
        for (const it of items) {
          const title = String(it.title || '');
          const bestSrcObj = it.srcset?.[it.srcset.length - 1] || it.srcset?.[0];
          const rawSrc = bestSrcObj?.src || '';
          if (!rawSrc) continue;
          const url = rawSrc.startsWith('//') ? `https:${rawSrc}` : rawSrc;
          const lower = `${title} ${url}`.toLowerCase();
          if (lower.includes('commons-logo') || lower.includes('flag_of_') || lower.includes('question_book') || lower.includes('edit-clear') || lower.includes('symbol')) {
            continue;
          }
          if (!logoUrl && lower.includes('logo')) {
            logoUrl = url;
            continue;
          }
          if (images.length < 4) {
            const cleanCaption =
              it.caption?.text?.trim().slice(0, 120) ||
              title
                .replace(/^File:/i, '')
                .replace(/\.[a-z0-9]+$/i, '')
                .replace(/[_-]+/g, ' ')
                .trim()
                .slice(0, 90);
            images.push({
              url,
              caption: cleanCaption,
              sourceUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
            });
          }
        }
      }

      if (images.length === 0 && thumbFallback) {
        images.push({
          url: thumbFallback,
          caption: bestTitle,
          sourceUrl: pageUrl,
        });
      }

      res.json({
        title: bestTitle,
        extract,
        pageUrl,
        logoUrl,
        images,
      });
    } catch (err) {
      console.warn('[api/market/company-media]', err instanceof Error ? err.message : err);
      res.json({ title: queryBase, extract: '', pageUrl: '', logoUrl: null, images: [] });
    }
  });
}
