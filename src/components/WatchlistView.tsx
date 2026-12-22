import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Check,
  Copy,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AiSourcesBar } from './AiSourcesBar';
import { runAiScreening, type AiSourceLink } from '../lib/aiApi';
import { buildScreeningPrompt } from '../lib/prompts';
import {
  ASSET_FAMILIES,
  FAMILY_FORBIDDEN,
  SCREEN_CRITERIA_BY_FAMILY,
  SECTORS,
  formatMoney,
  sanitizeTicker,
  todayIsoDate,
} from '../lib/constants';
import { StockSearchInput, type SelectedStockPayload } from './StockSearchInput';
import type {
  AssetFamily,
  BearType,
  ScreeningCriterionStatus,
  ScreeningRecord,
  WatchlistItem,
  WatchlistRecord,
} from '../types/app';

interface WatchlistViewProps {
  watchlists: WatchlistRecord[];
  activeWatchlistId: string;
  screenings: ScreeningRecord[];
  refreshingPrices: boolean;
  onSelectWatchlist: (id: string) => void;
  onCreateWatchlist: (name: string) => Promise<void>;
  onRenameWatchlist: (id: string, name: string) => Promise<void>;
  onDeleteWatchlist: (id: string) => Promise<void>;
  onUpdateWatchlistItems: (id: string, items: WatchlistItem[]) => Promise<void>;
  onRefreshAllPrices: () => void;
  onOpenOrCreateThesis: (item: {
    ticker: string;
    name: string;
    family: AssetFamily;
    sector: string;
    price: number;
    currency: string;
  }) => Promise<void>;
  onSaveScreening: (record: Omit<ScreeningRecord, 'id' | 'ownerId' | 'createdAt'>) => Promise<void>;
  onUpdateScreeningStatus: (id: string, status: 'archivé' | 'envoyé en watchlist') => Promise<void>;
  onDeleteScreening: (id: string) => Promise<void>;
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function WatchlistView({
  watchlists,
  activeWatchlistId,
  screenings,
  refreshingPrices,
  onSelectWatchlist,
  onCreateWatchlist,
  onRenameWatchlist,
  onDeleteWatchlist,
  onUpdateWatchlistItems,
  onRefreshAllPrices,
  onOpenOrCreateThesis,
  onSaveScreening,
  onUpdateScreeningStatus,
  onDeleteScreening,
  onCopyText,
  onNotify,
}: WatchlistViewProps) {
  const [subtab, setSubtab] = useState<'watchlists' | 'screening'>('watchlists');

  // Modales création / renommage de watchlist (aucun window.prompt)
  const [listModalMode, setListModalMode] = useState<'create' | 'rename' | null>(null);
  const [listModalName, setListModalName] = useState('');
  const [savingList, setSavingList] = useState(false);

  // Ajout rapide manuel dans la watchlist active
  const [wlTicker, setWlTicker] = useState('');
  const [wlName, setWlName] = useState('');
  const [wlFamily, setWlFamily] = useState<AssetFamily>('Bénéfices');
  const [wlSector, setWlSector] = useState('Technologie');
  const [wlPrice, setWlPrice] = useState('');
  const [wlCurrency, setWlCurrency] = useState('EUR');

  // État du formulaire de screening
  const [scrTicker, setScrTicker] = useState('');
  const [scrName, setScrName] = useState('');
  const [scrFamily, setScrFamily] = useState<AssetFamily>('Bénéfices');
  const [scrSector, setScrSector] = useState('Technologie');
  const [scrPrice, setScrPrice] = useState('');
  const [scrCurrency, setScrCurrency] = useState('EUR');
  const [scrBearType, setScrBearType] = useState<BearType>('cyclique');
  const [scrNotes, setScrNotes] = useState('');
  const [scrItems, setScrItems] = useState<Record<string, { status: ScreeningCriterionStatus; value: string }>>({});
  const [scrTargetWlId, setScrTargetWlId] = useState('');
  const [savingScreen, setSavingScreen] = useState(false);
  const [runningAiScreen, setRunningAiScreen] = useState(false);
  const [aiScreenSources, setAiScreenSources] = useState<AiSourceLink[]>([]);

  // Détail historique screening & filtres
  const [selectedScreening, setSelectedScreening] = useState<ScreeningRecord | null>(null);
  const [modalTargetWlId, setModalTargetWlId] = useState('');
  const [wlSortKey, setWlSortKey] = useState<'name' | 'price' | 'date'>('date');
  const [wlSortDir, setWlSortDir] = useState<'asc' | 'desc'>('desc');
  const [scrHistoryQuery, setScrHistoryQuery] = useState('');
  const [scrHistoryVerdict, setScrHistoryVerdict] = useState<'tous' | 'oui' | 'non'>('tous');
  const [scrHistoryFamily, setScrHistoryFamily] = useState<'Toutes' | AssetFamily>('Toutes');

  const activeWatchlist =
    watchlists.find((w) => w.id === activeWatchlistId) || watchlists[0] || null;

  const effectiveTargetWlId =
    scrTargetWlId && watchlists.some((w) => w.id === scrTargetWlId)
      ? scrTargetWlId
      : watchlists[0]?.id || '';

  const effectiveModalWlId =
    modalTargetWlId && watchlists.some((w) => w.id === modalTargetWlId)
      ? modalTargetWlId
      : watchlists[0]?.id || '';

  const currentCriteria = SCREEN_CRITERIA_BY_FAMILY[scrFamily];

  const screenStats = useMemo(() => {
    const filled = currentCriteria.filter((cr) => (scrItems[cr.id]?.status || 'ND') !== 'ND').length;
    const ouiCount = currentCriteria.filter((cr) => scrItems[cr.id]?.status === 'oui').length;
    const nonCount = currentCriteria.filter((cr) => scrItems[cr.id]?.status === 'non').length;
    const goDeepDive = nonCount <= 1 && ouiCount >= Math.ceil(currentCriteria.length * 0.5);
    return { filled, ouiCount, nonCount, goDeepDive };
  }, [currentCriteria, scrItems]);

  const sortedWatchlistItems = useMemo(() => {
    if (!activeWatchlist) return [];
    return activeWatchlist.items
      .map((item, originalIndex) => ({ item, originalIndex }))
      .sort((a, b) => {
        let diff = 0;
        if (wlSortKey === 'name') diff = a.item.name.localeCompare(b.item.name, 'fr');
        else if (wlSortKey === 'price') diff = (a.item.price || 0) - (b.item.price || 0);
        else diff = (a.item.date || '').localeCompare(b.item.date || '');
        return wlSortDir === 'asc' ? diff : -diff;
      });
  }, [activeWatchlist, wlSortKey, wlSortDir]);

  const filteredScreenings = useMemo(() => {
    const q = scrHistoryQuery.trim().toLowerCase();
    return screenings.filter((s) => {
      if (scrHistoryVerdict !== 'tous' && s.verdict !== scrHistoryVerdict) return false;
      if (scrHistoryFamily !== 'Toutes' && s.family !== scrHistoryFamily) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.ticker.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q)
      );
    });
  }, [screenings, scrHistoryQuery, scrHistoryVerdict, scrHistoryFamily]);

  function toggleWlSort(key: typeof wlSortKey) {
    if (wlSortKey === key) setWlSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setWlSortKey(key);
      setWlSortDir(key === 'name' ? 'asc' : 'desc');
    }
  }

  const screenPrompt = useMemo(
    () =>
      buildScreeningPrompt({
        name: scrName.trim() || 'Entreprise',
        ticker: sanitizeTicker(scrTicker) || 'TICKER',
        family: scrFamily,
        sector: scrSector,
        price: Number(scrPrice) || 0,
        currency: scrCurrency.trim().toUpperCase() || 'EUR',
      }),
    [scrName, scrTicker, scrFamily, scrSector, scrPrice, scrCurrency]
  );

  function openCreateWatchlistModal() {
    setListModalName('');
    setListModalMode('create');
  }

  function openRenameWatchlistModal() {
    if (!activeWatchlist) return;
    setListModalName(activeWatchlist.name);
    setListModalMode('rename');
  }

  async function submitListModal(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = listModalName.trim();
    if (!trimmed) return;
    setSavingList(true);
    try {
      if (listModalMode === 'create') {
        await onCreateWatchlist(trimmed);
      } else if (listModalMode === 'rename' && activeWatchlist) {
        await onRenameWatchlist(activeWatchlist.id, trimmed);
      }
      setListModalMode(null);
    } finally {
      setSavingList(false);
    }
  }

  async function handleSelectStockForWatchlist(stock: SelectedStockPayload) {
    if (!activeWatchlist) {
      await onCreateWatchlist('Idées prioritaires');
      onNotify('Watchlist créée. Cliquez à nouveau pour ajouter la valeur.', 'info');
      return;
    }
    const exists = activeWatchlist.items.some(
      (i) => i.ticker.toUpperCase() === stock.symbol.toUpperCase()
    );
    if (exists) {
      onNotify(`${stock.symbol} figure déjà dans « ${activeWatchlist.name} ».`, 'info');
      return;
    }
    const newItem: WatchlistItem = {
      ticker: stock.symbol,
      name: stock.name,
      family: wlFamily,
      sector: stock.sector || wlSector,
      price: stock.price,
      currency: stock.currency,
      verdict: 'à analyser',
      date: todayIsoDate(),
      lastPriceUpdate: stock.price > 0 ? new Date().toISOString() : '',
    };
    await onUpdateWatchlistItems(activeWatchlist.id, [newItem, ...activeWatchlist.items]);
    onNotify(`${stock.name} ajoutée à « ${activeWatchlist.name} ».`, 'success');
  }

  async function handleAddManualToWatchlist(e: React.FormEvent) {
    e.preventDefault();
    const ticker = sanitizeTicker(wlTicker);
    if (!ticker) {
      onNotify('Veuillez saisir un ticker.', 'error');
      return;
    }
    if (!activeWatchlist) {
      onNotify('Créez d’abord une watchlist.', 'error');
      return;
    }
    const newItem: WatchlistItem = {
      ticker,
      name: wlName.trim() || ticker,
      family: wlFamily,
      sector: wlSector,
      price: Math.max(0, Number(wlPrice) || 0),
      currency: wlCurrency.trim().toUpperCase() || 'EUR',
      verdict: 'ajout manuel',
      date: todayIsoDate(),
    };
    await onUpdateWatchlistItems(activeWatchlist.id, [newItem, ...activeWatchlist.items]);
    setWlTicker('');
    setWlName('');
    setWlPrice('');
    onNotify(`${ticker} ajoutée à « ${activeWatchlist.name} ».`, 'success');
  }

  async function handleUpdateWatchlistItem(index: number, patch: Partial<WatchlistItem>) {
    if (!activeWatchlist) return;
    const next = activeWatchlist.items.map((it, idx) => (idx === index ? { ...it, ...patch } : it));
    await onUpdateWatchlistItems(activeWatchlist.id, next);
  }

  async function handleRemoveWatchlistItem(index: number) {
    if (!activeWatchlist) return;
    const next = activeWatchlist.items.filter((_, idx) => idx !== index);
    await onUpdateWatchlistItems(activeWatchlist.id, next);
  }

  function handleSelectStockForScreen(stock: SelectedStockPayload) {
    setScrTicker(stock.symbol);
    setScrName(stock.name);
    setScrSector(stock.sector || 'Technologie');
    setScrCurrency(stock.currency || 'EUR');
    if (stock.price > 0) setScrPrice(String(stock.price));
  }

  function setCriterion(id: string, field: 'status' | 'value', val: string) {
    setScrItems((prev) => ({
      ...prev,
      [id]: {
        status: field === 'status' ? (val as ScreeningCriterionStatus) : prev[id]?.status || 'ND',
        value: field === 'value' ? val : prev[id]?.value || '',
      },
    }));
  }

  async function handleSaveScreening() {
    const ticker = sanitizeTicker(scrTicker);
    if (!ticker) {
      onNotify('Veuillez saisir ou rechercher une entreprise avant d’enregistrer.', 'error');
      return;
    }
    setSavingScreen(true);
    try {
      await onSaveScreening({
        date: todayIsoDate(),
        ticker,
        name: scrName.trim() || ticker,
        family: scrFamily,
        sector: scrSector,
        price: Math.max(0, Number(scrPrice) || 0),
        currency: scrCurrency.trim().toUpperCase() || 'EUR',
        bearType: scrBearType,
        verdict: screenStats.goDeepDive ? 'oui' : 'non',
        status: 'archivé',
        notes: scrNotes.trim(),
        criteria: currentCriteria.map((cr) => ({
          label: cr.label,
          status: scrItems[cr.id]?.status || 'ND',
          value: scrItems[cr.id]?.value?.trim() || '—',
        })),
      });
      onNotify(`Screening ${ticker} archivé dans l'historique.`, 'success');
    } finally {
      setSavingScreen(false);
    }
  }

  async function handleRunAiScreening() {
    const ticker = sanitizeTicker(scrTicker);
    const name = scrName.trim();
    if (!ticker && !name) {
      onNotify("Recherchez ou saisissez d'abord une entreprise.", 'error');
      return;
    }
    setRunningAiScreen(true);
    setAiScreenSources([]);
    try {
      const result = await runAiScreening({
        ticker,
        name: name || ticker,
        family: scrFamily,
        sector: scrSector,
        price: Math.max(0, Number(scrPrice) || 0),
        currency: scrCurrency.trim().toUpperCase() || 'EUR',
      });

      const nextItems: Record<string, { status: ScreeningCriterionStatus; value: string }> = {};
      for (const cr of result.criteria) {
        nextItems[cr.id] = { status: cr.status, value: cr.value };
      }

      setScrItems(nextItems);
      setScrBearType(result.bearType);
      setScrNotes(result.notes);
      setAiScreenSources(result.sources || []);

      await onSaveScreening({
        date: todayIsoDate(),
        ticker: ticker || sanitizeTicker(name),
        name: name || ticker,
        family: scrFamily,
        sector: scrSector,
        price: Math.max(0, Number(scrPrice) || 0),
        currency: scrCurrency.trim().toUpperCase() || 'EUR',
        bearType: result.bearType,
        verdict: result.verdict,
        status: 'archivé',
        notes: result.notes,
        criteria: currentCriteria.map((cr) => ({
          label: cr.label,
          status: nextItems[cr.id]?.status || 'ND',
          value: nextItems[cr.id]?.value || 'ND',
        })),
      });

      onNotify(
        `Screening automatique terminé pour ${name || ticker} et archivé dans l'historique.`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Échec du screening automatique.",
        'error'
      );
    } finally {
      setRunningAiScreen(false);
    }
  }

  async function handleSendCurrentScreenToWatchlist() {
    const ticker = sanitizeTicker(scrTicker);
    if (!ticker) {
      onNotify('Veuillez d’abord sélectionner ou saisir une entreprise.', 'error');
      return;
    }
    const targetWl = watchlists.find((w) => w.id === effectiveTargetWlId);
    if (!targetWl) {
      onNotify('Créez d’abord une watchlist pour y envoyer des entreprises.', 'error');
      return;
    }
    const item: WatchlistItem = {
      ticker,
      name: scrName.trim() || ticker,
      family: scrFamily,
      sector: scrSector,
      price: Math.max(0, Number(scrPrice) || 0),
      currency: scrCurrency.trim().toUpperCase() || 'EUR',
      verdict: `screening (${screenStats.goDeepDive ? 'deep dive : oui' : 'deep dive : non'})`,
      date: todayIsoDate(),
    };
    const filtered = targetWl.items.filter((i) => i.ticker.toUpperCase() !== ticker);
    await onUpdateWatchlistItems(targetWl.id, [item, ...filtered]);
    onNotify(`${item.name} envoyée vers « ${targetWl.name} ».`, 'success');
  }

  async function handleSendArchivedToWatchlist(record: ScreeningRecord) {
    const targetWl = watchlists.find((w) => w.id === effectiveModalWlId);
    if (!targetWl) {
      onNotify('Créez d’abord une watchlist.', 'error');
      return;
    }
    const item: WatchlistItem = {
      ticker: record.ticker,
      name: record.name,
      family: record.family,
      sector: record.sector,
      price: record.price,
      currency: record.currency,
      verdict: `screening ${record.date} (${record.verdict})`,
      date: todayIsoDate(),
    };
    const filtered = targetWl.items.filter(
      (i) => i.ticker.toUpperCase() !== record.ticker.toUpperCase()
    );
    await onUpdateWatchlistItems(targetWl.id, [item, ...filtered]);
    await onUpdateScreeningStatus(record.id, 'envoyé en watchlist');
    setSelectedScreening((prev) => (prev ? { ...prev, status: 'envoyé en watchlist' } : null));
    onNotify(`${record.name} envoyée vers « ${targetWl.name} ».`, 'success');
  }

  return (
    <div className="animate-view space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy tracking-tight">Watchlist</h1>
          <p className="text-sm text-muted mt-1">
            Gérez plusieurs listes de suivi et archivez vos screenings avant de lancer un deep dive.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-lg bg-slate-200/70 border border-line self-start shrink-0">
          <button
            type="button"
            onClick={() => setSubtab('watchlists')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subtab === 'watchlists' ? 'bg-white text-navy shadow-sm' : 'text-slate-600 hover:text-navy'
            }`}
          >
            Watchlists
          </button>
          <button
            type="button"
            onClick={() => setSubtab('screening')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subtab === 'screening' ? 'bg-white text-navy shadow-sm' : 'text-slate-600 hover:text-navy'
            }`}
          >
            Screening
          </button>
        </div>
      </div>

      {subtab === 'watchlists' ? (
        <div className="space-y-5">
          {/* Barre de sélection et gestion des watchlists */}
          <div className="bg-white border border-line rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {watchlists.length === 0 ? (
                <span className="text-xs text-muted">Aucune watchlist créée pour le moment.</span>
              ) : (
                watchlists.map((w) => {
                  const active = activeWatchlist?.id === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onSelectWatchlist(w.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-accent text-white border-accent'
                          : 'bg-white text-slate-700 border-line hover:bg-slate-50'
                      }`}
                    >
                      {w.name} ({w.items.length})
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openCreateWatchlistModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Nouvelle watchlist
              </button>
              {activeWatchlist && (
                <>
                  <button
                    type="button"
                    onClick={openRenameWatchlistModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Renommer
                  </button>
                  <button
                    type="button"
                    onClick={onRefreshAllPrices}
                    disabled={refreshingPrices}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy disabled:opacity-50 whitespace-nowrap"
                  >
                    {refreshingPrices ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-accent" />
                    )}
                    Actualiser
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteWatchlist(activeWatchlist.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-danger whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Supprimer
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Ajout par recherche boursière gratuite */}
          {activeWatchlist && (
            <div className="bg-white border border-line rounded-xl p-4 space-y-4">
              <StockSearchInput
                label={`Ajouter rapidement une entreprise à « ${activeWatchlist.name} »`}
                placeholder="Tapez un nom ou un ticker (ex. Halma, ASML, Ferrari)…"
                onSelect={handleSelectStockForWatchlist}
              />

              <details className="pt-2 border-t border-slate-100">
                <summary className="text-xs font-medium text-muted hover:text-navy cursor-pointer select-none">
                  Ajout manuel hors recherche
                </summary>
                <form
                  onSubmit={handleAddManualToWatchlist}
                  className="mt-3 grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end"
                >
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Ticker</label>
                    <input
                      type="text"
                      value={wlTicker}
                      onChange={(e) => setWlTicker(e.target.value.toUpperCase())}
                      placeholder="ASML.AS"
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Nom</label>
                    <input
                      type="text"
                      value={wlName}
                      onChange={(e) => setWlName(e.target.value)}
                      placeholder="ASML Holding"
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Famille</label>
                    <select
                      value={wlFamily}
                      onChange={(e) => setWlFamily(e.target.value as AssetFamily)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line bg-white"
                    >
                      {ASSET_FAMILIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Secteur</label>
                    <select
                      value={wlSector}
                      onChange={(e) => setWlSector(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line bg-white"
                    >
                      {SECTORS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-1.5">
                    <div className="flex-1">
                      <label className="block text-[11px] text-muted mb-1">Prix</label>
                      <input
                        type="number"
                        step="0.01"
                        value={wlPrice}
                        onChange={(e) => setWlPrice(e.target.value)}
                        placeholder="680"
                        className="w-full px-2 py-1.5 text-xs rounded-md border border-line font-mono tabular-nums"
                      />
                    </div>
                    <div className="w-16">
                      <label className="block text-[11px] text-muted mb-1">Dev.</label>
                      <input
                        type="text"
                        value={wlCurrency}
                        onChange={(e) => setWlCurrency(e.target.value.toUpperCase().slice(0, 5))}
                        className="w-full px-1.5 py-1.5 text-xs rounded-md border border-line font-mono uppercase"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-md bg-navy hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    Ajouter
                  </button>
                </form>
              </details>
            </div>
          )}

          {/* Tableau des valeurs suivies */}
          <div className="bg-white border border-line rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line flex items-center justify-between">
              <h2 className="text-sm font-semibold text-navy">
                {activeWatchlist ? activeWatchlist.name : 'Aucune watchlist active'}
              </h2>
              {activeWatchlist && (
                <span className="text-xs font-mono tabular-nums text-muted">
                  {activeWatchlist.items.length} entreprise
                  {activeWatchlist.items.length > 1 ? 's' : ''}
                </span>
              )}
            </div>

            {!activeWatchlist || activeWatchlist.items.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-muted">
                {activeWatchlist
                  ? 'Aucune entreprise dans cette watchlist. Utilisez la barre de recherche ci-dessus ou envoyez une fiche depuis l’onglet screening.'
                  : 'Créez votre première watchlist pour commencer à suivre vos idées.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[840px]">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-line text-xs font-semibold text-muted">
                      <th className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleWlSort('name')}
                          className="inline-flex items-center gap-1 hover:text-navy"
                        >
                          Entreprise
                          {wlSortKey === 'name' &&
                            (wlSortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                        </button>
                      </th>
                      <th className="px-3 py-3">Famille</th>
                      <th className="px-3 py-3">Secteur</th>
                      <th className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleWlSort('price')}
                          className="inline-flex items-center justify-end gap-1 hover:text-navy"
                        >
                          Prix actuel
                          {wlSortKey === 'price' &&
                            (wlSortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                        </button>
                      </th>
                      <th className="px-3 py-3">Note / verdict</th>
                      <th className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => toggleWlSort('date')}
                          className="inline-flex items-center gap-1 hover:text-navy"
                        >
                          Ajouté le
                          {wlSortKey === 'date' &&
                            (wlSortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {sortedWatchlistItems.map(({ item: it, originalIndex: idx }) => (
                      <tr key={`${it.ticker}-${idx}`} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-navy">{it.name}</div>
                          <div className="text-xs text-muted mt-0.5 flex items-center gap-1.5">
                            <span className="font-mono">{it.ticker}</span>
                            <span aria-hidden="true">·</span>
                            <span>{it.currency || 'EUR'}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <select
                            value={it.family}
                            onChange={(e) =>
                              handleUpdateWatchlistItem(idx, {
                                family: e.target.value as AssetFamily,
                              })
                            }
                            className="px-2 py-1 text-xs rounded-md border border-line bg-white text-navy"
                          >
                            {ASSET_FAMILIES.map((f) => (
                              <option key={f} value={f}>
                                {f}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">{it.sector}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold text-navy whitespace-nowrap">
                          {it.price > 0 ? formatMoney(it.price, it.currency || 'EUR') : '—'}
                        </td>
                        <td className="px-3 py-3">
                          <input
                            type="text"
                            defaultValue={it.verdict}
                            key={`v-${activeWatchlist.id}-${it.ticker}-${it.verdict}`}
                            onBlur={(e) => {
                              if (e.target.value !== it.verdict) {
                                handleUpdateWatchlistItem(idx, { verdict: e.target.value });
                              }
                            }}
                            className="w-full min-w-[140px] px-2 py-1 text-xs rounded-md border border-transparent hover:border-line focus:border-accent bg-transparent focus:bg-white text-slate-700 focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-xs text-muted whitespace-nowrap">
                          {it.date}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenOrCreateThesis({
                                ticker: it.ticker,
                                name: it.name,
                                family: it.family,
                                sector: it.sector,
                                price: it.price,
                                currency: it.currency || 'EUR',
                              })
                            }
                            className="text-xs font-semibold text-accent hover:underline"
                          >
                            Ouvrir la thèse
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveWatchlistItem(idx)}
                            className="text-xs font-semibold text-danger hover:underline"
                          >
                            Retirer
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Sous-onglet Screening */
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-white border border-line rounded-xl p-5 space-y-4">
                <StockSearchInput
                  label="Rechercher une entreprise à passer au screening"
                  placeholder="ex. ASML, Hermès, Ferrari, Halma…"
                  onSelect={handleSelectStockForScreen}
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-muted mb-1">Ticker</label>
                    <input
                      type="text"
                      value={scrTicker}
                      onChange={(e) => setScrTicker(e.target.value.toUpperCase())}
                      placeholder="ASML.AS"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-line font-mono uppercase focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-muted mb-1">Nom de l'entreprise</label>
                    <input
                      type="text"
                      value={scrName}
                      onChange={(e) => setScrName(e.target.value)}
                      placeholder="ASML Holding"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-line focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-muted mb-1">Famille d'actif</label>
                    <select
                      value={scrFamily}
                      onChange={(e) => {
                        setScrFamily(e.target.value as AssetFamily);
                        setScrItems({});
                      }}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-line bg-slate-50 font-semibold text-navy focus:outline-none focus:border-accent"
                    >
                      {ASSET_FAMILIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-muted mb-1">Secteur d'activité</label>
                    <select
                      value={scrSector}
                      onChange={(e) => setScrSector(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-line bg-white"
                    >
                      {SECTORS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-muted mb-1">Prix actuel</label>
                    <input
                      type="number"
                      step="0.01"
                      value={scrPrice}
                      onChange={(e) => setScrPrice(e.target.value)}
                      placeholder="680"
                      className="w-full px-2.5 py-2 rounded-lg border border-line font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-muted mb-1">Devise</label>
                    <input
                      type="text"
                      value={scrCurrency}
                      onChange={(e) => setScrCurrency(e.target.value.toUpperCase().slice(0, 5))}
                      placeholder="EUR"
                      className="w-full px-2.5 py-2 rounded-lg border border-line font-mono uppercase"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-white border border-line rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-3 border-b border-line">
                  <div>
                    <h2 className="text-sm font-semibold text-navy">
                      Critères de screening — famille {scrFamily.toLowerCase()}
                    </h2>
                    <p className="text-xs text-muted mt-0.5">{FAMILY_FORBIDDEN[scrFamily]}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-muted shrink-0">
                    {screenStats.filled} / {currentCriteria.length} renseignés
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {currentCriteria.map((cr) => {
                    const entry = scrItems[cr.id] || { status: 'ND', value: '' };
                    return (
                      <div
                        key={cr.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <span className="text-sm text-navy flex-1">{cr.label}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="text"
                            value={entry.value}
                            onChange={(e) => setCriterion(cr.id, 'value', e.target.value)}
                            placeholder="valeur"
                            className="w-24 px-2 py-1 text-xs font-mono tabular-nums rounded-md border border-line bg-slate-50 focus:bg-white focus:border-accent"
                          />
                          <div className="inline-flex gap-1">
                            {(['oui', 'limite', 'non', 'ND'] as ScreeningCriterionStatus[]).map(
                              (st) => {
                                const active = entry.status === st;
                                const activeCls =
                                  st === 'oui'
                                    ? 'bg-ok text-white border-ok'
                                    : st === 'limite'
                                      ? 'bg-warn text-white border-warn'
                                      : st === 'non'
                                        ? 'bg-danger text-white border-danger'
                                        : 'bg-slate-600 text-white border-slate-600';
                                return (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() => setCriterion(cr.id, 'status', st)}
                                    className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                                      active
                                        ? activeCls
                                        : 'bg-white text-muted border-line hover:text-navy'
                                    }`}
                                  >
                                    {st}
                                  </button>
                                );
                              }
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-line grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-muted mb-1">
                      Nature probable du bear case
                    </label>
                    <select
                      value={scrBearType}
                      onChange={(e) => setScrBearType(e.target.value as BearType)}
                      className="w-full px-3 py-2 rounded-lg border border-line bg-white text-sm text-navy"
                    >
                      <option value="cyclique">Cyclique ou temporaire</option>
                      <option value="structurel">Structurel ou existentiel</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-muted mb-1">Notes libres</label>
                    <input
                      type="text"
                      value={scrNotes}
                      onChange={(e) => setScrNotes(e.target.value)}
                      placeholder="observations clés…"
                      className="w-full px-3 py-2 rounded-lg border border-line text-sm"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Panneau verdict & actions */}
            <div className="lg:col-span-5 space-y-4">
              <div
                className={`border rounded-xl p-5 ${
                  screenStats.goDeepDive
                    ? 'bg-emerald-50/40 border-emerald-200'
                    : 'bg-amber-50/40 border-amber-200'
                }`}
              >
                <div className="text-xs font-medium text-muted">Verdict automatique</div>
                <div
                  className={`text-xl font-bold mt-1 ${
                    screenStats.goDeepDive ? 'text-ok' : 'text-warn'
                  }`}
                >
                  Mérite un deep dive : {screenStats.goDeepDive ? 'oui' : 'non'}
                </div>
                <div className="text-xs text-slate-700 mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span>{screenStats.ouiCount} oui</span>
                  <span aria-hidden="true">·</span>
                  <span>{screenStats.nonCount} non</span>
                  <span aria-hidden="true">·</span>
                  <span>bear case : {scrBearType}</span>
                </div>
              </div>

              <div className="bg-white border border-line rounded-xl p-5 space-y-3">
                <button
                  type="button"
                  disabled={runningAiScreen}
                  onClick={handleRunAiScreening}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors disabled:opacity-60"
                >
                  {runningAiScreen ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Recherche web et analyse en cours…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Lancer le screening auto
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={savingScreen || runningAiScreen}
                  onClick={handleSaveScreening}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {savingScreen ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  Enregistrer dans l'historique
                </button>

                <AiSourcesBar sources={aiScreenSources} />

                <div className="pt-3 border-t border-line space-y-2">
                  <label className="block text-xs font-medium text-muted">
                    Envoyer cette entreprise vers une watchlist
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={effectiveTargetWlId}
                      onChange={(e) => setScrTargetWlId(e.target.value)}
                      disabled={watchlists.length === 0}
                      className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-line bg-slate-50 text-navy"
                    >
                      {watchlists.length === 0 ? (
                        <option value="">Aucune watchlist disponible</option>
                      ) : (
                        watchlists.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      disabled={watchlists.length === 0}
                      onClick={handleSendCurrentScreenToWatchlist}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-ok hover:bg-emerald-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      Envoyer
                    </button>
                  </div>
                </div>
              </div>

              <details className="bg-white border border-line rounded-xl overflow-hidden">
                <summary className="px-4 py-3 cursor-pointer flex items-center justify-between text-xs font-semibold text-navy hover:bg-slate-50 select-none">
                  <span>Prompt de screening</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      onCopyText(screenPrompt, 'Prompt de screening copié.');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-white hover:bg-slate-100 text-accent font-semibold"
                  >
                    <Copy className="w-3 h-3" />
                    Copier
                  </button>
                </summary>
                <div className="p-3 border-t border-line bg-slate-50">
                  <pre className="text-[11px] font-mono text-slate-700 whitespace-pre-wrap max-h-60 overflow-y-auto leading-relaxed">
                    {screenPrompt}
                  </pre>
                </div>
              </details>
            </div>
          </div>

          {/* Historique des screenings avec recherche et filtres */}
          <div className="bg-white border border-line rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(11,25,44,0.03)]">
            <div className="px-5 py-3.5 border-b border-line flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-navy whitespace-nowrap">
                Historique des screenings ({filteredScreenings.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={scrHistoryFamily}
                  onChange={(e) => setScrHistoryFamily(e.target.value as 'Toutes' | AssetFamily)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-line bg-slate-50 text-navy"
                >
                  <option value="Toutes">Toutes familles</option>
                  {ASSET_FAMILIES.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <select
                  value={scrHistoryVerdict}
                  onChange={(e) => setScrHistoryVerdict(e.target.value as 'tous' | 'oui' | 'non')}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-line bg-slate-50 text-navy"
                >
                  <option value="tous">Tous verdicts</option>
                  <option value="oui">Deep dive : oui</option>
                  <option value="non">Deep dive : non</option>
                </select>
                <div className="relative w-48">
                  <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={scrHistoryQuery}
                    onChange={(e) => setScrHistoryQuery(e.target.value)}
                    placeholder="Rechercher…"
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
                  />
                </div>
              </div>
            </div>

            {filteredScreenings.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-muted">
                Aucun screening ne correspond à votre filtre.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[740px]">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-line text-xs font-semibold text-muted">
                      <th className="px-4 py-3">Date</th>
                      <th className="px-3 py-3">Entreprise</th>
                      <th className="px-3 py-3">Famille</th>
                      <th className="px-3 py-3">Bear case</th>
                      <th className="px-3 py-3">Verdict</th>
                      <th className="px-3 py-3">Statut</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredScreenings.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => {
                          setSelectedScreening(s);
                          setModalTargetWlId(effectiveTargetWlId);
                        }}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3 font-mono tabular-nums text-xs text-muted whitespace-nowrap">
                          {s.date}
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-navy">{s.name}</div>
                          <div className="text-xs font-mono text-muted">{s.ticker}</div>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-700">{s.family}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{s.bearType}</td>
                        <td className="px-3 py-3 text-xs font-semibold">
                          <span className={s.verdict === 'oui' ? 'text-ok' : 'text-warn'}>
                            deep dive : {s.verdict}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs text-muted">{s.status}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent">
                            Détail
                            <ArrowRight className="w-3.5 h-3.5" />
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modale création / renommage de watchlist */}
      {listModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={submitListModal}
            className="bg-white border border-line rounded-xl max-w-sm w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="text-base font-bold text-navy">
              {listModalMode === 'create' ? 'Nouvelle watchlist' : 'Renommer la watchlist'}
            </h2>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Nom de la liste</label>
              <input
                type="text"
                autoFocus
                required
                maxLength={80}
                value={listModalName}
                onChange={(e) => setListModalName(e.target.value)}
                placeholder="ex. Idées européennes"
                className="w-full px-3 py-2 text-sm rounded-lg border border-line focus:outline-none focus:border-accent"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setListModalMode(null)}
                className="px-4 py-2 rounded-lg border border-line text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingList}
                className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-60"
              >
                {listModalMode === 'create' ? 'Créer' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modale détail d'un screening archivé */}
      {selectedScreening && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-line rounded-xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-muted">Détail du screening</div>
                <h2 className="text-base font-bold text-navy mt-0.5">
                  {selectedScreening.name} ({selectedScreening.ticker})
                </h2>
                <div className="text-xs text-muted mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono">{selectedScreening.date}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedScreening.family}</span>
                  <span aria-hidden="true">·</span>
                  <span>bear case : {selectedScreening.bearType}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      selectedScreening.verdict === 'oui' ? 'text-ok' : 'text-warn'
                    }`}
                  >
                    verdict : {selectedScreening.verdict}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedScreening(null)}
                className="p-1 text-muted hover:text-navy"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="border border-line rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-line text-muted">
                  <tr>
                    <th className="px-3 py-2">Critère évalué</th>
                    <th className="px-3 py-2 text-right">Valeur</th>
                    <th className="px-3 py-2 text-center">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedScreening.criteria.map((c, idx) => (
                    <tr key={`${c.label}-${idx}`}>
                      <td className="px-3 py-2 text-navy">{c.label}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                        {c.value}
                      </td>
                      <td
                        className={`px-3 py-2 text-center font-semibold ${
                          c.status === 'oui'
                            ? 'text-ok'
                            : c.status === 'non'
                              ? 'text-danger'
                              : c.status === 'limite'
                                ? 'text-warn'
                                : 'text-muted'
                        }`}
                      >
                        {c.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selectedScreening.notes && (
              <div className="text-xs text-slate-700 bg-slate-50 border border-line rounded-lg p-3 leading-relaxed">
                {selectedScreening.notes}
              </div>
            )}

            <div className="pt-3 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <select
                  value={effectiveModalWlId}
                  onChange={(e) => setModalTargetWlId(e.target.value)}
                  disabled={watchlists.length === 0}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-line bg-slate-50 text-navy"
                >
                  {watchlists.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={watchlists.length === 0}
                  onClick={() => handleSendArchivedToWatchlist(selectedScreening)}
                  className="px-3 py-1.5 rounded-lg bg-ok hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                >
                  Envoyer vers la watchlist
                </button>
              </div>
              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteScreening(selectedScreening.id);
                    setSelectedScreening(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-red-200 text-xs font-semibold text-danger hover:bg-red-50"
                >
                  Supprimer
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedScreening(null)}
                  className="px-3 py-1.5 rounded-lg border border-line text-xs font-semibold text-slate-700"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
