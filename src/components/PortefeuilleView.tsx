import { useMemo, useState } from 'react';
import {
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  ASSET_FAMILIES,
  FAMILY_COLORS,
  SECTORS,
  formatMoney,
  formatPct,
  formatShortDateTime,
  sanitizeTicker,
  toEur,
} from '../lib/constants';
import { StockSearchInput, type SelectedStockPayload } from './StockSearchInput';
import type { AssetFamily, CompanyRecord } from '../types/app';

interface ImportDraftRow {
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  qty: number;
  pru: number;
  currentPrice: number;
  currency: string;
  targetSizing: number;
}

type MappingField =
  | 'ticker'
  | 'name'
  | 'qty'
  | 'pru'
  | 'currentPrice'
  | 'currency'
  | 'family'
  | 'sector'
  | 'targetSizing';

interface PortefeuilleViewProps {
  companies: CompanyRecord[];
  fxRates: Record<string, number>;
  fxUpdatedAt: string;
  refreshingPrices: boolean;
  onRefreshAllPrices: () => void;
  onUpdatePosition: (
    id: string,
    patch: Partial<Pick<CompanyRecord, 'family' | 'sector' | 'qty' | 'pru' | 'currentPrice' | 'targetSizing'>>
  ) => void;
  onAddPosition: (payload: {
    ticker: string;
    name: string;
    currency: string;
    family: AssetFamily;
    sector: string;
    qty: number;
    pru: number;
    currentPrice: number;
    targetSizing: number;
  }) => Promise<void>;
  onDeletePosition: (id: string) => void;
  onOpenThesis: (id: string) => void;
  onImportRows: (mode: 'merge' | 'replace', rows: ImportDraftRow[]) => Promise<void>;
  onLoadDemo: () => Promise<void>;
  demoLoading: boolean;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

function parseLocaleNumber(raw: unknown): number {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
  const str = String(raw ?? '')
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '')
    .replace(/[^0-9,.\-]/g, '');
  if (!str) return 0;
  // Gère 1.234,56 et 1,234.56
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      return Number(str.replace(/\./g, '').replace(',', '.')) || 0;
    }
    return Number(str.replace(/,/g, '')) || 0;
  }
  if (str.includes(',')) {
    return Number(str.replace(',', '.')) || 0;
  }
  return Number(str) || 0;
}

function matchFamily(raw: unknown): AssetFamily {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('actif')) return 'Actifs';
  if (s.includes('fond') || s.includes('propre') || s.includes('banq')) return 'Fonds propres';
  if (s.includes('prom')) return 'Promesse';
  return 'Bénéfices';
}

function matchSector(raw: unknown): string {
  const s = String(raw ?? '').toLowerCase();
  const found = SECTORS.find((sec) => sec.toLowerCase() === s || s.includes(sec.toLowerCase().slice(0, 5)));
  return found || 'Technologie';
}

function matchSizing(raw: unknown): number {
  const n = Math.round(parseLocaleNumber(raw));
  if (!Number.isFinite(n) || n <= 0) return 5;
  return Math.min(100, Math.max(0, n));
}

function autoDetectMapping(headers: string[]): Record<MappingField, string> {
  const find = (keywords: string[]) =>
    headers.find((h) => keywords.some((kw) => h.toLowerCase().includes(kw))) || '';

  return {
    ticker: find(['ticker', 'symbole', 'symbol', 'code', 'isin']),
    name: find(['nom', 'name', 'entreprise', 'libell', 'valeur', 'titre']),
    qty: find(['quant', 'qty', 'qte', 'qté', 'nombre', 'parts']),
    pru: find(['pru', 'coût', 'cout', 'avg', 'prix de revient', 'cost', 'achat']),
    currentPrice: find(['prix actuel', 'cours', 'price', 'dernier', 'cotation']),
    currency: find(['devise', 'currency', 'curr', 'monnaie']),
    family: find(['famille', 'family']),
    sector: find(['secteur', 'sector', 'industrie']),
    targetSizing: find(['sizing', 'cible', 'target']),
  };
}

export function PortefeuilleView({
  companies,
  fxRates,
  fxUpdatedAt,
  refreshingPrices,
  onRefreshAllPrices,
  onUpdatePosition,
  onAddPosition,
  onDeletePosition,
  onOpenThesis,
  onImportRows,
  onLoadDemo,
  demoLoading,
  onNotify,
}: PortefeuilleViewProps) {
  const positions = useMemo(() => companies.filter((c) => c.inPortfolio), [companies]);

  // Recherche, filtre famille et tri du tableau
  const [tableQuery, setTableQuery] = useState('');
  const [familyFilter, setFamilyFilter] = useState<'Toutes' | AssetFamily>('Toutes');
  const [sortKey, setSortKey] = useState<'name' | 'valEur' | 'pnlPct' | 'weight' | 'targetSizing'>('valEur');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Modale ajout manuel
  const [addOpen, setAddOpen] = useState(false);
  const [addTicker, setAddTicker] = useState('');
  const [addName, setAddName] = useState('');
  const [addCurrency, setAddCurrency] = useState('EUR');
  const [addFamily, setAddFamily] = useState<AssetFamily>('Bénéfices');
  const [addSector, setAddSector] = useState('Technologie');
  const [addQty, setAddQty] = useState('10');
  const [addPru, setAddPru] = useState('');
  const [addPrice, setAddPrice] = useState('');
  const [addSizing, setAddSizing] = useState<number>(5);
  const [adding, setAdding] = useState(false);

  // Modale import Excel / CSV
  const [importOpen, setImportOpen] = useState(false);
  const [rawImportRows, setRawImportRows] = useState<Array<Record<string, unknown>>>([]);
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [columnMap, setColumnMap] = useState<Record<MappingField, string>>({
    ticker: '',
    name: '',
    qty: '',
    pru: '',
    currentPrice: '',
    currency: '',
    family: '',
    sector: '',
    targetSizing: '',
  });
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // Calculs consolidés en EUR (valeurs individuelles affichées dans leur devise native)
  const metrics = useMemo(() => {
    let totalValEur = 0;
    let totalCostEur = 0;
    let weightedReturnNumerator = 0;

    const familyTotalsEur: Record<AssetFamily, number> = {
      Bénéfices: 0,
      Actifs: 0,
      'Fonds propres': 0,
      Promesse: 0,
    };

    const rowData = positions.map((c) => {
      const qty = Number(c.qty) || 0;
      const pru = Number(c.pru) || 0;
      const price = Number(c.currentPrice) || 0;
      const valNative = qty * price;
      const costNative = qty * pru;
      const pnlNative = valNative - costNative;
      const pnlPct = costNative > 0 ? (pnlNative / costNative) * 100 : 0;
      const valEur = toEur(valNative, c.currency, fxRates);
      const costEur = toEur(costNative, c.currency, fxRates);

      totalValEur += valEur;
      totalCostEur += costEur;
      familyTotalsEur[c.family] += valEur;

      const expectedCagr = c.savedValuation?.baseCagr ?? 10;
      weightedReturnNumerator += valEur * expectedCagr;

      return {
        company: c,
        valNative,
        costNative,
        pnlNative,
        pnlPct,
        valEur,
      };
    });

    const totalPnlEur = totalValEur - totalCostEur;
    const totalPnlPct = totalCostEur > 0 ? (totalPnlEur / totalCostEur) * 100 : 0;
    const weightedReturn = totalValEur > 0 ? weightedReturnNumerator / totalValEur : 0;

    const donutData = ASSET_FAMILIES.map((fam) => ({
      name: fam,
      value: Number(familyTotalsEur[fam].toFixed(2)),
      color: FAMILY_COLORS[fam],
    })).filter((d) => d.value > 0);

    const sizingData = rowData.map((r) => ({
      ticker: r.company.ticker,
      reel: totalValEur > 0 ? Number(((r.valEur / totalValEur) * 100).toFixed(1)) : 0,
      prevu: Number(r.company.targetSizing) || 0,
    }));

    return {
      totalValEur,
      totalCostEur,
      totalPnlEur,
      totalPnlPct,
      weightedReturn,
      rowData,
      donutData,
      sizingData,
    };
  }, [positions, fxRates]);

  const visibleRows = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    const filtered = metrics.rowData.filter((r) => {
      if (familyFilter !== 'Toutes' && r.company.family !== familyFilter) return false;
      if (!q) return true;
      return (
        r.company.name.toLowerCase().includes(q) ||
        r.company.ticker.toLowerCase().includes(q) ||
        r.company.sector.toLowerCase().includes(q)
      );
    });
    const sorted = [...filtered].sort((a, b) => {
      const wA = metrics.totalValEur > 0 ? (a.valEur / metrics.totalValEur) * 100 : 0;
      const wB = metrics.totalValEur > 0 ? (b.valEur / metrics.totalValEur) * 100 : 0;
      let diff = 0;
      if (sortKey === 'name') diff = a.company.name.localeCompare(b.company.name, 'fr');
      else if (sortKey === 'valEur') diff = a.valEur - b.valEur;
      else if (sortKey === 'pnlPct') diff = a.pnlPct - b.pnlPct;
      else if (sortKey === 'weight') diff = wA - wB;
      else if (sortKey === 'targetSizing') diff = a.company.targetSizing - b.company.targetSizing;
      return sortDir === 'asc' ? diff : -diff;
    });
    return sorted;
  }, [metrics.rowData, metrics.totalValEur, tableQuery, familyFilter, sortKey, sortDir]);

  function toggleSort(key: typeof sortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  }

  function handleExportCsv() {
    if (metrics.rowData.length === 0) return;
    const headers = [
      'Ticker',
      'Nom',
      'Famille',
      'Secteur',
      'Devise',
      'Quantite',
      'PRU',
      'Prix actuel',
      'Valeur devise',
      'Poids reel (%)',
      'Sizing prevu (%)',
    ];
    const escape = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      headers.join(';'),
      ...metrics.rowData.map((r) => {
        const weight = metrics.totalValEur > 0 ? (r.valEur / metrics.totalValEur) * 100 : 0;
        return [
          r.company.ticker,
          r.company.name,
          r.company.family,
          r.company.sector,
          r.company.currency,
          r.company.qty,
          r.company.pru,
          r.company.currentPrice,
          r.valNative.toFixed(2),
          weight.toFixed(2),
          r.company.targetSizing,
        ]
          .map(escape)
          .join(';');
      }),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portefeuille-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Portefeuille exporté au format CSV.', 'success');
  }

  const foreignCurrencies = useMemo(() => {
    return Array.from(
      new Set(positions.map((p) => p.currency.toUpperCase()).filter((c) => c !== 'EUR'))
    );
  }, [positions]);

  const mappedPreviewRows: ImportDraftRow[] = useMemo(() => {
    if (!columnMap.ticker || rawImportRows.length === 0) return [];
    const parsed: ImportDraftRow[] = [];
    for (const raw of rawImportRows) {
      const ticker = sanitizeTicker(String(raw[columnMap.ticker] ?? ''));
      if (!ticker) continue;
      const name = columnMap.name ? String(raw[columnMap.name] ?? '').trim() || ticker : ticker;
      const qty = columnMap.qty ? Math.max(0, parseLocaleNumber(raw[columnMap.qty])) : 1;
      const pru = columnMap.pru ? Math.max(0, parseLocaleNumber(raw[columnMap.pru])) : 0;
      const currentPrice = columnMap.currentPrice
        ? Math.max(0, parseLocaleNumber(raw[columnMap.currentPrice]))
        : pru;
      const rawCurr = columnMap.currency ? String(raw[columnMap.currency] ?? '').trim().toUpperCase() : '';
      const currency = rawCurr.length >= 3 && rawCurr.length <= 5 ? rawCurr : ticker.endsWith('.PA') || ticker.endsWith('.AS') || ticker.endsWith('.DE') ? 'EUR' : ticker.endsWith('.L') ? 'GBP' : 'USD';

      parsed.push({
        ticker,
        name,
        family: columnMap.family ? matchFamily(raw[columnMap.family]) : 'Bénéfices',
        sector: columnMap.sector ? matchSector(raw[columnMap.sector]) : 'Technologie',
        qty,
        pru: pru || currentPrice,
        currentPrice: currentPrice || pru,
        currency,
        targetSizing: columnMap.targetSizing ? matchSizing(raw[columnMap.targetSizing]) : 5,
      });
    }
    return parsed;
  }, [rawImportRows, columnMap]);

  function fillAddFormFromSearch(stock: SelectedStockPayload) {
    setAddTicker(stock.symbol);
    setAddName(stock.name);
    setAddCurrency(stock.currency);
    setAddSector(stock.sector);
    if (stock.price > 0) {
      setAddPrice(String(stock.price));
      if (!addPru) setAddPru(String(stock.price));
    }
    setAddOpen(true);
  }

  async function submitAddPosition(e: React.FormEvent) {
    e.preventDefault();
    const ticker = sanitizeTicker(addTicker);
    if (!ticker) {
      onNotify('Veuillez indiquer un ticker valide.', 'error');
      return;
    }
    const price = Math.max(0, parseLocaleNumber(addPrice));
    const pru = Math.max(0, parseLocaleNumber(addPru) || price);
    const qty = Math.max(0, parseLocaleNumber(addQty));

    setAdding(true);
    try {
      await onAddPosition({
        ticker,
        name: addName.trim() || ticker,
        currency: addCurrency.trim().toUpperCase() || 'EUR',
        family: addFamily,
        sector: addSector,
        qty,
        pru,
        currentPrice: price || pru,
        targetSizing: addSizing,
      });
      setAddOpen(false);
      setAddTicker('');
      setAddName('');
      setAddPru('');
      setAddPrice('');
      setAddQty('10');
    } finally {
      setAdding(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const buffer = ev.target?.result;
        if (!buffer) throw new Error('Fichier vide.');
        const wb = XLSX.read(new Uint8Array(buffer as ArrayBuffer), { type: 'array' });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) throw new Error('Aucune feuille trouvée dans le fichier.');
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
          defval: '',
        });
        if (rows.length === 0) {
          setImportError('Le fichier ne contient aucune ligne exploitable.');
          return;
        }
        const headers = Object.keys(rows[0]);
        setRawImportRows(rows);
        setImportHeaders(headers);
        setColumnMap(autoDetectMapping(headers));
      } catch (err) {
        setImportError(
          err instanceof Error ? err.message : 'Impossible de lire ce fichier Excel ou CSV.'
        );
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  }

  async function confirmImport() {
    if (mappedPreviewRows.length === 0) {
      setImportError('Associez au moins une colonne ticker contenant des données valides.');
      return;
    }
    setImporting(true);
    try {
      await onImportRows(importMode, mappedPreviewRows);
      setImportOpen(false);
      setRawImportRows([]);
      setImportHeaders([]);
    } finally {
      setImporting(false);
    }
  }

  const mappingLabels: Array<{ field: MappingField; label: string; required?: boolean }> = [
    { field: 'ticker', label: 'Ticker / symbole', required: true },
    { field: 'name', label: 'Nom de l’entreprise' },
    { field: 'qty', label: 'Quantité' },
    { field: 'pru', label: 'PRU' },
    { field: 'currentPrice', label: 'Prix actuel' },
    { field: 'currency', label: 'Devise' },
    { field: 'family', label: 'Famille d’actif' },
    { field: 'sector', label: 'Secteur d’activité' },
    { field: 'targetSizing', label: 'Sizing prévu' },
  ];

  return (
    <div className="animate-view space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy tracking-tight">Portefeuille</h1>
          <p className="text-sm text-muted mt-1">
            Chaque ligne reste affichée dans sa devise d'origine ; les totaux et poids réels sont consolidés en EUR.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefreshAllPrices}
            disabled={refreshingPrices || positions.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {refreshingPrices ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-accent" />
            )}
            Actualiser les cours
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter une position
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={positions.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-accent" />
            Exporter CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setImportError(null);
              setImportOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Importer Excel / CSV
          </button>
        </div>
      </div>

      {/* Barre de recherche mondiale pour ajouter rapidement une action */}
      <StockSearchInput
        placeholder="Rechercher une entreprise mondiale à ajouter au portefeuille (ex. ASML, LVMH, Microsoft)…"
        onSelect={fillAddFormFromSearch}
      />

      {positions.length === 0 ? (
        <div className="bg-white border border-line rounded-xl p-10 text-center space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-navy">Aucune position en portefeuille</h2>
            <p className="text-sm text-muted max-w-md mx-auto">
              Importez un export Excel ou CSV de votre courtier, recherchez une première entreprise ci-dessus ou chargez quelques exemples pour découvrir l'outil.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              Importer un fichier Excel / CSV
            </button>
            <button
              type="button"
              onClick={onLoadDemo}
              disabled={demoLoading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {demoLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Charger les exemples de démonstration
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Hero Portefeuille Midnight Navy + jauge d'allocation par famille */}
          <div className="navy-hero text-white p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              <div>
                <div className="text-xs font-medium text-slate-300">Valeur totale (EUR)</div>
                <div className="text-3xl font-bold font-mono tabular-nums tracking-tight mt-1.5">
                  {formatMoney(metrics.totalValEur, 'EUR')}
                </div>
                <div className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                  Coût investi : {formatMoney(metrics.totalCostEur, 'EUR')}
                </div>
              </div>

              <div className="sm:border-l sm:border-white/10 sm:pl-6">
                <div className="text-xs font-medium text-slate-300">+/- latente totale</div>
                <div
                  className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${
                    metrics.totalPnlEur >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {metrics.totalPnlEur >= 0 ? '+' : ''}
                  {formatMoney(metrics.totalPnlEur, 'EUR')}
                </div>
                <div
                  className={`text-xs font-mono font-semibold tabular-nums mt-1 ${
                    metrics.totalPnlEur >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {formatPct(metrics.totalPnlPct)}
                </div>
              </div>

              <div className="lg:border-l lg:border-white/10 lg:pl-6">
                <div className="text-xs font-medium text-slate-300">Rendement pondéré attendu</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-sky-300 mt-1.5">
                  {metrics.weightedReturn.toFixed(1).replace('.', ',')} %
                  <span className="text-xs font-medium text-slate-300 ml-1">/an</span>
                </div>
                <div className="text-xs text-slate-400 mt-1">Horizon 5 ans (scénario base)</div>
              </div>

              <div className="sm:border-l sm:border-white/10 sm:pl-6">
                <div className="text-xs font-medium text-slate-300">Positions actives</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-white mt-1.5">
                  {positions.length}
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  {metrics.donutData.length} famille{metrics.donutData.length > 1 ? 's' : ''} couverte
                  {metrics.donutData.length > 1 ? 's' : ''}
                </div>
              </div>
            </div>

            {metrics.totalValEur > 0 && (
              <div className="space-y-2 pt-4 border-t border-white/10">
                <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-white/10">
                  {metrics.donutData.map((d) => {
                    const pct = (d.value / metrics.totalValEur) * 100;
                    return (
                      <div
                        key={d.name}
                        style={{ width: `${pct}%`, backgroundColor: d.color }}
                        title={`${d.name} : ${pct.toFixed(1)} %`}
                        className="h-full first:rounded-l-full last:rounded-r-full"
                      />
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
                  {metrics.donutData.map((d) => {
                    const pct = (d.value / metrics.totalValEur) * 100;
                    return (
                      <span key={d.name} className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-sm shrink-0"
                          style={{ backgroundColor: d.color }}
                          aria-hidden="true"
                        />
                        <span>{d.name}</span>
                        <span className="font-mono tabular-nums text-white font-semibold">
                          {pct.toFixed(0)} %
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {foreignCurrencies.length > 0 && (
            <div className="text-xs text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>Taux appliqués pour le total EUR :</span>
              {foreignCurrencies.map((curr, idx) => (
                <span key={curr} className="font-mono tabular-nums text-slate-700">
                  {idx > 0 && <span className="mr-2 text-slate-300">·</span>}1 {curr} ={' '}
                  {(fxRates[curr] ?? 1).toFixed(4).replace('.', ',')} EUR
                </span>
              ))}
              {fxUpdatedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>mis à jour le {formatShortDateTime(fxUpdatedAt)}</span>
                </>
              )}
            </div>
          )}

          {/* Graphiques Recharts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="bg-white border border-line rounded-xl p-5 lg:col-span-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-navy">Répartition par famille d'actif</h2>
                <span className="text-xs text-muted">EUR</span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={metrics.donutData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="47%"
                      innerRadius={56}
                      outerRadius={84}
                      paddingAngle={2}
                      stroke="#ffffff"
                      strokeWidth={2}
                    >
                      {metrics.donutData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown) => formatMoney(Number(val), 'EUR')}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                    />
                    <Legend
                      verticalAlign="bottom"
                      iconType="circle"
                      iconSize={8}
                      wrapperStyle={{ fontSize: '12px' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-line rounded-xl p-5 lg:col-span-7">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-navy">Poids réel vs sizing prévu</h2>
                <span className="text-xs text-muted">Exposition (%)</span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={metrics.sizingData}
                    layout="vertical"
                    margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis
                      type="number"
                      tickFormatter={(v) => `${v} %`}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                    />
                    <YAxis
                      type="category"
                      dataKey="ticker"
                      width={72}
                      tick={{ fontSize: 11, fill: '#0f172a', fontFamily: 'JetBrains Mono, monospace' }}
                    />
                    <Tooltip
                      formatter={(v: unknown) => `${Number(v).toFixed(1).replace('.', ',')} %`}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="reel" name="Poids réel (%)" fill="#1E3A5F" radius={[0, 4, 4, 0]} barSize={10} />
                    <Bar dataKey="prevu" name="Sizing prévu (%)" fill="#CBD5E1" radius={[0, 4, 4, 0]} barSize={10} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Tableau éditable avec recherche, filtres famille et tri cliquable */}
          <div className="bg-white border border-line rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(11,25,44,0.03)]">
            <div className="px-5 py-3.5 border-b border-line flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-sm font-semibold text-navy whitespace-nowrap">
                  Positions ({visibleRows.length})
                </h2>
                <div className="flex flex-wrap items-center gap-1">
                  {(['Toutes', ...ASSET_FAMILIES] as const).map((fam) => {
                    const active = familyFilter === fam;
                    return (
                      <button
                        key={fam}
                        type="button"
                        onClick={() => setFamilyFilter(fam)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-slate-100 text-accent font-semibold'
                            : 'text-muted hover:text-navy hover:bg-slate-50'
                        }`}
                      >
                        {fam}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="relative w-full lg:w-64">
                <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                  placeholder="Filtrer par nom, ticker, secteur…"
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[1080px]">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-line text-xs font-semibold text-muted">
                    <th className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-navy"
                      >
                        Entreprise
                        {sortKey === 'name' &&
                          (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                      </button>
                    </th>
                    <th className="px-2.5 py-3">Famille</th>
                    <th className="px-2.5 py-3">Secteur</th>
                    <th className="px-2.5 py-3 text-right">Quantité</th>
                    <th className="px-2.5 py-3 text-right">PRU</th>
                    <th className="px-2.5 py-3 text-right">Prix actuel</th>
                    <th className="px-2.5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('valEur')}
                        className="inline-flex items-center justify-end gap-1 hover:text-navy"
                      >
                        Valeur actuelle
                        {sortKey === 'valEur' &&
                          (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                      </button>
                    </th>
                    <th className="px-2.5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('pnlPct')}
                        className="inline-flex items-center justify-end gap-1 hover:text-navy"
                      >
                        +/- latente
                        {sortKey === 'pnlPct' &&
                          (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                      </button>
                    </th>
                    <th className="px-2.5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('weight')}
                        className="inline-flex items-center justify-end gap-1 hover:text-navy"
                      >
                        Poids réel
                        {sortKey === 'weight' &&
                          (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                      </button>
                    </th>
                    <th className="px-2.5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('targetSizing')}
                        className="inline-flex items-center justify-end gap-1 hover:text-navy"
                      >
                        Sizing prévu
                        {sortKey === 'targetSizing' &&
                          (sortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
                      </button>
                    </th>
                    <th className="px-3 py-3 text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleRows.map(({ company: c, valNative, pnlNative, pnlPct, valEur }) => {
                    const weight = metrics.totalValEur > 0 ? (valEur / metrics.totalValEur) * 100 : 0;
                    const overSized = weight > c.targetSizing + 1.5;

                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => onOpenThesis(c.id)}
                            className="text-left group"
                          >
                            <div className="font-semibold text-navy group-hover:text-accent transition-colors leading-tight">
                              {c.name}
                            </div>
                            <div className="text-xs text-muted mt-0.5 flex items-center gap-1.5">
                              <span className="font-mono">{c.ticker}</span>
                              <span aria-hidden="true">·</span>
                              <span>{c.currency}</span>
                            </div>
                          </button>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <select
                            value={c.family}
                            onChange={(e) =>
                              onUpdatePosition(c.id, { family: e.target.value as AssetFamily })
                            }
                            aria-label={`Famille de ${c.name}`}
                            className="px-2 py-1 text-xs font-medium rounded-md border border-line bg-white text-navy focus:outline-none focus:border-accent"
                          >
                            {ASSET_FAMILIES.map((f) => (
                              <option key={f} value={f}>
                                {f}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <select
                            value={c.sector}
                            onChange={(e) => onUpdatePosition(c.id, { sector: e.target.value })}
                            aria-label={`Secteur de ${c.name}`}
                            className="px-2 py-1 text-xs rounded-md border border-line bg-white text-slate-700 focus:outline-none focus:border-accent max-w-[140px]"
                          >
                            {SECTORS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="px-2.5 py-2.5 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={c.qty}
                            key={`qty-${c.id}-${c.qty}`}
                            onBlur={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              if (v !== c.qty) onUpdatePosition(c.id, { qty: v });
                            }}
                            className="w-20 px-2 py-1 text-right font-mono tabular-nums text-xs rounded-md border border-line bg-slate-50 focus:bg-white focus:border-accent"
                          />
                        </td>

                        <td className="px-2.5 py-2.5 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={c.pru}
                            key={`pru-${c.id}-${c.pru}`}
                            onBlur={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              if (v !== c.pru) onUpdatePosition(c.id, { pru: v });
                            }}
                            className="w-24 px-2 py-1 text-right font-mono tabular-nums text-xs rounded-md border border-line bg-slate-50 focus:bg-white focus:border-accent"
                          />
                        </td>

                        <td className="px-2.5 py-2.5 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            defaultValue={c.currentPrice}
                            key={`price-${c.id}-${c.currentPrice}`}
                            onBlur={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              if (v !== c.currentPrice) onUpdatePosition(c.id, { currentPrice: v });
                            }}
                            className="w-24 px-2 py-1 text-right font-mono tabular-nums text-xs font-semibold rounded-md border border-line bg-slate-50 focus:bg-white focus:border-accent"
                          />
                        </td>

                        <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-navy whitespace-nowrap">
                          {formatMoney(valNative, c.currency)}
                        </td>

                        <td
                          className={`px-2.5 py-2.5 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap ${
                            pnlNative >= 0 ? 'text-ok' : 'text-danger'
                          }`}
                        >
                          <div>
                            {pnlNative >= 0 ? '+' : ''}
                            {formatMoney(pnlNative, c.currency)}
                          </div>
                          <div className="text-[11px] font-medium">{formatPct(pnlPct)}</div>
                        </td>

                        <td
                          className={`px-2.5 py-2.5 text-right font-mono tabular-nums text-xs font-medium whitespace-nowrap ${
                            overSized ? 'text-warn font-semibold' : 'text-slate-700'
                          }`}
                        >
                          {weight.toFixed(1).replace('.', ',')} %
                        </td>

                        <td className="px-2.5 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              aria-label={`Diminuer le sizing prévu de ${c.name}`}
                              onClick={() =>
                                onUpdatePosition(c.id, {
                                  targetSizing: Math.max(0, Math.round((Number(c.targetSizing) || 0) - 1)),
                                })
                              }
                              className="w-6 h-6 inline-flex items-center justify-center rounded-md border border-line bg-white hover:bg-slate-100 text-navy font-mono text-xs font-bold transition-colors"
                            >
                              -
                            </button>
                            <span className="min-w-[38px] text-center font-mono tabular-nums text-xs font-semibold text-navy">
                              {c.targetSizing} %
                            </span>
                            <button
                              type="button"
                              aria-label={`Augmenter le sizing prévu de ${c.name}`}
                              onClick={() =>
                                onUpdatePosition(c.id, {
                                  targetSizing: Math.min(100, Math.round((Number(c.targetSizing) || 0) + 1)),
                                })
                              }
                              className="w-6 h-6 inline-flex items-center justify-center rounded-md border border-line bg-white hover:bg-slate-100 text-navy font-mono text-xs font-bold transition-colors"
                            >
                              +
                            </button>
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onDeletePosition(c.id)}
                            aria-label={`Retirer ${c.name} du portefeuille`}
                            className="p-1.5 text-slate-400 hover:text-danger rounded-md hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modale d'ajout manuel */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-line rounded-xl max-w-lg w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-navy">Ajouter une position</h2>
                <p className="text-xs text-muted mt-0.5">
                  Recherchez un titre pour pré-remplir le cours et la devise automatiquement.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-1 text-muted hover:text-navy"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <StockSearchInput
              label="Recherche rapide (base boursière gratuite)"
              placeholder="ex. Apple, ASML, LVMH…"
              onSelect={fillAddFormFromSearch}
            />

            <form onSubmit={submitAddPosition} className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-muted mb-1">Ticker</label>
                  <input
                    type="text"
                    required
                    value={addTicker}
                    onChange={(e) => setAddTicker(e.target.value.toUpperCase())}
                    placeholder="ex. MC.PA"
                    className="w-full px-2.5 py-2 rounded-lg border border-line font-mono uppercase focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Nom de l'entreprise</label>
                  <input
                    type="text"
                    value={addName}
                    onChange={(e) => setAddName(e.target.value)}
                    placeholder="ex. LVMH"
                    className="w-full px-2.5 py-2 rounded-lg border border-line focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Famille d'actif</label>
                  <select
                    value={addFamily}
                    onChange={(e) => setAddFamily(e.target.value as AssetFamily)}
                    className="w-full px-2.5 py-2 rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                  >
                    {ASSET_FAMILIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Secteur d'activité</label>
                  <select
                    value={addSector}
                    onChange={(e) => setAddSector(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                  >
                    {SECTORS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Quantité</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={addQty}
                    onChange={(e) => setAddQty(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-line font-mono tabular-nums focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Devise</label>
                  <input
                    type="text"
                    value={addCurrency}
                    onChange={(e) => setAddCurrency(e.target.value.toUpperCase().slice(0, 5))}
                    placeholder="EUR"
                    className="w-full px-2.5 py-2 rounded-lg border border-line font-mono uppercase focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">PRU</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={addPru}
                    onChange={(e) => setAddPru(e.target.value)}
                    placeholder="100,00"
                    className="w-full px-2.5 py-2 rounded-lg border border-line font-mono tabular-nums focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block font-medium text-muted mb-1">Prix actuel</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={addPrice}
                    onChange={(e) => setAddPrice(e.target.value)}
                    placeholder="110,00"
                    className="w-full px-2.5 py-2 rounded-lg border border-line font-mono tabular-nums focus:outline-none focus:border-accent"
                  />
                </div>
                <div className="col-span-2 flex items-center justify-between gap-3 pt-1">
                  <span className="font-medium text-muted">Sizing prévu</span>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Diminuer le sizing prévu"
                      onClick={() => setAddSizing((s) => Math.max(0, Math.round(s - 1)))}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-line bg-slate-50 hover:bg-slate-100 text-navy font-mono text-sm font-bold transition-colors"
                    >
                      -
                    </button>
                    <span className="min-w-[48px] text-center font-mono tabular-nums text-xs font-semibold text-navy">
                      {addSizing} %
                    </span>
                    <button
                      type="button"
                      aria-label="Augmenter le sizing prévu"
                      onClick={() => setAddSizing((s) => Math.min(100, Math.round(s + 1)))}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-line bg-slate-50 hover:bg-slate-100 text-navy font-mono text-sm font-bold transition-colors"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="px-4 py-2 rounded-lg border border-line text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={adding}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-60"
                >
                  {adding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Ajouter au portefeuille
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale d'import Excel / CSV avec mapping et choix fusionner / remplacer */}
      {importOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-line rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-navy">Importer un fichier Excel ou CSV</h2>
                <p className="text-xs text-muted mt-0.5">
                  Lecture locale dans votre navigateur (aucun fichier n'est envoyé vers un serveur tiers). Formats : .xlsx, .xls, .csv.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="p-1 text-muted hover:text-navy"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="border border-dashed border-slate-300 rounded-xl bg-slate-50/70 p-6 text-center space-y-3">
              <p className="text-xs text-slate-600">
                Sélectionnez un export de courtier contenant au minimum les tickers (ou symboles) et quantités.
              </p>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                Choisir un fichier
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>

            {importError && (
              <div className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-danger font-medium">
                {importError}
              </div>
            )}

            {importHeaders.length > 0 && (
              <div className="space-y-5">
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-navy">
                    Association des colonnes détectées ({rawImportRows.length} ligne{rawImportRows.length > 1 ? 's' : ''})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {mappingLabels.map(({ field, label, required }) => (
                      <div key={field}>
                        <label className="block text-[11px] font-medium text-muted mb-1">
                          {label} {required && <span className="text-danger">*</span>}
                        </label>
                        <select
                          value={columnMap[field]}
                          onChange={(e) =>
                            setColumnMap((prev) => ({ ...prev, [field]: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-line bg-white text-navy focus:outline-none focus:border-accent"
                        >
                          <option value="">Ignorer</option>
                          {importHeaders.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Choix explicite fusionner vs remplacer */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-navy">Mode d'importation</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setImportMode('merge')}
                      className={`p-3.5 text-left rounded-lg border transition-colors ${
                        importMode === 'merge'
                          ? 'border-accent bg-slate-50'
                          : 'border-line bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold text-navy">
                        Fusionner (recommandé)
                      </div>
                      <p className="text-[11px] text-muted mt-1 leading-relaxed">
                        Met à jour les positions existantes reconnues par leur ticker et ajoute les nouvelles lignes sans supprimer les autres.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      className={`p-3.5 text-left rounded-lg border transition-colors ${
                        importMode === 'replace'
                          ? 'border-danger bg-red-50/40'
                          : 'border-line bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold text-navy">
                        Remplacer le portefeuille
                      </div>
                      <p className="text-[11px] text-muted mt-1 leading-relaxed">
                        Retire du portefeuille toutes les lignes absentes de ce fichier (leurs thèses et historiques trimestriels restent conservés).
                      </p>
                    </button>
                  </div>
                </div>

                {/* Aperçu des lignes */}
                {mappedPreviewRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-navy">
                      Aperçu des 5 premières lignes ({mappedPreviewRows.length} valide{mappedPreviewRows.length > 1 ? 's' : ''})
                    </div>
                    <div className="border border-line rounded-lg overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-line text-muted">
                          <tr>
                            <th className="px-3 py-2">Ticker</th>
                            <th className="px-3 py-2">Nom</th>
                            <th className="px-3 py-2 text-right">Quantité</th>
                            <th className="px-3 py-2 text-right">PRU</th>
                            <th className="px-3 py-2 text-right">Prix</th>
                            <th className="px-3 py-2">Devise</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {mappedPreviewRows.slice(0, 5).map((r, i) => (
                            <tr key={`${r.ticker}-${i}`}>
                              <td className="px-3 py-2 font-mono font-medium text-navy">{r.ticker}</td>
                              <td className="px-3 py-2 text-slate-700">{r.name}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{r.qty}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{r.pru}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">{r.currentPrice}</td>
                              <td className="px-3 py-2 font-mono">{r.currency}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 rounded-lg border border-line text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Fermer
              </button>
              {importHeaders.length > 0 && (
                <button
                  type="button"
                  disabled={importing || mappedPreviewRows.length === 0}
                  onClick={confirmImport}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50"
                >
                  {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {importMode === 'merge'
                    ? `Fusionner ${mappedPreviewRows.length} ligne${mappedPreviewRows.length > 1 ? 's' : ''}`
                    : `Remplacer par ${mappedPreviewRows.length} ligne${mappedPreviewRows.length > 1 ? 's' : ''}`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
