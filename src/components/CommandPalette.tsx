import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  Clock,
  FileText,
  Globe,
  LayoutGrid,
  Loader2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { searchStocks } from '../lib/marketApi';
import type { CompanyRecord, StockSearchResult, ViewId } from '../types/app';

interface CommandPaletteProps {
  open: boolean;
  companies: CompanyRecord[];
  onClose: () => void;
  onSelectView: (view: ViewId) => void;
  onSelectCompany: (companyId: string, view?: ViewId) => void;
  onCreateAndOpenCompany: (item: StockSearchResult) => Promise<void>;
}

interface PaletteItem {
  id: string;
  group: 'Vues' | 'Dossiers enregistrés' | 'Rechercher une entreprise';
  label: string;
  meta: string;
  icon: typeof LayoutGrid;
  action: () => void | Promise<void>;
  isMarket?: boolean;
}

const VIEWS: Array<{ id: ViewId; label: string; desc: string; icon: typeof LayoutGrid }> = [
  { id: 'portefeuille', label: 'Portefeuille', desc: 'Positions, répartition et sizing', icon: LayoutGrid },
  { id: 'watchlist', label: 'Watchlist & screening', desc: 'Idées suivies et screening 4 points', icon: Bookmark },
  { id: 'these', label: "Thèse d'investissement", desc: 'Thèse, deep dive, documents et approfondir', icon: FileText },
  { id: 'valo', label: 'Valorisation', desc: 'Jauge de prix et matrice de sensibilité', icon: BarChart3 },
  { id: 'suivi', label: 'Suivi trimestriel', desc: '5 blocs, KPI et kill switches', icon: Clock },
];

export function CommandPalette({
  open,
  companies,
  onClose,
  onSelectView,
  onSelectCompany,
  onCreateAndOpenCompany,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [marketResults, setMarketResults] = useState<StockSearchResult[]>([]);
  const [searchingMarket, setSearchingMarket] = useState(false);
  const [openingSymbol, setOpeningSymbol] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setMarketResults([]);
      setSearchingMarket(false);
      setOpeningSymbol(null);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  // Recherche en direct sur les marchés pour les entreprises non encore enregistrées
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setMarketResults([]);
      setSearchingMarket(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingMarket(true);
      try {
        const res = await searchStocks(trimmed, controller.signal);
        if (!controller.signal.aborted) {
          setMarketResults(res);
        }
      } catch {
        if (!controller.signal.aborted) {
          setMarketResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearchingMarket(false);
        }
      }
    }, 260);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const savedTickers = useMemo(
    () => new Set(companies.map((c) => c.ticker.toUpperCase())),
    [companies]
  );

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const viewItems: PaletteItem[] = VIEWS.filter(
      (v) => !q || v.label.toLowerCase().includes(q) || v.desc.toLowerCase().includes(q)
    ).map((v) => ({
      id: `view-${v.id}`,
      group: 'Vues',
      label: v.label,
      meta: v.desc,
      icon: v.icon,
      action: () => {
        onSelectView(v.id);
        onClose();
      },
    }));

    const companyItems: PaletteItem[] = companies
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.ticker.toLowerCase().includes(q) ||
          c.family.toLowerCase().includes(q) ||
          c.sector.toLowerCase().includes(q)
      )
      .slice(0, 10)
      .map((c) => ({
        id: `co-${c.id}`,
        group: 'Dossiers enregistrés',
        label: `${c.name} · ${c.ticker}`,
        meta: `${c.family} · ${c.sector}`,
        icon: FileText,
        action: () => {
          onSelectCompany(c.id, 'these');
          onClose();
        },
      }));

    const externalItems: PaletteItem[] = marketResults
      .filter((r) => !savedTickers.has(r.symbol.toUpperCase()))
      .slice(0, 8)
      .map((r) => ({
        id: `mkt-${r.symbol}`,
        group: 'Rechercher une entreprise',
        label: `${r.name} · ${r.symbol}`,
        meta: [r.exchange, r.type].filter(Boolean).join(' · ') || 'Nouveau dossier',
        icon: Globe,
        isMarket: true,
        action: async () => {
          setOpeningSymbol(r.symbol);
          try {
            await onCreateAndOpenCompany(r);
            onClose();
          } finally {
            setOpeningSymbol(null);
          }
        },
      }));

    return [...viewItems, ...companyItems, ...externalItems];
  }, [
    query,
    companies,
    marketResults,
    savedTickers,
    onSelectView,
    onSelectCompany,
    onCreateAndOpenCompany,
    onClose,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        items.length > 0 ? (prev - 1 + items.length) % items.length : 0
      );
    } else if (e.key === 'Enter' && items[selectedIndex]) {
      e.preventDefault();
      void items[selectedIndex].action();
    }
  }

  return (
    <div
      className="no-print fixed inset-0 z-[70] bg-slate-900/40 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Recherche rapide"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl bg-white border border-line rounded-xl shadow-2xl overflow-hidden animate-view"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line">
          <Search className="w-4 h-4 text-muted shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Aller vers une vue ou chercher n'importe quelle entreprise (ex. ASML, Ferrari, MSFT)…"
            className="flex-1 text-sm text-navy placeholder:text-slate-400 bg-transparent focus:outline-none"
          />
          {searchingMarket && (
            <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" />
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1 rounded-md text-muted hover:text-navy hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {items.length === 0 && !searchingMarket ? (
            <div className="py-8 text-center text-xs text-muted">
              Aucun résultat pour « {query} ».
            </div>
          ) : (
            <div className="space-y-1">
              {items.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === selectedIndex;
                const showHeader = idx === 0 || items[idx - 1].group !== item.group;
                const isOpening = item.isMarket && openingSymbol && item.id === `mkt-${openingSymbol}`;
                return (
                  <div key={item.id}>
                    {showHeader && (
                      <div className="px-3 pt-2.5 pb-1 text-[11px] font-semibold text-muted flex items-center justify-between">
                        <span>{item.group}</span>
                        {item.group === 'Rechercher une entreprise' && (
                          <span className="font-normal text-[10.5px]">
                            Ouvre un nouveau dossier
                          </span>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(openingSymbol)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => void item.action()}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors disabled:opacity-70 ${
                        active ? 'bg-slate-100 text-navy' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isOpening ? (
                          <Loader2 className="w-4 h-4 shrink-0 text-accent animate-spin" />
                        ) : (
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              item.isMarket ? 'text-emerald-600' : 'text-accent'
                            }`}
                          />
                        )}
                        <span className="text-sm font-semibold truncate">{item.label}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-muted truncate shrink-0 max-w-[45%]">
                        <span className="truncate">{item.meta}</span>
                        {item.isMarket && !isOpening && (
                          <Plus className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}

              {searchingMarket && query.trim().length >= 2 && (
                <div className="px-3 py-2 text-[11.5px] text-muted flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  Recherche de sociétés sur les marchés…
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-line bg-slate-50/70 flex items-center justify-between text-[11px] text-muted">
          <span>↑↓ pour naviguer · Entrée pour ouvrir</span>
          <span>Échap pour fermer</span>
        </div>
      </div>
    </div>
  );
}
