import { useEffect, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { fetchStockProfile, searchStocks } from '../lib/marketApi';
import type { StockQuoteResult, StockSearchResult } from '../types/app';

export interface SelectedStockPayload {
  symbol: string;
  name: string;
  price: number;
  currency: string;
  changePercent: number;
  sector: string;
}

interface StockSearchInputProps {
  placeholder?: string;
  onSelect: (stock: SelectedStockPayload) => void;
  className?: string;
  clearOnSelect?: boolean;
  label?: string;
}

export function StockSearchInput({
  placeholder = 'Rechercher une entreprise ou un ticker (ex. ASML, LVMH, Apple)…',
  onSelect,
  className = '',
  clearOnSelect = true,
  label,
}: StockSearchInputProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StockSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const items = await searchStocks(trimmed, controller.signal);
        setResults(items);
        setOpen(true);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Erreur de recherche.');
          setResults([]);
          setOpen(true);
        }
      } finally {
        setLoading(false);
      }
    }, 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  async function handleChoose(item: StockSearchResult) {
    setSelecting(item.symbol);
    setError(null);
    try {
      const profile = await fetchStockProfile(item.symbol);
      const q: StockQuoteResult = profile.quote;
      onSelect({
        symbol: q.symbol,
        name: q.name || item.name,
        price: q.price,
        currency: q.currency,
        changePercent: q.changePercent,
        sector: profile.sector || item.sector || 'Technologie',
      });
      if (clearOnSelect) {
        setQuery('');
      } else {
        setQuery(`${q.name} (${q.symbol})`);
      }
      setOpen(false);
      setResults([]);
    } catch {
      onSelect({
        symbol: item.symbol,
        name: item.name,
        price: 0,
        currency: 'EUR',
        changePercent: 0,
        sector: item.sector || 'Technologie',
      });
      if (clearOnSelect) setQuery('');
      setOpen(false);
    } finally {
      setSelecting(null);
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label className="block text-xs font-medium text-muted mb-1">{label}</label>
      )}
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (e.target.value.trim().length >= 2) setOpen(true);
          }}
          onFocus={() => {
            if (results.length > 0 || error) setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full pl-9 pr-9 py-2 text-sm bg-white border border-line rounded-lg text-navy placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/15 focus:border-accent"
        />
        {(loading || selecting) ? (
          <Loader2 className="w-4 h-4 text-accent animate-spin absolute right-3" />
        ) : query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setResults([]);
              setOpen(false);
            }}
            aria-label="Effacer la recherche"
            className="absolute right-2.5 p-0.5 text-muted hover:text-navy"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {open && query.trim().length >= 2 && (
        <div className="absolute left-0 right-0 mt-1.5 bg-white border border-line rounded-xl shadow-lg z-40 overflow-hidden max-h-80 overflow-y-auto">
          {error ? (
            <div className="px-4 py-3 text-xs text-danger">{error}</div>
          ) : loading && results.length === 0 ? (
            <div className="px-4 py-3 text-xs text-muted flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
              Recherche dans la base boursière mondiale…
            </div>
          ) : results.length === 0 ? (
            <div className="px-4 py-3 text-xs text-muted">
              Aucune entreprise trouvée pour « {query.trim()} ».
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {results.map((item) => {
                const isPicking = selecting === item.symbol;
                return (
                  <li key={item.symbol}>
                    <button
                      type="button"
                      disabled={Boolean(selecting)}
                      onClick={() => handleChoose(item)}
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-navy truncate">{item.name}</div>
                        <div className="text-xs text-muted mt-0.5 flex items-center gap-1.5">
                          <span className="font-mono font-medium text-slate-700">{item.symbol}</span>
                          {item.exchange && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{item.exchange}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{item.type}</span>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-accent shrink-0 whitespace-nowrap">
                        {isPicking ? 'Chargement…' : 'Sélectionner'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
