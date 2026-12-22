import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import YahooFinance from 'yahoo-finance2';
import { registerAiRoutes } from './server/aiRoutes';
import { registerEdgarRoutes } from './server/edgarRoutes';
import { registerResearchRoutes } from './server/researchRoutes';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Instance Yahoo Finance sans clé API (gère automatiquement les cookies et crumbs)
const yf = new YahooFinance({
  suppressNotices: ['yahooSurvey'],
});

// Cache mémoire léger avec TTL pour limiter les appels externes
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const searchCache = new Map<string, CacheEntry<StockSearchItem[]>>();
const quoteCache = new Map<string, CacheEntry<NormalizedQuote>>();
const fxCache = new Map<string, CacheEntry<number>>();
const sectorCache = new Map<string, CacheEntry<string>>();

const SEARCH_TTL_MS = 5 * 60 * 1000;
const QUOTE_TTL_MS = 90 * 1000;
const FX_TTL_MS = 10 * 60 * 1000;
const SECTOR_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_SIZE = 500;

const SYMBOL_REGEX = /^[A-Z0-9.\-^=]{1,24}$/;
const CURRENCY_REGEX = /^[A-Z]{3}$/;

// Taux de repli vers EUR en cas d'indisponibilité temporaire du flux FX
const FALLBACK_FX_TO_EUR: Record<string, number> = {
  EUR: 1,
  USD: 0.92,
  GBP: 1.18,
  CHF: 1.06,
  JPY: 0.0061,
  CAD: 0.67,
  SEK: 0.088,
  DKK: 0.134,
  NOK: 0.086,
  HKD: 0.118,
  AUD: 0.60,
  BRL: 0.16,
  PLN: 0.23,
};

interface StockSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
  sector?: string;
}

interface NormalizedQuote {
  symbol: string;
  name: string;
  price: number;
  currency: string;
  changePercent: number;
  exchange: string;
  updatedAt: string;
}

function setBoundedCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number) {
  if (map.size >= MAX_CACHE_SIZE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

// Normalise les sous-unités boursières (ex. GBp/GBX en pence vers GBP)
function normalizeCurrencyAndPrice(rawPrice: number, rawCurrency: string): { price: number; currency: string } {
  const curr = rawCurrency || 'USD';
  if (curr === 'GBp' || curr === 'GBX') {
    return { price: Number((rawPrice / 100).toFixed(4)), currency: 'GBP' };
  }
  if (curr === 'ZAc' || curr === 'ZAX') {
    return { price: Number((rawPrice / 100).toFixed(4)), currency: 'ZAR' };
  }
  if (curr === 'ILa' || curr === 'ILX') {
    return { price: Number((rawPrice / 100).toFixed(4)), currency: 'ILS' };
  }
  return { price: Number(rawPrice.toFixed(4)), currency: curr.toUpperCase().slice(0, 5) };
}

function mapYahooSectorToFrench(rawSector: string | undefined): string {
  if (!rawSector) return 'Technologie';
  const s = rawSector.toLowerCase();
  if (s.includes('tech') || s.includes('software') || s.includes('semiconductor')) return 'Technologie';
  if (s.includes('financ') || s.includes('bank') || s.includes('insurance')) return 'Finance';
  if (s.includes('energy') || s.includes('oil') || s.includes('gas')) return 'Énergie';
  if (s.includes('health') || s.includes('biotech') || s.includes('pharma')) return 'Santé';
  if (s.includes('industr') || s.includes('aerospace') || s.includes('transport')) return 'Industrie';
  if (s.includes('consumer') || s.includes('retail') || s.includes('food')) return 'Consommation';
  if (s.includes('real estate') || s.includes('reit')) return 'Immobilier';
  if (s.includes('utilit')) return 'Services aux collectivités';
  if (s.includes('communication') || s.includes('telecom') || s.includes('media')) return 'Télécoms';
  if (s.includes('material') || s.includes('mining') || s.includes('chemical')) return 'Matériaux';
  return 'Industrie';
}

function formatIsoNow(): string {
  return new Date().toISOString();
}

const app = express();
app.disable('x-powered-by');
const defaultJsonParser = express.json({ limit: '5mb' });
app.use((req, res, next) => {
  if (req.path === '/api/documents/extract') {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

// Protection simple par en-têtes
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Recherche d'actions par nom ou ticker
app.get('/api/stocks/search', async (req, res) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (rawQ.length < 1 || rawQ.length > 60) {
      res.status(400).json({ error: 'Requête de recherche invalide.' });
      return;
    }

    const cacheKey = rawQ.toLowerCase();
    const cached = getCached(searchCache, cacheKey);
    if (cached) {
      res.json({ results: cached, cached: true });
      return;
    }

    const response = await yf.search(rawQ, {
      quotesCount: 12,
      newsCount: 0,
      enableFuzzyQuery: true,
    });

    const allowedTypes = new Set(['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX']);
    const results: StockSearchItem[] = [];

    for (const item of response.quotes || []) {
      const q = item as {
        symbol?: string;
        shortname?: string;
        longname?: string;
        exchange?: string;
        exchDisp?: string;
        quoteType?: string;
        sector?: string;
        isYahooFinance?: boolean;
      };
      if (!q.symbol || !q.isYahooFinance) continue;
      if (q.quoteType && !allowedTypes.has(q.quoteType)) continue;
      const sym = String(q.symbol).toUpperCase();
      if (!SYMBOL_REGEX.test(sym)) continue;

      results.push({
        symbol: sym,
        name: String(q.longname || q.shortname || sym).slice(0, 120),
        exchange: String(q.exchDisp || q.exchange || '').slice(0, 40),
        type: q.quoteType === 'ETF' ? 'ETF' : q.quoteType === 'EQUITY' ? 'Action' : 'Titre',
        sector: q.sector ? mapYahooSectorToFrench(q.sector) : undefined,
      });

      if (results.length >= 10) break;
    }

    setBoundedCache(searchCache, cacheKey, results, SEARCH_TTL_MS);
    res.json({ results, cached: false });
  } catch (err) {
    console.error('[api/stocks/search]', err instanceof Error ? err.message : err);
    res.status(502).json({ error: 'Service de recherche boursière temporairement indisponible.' });
  }
});

// Récupération groupée des cours (batch)
app.get('/api/stocks/quotes', async (req, res) => {
  try {
    const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
    const uniqueSymbols = Array.from(
      new Set(
        rawSymbols
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => SYMBOL_REGEX.test(s))
      )
    ).slice(0, 50);

    if (uniqueSymbols.length === 0) {
      res.status(400).json({ error: 'Aucun ticker valide fourni.' });
      return;
    }

    const quotes: Record<string, NormalizedQuote> = {};
    const toFetch: string[] = [];

    for (const sym of uniqueSymbols) {
      const cached = getCached(quoteCache, sym);
      if (cached) {
        quotes[sym] = cached;
      } else {
        toFetch.push(sym);
      }
    }

    const missing: string[] = [];

    if (toFetch.length > 0) {
      const rawResults = await yf.quote(toFetch, {}, { validateResult: false });
      const list = Array.isArray(rawResults) ? rawResults : [rawResults];
      const nowIso = formatIsoNow();
      const foundSet = new Set<string>();

      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const q = item as {
          symbol?: string;
          regularMarketPrice?: number;
          currency?: string;
          regularMarketChangePercent?: number;
          shortName?: string;
          longName?: string;
          fullExchangeName?: string;
          exchange?: string;
        };
        if (!q.symbol || typeof q.regularMarketPrice !== 'number' || Number.isNaN(q.regularMarketPrice)) {
          continue;
        }
        const sym = String(q.symbol).toUpperCase();
        const normalized = normalizeCurrencyAndPrice(q.regularMarketPrice, q.currency || 'USD');
        const entry: NormalizedQuote = {
          symbol: sym,
          name: String(q.longName || q.shortName || sym).slice(0, 120),
          price: normalized.price,
          currency: normalized.currency,
          changePercent:
            typeof q.regularMarketChangePercent === 'number' && !Number.isNaN(q.regularMarketChangePercent)
              ? Number(q.regularMarketChangePercent.toFixed(2))
              : 0,
          exchange: String(q.fullExchangeName || q.exchange || '').slice(0, 40),
          updatedAt: nowIso,
        };
        quotes[sym] = entry;
        setBoundedCache(quoteCache, sym, entry, QUOTE_TTL_MS);
        foundSet.add(sym);
      }

      for (const sym of toFetch) {
        if (!foundSet.has(sym)) {
          missing.push(sym);
        }
      }
    }

    res.json({ quotes, missing, updatedAt: formatIsoNow() });
  } catch (err) {
    console.error('[api/stocks/quotes]', err instanceof Error ? err.message : err);
    res.status(502).json({ error: 'Impossible d’actualiser les cours pour le moment.' });
  }
});

// Profil enrichi (cours + devise + secteur français) pour pré-remplir un ajout
app.get('/api/stocks/profile', async (req, res) => {
  try {
    const sym = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : '';
    if (!SYMBOL_REGEX.test(sym)) {
      res.status(400).json({ error: 'Ticker invalide.' });
      return;
    }

    let quote = getCached(quoteCache, sym);
    if (!quote) {
      const rawQ = (await yf.quote(sym, {}, { validateResult: false })) as {
        symbol?: string;
        regularMarketPrice?: number;
        currency?: string;
        regularMarketChangePercent?: number;
        shortName?: string;
        longName?: string;
        fullExchangeName?: string;
        exchange?: string;
      } | null;

      if (!rawQ || typeof rawQ.regularMarketPrice !== 'number') {
        res.status(404).json({ error: 'Titre introuvable.' });
        return;
      }

      const normalized = normalizeCurrencyAndPrice(rawQ.regularMarketPrice, rawQ.currency || 'USD');
      quote = {
        symbol: sym,
        name: String(rawQ.longName || rawQ.shortName || sym).slice(0, 120),
        price: normalized.price,
        currency: normalized.currency,
        changePercent:
          typeof rawQ.regularMarketChangePercent === 'number'
            ? Number(rawQ.regularMarketChangePercent.toFixed(2))
            : 0,
        exchange: String(rawQ.fullExchangeName || rawQ.exchange || '').slice(0, 40),
        updatedAt: formatIsoNow(),
      };
      setBoundedCache(quoteCache, sym, quote, QUOTE_TTL_MS);
    }

    let sector = getCached(sectorCache, sym);
    if (!sector) {
      try {
        const summary = (await yf.quoteSummary(sym, { modules: ['assetProfile'] }, { validateResult: false })) as {
          assetProfile?: { sector?: string };
        } | null;
        sector = mapYahooSectorToFrench(summary?.assetProfile?.sector);
        setBoundedCache(sectorCache, sym, sector, SECTOR_TTL_MS);
      } catch {
        sector = 'Technologie';
      }
    }

    res.json({ quote, sector });
  } catch (err) {
    console.error('[api/stocks/profile]', err instanceof Error ? err.message : err);
    res.status(502).json({ error: 'Impossible de charger la fiche du titre.' });
  }
});

// Taux de change en direct vers EUR
app.get('/api/stocks/fx', async (req, res) => {
  try {
    const rawCurrs = typeof req.query.currencies === 'string' ? req.query.currencies : 'USD,GBP,CHF';
    const currencies = Array.from(
      new Set(
        rawCurrs
          .split(',')
          .map((c) => c.trim().toUpperCase())
          .filter((c) => CURRENCY_REGEX.test(c) && c !== 'EUR')
      )
    ).slice(0, 15);

    const rates: Record<string, number> = { EUR: 1 };
    const toFetch: string[] = [];

    for (const curr of currencies) {
      const cached = getCached(fxCache, curr);
      if (cached !== null) {
        rates[curr] = cached;
      } else {
        toFetch.push(curr);
      }
    }

    let fallbackUsed = false;

    if (toFetch.length > 0) {
      try {
        const pairSymbols = toFetch.map((c) => `${c}EUR=X`);
        const rawResults = await yf.quote(pairSymbols, {}, { validateResult: false });
        const list = Array.isArray(rawResults) ? rawResults : [rawResults];
        const fetchedMap = new Map<string, number>();

        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const q = item as { symbol?: string; regularMarketPrice?: number };
          if (!q.symbol || typeof q.regularMarketPrice !== 'number' || q.regularMarketPrice <= 0) continue;
          const currCode = q.symbol.replace(/EUR=X$/i, '').toUpperCase();
          if (CURRENCY_REGEX.test(currCode)) {
            fetchedMap.set(currCode, Number(q.regularMarketPrice.toFixed(6)));
          }
        }

        for (const curr of toFetch) {
          const liveRate = fetchedMap.get(curr);
          if (liveRate) {
            rates[curr] = liveRate;
            setBoundedCache(fxCache, curr, liveRate, FX_TTL_MS);
          } else {
            rates[curr] = FALLBACK_FX_TO_EUR[curr] ?? 1;
            fallbackUsed = true;
          }
        }
      } catch (fxErr) {
        console.error('[api/stocks/fx]', fxErr instanceof Error ? fxErr.message : fxErr);
        fallbackUsed = true;
        for (const curr of toFetch) {
          rates[curr] = FALLBACK_FX_TO_EUR[curr] ?? 1;
        }
      }
    }

    res.json({ base: 'EUR', rates, fallback: fallbackUsed, updatedAt: formatIsoNow() });
  } catch (err) {
    console.error('[api/stocks/fx outer]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Erreur lors du chargement des taux de change.' });
  }
});

registerAiRoutes(app, yf);
registerEdgarRoutes(app);
registerResearchRoutes(app, yf);

async function startServer() {
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(process.env.DISABLE_HMR === 'true' ? { hmr: false, ws: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Serveur Pilotage investissement démarré sur le port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Échec du démarrage du serveur :', err);
  process.exit(1);
});
