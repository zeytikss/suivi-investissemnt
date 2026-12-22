import type { StockQuoteResult, StockSearchResult } from '../types/app';

export async function searchStocks(query: string, signal?: AbortSignal): Promise<StockSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const res = await fetch(`/api/stocks/search?q=${encodeURIComponent(trimmed)}`, { signal });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Recherche boursière indisponible.');
  }
  const data = (await res.json()) as { results?: StockSearchResult[] };
  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchStockQuotes(symbols: string[]): Promise<{
  quotes: Record<string, StockQuoteResult>;
  missing: string[];
  updatedAt: string;
}> {
  const cleaned = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (cleaned.length === 0) {
    return { quotes: {}, missing: [], updatedAt: new Date().toISOString() };
  }

  const allQuotes: Record<string, StockQuoteResult> = {};
  const allMissing: string[] = [];
  let updatedAt = new Date().toISOString();

  // Découpe en lots de 40 tickers max pour respecter les limites de l'endpoint
  for (let i = 0; i < cleaned.length; i += 40) {
    const chunk = cleaned.slice(i, i + 40);
    const res = await fetch(`/api/stocks/quotes?symbols=${encodeURIComponent(chunk.join(','))}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || 'Actualisation des cours indisponible.');
    }
    const data = (await res.json()) as {
      quotes?: Record<string, StockQuoteResult>;
      missing?: string[];
      updatedAt?: string;
    };
    Object.assign(allQuotes, data.quotes || {});
    allMissing.push(...(data.missing || []));
    if (data.updatedAt) updatedAt = data.updatedAt;
  }

  return { quotes: allQuotes, missing: allMissing, updatedAt };
}

export async function fetchStockProfile(symbol: string): Promise<{
  quote: StockQuoteResult;
  sector: string;
}> {
  const res = await fetch(`/api/stocks/profile?symbol=${encodeURIComponent(symbol.trim().toUpperCase())}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Fiche boursière indisponible.');
  }
  return (await res.json()) as { quote: StockQuoteResult; sector: string };
}

export async function fetchFxRates(currencies: string[]): Promise<{
  base: 'EUR';
  rates: Record<string, number>;
  fallback: boolean;
  updatedAt: string;
}> {
  const foreign = Array.from(
    new Set(currencies.map((c) => c.trim().toUpperCase()).filter((c) => c && c !== 'EUR'))
  );
  if (foreign.length === 0) {
    return { base: 'EUR', rates: { EUR: 1 }, fallback: false, updatedAt: new Date().toISOString() };
  }
  const res = await fetch(`/api/stocks/fx?currencies=${encodeURIComponent(foreign.join(','))}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Taux de change indisponibles.');
  }
  return (await res.json()) as {
    base: 'EUR';
    rates: Record<string, number>;
    fallback: boolean;
    updatedAt: string;
  };
}
