import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import type YahooFinance from 'yahoo-finance2';
import {
  ASSET_FAMILIES,
  FAMILY_FORBIDDEN,
  KPI_TEMPLATES_BY_FAMILY,
  SCREEN_CRITERIA_BY_FAMILY,
  SECTORS,
  VAL_METHODS,
} from '../src/lib/constants';
import {
  DOCUMENT_SUMMARY_PRESETS,
  buildDeepDivePrompt,
  buildLibraryPrompt,
  buildScreeningPrompt,
  buildSuiviPrompt,
  buildThesisPrompt,
  renderCustomLibraryPrompt,
} from '../src/lib/prompts';
import type {
  AssetFamily,
  BearType,
  CompanyDocument,
  DocumentSummaryPresetKey,
  GuidanceTrend,
  KillSwitch,
  KillSwitchStatus,
  LibraryPromptKey,
  ScreeningCriterionStatus,
  ThesisImpact,
  ValMethodKey,
} from '../src/types/app';

const AI_MODEL = 'gemini-helium';
const SYMBOL_REGEX = /^[A-Z0-9.\-^=]{1,24}$/;

const MAX_REQUESTS_PER_WINDOW = 30;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

let searchQuotaBlockedUntil = 0;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    if (rateBuckets.size > 1000) {
      for (const [k, v] of rateBuckets) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= MAX_REQUESTS_PER_WINDOW) return false;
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

function cleanString(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen);
}

function safeFamily(value: unknown): AssetFamily {
  return ASSET_FAMILIES.includes(value as AssetFamily) ? (value as AssetFamily) : 'Bénéfices';
}

function safeSector(value: unknown): string {
  return typeof value === 'string' && SECTORS.includes(value) ? value : 'Technologie';
}

function safeBearType(value: unknown): BearType {
  return value === 'structurel' ? 'structurel' : 'cyclique';
}

function safeValMethod(value: unknown, fallback: AssetFamily): ValMethodKey {
  if (typeof value === 'string' && value in VAL_METHODS) {
    return value as ValMethodKey;
  }
  if (fallback === 'Actifs') return 'nav_sotp';
  if (fallback === 'Fonds propres') return 'ptbv';
  if (fallback === 'Promesse') return 'arr';
  return 'fcf';
}

function safeCriterionStatus(value: unknown): ScreeningCriterionStatus {
  if (value === 'oui' || value === 'limite' || value === 'non' || value === 'ND') {
    return value;
  }
  return 'ND';
}

function safeKillSwitchStatus(value: unknown): KillSwitchStatus {
  if (value === 'vert' || value === 'orange' || value === 'rouge') return value;
  return 'vert';
}

function safeGuidance(value: unknown): GuidanceTrend {
  if (value === 'relevée' || value === 'maintenue' || value === 'abaissée') return value;
  return 'maintenue';
}

function safeImpact(value: unknown): ThesisImpact {
  if (
    value === 'renforcée' ||
    value === 'intacte' ||
    value === 'fragilisée' ||
    value === 'invalidée'
  ) {
    return value;
  }
  return 'intacte';
}

function safeLibraryKey(value: unknown): LibraryPromptKey | null {
  if (value === 'A' || value === 'B' || value === 'C' || value === 'D' || value === 'E') {
    return value;
  }
  return null;
}

function safeDocumentsFromBody(raw: unknown): Array<CompanyDocument & { fullText?: string }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 12)
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .map((d, idx) => ({
      id: cleanString(d.id, 64, `doc-${idx}`),
      title: cleanString(d.title, 140, 'Document'),
      formType: cleanString(d.formType, 30, 'Rapport'),
      filingDate: cleanString(d.filingDate, 20, ''),
      sourceType: 'paste' as const,
      charCount: Number(d.charCount) || 0,
      includeInAnalysis: d.includeInAnalysis !== false,
      addedAt: '',
      ...(typeof d.fullText === 'string' && d.fullText.trim().length > 0
        ? { fullText: cleanString(d.fullText, 10_000) }
        : {}),
      summaries: Array.isArray(d.summaries)
        ? d.summaries
            .slice(0, 5)
            .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
            .map((s) => ({
              preset: 'executive' as DocumentSummaryPresetKey,
              label: cleanString(s.label, 80, 'Synthèse'),
              contentMd: cleanString(s.contentMd, 5000),
              date: cleanString(s.date, 20),
            }))
        : [],
    }));
}

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

interface SourceLink {
  url: string;
  title?: string;
}

function extractSources(interaction: { steps?: unknown[] }): SourceLink[] {
  const byUrl = new Map<string, SourceLink>();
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
        if (a.type !== 'url_citation') continue;
        const validUrl = safeHttpUrl(a.url);
        if (validUrl && !byUrl.has(validUrl)) {
          byUrl.set(validUrl, {
            url: validUrl,
            title:
              typeof a.title === 'string' && a.title.trim()
                ? a.title.trim().slice(0, 140)
                : undefined,
          });
        }
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 8);
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  const text = (rawText || '').trim();
  if (!text) {
    throw new Error("La réponse de l'IA est vide.");
  }
  const stripped = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(stripped) as T;
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1)) as T;
    }
    throw new Error('Format de réponse IA inattendu (JSON invalide).');
  }
}

function handleAiError(res: Response, err: unknown, context: string) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[${context}]`, message);

  if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
    res.status(429).json({
      error: "Quota d'analyse IA atteint temporairement. Réessayez dans quelques instants.",
    });
    return;
  }
  if (
    message.includes('403') ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('API_KEY_INVALID')
  ) {
    res.status(503).json({
      error: 'Clé API Gemini invalide ou non autorisée. Vérifiez la configuration dans Settings > Secrets.',
    });
    return;
  }
  if (message.includes('JSON')) {
    res.status(502).json({
      error: "L'analyse n'a pas pu être structurée automatiquement. Relancez la requête.",
    });
    return;
  }
  res.status(502).json({
    error: "Service d'analyse IA temporairement indisponible. Réessayez dans un instant.",
  });
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Number(Math.min(max, Math.max(min, num)).toFixed(2));
}

function fmtPct(v: unknown): string {
  return typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(1)} %` : 'ND';
}

function fmtNum(v: unknown, suffix = ''): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'ND';
  if (Math.abs(v) >= 1e9) return `${(v / 1e9).toFixed(2)} Md${suffix}`;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)} M${suffix}`;
  return `${v.toFixed(2)}${suffix}`;
}

interface YahooFundamentalsContext {
  summaryText: string;
  source: SourceLink | null;
}

async function fetchYahooFundamentals(
  yf: InstanceType<typeof YahooFinance>,
  ticker: string
): Promise<YahooFundamentalsContext> {
  const sym = ticker.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(sym)) {
    return {
      summaryText: 'Aucune donnée financière temps réel récupérée (ticker non valide).',
      source: null,
    };
  }

  try {
    const data = (await yf.quoteSummary(
      sym,
      { modules: ['financialData', 'defaultKeyStatistics', 'summaryDetail', 'assetProfile'] },
      { validateResult: false }
    )) as {
      financialData?: Record<string, unknown>;
      defaultKeyStatistics?: Record<string, unknown>;
      summaryDetail?: Record<string, unknown>;
      assetProfile?: { longBusinessSummary?: string; country?: string; industry?: string };
    } | null;

    if (!data) {
      return { summaryText: 'Aucune donnée Yahoo Finance disponible.', source: null };
    }

    const fd = data.financialData || {};
    const ks = data.defaultKeyStatistics || {};
    const sd = data.summaryDetail || {};
    const ap = data.assetProfile || {};

    const totalDebt = typeof fd.totalDebt === 'number' ? fd.totalDebt : null;
    const totalCash = typeof fd.totalCash === 'number' ? fd.totalCash : null;
    const fcf = typeof fd.freeCashflow === 'number' ? fd.freeCashflow : null;
    const ocf = typeof fd.operatingCashflow === 'number' ? fd.operatingCashflow : null;
    const revenue = typeof fd.totalRevenue === 'number' ? fd.totalRevenue : null;
    const profitMargin = typeof fd.profitMargins === 'number' ? fd.profitMargins : null;

    const netDebt = totalDebt !== null && totalCash !== null ? totalDebt - totalCash : null;
    const netDebtToFcf =
      netDebt !== null && fcf !== null && fcf > 0 ? `${(netDebt / fcf).toFixed(2)}x` : 'ND';
    const fcfMargin =
      fcf !== null && revenue !== null && revenue > 0
        ? `${((fcf / revenue) * 100).toFixed(1)} %`
        : 'ND';
    const approxNetIncome =
      revenue !== null && profitMargin !== null ? revenue * profitMargin : null;
    const fcfConversion =
      fcf !== null && approxNetIncome !== null && approxNetIncome > 0
        ? `${((fcf / approxNetIncome) * 100).toFixed(1)} %`
        : 'ND';

    const lines = [
      `Données financières en direct (Yahoo Finance, ticker ${sym}) :`,
      `- Cours actuel : ${fmtNum(fd.currentPrice)} ${typeof fd.financialCurrency === 'string' ? `(devise financière : ${fd.financialCurrency})` : ''}`,
      `- Capitalisation : ${fmtNum(sd.marketCap)} | Valeur d'entreprise : ${fmtNum(ks.enterpriseValue)}`,
      `- Chiffre d'affaires (12 mois glissants) : ${fmtNum(revenue)}`,
      `- Croissance du CA (YoY) : ${fmtPct(fd.revenueGrowth)}`,
      `- Croissance des bénéfices (YoY) : ${fmtPct(fd.earningsGrowth)}`,
      `- Marge brute : ${fmtPct(fd.grossMargins)} | Marge opérationnelle : ${fmtPct(fd.operatingMargins)} | Marge nette : ${fmtPct(fd.profitMargins)}`,
      `- Flux opérationnel (CFO) : ${fmtNum(ocf)} | Free cash-flow (FCF) : ${fmtNum(fcf)}`,
      `- Marge FCF calculée : ${fcfMargin} | Conversion FCF / RN estimée : ${fcfConversion}`,
      `- ROE : ${fmtPct(fd.returnOnEquity)} | ROA : ${fmtPct(fd.returnOnAssets)}`,
      `- Trésorerie : ${fmtNum(totalCash)} | Dette totale : ${fmtNum(totalDebt)} | Dette nette : ${fmtNum(netDebt)}`,
      `- Dette nette / FCF : ${netDebtToFcf}`,
      `- PER trailing : ${fmtNum(sd.trailingPE, 'x')} | PER forward : ${fmtNum(sd.forwardPE, 'x')}`,
      `- Price / Book : ${fmtNum(ks.priceToBook, 'x')} | EV / EBITDA : ${fmtNum(ks.enterpriseToEbitda, 'x')} | EV / CA : ${fmtNum(ks.enterpriseToRevenue, 'x')}`,
      `- Actions en circulation : ${fmtNum(ks.sharesOutstanding)} | Flottant : ${fmtNum(ks.floatShares)}`,
      `- Rendement dividende : ${fmtPct(sd.dividendYield)} | Ratio payout : ${fmtPct(sd.payoutRatio)}`,
      `- Pays / industrie : ${ap.country || 'ND'} / ${ap.industry || 'ND'}`,
    ];
    if (ap.longBusinessSummary) {
      lines.push(`- Activité : ${String(ap.longBusinessSummary).slice(0, 750)}`);
    }

    return {
      summaryText: lines.join('\n'),
      source: {
        url: `https://finance.yahoo.com/quote/${encodeURIComponent(sym)}`,
        title: `Yahoo Finance (${sym})`,
      },
    };
  } catch (err) {
    console.error('[fetchYahooFundamentals]', err instanceof Error ? err.message : err);
    return {
      summaryText: 'Données financières temps réel indisponibles pour ce ticker.',
      source: null,
    };
  }
}

async function runStructuredInteraction(options: {
  ai: GoogleGenAI;
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'low' | 'medium';
}): Promise<{ outputText?: string; webSources: SourceLink[]; webGrounded: boolean }> {
  const canTryWeb = Date.now() > searchQuotaBlockedUntil;

  if (canTryWeb) {
    try {
      const interaction = await options.ai.interactions.create({
        model: AI_MODEL,
        system_instruction: options.systemInstruction,
        input: options.prompt,
        tools: [{ type: 'google_search' }],
        ...(options.thinkingLevel ? { generation_config: { thinking_level: options.thinkingLevel } } : {}),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: options.schema,
        },
      });
      return {
        outputText: interaction.output_text,
        webSources: extractSources(interaction),
        webGrounded: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        searchQuotaBlockedUntil = Date.now() + 5 * 60 * 1000;
        console.warn('[ai] Quota google_search atteint — bascule sur données Yahoo Finance live.');
      } else {
        throw err;
      }
    }
  }

  const fallbackInteraction = await options.ai.interactions.create({
    model: AI_MODEL,
    system_instruction: options.systemInstruction,
    input: options.prompt,
    ...(options.thinkingLevel ? { generation_config: { thinking_level: options.thinkingLevel } } : {}),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: options.schema,
    },
  });

  return {
    outputText: fallbackInteraction.output_text,
    webSources: [],
    webGrounded: false,
  };
}

async function runMarkdownInteraction(options: {
  ai: GoogleGenAI;
  systemInstruction: string;
  prompt: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
}): Promise<{ outputText: string; webSources: SourceLink[]; webGrounded: boolean }> {
  const canTryWeb = Date.now() > searchQuotaBlockedUntil;
  const genConfig: Record<string, unknown> = {};
  if (options.thinkingLevel) genConfig.thinking_level = options.thinkingLevel;
  if (options.maxOutputTokens) genConfig.max_output_tokens = options.maxOutputTokens;

  if (canTryWeb) {
    try {
      const interaction = await options.ai.interactions.create({
        model: AI_MODEL,
        system_instruction: options.systemInstruction,
        input: options.prompt,
        tools: [{ type: 'google_search' }],
        ...(Object.keys(genConfig).length > 0 ? { generation_config: genConfig } : {}),
        store: false,
      });
      return {
        outputText: (interaction.output_text || '').trim(),
        webSources: extractSources(interaction),
        webGrounded: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        searchQuotaBlockedUntil = Date.now() + 5 * 60 * 1000;
        console.warn('[ai] Quota google_search atteint — bascule markdown sans recherche web.');
      } else {
        throw err;
      }
    }
  }

  const fallback = await options.ai.interactions.create({
    model: AI_MODEL,
    system_instruction: options.systemInstruction,
    input: options.prompt,
    ...(Object.keys(genConfig).length > 0 ? { generation_config: genConfig } : {}),
    store: false,
  });

  return {
    outputText: (fallback.output_text || '').trim(),
    webSources: [],
    webGrounded: false,
  };
}

function normalizeValParams(raw?: Array<{ id?: string; value?: number; justification?: string }>) {
  return (['growth', 'margin', 'discount', 'multiple'] as const).map((id) => {
    const found = (raw || []).find((p) => p.id === id);
    const bounds: Record<typeof id, [number, number, number]> = {
      growth: [-15, 50, 10],
      margin: [0, 85, 20],
      discount: [5.5, 18, 9.5],
      multiple: [0.5, 50, 15],
    };
    const [min, max, fallback] = bounds[id];
    return {
      id,
      value: clampNumber(found?.value, min, max, fallback),
      justification: cleanString(found?.justification, 400),
    };
  });
}

async function extractSummaryFieldsFromMarkdown(options: {
  ai: GoogleGenAI;
  markdown: string;
  family: AssetFamily;
  includeKillSwitches: boolean;
}) {
  const valMethodKeys = Object.keys(VAL_METHODS).join(', ');
  const prompt = `À partir du rapport d'analyse suivant, extrais strictement les champs JSON demandés (sans inventer de chiffres absents du texte) :

${options.markdown.slice(0, 28000)}

Champs attendus :
- "moat" : résumé de l'avantage concurrentiel en 3 phrases concises (max 600 caractères).
- "bearCase" : scénario baissier principal et pérennité à 10 ans (max 600 caractères).
- "bearType" : "cyclique" ou "structurel".
- "upsell" : levier optionnel non pricé (1 phrase, max 250 caractères).
- "valMethod" : méthode la plus adaptée parmi [${valMethodKeys}].
- "valParams" : exactement 4 entrées ("growth" %, "margin" %, "discount" %, "multiple" x) avec une justification courte.
${
  options.includeKillSwitches
    ? '- "killSwitches" : 3 à 5 kill switches mesurables (name, threshold, value, status "vert"|"orange"|"rouge").'
    : ''
}`;

  const properties: Record<string, unknown> = {
    moat: { type: 'string' },
    bearCase: { type: 'string' },
    bearType: { type: 'string', enum: ['cyclique', 'structurel'] },
    upsell: { type: 'string' },
    valMethod: { type: 'string', enum: Object.keys(VAL_METHODS) },
    valParams: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', enum: ['growth', 'margin', 'discount', 'multiple'] },
          value: { type: 'number' },
          justification: { type: 'string' },
        },
        required: ['id', 'value', 'justification'],
      },
    },
  };
  const required = ['moat', 'bearCase', 'bearType', 'upsell', 'valMethod', 'valParams'];

  if (options.includeKillSwitches) {
    properties.killSwitches = {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          threshold: { type: 'string' },
          value: { type: 'string' },
          status: { type: 'string', enum: ['vert', 'orange', 'rouge'] },
        },
        required: ['name', 'threshold', 'value', 'status'],
      },
    };
    required.push('killSwitches');
  }

  const extraction = await options.ai.interactions.create({
    model: AI_MODEL,
    system_instruction:
      'Tu extrais des données structurées depuis un mémo financier français. Réponds strictement au format JSON demandé.',
    input: prompt,
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: { type: 'object', properties, required },
    },
  });

  const parsed = parseJsonResponse<{
    moat?: string;
    bearCase?: string;
    bearType?: string;
    upsell?: string;
    valMethod?: string;
    valParams?: Array<{ id?: string; value?: number; justification?: string }>;
    killSwitches?: Array<{ name?: string; threshold?: string; value?: string; status?: string }>;
  }>(extraction.output_text);

  return {
    moat: cleanString(parsed.moat, 2500),
    bearCase: cleanString(parsed.bearCase, 2500),
    bearType: safeBearType(parsed.bearType),
    upsell: cleanString(parsed.upsell, 900),
    valMethod: safeValMethod(parsed.valMethod, options.family),
    valParams: normalizeValParams(parsed.valParams),
    killSwitches: (parsed.killSwitches || [])
      .slice(0, 5)
      .filter((k) => typeof k?.name === 'string' && k.name.trim())
      .map((k) => ({
        name: cleanString(k.name, 100),
        threshold: cleanString(k.threshold, 80, 'à définir'),
        value: cleanString(k.value, 80, '—'),
        status: safeKillSwitchStatus(k.status),
      })),
  };
}

export function registerAiRoutes(app: Express, yf: InstanceType<typeof YahooFinance>) {
  // 1. Screening rapide (exactement 4 points, ≤ 250 mots)
  app.post('/api/ai/screening', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({
        error: "Trop d'analyses lancées en peu de temps. Patientez quelques minutes.",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "L'analyse automatique nécessite une clé API Gemini configurée dans Settings > Secrets.",
      });
      return;
    }

    const ticker = cleanString(req.body?.ticker, 24).toUpperCase();
    const name = cleanString(req.body?.name, 120) || ticker;
    const family = safeFamily(req.body?.family);
    const sector = safeSector(req.body?.sector);
    const currency = cleanString(req.body?.currency, 5, 'EUR').toUpperCase();
    const price = clampNumber(req.body?.price, 0, 1_000_000, 0);

    if (!ticker && !name) {
      res.status(400).json({ error: 'Indiquez au moins un nom ou un ticker d’entreprise.' });
      return;
    }

    const yfContext = ticker
      ? await fetchYahooFundamentals(yf, ticker)
      : { summaryText: 'Pas de ticker fourni.', source: null };

    const criteriaList = SCREEN_CRITERIA_BY_FAMILY[family];
    const criteriaLines = criteriaList.map((c) => `- id="${c.id}" : ${c.label}`).join('\n');
    const basePrompt = buildScreeningPrompt({ ticker, name, family, sector, price, currency });

    const prompt = `${basePrompt}

${yfContext.summaryText}

Évalue aussi exactement ces identifiants de critères pour le tableau structuré :
${criteriaLines}

Règles JSON :
- "notes" : le mémo de screening complet en 4 points (≤ 250 mots, avec balises [VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT] et verdict tranché).
- "bearType" : "cyclique" ou "structurel".
- "verdict" : "oui" si le dossier mérite un deep dive (45 min), sinon "non".
- "criteria" : un statut ("oui", "limite", "non", "ND") et une valeur chiffrée concise (ou "ND") pour chaque id ci-dessus.`;

    try {
      const { outputText, webSources, webGrounded } = await runStructuredInteraction({
        ai,
        systemInstruction:
          "Tu es un analyste actions buy-side discipliné et sceptique. Zéro chiffre inventé. Réponds strictement en français naturel au format JSON demandé.",
        prompt,
        thinkingLevel: 'low',
        schema: {
          type: 'object',
          properties: {
            bearType: { type: 'string', enum: ['cyclique', 'structurel'] },
            verdict: { type: 'string', enum: ['oui', 'non'] },
            notes: { type: 'string' },
            criteria: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  value: { type: 'string' },
                  status: { type: 'string', enum: ['oui', 'limite', 'non', 'ND'] },
                },
                required: ['id', 'value', 'status'],
              },
            },
          },
          required: ['bearType', 'verdict', 'notes', 'criteria'],
        },
      });

      const parsed = parseJsonResponse<{
        bearType?: string;
        verdict?: string;
        notes?: string;
        criteria?: Array<{ id?: string; value?: string; status?: string }>;
      }>(outputText);

      const byId = new Map<string, { value: string; status: ScreeningCriterionStatus }>();
      for (const item of parsed.criteria || []) {
        if (!item?.id) continue;
        byId.set(String(item.id), {
          value: cleanString(item.value, 60, 'ND'),
          status: safeCriterionStatus(item.status),
        });
      }

      const normalizedCriteria = criteriaList.map((c) => ({
        id: c.id,
        label: c.label,
        value: byId.get(c.id)?.value || 'ND',
        status: byId.get(c.id)?.status || ('ND' as ScreeningCriterionStatus),
      }));

      const sources: SourceLink[] = [];
      if (yfContext.source) sources.push(yfContext.source);
      for (const s of webSources) sources.push(s);

      res.json({
        bearType: safeBearType(parsed.bearType),
        verdict: parsed.verdict === 'oui' ? 'oui' : 'non',
        notes: cleanString(parsed.notes, 2000),
        criteria: normalizedCriteria,
        sources,
        webGrounded,
      });
    } catch (err) {
      handleAiError(res, err, 'api/ai/screening');
    }
  });

  // 2. Thèse d'investissement ultra-synthétique (≤ 250 mots) structurée pour la fiche 1-page
  app.post('/api/ai/these', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({
        error: "Trop d'analyses lancées en peu de temps. Patientez quelques minutes.",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "L'analyse automatique nécessite une clé API Gemini configurée dans Settings > Secrets.",
      });
      return;
    }

    const ticker = cleanString(req.body?.ticker, 24).toUpperCase();
    const name = cleanString(req.body?.name, 120) || ticker;
    const family = safeFamily(req.body?.family);
    const sector = safeSector(req.body?.sector);
    const currency = cleanString(req.body?.currency, 5, 'EUR').toUpperCase();
    const price = clampNumber(req.body?.price, 0, 1_000_000, 0);
    const documents = safeDocumentsFromBody(req.body?.documents);

    if (!ticker && !name) {
      res.status(400).json({ error: 'Entreprise manquante pour la thèse.' });
      return;
    }

    const yfContext = ticker
      ? await fetchYahooFundamentals(yf, ticker)
      : { summaryText: 'Pas de ticker fourni.', source: null };

    const prompt = `${buildThesisPrompt({ ticker, name, family, sector, price, currency, documents })}

${yfContext.summaryText}

Recherche également si disponible les publications investisseurs et derniers résultats trimestriels (earnings).
Retourne strictement le JSON demandé. IMPORTANT : le champ "thesisSummary" doit être ultra-synthétique (**250 mots maximum**) !`;

    try {
      const { outputText, webSources, webGrounded } = await runStructuredInteraction({
        ai,
        systemInstruction:
          "Tu es un analyste actions senior buy-side. Tu produis une fiche thèse de comité d'investissement synthétique (250 mots max), tranchée, factuelle et auditable en français. Zéro chiffre inventé.",
        prompt,
        thinkingLevel: 'medium',
        schema: {
          type: 'object',
          properties: {
            decision: {
              type: 'string',
              enum: ['Conviction forte', 'À approfondir', 'Watchlist', 'Rejet'],
            },
            thesisSummary: { type: 'string' },
            whatWeOwn: { type: 'string' },
            variantPerception: { type: 'string' },
            catalyst: { type: 'string' },
            moat: { type: 'string' },
            bearCase: { type: 'string' },
            bearType: { type: 'string', enum: ['cyclique', 'structurel'] },
            upsell: { type: 'string' },
            quantiScore: { type: 'number' },
            qualiScore: { type: 'number' },
            valMethod: { type: 'string', enum: Object.keys(VAL_METHODS) },
            valParams: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', enum: ['growth', 'margin', 'discount', 'multiple'] },
                  value: { type: 'number' },
                  justification: { type: 'string' },
                },
                required: ['id', 'value', 'justification'],
              },
            },
            killSwitches: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  threshold: { type: 'string' },
                  value: { type: 'string' },
                  status: { type: 'string', enum: ['vert', 'orange', 'rouge'] },
                },
                required: ['name', 'threshold', 'value', 'status'],
              },
            },
          },
          required: [
            'decision',
            'thesisSummary',
            'whatWeOwn',
            'variantPerception',
            'catalyst',
            'moat',
            'bearCase',
            'bearType',
            'upsell',
            'quantiScore',
            'qualiScore',
            'valMethod',
            'valParams',
          ],
        },
      });

      const parsed = parseJsonResponse<{
        decision?: 'Conviction forte' | 'À approfondir' | 'Watchlist' | 'Rejet';
        thesisSummary?: string;
        whatWeOwn?: string;
        variantPerception?: string;
        catalyst?: string;
        moat?: string;
        bearCase?: string;
        bearType?: string;
        upsell?: string;
        quantiScore?: number;
        qualiScore?: number;
        valMethod?: string;
        valParams?: Array<{ id?: string; value?: number; justification?: string }>;
        killSwitches?: Array<{ name?: string; threshold?: string; value?: string; status?: string }>;
      }>(outputText);

      const safeDecision =
        parsed.decision === 'Conviction forte' ||
        parsed.decision === 'À approfondir' ||
        parsed.decision === 'Watchlist' ||
        parsed.decision === 'Rejet'
          ? parsed.decision
          : 'À approfondir';

      const quantiScore = clampNumber(parsed.quantiScore, 0, 10, 6.5);
      const qualiScore = clampNumber(parsed.qualiScore, 0, 10, 7);
      const globalScore = Number(((quantiScore + qualiScore) / 2).toFixed(1));
      const summary = cleanString(parsed.thesisSummary, 2200);
      const whatWeOwn = cleanString(parsed.whatWeOwn, 600);
      const variantPerception = cleanString(parsed.variantPerception, 600);
      const catalyst = cleanString(parsed.catalyst, 400);
      const moat = cleanString(parsed.moat, 2000);
      const bearCase = cleanString(parsed.bearCase, 2000);
      const upsell = cleanString(parsed.upsell, 800);
      const generatedAt = new Date().toISOString().slice(0, 10);

      const thesisMd = [
        `# Verdict : ${safeDecision} (${globalScore}/10)`,
        summary,
        '',
        `## Ce qu'on achète\n${whatWeOwn}`,
        '',
        `## Variant perception\n${variantPerception}`,
        '',
        `## Catalyseur\n${catalyst}`,
        '',
        `## Moat\n${moat}`,
        '',
        `## Bear case (${safeBearType(parsed.bearType)})\n${bearCase}`,
      ]
        .filter(Boolean)
        .join('\n');

      const sources: SourceLink[] = [];
      if (yfContext.source) sources.push(yfContext.source);
      for (const s of webSources) sources.push(s);

      res.json({
        thesisMd: cleanString(thesisMd, 100000),
        thesisData: {
          summary,
          whatWeOwn,
          variantPerception,
          catalyst,
          decision: safeDecision,
          quantiScore,
          qualiScore,
          globalScore,
          generatedAt,
        },
        moat,
        bearCase,
        bearType: safeBearType(parsed.bearType),
        upsell,
        valMethod: safeValMethod(parsed.valMethod, family),
        valParams: normalizeValParams(parsed.valParams),
        killSwitches: (parsed.killSwitches || [])
          .slice(0, 4)
          .filter((k) => typeof k?.name === 'string' && k.name.trim())
          .map((k) => ({
            name: cleanString(k.name, 100),
            threshold: cleanString(k.threshold, 80, 'à définir'),
            value: cleanString(k.value, 80, '—'),
            status: safeKillSwitchStatus(k.status),
          })),
        sources,
        webGrounded,
      });
    } catch (err) {
      handleAiError(res, err, 'api/ai/these');
    }
  });

  // 3. Deep dive buy-side & forensic complet en 2 passes (markdown long + extraction de données graphiques interactives)
  app.post('/api/ai/deep-dive', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({
        error: "Trop d'analyses lancées en peu de temps. Patientez quelques minutes.",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "L'analyse automatique nécessite une clé API Gemini configurée dans Settings > Secrets.",
      });
      return;
    }

    const ticker = cleanString(req.body?.ticker, 24).toUpperCase();
    const name = cleanString(req.body?.name, 120) || ticker;
    const family = safeFamily(req.body?.family);
    const sector = safeSector(req.body?.sector);
    const currency = cleanString(req.body?.currency, 5, 'EUR').toUpperCase();
    const price = clampNumber(req.body?.price, 0, 1_000_000, 0);
    const documents = safeDocumentsFromBody(req.body?.documents);

    if (!ticker && !name) {
      res.status(400).json({ error: 'Entreprise manquante pour le deep dive.' });
      return;
    }

    const yfContext = ticker
      ? await fetchYahooFundamentals(yf, ticker)
      : { summaryText: 'Pas de ticker fourni.', source: null };

    const prompt = `${buildDeepDivePrompt({ ticker, name, family, sector, price, currency, documents })}

${yfContext.summaryText}

Consigne de format : réponds directement en markdown pur (ne place pas la réponse dans du JSON ni dans un bloc \`\`\`markdown). Exploite les publications investisseurs, rapports annuels et derniers earnings trimestriels pour livrer un mémo institutionnel complet, dense et auditable.`;

    try {
      const { outputText: reportMd, webSources, webGrounded } = await runMarkdownInteraction({
        ai,
        systemInstruction:
          "Tu es un analyste actions senior buy-side spécialisé en equity research et forensic accounting. Tu rédiges des mémos exhaustifs, contradictoires, chiffrés et auditables en français. Zéro chiffre inventé : balise systématiquement [VÉRIFIÉ], [ESTIMÉ] ou [MANQUANT].",
        prompt,
        thinkingLevel: 'medium',
        maxOutputTokens: 24000,
      });

      if (!reportMd) {
        throw new Error('Le rapport deep dive généré est vide.');
      }

      const extracted = await extractSummaryFieldsFromMarkdown({
        ai,
        markdown: reportMd,
        family,
        includeKillSwitches: true,
      });

      // Passe légère complémentaire pour alimenter les graphiques & tableaux interactifs du Deep Dive
      let deepDiveData: Record<string, unknown> | null = null;
      try {
        const visualPrompt = `À partir de ce mémo deep dive, extrais strictement les données visuelles structurées en JSON (en milliards pour earningsBridge si disponible, sinon unité homogène ; scores sur 10) :

${reportMd.slice(0, 26000)}

Champs attendus :
- "forensicVerdict" : "Propre" | "À surveiller" | "Drapeau rouge"
- "forensicSummary" : 1–2 phrases de synthèse comptable
- "decision" : "Conviction forte" | "À approfondir" | "Watchlist" | "Rejet"
- "bearProb", "baseProb", "bullProb" : probabilités entières sommant à 100 (ex: 25, 50, 25)
- "earningsBridge" : jusqu'à 4 étapes (ex: Résultat net, EBITDA, Cash-flow op., Owner Earnings/FCF) avec valeur numérique et note courte
- "radarScores" : exactement 5 axes (Moat, Comptabilité, Gouvernance, Bilan, Valorisation) notés de 0 à 10
- "promises" : jusqu'à 5 objectifs management [objective, horizon, actual, status]
- "risks" : 3 à 6 risques en 3 couches [layer, title, probability, impact, reversible, detail]
- "peers" : 2 à 4 pairs directs [name, ticker, growth, margin, roicOrRoe, multiple]
- "callQuestions" : exactement 3 questions critiques pour le prochain earnings call
- "summaryCard" : { keyStrength, keyRisk, deceptiveMetricNote, targetWeightPct }
- "segmentsData" : jusqu'à 5 divisions [{ name, revenuePct, marginPct, trend }] (poids CA en %)
- "capitalAllocation" : { dividendsPct, buybacksPct, capexPct, maPct, debtRepayPct, note } (répartition sur 5 ans en % si mentionné)
- "stressTests" : 2 à 3 stress-tests concrets [{ scenario, impactMargins, impactCash, impactDebt, severity }]
- "imageQueries" : 3 requêtes courtes en anglais pour illustrer l'entreprise, ses produits phares et ses sites
- "missingData" : jusqu'à 6 données signalées [MANQUANT].`;

        const visRes = await ai.interactions.create({
          model: AI_MODEL,
          system_instruction:
            'Tu extrais des séries structurées depuis un mémo equity research français. Réponds strictement en JSON.',
          input: visualPrompt,
          generation_config: { thinking_level: 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                forensicVerdict: { type: 'string', enum: ['Propre', 'À surveiller', 'Drapeau rouge'] },
                forensicSummary: { type: 'string' },
                decision: {
                  type: 'string',
                  enum: ['Conviction forte', 'À approfondir', 'Watchlist', 'Rejet'],
                },
                bearProb: { type: 'number' },
                baseProb: { type: 'number' },
                bullProb: { type: 'number' },
                earningsBridge: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      value: { type: 'number' },
                      note: { type: 'string' },
                    },
                    required: ['label', 'value'],
                  },
                },
                radarScores: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      axis: { type: 'string' },
                      score: { type: 'number' },
                    },
                    required: ['axis', 'score'],
                  },
                },
                promises: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      objective: { type: 'string' },
                      horizon: { type: 'string' },
                      actual: { type: 'string' },
                      status: { type: 'string', enum: ['Tenu', 'Partiel', 'Manqué', 'En cours'] },
                    },
                    required: ['objective', 'horizon', 'actual', 'status'],
                  },
                },
                risks: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      layer: { type: 'string', enum: ['Opérationnel', 'Financier', 'Externe'] },
                      title: { type: 'string' },
                      probability: { type: 'string', enum: ['Faible', 'Moyenne', 'Élevée'] },
                      impact: { type: 'string', enum: ['Faible', 'Moyen', 'Élevé'] },
                      reversible: { type: 'boolean' },
                      detail: { type: 'string' },
                    },
                    required: ['layer', 'title', 'probability', 'impact', 'reversible', 'detail'],
                  },
                },
                peers: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      ticker: { type: 'string' },
                      growth: { type: 'string' },
                      margin: { type: 'string' },
                      roicOrRoe: { type: 'string' },
                      multiple: { type: 'string' },
                    },
                    required: ['name', 'ticker', 'growth', 'margin', 'roicOrRoe', 'multiple'],
                  },
                },
                callQuestions: {
                  type: 'array',
                  items: { type: 'string' },
                },
                summaryCard: {
                  type: 'object',
                  properties: {
                    keyStrength: { type: 'string' },
                    keyRisk: { type: 'string' },
                    deceptiveMetricNote: { type: 'string' },
                    targetWeightPct: { type: 'number' },
                  },
                },
                segmentsData: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      revenuePct: { type: 'number' },
                      marginPct: { type: 'number' },
                      trend: { type: 'string' },
                    },
                    required: ['name', 'revenuePct'],
                  },
                },
                capitalAllocation: {
                  type: 'object',
                  properties: {
                    dividendsPct: { type: 'number' },
                    buybacksPct: { type: 'number' },
                    capexPct: { type: 'number' },
                    maPct: { type: 'number' },
                    debtRepayPct: { type: 'number' },
                    note: { type: 'string' },
                  },
                },
                stressTests: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      scenario: { type: 'string' },
                      impactMargins: { type: 'string' },
                      impactCash: { type: 'string' },
                      impactDebt: { type: 'string' },
                      severity: { type: 'string', enum: ['Faible', 'Modéré', 'Élevé'] },
                    },
                    required: ['scenario', 'impactMargins', 'impactCash', 'impactDebt', 'severity'],
                  },
                },
                imageQueries: {
                  type: 'array',
                  items: { type: 'string' },
                },
                missingData: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: [
                'forensicVerdict',
                'forensicSummary',
                'decision',
                'bearProb',
                'baseProb',
                'bullProb',
                'radarScores',
                'callQuestions',
              ],
            },
          },
        });

        const vis = parseJsonResponse<{
          forensicVerdict?: 'Propre' | 'À surveiller' | 'Drapeau rouge';
          forensicSummary?: string;
          decision?: 'Conviction forte' | 'À approfondir' | 'Watchlist' | 'Rejet';
          bearProb?: number;
          baseProb?: number;
          bullProb?: number;
          earningsBridge?: Array<{ label: string; value: number; note?: string }>;
          radarScores?: Array<{ axis: string; score: number }>;
          promises?: Array<{
            objective: string;
            horizon: string;
            actual: string;
            status: 'Tenu' | 'Partiel' | 'Manqué' | 'En cours';
          }>;
          risks?: Array<{
            layer: 'Opérationnel' | 'Financier' | 'Externe';
            title: string;
            probability: 'Faible' | 'Moyenne' | 'Élevée';
            impact: 'Faible' | 'Moyen' | 'Élevé';
            reversible: boolean;
            detail: string;
          }>;
          peers?: Array<{
            name: string;
            ticker: string;
            growth: string;
            margin: string;
            roicOrRoe: string;
            multiple: string;
          }>;
          callQuestions?: string[];
          summaryCard?: {
            keyStrength?: string;
            keyRisk?: string;
            deceptiveMetricNote?: string;
            targetWeightPct?: number;
          };
          segmentsData?: Array<{
            name?: string;
            revenuePct?: number;
            marginPct?: number;
            trend?: string;
          }>;
          capitalAllocation?: {
            dividendsPct?: number;
            buybacksPct?: number;
            capexPct?: number;
            maPct?: number;
            debtRepayPct?: number;
            note?: string;
          };
          stressTests?: Array<{
            scenario?: string;
            impactMargins?: string;
            impactCash?: string;
            impactDebt?: string;
            severity?: 'Faible' | 'Modéré' | 'Élevé';
          }>;
          imageQueries?: string[];
          missingData?: string[];
        }>(visRes.output_text);

        deepDiveData = {
          forensicVerdict:
            vis.forensicVerdict === 'Propre' ||
            vis.forensicVerdict === 'À surveiller' ||
            vis.forensicVerdict === 'Drapeau rouge'
              ? vis.forensicVerdict
              : 'À surveiller',
          forensicSummary: cleanString(vis.forensicSummary, 500),
          decision:
            vis.decision === 'Conviction forte' ||
            vis.decision === 'À approfondir' ||
            vis.decision === 'Watchlist' ||
            vis.decision === 'Rejet'
              ? vis.decision
              : 'À approfondir',
          bearProb: clampNumber(vis.bearProb, 5, 70, 25),
          baseProb: clampNumber(vis.baseProb, 15, 80, 50),
          bullProb: clampNumber(vis.bullProb, 5, 70, 25),
          historicalSeries: [],
          earningsBridge: (vis.earningsBridge || []).slice(0, 5).map((b) => ({
            label: cleanString(b.label, 40),
            value: Number.isFinite(Number(b.value)) ? Number(Number(b.value).toFixed(2)) : 0,
            ...(b.note ? { note: cleanString(b.note, 120) } : {}),
          })),
          radarScores: (vis.radarScores || []).slice(0, 6).map((r) => ({
            axis: cleanString(r.axis, 24),
            score: clampNumber(r.score, 0, 10, 6),
          })),
          promises: (vis.promises || []).slice(0, 6).map((p) => ({
            objective: cleanString(p.objective, 120),
            horizon: cleanString(p.horizon, 40),
            actual: cleanString(p.actual, 120),
            status:
              p.status === 'Tenu' ||
              p.status === 'Partiel' ||
              p.status === 'Manqué' ||
              p.status === 'En cours'
                ? p.status
                : 'En cours',
          })),
          risks: (vis.risks || []).slice(0, 8).map((r) => ({
            layer:
              r.layer === 'Opérationnel' || r.layer === 'Financier' || r.layer === 'Externe'
                ? r.layer
                : 'Opérationnel',
            title: cleanString(r.title, 80),
            probability:
              r.probability === 'Faible' || r.probability === 'Moyenne' || r.probability === 'Élevée'
                ? r.probability
                : 'Moyenne',
            impact:
              r.impact === 'Faible' || r.impact === 'Moyen' || r.impact === 'Élevé'
                ? r.impact
                : 'Moyen',
            reversible: Boolean(r.reversible),
            detail: cleanString(r.detail, 260),
          })),
          peers: (vis.peers || []).slice(0, 5).map((p) => ({
            name: cleanString(p.name, 60),
            ticker: cleanString(p.ticker, 16),
            growth: cleanString(p.growth, 24),
            margin: cleanString(p.margin, 24),
            roicOrRoe: cleanString(p.roicOrRoe, 24),
            multiple: cleanString(p.multiple, 24),
          })),
          callQuestions: (vis.callQuestions || [])
            .slice(0, 3)
            .map((q) => cleanString(q, 260))
            .filter(Boolean),
          ...(vis.summaryCard
            ? {
                summaryCard: {
                  keyStrength: cleanString(vis.summaryCard.keyStrength, 280),
                  keyRisk: cleanString(vis.summaryCard.keyRisk, 280),
                  deceptiveMetricNote: cleanString(vis.summaryCard.deceptiveMetricNote, 360),
                  ...(Number.isFinite(Number(vis.summaryCard.targetWeightPct))
                    ? { targetWeightPct: clampNumber(vis.summaryCard.targetWeightPct, 0, 30, 5) }
                    : {}),
                },
              }
            : {}),
          ...(Array.isArray(vis.segmentsData) && vis.segmentsData.length > 0
            ? {
                segmentsData: vis.segmentsData.slice(0, 6).map((seg) => ({
                  name: cleanString(seg.name, 60),
                  revenuePct: clampNumber(seg.revenuePct, 0, 100, 0),
                  ...(Number.isFinite(Number(seg.marginPct))
                    ? { marginPct: clampNumber(seg.marginPct, -100, 100, 0) }
                    : {}),
                  trend: cleanString(seg.trend, 40, 'Stable'),
                })),
              }
            : {}),
          ...(vis.capitalAllocation
            ? {
                capitalAllocation: {
                  ...(Number.isFinite(Number(vis.capitalAllocation.dividendsPct))
                    ? { dividendsPct: clampNumber(vis.capitalAllocation.dividendsPct, 0, 100, 0) }
                    : {}),
                  ...(Number.isFinite(Number(vis.capitalAllocation.buybacksPct))
                    ? { buybacksPct: clampNumber(vis.capitalAllocation.buybacksPct, 0, 100, 0) }
                    : {}),
                  ...(Number.isFinite(Number(vis.capitalAllocation.capexPct))
                    ? { capexPct: clampNumber(vis.capitalAllocation.capexPct, 0, 100, 0) }
                    : {}),
                  ...(Number.isFinite(Number(vis.capitalAllocation.maPct))
                    ? { maPct: clampNumber(vis.capitalAllocation.maPct, 0, 100, 0) }
                    : {}),
                  ...(Number.isFinite(Number(vis.capitalAllocation.debtRepayPct))
                    ? { debtRepayPct: clampNumber(vis.capitalAllocation.debtRepayPct, 0, 100, 0) }
                    : {}),
                  ...(vis.capitalAllocation.note
                    ? { note: cleanString(vis.capitalAllocation.note, 260) }
                    : {}),
                },
              }
            : {}),
          ...(Array.isArray(vis.stressTests) && vis.stressTests.length > 0
            ? {
                stressTests: vis.stressTests.slice(0, 4).map((st) => ({
                  scenario: cleanString(st.scenario, 100),
                  impactMargins: cleanString(st.impactMargins, 120),
                  impactCash: cleanString(st.impactCash, 120),
                  impactDebt: cleanString(st.impactDebt, 120),
                  severity:
                    st.severity === 'Faible' || st.severity === 'Modéré' || st.severity === 'Élevé'
                      ? st.severity
                      : 'Modéré',
                })),
              }
            : {}),
          ...(Array.isArray(vis.imageQueries) && vis.imageQueries.length > 0
            ? {
                imageQueries: vis.imageQueries
                  .slice(0, 3)
                  .map((q) => cleanString(q, 80))
                  .filter(Boolean),
              }
            : {}),
          ...(Array.isArray(vis.missingData) && vis.missingData.length > 0
            ? {
                missingData: vis.missingData
                  .slice(0, 6)
                  .map((m) => cleanString(m, 180))
                  .filter(Boolean),
              }
            : {}),
          updatedAt: new Date().toISOString().slice(0, 10),
        };
      } catch (visErr) {
        console.warn('[ai/deep-dive visuals]', visErr instanceof Error ? visErr.message : visErr);
      }

      const sources: SourceLink[] = [];
      if (yfContext.source) sources.push(yfContext.source);
      for (const s of webSources) sources.push(s);

      res.json({
        moat: extracted.moat,
        bearCase: extracted.bearCase,
        bearType: extracted.bearType,
        upsell: extracted.upsell,
        valMethod: extracted.valMethod,
        valParams: extracted.valParams,
        killSwitches: extracted.killSwitches,
        reportMd: cleanString(reportMd, 120000),
        deepDiveData,
        sources,
        webGrounded,
      });
    } catch (err) {
      handleAiError(res, err, 'api/ai/deep-dive');
    }
  });

  // 4. Suivi trimestriel exact en 5 blocs + bloc Google Sheets
  app.post('/api/ai/suivi', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({
        error: "Trop d'analyses lancées en peu de temps. Patientez quelques minutes.",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "L'analyse automatique nécessite une clé API Gemini configurée dans Settings > Secrets.",
      });
      return;
    }

    const ticker = cleanString(req.body?.ticker, 24).toUpperCase();
    const name = cleanString(req.body?.name, 120) || ticker;
    const family = safeFamily(req.body?.family);
    const quarterHint = cleanString(req.body?.quarter, 30);
    const documents = safeDocumentsFromBody(req.body?.documents);
    const kpiNames: string[] =
      Array.isArray(req.body?.kpiNames) && req.body.kpiNames.length > 0
        ? req.body.kpiNames
            .filter((k: unknown): k is string => typeof k === 'string' && k.trim().length > 0)
            .slice(0, 10)
            .map((k: string) => k.trim().slice(0, 80))
        : KPI_TEMPLATES_BY_FAMILY[family];

    const killSwitches: KillSwitch[] = Array.isArray(req.body?.killSwitches)
      ? req.body.killSwitches
          .filter(
            (k: unknown): k is { name: string; threshold?: string; value?: string; status?: string } =>
              Boolean(k && typeof k === 'object' && typeof (k as { name?: unknown }).name === 'string')
          )
          .slice(0, 15)
          .map(
            (
              k: { name: string; threshold?: string; value?: string; status?: string },
              idx: number
            ) => ({
            id: `ks-${idx}`,
            name: k.name.trim().slice(0, 100),
            threshold: typeof k.threshold === 'string' ? k.threshold.trim().slice(0, 80) : '',
            value: typeof k.value === 'string' ? k.value.trim().slice(0, 80) : '',
            status: safeKillSwitchStatus(k.status),
            log: [],
          }))
      : [];

    if (!ticker && !name) {
      res.status(400).json({ error: 'Entreprise manquante pour le suivi trimestriel.' });
      return;
    }

    const yfContext = ticker
      ? await fetchYahooFundamentals(yf, ticker)
      : { summaryText: 'Pas de ticker fourni.', source: null };

    const suiviGuidelines = buildSuiviPrompt(
      { ticker, name, family, killSwitches, documents },
      quarterHint
    );

    const prompt = `${suiviGuidelines}

${yfContext.summaryText}

KPI à renseigner dans "kpis" :
${kpiNames.map((k) => `- ${k}`).join('\n')}

Retourne un objet JSON strict avec :
- "quarter" : période correspondante (ex. "${quarterHint || 'Dernier trimestre'}").
- "targetPrice" : nombre positif estimant le prix cible actualisé dans la devise de cotation après ces résultats (mets 0 si les données sont insuffisantes pour estimer un prix cible crédible).
- "guidance" : "relevée", "maintenue" ou "abaissée".
- "impact" : "renforcée", "intacte", "fragilisée" ou "invalidée".
- "comment" : synthèse factuelle en 2 à 3 phrases.
- "kpis" : tableau { name, value } exact (ou "ND").
- "killSwitchUpdates" : tableau { name, value, suggestedStatus } pour chaque kill switch suivi.
- "sheetsBlock" : le bloc exact prêt pour Google Sheets (3 lignes max + valeurs séparées par |).
- "fullBlockMd" : l'analyse trimestrielle structurée en markdown contenant exactement les 5 blocs demandés.`;

    try {
      const { outputText, webSources, webGrounded } = await runStructuredInteraction({
        ai,
        systemInstruction:
          "Tu es un analyste financier chargé du suivi trimestriel de portefeuille. Extrais uniquement les chiffres disponibles et fiables ([VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT]). Réponds strictement au format JSON demandé.",
        prompt,
        thinkingLevel: 'low',
        schema: {
          type: 'object',
          properties: {
            quarter: { type: 'string' },
            targetPrice: { type: 'number' },
            guidance: { type: 'string', enum: ['relevée', 'maintenue', 'abaissée'] },
            impact: {
              type: 'string',
              enum: ['renforcée', 'intacte', 'fragilisée', 'invalidée'],
            },
            comment: { type: 'string' },
            sheetsBlock: { type: 'string' },
            fullBlockMd: { type: 'string' },
            kpis: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  value: { type: 'string' },
                },
                required: ['name', 'value'],
              },
            },
            killSwitchUpdates: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  value: { type: 'string' },
                  suggestedStatus: { type: 'string', enum: ['vert', 'orange', 'rouge'] },
                },
                required: ['name', 'value', 'suggestedStatus'],
              },
            },
          },
          required: [
            'quarter',
            'guidance',
            'impact',
            'comment',
            'sheetsBlock',
            'fullBlockMd',
            'kpis',
            'killSwitchUpdates',
          ],
        },
      });

      const parsed = parseJsonResponse<{
        quarter?: string;
        targetPrice?: number;
        guidance?: string;
        impact?: string;
        comment?: string;
        sheetsBlock?: string;
        fullBlockMd?: string;
        kpis?: Array<{ name?: string; value?: string }>;
        killSwitchUpdates?: Array<{ name?: string; value?: string; suggestedStatus?: string }>;
      }>(outputText);

      const kpiMap = new Map<string, string>();
      for (const item of parsed.kpis || []) {
        if (item?.name) kpiMap.set(item.name.trim().toLowerCase(), cleanString(item.value, 60, 'ND'));
      }

      const normalizedKpis = kpiNames.map((n) => ({
        name: n,
        value: kpiMap.get(n.toLowerCase()) || 'ND',
      }));

      const ksUpdates = (parsed.killSwitchUpdates || [])
        .filter((k) => typeof k?.name === 'string' && k.name.trim())
        .map((k) => ({
          name: cleanString(k.name, 100),
          value: cleanString(k.value, 80, 'ND'),
          suggestedStatus: safeKillSwitchStatus(k.suggestedStatus),
        }));

      const sources: SourceLink[] = [];
      if (yfContext.source) sources.push(yfContext.source);
      for (const s of webSources) sources.push(s);

      const safeTargetPrice =
        typeof parsed.targetPrice === 'number' &&
        Number.isFinite(parsed.targetPrice) &&
        parsed.targetPrice > 0 &&
        parsed.targetPrice < 10_000_000
          ? Number(parsed.targetPrice.toFixed(2))
          : undefined;

      res.json({
        quarter: cleanString(parsed.quarter, 30, quarterHint || 'Dernier trimestre'),
        ...(safeTargetPrice !== undefined ? { targetPrice: safeTargetPrice } : {}),
        guidance: safeGuidance(parsed.guidance),
        impact: safeImpact(parsed.impact),
        comment: cleanString(parsed.comment, 1800),
        sheetsBlock: cleanString(parsed.sheetsBlock, 2500),
        fullBlockMd: cleanString(parsed.fullBlockMd, 18000),
        kpis: normalizedKpis,
        killSwitchUpdates: ksUpdates,
        sources,
        webGrounded,
      });
    } catch (err) {
      handleAiError(res, err, 'api/ai/suivi');
    }
  });

  // 5. Bibliothèque avancée « Pour aller plus loin » (A à E)
  app.post('/api/ai/library', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({
        error: "Trop d'analyses lancées en peu de temps. Patientez quelques minutes.",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "L'analyse automatique nécessite une clé API Gemini configurée dans Settings > Secrets.",
      });
      return;
    }

    const builtinKey = safeLibraryKey(req.body?.promptKey);
    const customTemplate = cleanString(req.body?.customPromptTemplate, 12000);
    const customTitle = cleanString(req.body?.customPromptTitle, 120);
    const rawKey = cleanString(req.body?.promptKey, 64);

    if (!builtinKey && customTemplate.length < 10) {
      res.status(400).json({ error: 'Prompt invalide ou modèle trop court.' });
      return;
    }

    const ticker = cleanString(req.body?.ticker, 24).toUpperCase();
    const name = cleanString(req.body?.name, 120) || ticker;
    const family = safeFamily(req.body?.family);
    const sector = safeSector(req.body?.sector);
    const price = Number(req.body?.price) || 0;
    const currency = cleanString(req.body?.currency, 5).toUpperCase() || 'EUR';
    const customInput = cleanString(req.body?.customInput, 6000);
    const documents = safeDocumentsFromBody(req.body?.documents);

    const yfContext =
      builtinKey === 'A' || !ticker
        ? { summaryText: '', source: null }
        : await fetchYahooFundamentals(yf, ticker);

    const prompt = builtinKey
      ? `${buildLibraryPrompt(
          builtinKey,
          { ticker, name, family, sector, price, currency, documents },
          customInput
        )}${yfContext.summaryText ? `\n\n${yfContext.summaryText}` : ''}`
      : `${renderCustomLibraryPrompt(
          customTemplate,
          { ticker, name, family, sector, price, currency, documents },
          customInput
        )}${yfContext.summaryText ? `\n\nDonnées financières de référence :\n${yfContext.summaryText}` : ''}`;

    try {
      const { outputText, webSources, webGrounded } = await runMarkdownInteraction({
        ai,
        systemInstruction:
          builtinKey === 'A'
            ? "Tu es un stratège industriel senior. Respecte absolument la règle « zéro chiffre » : aucun nombre, pourcentage ou montant financier dans ta réponse."
            : "Tu es un analyste buy-side senior et sparring-partner rigoureux. Réponds en markdown français clair, structuré, neutre et auditable ([VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT]).",
        prompt,
        thinkingLevel: 'medium',
        maxOutputTokens: 10000,
      });

      const sources: SourceLink[] = [];
      if (yfContext.source) sources.push(yfContext.source);
      for (const s of webSources) sources.push(s);

      res.json({
        promptKey: builtinKey || rawKey || customTitle || 'custom',
        contentMd: cleanString(outputText, 30000),
        sources,
        webGrounded,
      });
    } catch (err) {
      handleAiError(res, err, 'api/ai/library');
    }
  });

  // 6. Résumé IA prédéfini d'un document actionnaire (SEC EDGAR, PDF ou texte collé)
  app.post('/api/ai/summarize-doc', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({
        error: "Trop d'analyses lancées en peu de temps. Patientez quelques minutes.",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "L'analyse automatique nécessite une clé API Gemini configurée dans Settings > Secrets.",
      });
      return;
    }

    const presetKey = cleanString(req.body?.preset, 40) as DocumentSummaryPresetKey;
    const presetMeta = DOCUMENT_SUMMARY_PRESETS.find((p) => p.key === presetKey);
    if (!presetMeta) {
      res.status(400).json({ error: 'Type de résumé prédéfini invalide.' });
      return;
    }

    const companyName = cleanString(req.body?.companyName, 120, 'Entreprise');
    const ticker = cleanString(req.body?.ticker, 24).toUpperCase();
    const family = safeFamily(req.body?.family);
    const documentTitle = cleanString(req.body?.documentTitle, 180, 'Document');
    const formType = cleanString(req.body?.formType, 30, 'Rapport');
    const filingDate = cleanString(req.body?.filingDate, 20, '');
    const documentText = cleanString(req.body?.documentText, 65000);

    if (documentText.length < 40) {
      res.status(400).json({
        error: 'Le texte du document est trop court ou vide pour produire un résumé fiable.',
      });
      return;
    }

    const prompt = `Entreprise : ${companyName} (${ticker}) — Famille : ${family}
Règle d'analyse : ${FAMILY_FORBIDDEN[family]}
Document analysé : ${documentTitle} (${formType}${filingDate ? `, date : ${filingDate}` : ''})

MISSION : ${presetMeta.instruction}

CONTENU DU DOCUMENT (extrait texte) :
"""
${documentText}
"""

Réponds directement en markdown français clair et structuré, sans inventer aucun chiffre absent du texte.`;

    try {
      const interaction = await ai.interactions.create({
        model: AI_MODEL,
        system_instruction:
          "Tu es un analyste financier forensic. Tu résumes exclusivement les faits contenus dans le document fourni. Si une information manque dans l'extrait, indique [MANQUANT].",
        input: prompt,
        generation_config: { thinking_level: 'low', max_output_tokens: 6000 },
        store: false,
      });

      res.json({
        preset: presetMeta.key,
        label: presetMeta.label,
        contentMd: cleanString(interaction.output_text, 16000),
      });
    } catch (err) {
      handleAiError(res, err, 'api/ai/summarize-doc');
    }
  });
}
