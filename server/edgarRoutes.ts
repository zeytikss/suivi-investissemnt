import express, { type Express, type Request, type Response } from 'express';
import { extractText } from 'unpdf';

const SEC_USER_AGENT = 'PilotageInvestissement contact@pilotage-investissement.local';
const SEC_TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const ALLOWED_FORMS = new Set(['10-K', '10-Q', '8-K', '20-F', '6-K', 'DEF 14A', '10-K/A', '10-Q/A']);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 Mo
const MAX_EXTRACTED_CHARS = 120_000;
const SYMBOL_REGEX = /^[A-Z0-9.\-^=]{1,24}$/;

interface SecTickerEntry {
  cik_str: number | string;
  ticker: string;
  title: string;
}

interface EdgarFilingItem {
  id: string;
  formType: string;
  filingDate: string;
  reportDate: string;
  title: string;
  url: string;
  primaryDocument: string;
}

let tickerMapCache: { byTicker: Map<string, { cik10: string; title: string }>; expiresAt: number } | null = null;
const submissionsCache = new Map<string, { filings: EdgarFilingItem[]; companyTitle: string; expiresAt: number }>();

const edgarRateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkEdgarRate(ip: string): boolean {
  const now = Date.now();
  const bucket = edgarRateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    if (edgarRateBuckets.size > 500) {
      for (const [k, v] of edgarRateBuckets) {
        if (now > v.resetAt) edgarRateBuckets.delete(k);
      }
    }
    edgarRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 30) return false;
  bucket.count += 1;
  return true;
}

function normalizeTickerForSec(raw: string): string[] {
  const up = raw.trim().toUpperCase();
  const candidates = [up];
  // Ex: BRK-B -> BRK-B et BRK.B ; ASML.AS -> ASML
  if (up.includes('.')) {
    const base = up.split('.')[0];
    if (base && base !== up) candidates.push(base);
  }
  if (up.includes('-')) {
    candidates.push(up.replace(/-/g, '.'));
  }
  return Array.from(new Set(candidates));
}

async function getSecTickerMap(): Promise<Map<string, { cik10: string; title: string }>> {
  if (tickerMapCache && Date.now() < tickerMapCache.expiresAt) {
    return tickerMapCache.byTicker;
  }
  const res = await fetch(SEC_TICKERS_URL, {
    headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`SEC tickers HTTP ${res.status}`);
  }
  const data = (await res.json()) as Record<string, SecTickerEntry>;
  const byTicker = new Map<string, { cik10: string; title: string }>();
  for (const item of Object.values(data)) {
    if (!item?.ticker || item.cik_str === undefined) continue;
    const cik10 = String(item.cik_str).replace(/\D/g, '').padStart(10, '0');
    if (cik10.length !== 10) continue;
    byTicker.set(String(item.ticker).toUpperCase(), {
      cik10,
      title: String(item.title || item.ticker).slice(0, 140),
    });
  }
  tickerMapCache = { byTicker, expiresAt: Date.now() + 24 * 60 * 60 * 1000 };
  return byTicker;
}

function isAllowedSecDocumentUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'www.sec.gov') return null;
    if (!parsed.pathname.startsWith('/Archives/edgar/data/')) return null;
    if (parsed.pathname.includes('..') || parsed.pathname.includes('\\')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#\d+;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

export function registerEdgarRoutes(app: Express) {
  // Liste gratuite des derniers dépôts officiels SEC EDGAR (10-K, 10-Q, 8-K, 20-F, 6-K, DEF 14A)
  app.get('/api/edgar/filings', async (req: Request, res: Response) => {
    if (!checkEdgarRate(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Trop de requêtes SEC EDGAR. Patientez une minute.' });
      return;
    }

    const rawTicker = typeof req.query.ticker === 'string' ? req.query.ticker.trim().toUpperCase() : '';
    if (!SYMBOL_REGEX.test(rawTicker)) {
      res.status(400).json({ error: 'Ticker invalide.' });
      return;
    }

    try {
      const map = await getSecTickerMap();
      const candidates = normalizeTickerForSec(rawTicker);
      let match: { cik10: string; title: string } | undefined;
      let matchedTicker = '';
      for (const cand of candidates) {
        const hit = map.get(cand);
        if (hit) {
          match = hit;
          matchedTicker = cand;
          break;
        }
      }

      if (!match) {
        res.json({
          found: false,
          cik: null,
          companyTitle: null,
          matchedTicker: null,
          filings: [],
          message:
            'Émetteur non référencé dans SEC EDGAR (fréquent pour les sociétés cotées uniquement en Europe). Utilisez l’import PDF ou texte.',
        });
        return;
      }

      const cached = submissionsCache.get(match.cik10);
      if (cached && Date.now() < cached.expiresAt) {
        res.json({
          found: true,
          cik: match.cik10,
          companyTitle: cached.companyTitle,
          matchedTicker,
          filings: cached.filings,
        });
        return;
      }

      const subUrl = `https://data.sec.gov/submissions/CIK${match.cik10}.json`;
      const subRes = await fetch(subUrl, {
        headers: { 'User-Agent': SEC_USER_AGENT, Accept: 'application/json' },
      });
      if (!subRes.ok) {
        throw new Error(`SEC submissions HTTP ${subRes.status}`);
      }

      const subJson = (await subRes.json()) as {
        name?: string;
        filings?: {
          recent?: {
            form?: string[];
            filingDate?: string[];
            reportDate?: string[];
            accessionNumber?: string[];
            primaryDocument?: string[];
            primaryDocDescription?: string[];
          };
        };
      };

      const recent = subJson.filings?.recent;
      const forms = recent?.form || [];
      const filingDates = recent?.filingDate || [];
      const reportDates = recent?.reportDate || [];
      const accessions = recent?.accessionNumber || [];
      const docs = recent?.primaryDocument || [];
      const descs = recent?.primaryDocDescription || [];

      const cikNumeric = String(Number(match.cik10));
      const filings: EdgarFilingItem[] = [];

      for (let i = 0; i < forms.length; i++) {
        const form = String(forms[i] || '').toUpperCase();
        if (!ALLOWED_FORMS.has(form)) continue;
        const accession = String(accessions[i] || '').replace(/-/g, '');
        const primaryDoc = String(docs[i] || '');
        if (!accession || !primaryDoc) continue;

        const docUrl = `https://www.sec.gov/Archives/edgar/data/${cikNumeric}/${accession}/${encodeURIComponent(primaryDoc).replace(/%2F/g, '/')}`;
        if (!isAllowedSecDocumentUrl(docUrl)) continue;

        const desc = String(descs[i] || '').trim();
        const filingDate = String(filingDates[i] || '');
        const reportDate = String(reportDates[i] || '');

        filings.push({
          id: `${match.cik10}-${accession}`,
          formType: form,
          filingDate,
          reportDate,
          title: desc ? `${form} — ${desc}` : `${form} (${reportDate || filingDate})`,
          url: docUrl,
          primaryDocument: primaryDoc,
        });

        if (filings.length >= 16) break;
      }

      const companyTitle = String(subJson.name || match.title).slice(0, 140);
      submissionsCache.set(match.cik10, {
        filings,
        companyTitle,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });

      res.json({
        found: true,
        cik: match.cik10,
        companyTitle,
        matchedTicker,
        filings,
      });
    } catch (err) {
      console.error('[api/edgar/filings]', err instanceof Error ? err.message : err);
      res.status(502).json({
        error: 'Impossible de contacter SEC EDGAR pour le moment. Réessayez dans un instant.',
      });
    }
  });

  // Récupération sécurisée du texte brut d'un dépôt officiel SEC EDGAR (liste blanche stricte)
  app.get('/api/edgar/document-text', async (req: Request, res: Response) => {
    if (!checkEdgarRate(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Trop de requêtes SEC EDGAR. Patientez une minute.' });
      return;
    }

    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const safeUrl = isAllowedSecDocumentUrl(rawUrl);
    if (!safeUrl) {
      res.status(400).json({ error: 'URL de document SEC EDGAR non autorisée.' });
      return;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      const docRes = await fetch(safeUrl, {
        headers: { 'User-Agent': SEC_USER_AGENT },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!docRes.ok) {
        throw new Error(`SEC document HTTP ${docRes.status}`);
      }

      const rawText = await docRes.text();
      const lower = rawText.slice(0, 2000).toLowerCase();
      const plain = lower.includes('<html') || lower.includes('<div') || lower.includes('<table') || lower.includes('<!doctype')
        ? htmlToPlainText(rawText)
        : rawText.trim();

      const truncated = plain.length > MAX_EXTRACTED_CHARS;
      res.json({
        text: plain.slice(0, MAX_EXTRACTED_CHARS),
        charCount: plain.length,
        truncated,
        url: safeUrl,
      });
    } catch (err) {
      console.error('[api/edgar/document-text]', err instanceof Error ? err.message : err);
      res.status(502).json({
        error: 'Lecture du dépôt SEC EDGAR impossible (document trop lourd ou délai dépassé).',
      });
    }
  });

  // Extraction sécurisée de texte depuis un fichier PDF, TXT ou MD importé (max 50 Mo)
  app.post(
    '/api/documents/extract',
    express.json({ limit: '75mb' }),
    async (req: Request, res: Response) => {
      try {
        const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0, 140) : 'document';
        const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
        const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';

        if (!base64Data) {
          res.status(400).json({ error: 'Contenu du fichier manquant.' });
          return;
        }

        const ext = fileName.toLowerCase().split('.').pop() || '';
        const isPdf = mimeType === 'application/pdf' || ext === 'pdf';
        const isText =
          mimeType.startsWith('text/') || ext === 'txt' || ext === 'md' || ext === 'markdown';

        if (!isPdf && !isText) {
          res.status(400).json({
            error: 'Format non pris en charge. Utilisez un fichier .pdf, .txt ou .md.',
          });
          return;
        }

        const buffer = Buffer.from(base64Data, 'base64');
        if (buffer.byteLength === 0 || buffer.byteLength > MAX_UPLOAD_BYTES) {
          res.status(413).json({
            error: 'Fichier trop volumineux (limite maximale : 50 Mo).',
          });
          return;
        }

        let extracted = '';
        if (isPdf) {
          const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
          extracted = String(text || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
        } else {
          extracted = buffer.toString('utf8').trim();
        }

        if (!extracted) {
          res.status(422).json({
            error:
              'Aucun texte exploitable détecté (si le PDF est scanné en image, collez directement les passages clés).',
          });
          return;
        }

        res.json({
          fileName,
          charCount: extracted.length,
          truncated: extracted.length > MAX_EXTRACTED_CHARS,
          text: extracted.slice(0, MAX_EXTRACTED_CHARS),
        });
      } catch (err) {
        console.error('[api/documents/extract]', err instanceof Error ? err.message : err);
        res.status(422).json({
          error: 'Impossible d’extraire le texte de ce fichier. Vérifiez qu’il n’est pas protégé par mot de passe.',
        });
      }
    }
  );
}
