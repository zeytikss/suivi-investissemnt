import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Bookmark,
  Clock,
  Cloud,
  FileText,
  LayoutGrid,
  Loader2,
  LogOut,
  Menu,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { CommandPalette } from './components/CommandPalette';
import { PortefeuilleView } from './components/PortefeuilleView';
import { SuiviView } from './components/SuiviView';
import { TheseView } from './components/TheseView';
import { Toast, type ToastMessage } from './components/Toast';
import { ValoView } from './components/ValoView';
import { WatchlistView } from './components/WatchlistView';
import {
  DEFAULT_FX_RATES_TO_EUR,
  defaultValMethodForFamily,
  defaultValParamsForFamily,
  formatMoney,
  sanitizeDocId,
  sanitizeTicker,
  todayIsoDate,
} from './lib/constants';
import { auth, signInWithGoogle, signOutUser, testConnection } from './lib/firebase';
import {
  applyPortfolioImport,
  batchUpdateCompanyPrices,
  createCompany,
  createCustomPrompt,
  createScreening,
  createSnapshot,
  createWatchlist,
  deleteCompanyDocContent,
  deleteCustomPrompt,
  deleteScreening,
  deleteSnapshot,
  deleteWatchlist,
  loadAllUserData,
  loadCompanyDocContent,
  loadCompanySnapshots,
  renameWatchlist,
  saveCompanyDocContent,
  seedDemoDataForUser,
  updateCompanyAdvancedAnalyses,
  updateCompanyDeepDiveFields,
  updateCompanyDocuments,
  updateCompanyKillSwitches,
  updateCompanyPortfolioFields,
  updateCompanyThesisFields,
  updateCompanyValuationFields,
  updateCustomPrompt,
  updatePreferencesFx,
  updateScreeningStatus,
  updateWatchlistItems,
} from './lib/firestoreService';
import {
  deleteDocumentFromVault,
  getDocumentFromVault,
  saveDocumentToVault,
} from './lib/documentVault';
import {
  loadLocalWorkspace,
  resetLocalWorkspace,
  saveLocalWorkspace,
} from './lib/localStore';
import { fetchFxRates, fetchStockProfile, fetchStockQuotes } from './lib/marketApi';
import type {
  AdvancedAnalysisEntry,
  AssetFamily,
  CompanyDocument,
  CompanyRecord,
  CustomLibraryPrompt,
  KillSwitch,
  QuarterlySnapshot,
  ScreeningRecord,
  StockQuoteResult,
  StockSearchResult,
  ViewId,
  WatchlistItem,
  WatchlistRecord,
} from './types/app';

const NAV_ITEMS: Array<{ id: ViewId; label: string; icon: typeof LayoutGrid }> = [
  { id: 'portefeuille', label: 'Portefeuille', icon: LayoutGrid },
  { id: 'watchlist', label: 'Watchlist', icon: Bookmark },
  { id: 'these', label: "Thèse d'investissement", icon: FileText },
  { id: 'valo', label: 'Valorisation', icon: BarChart3 },
  { id: 'suivi', label: 'Suivi trimestriel', icon: Clock },
];

export default function App() {
  const initialLocal = useMemo(() => loadLocalWorkspace(), []);

  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [companies, setCompanies] = useState<CompanyRecord[]>(initialLocal.companies);
  const [watchlists, setWatchlists] = useState<WatchlistRecord[]>(initialLocal.watchlists);
  const [screenings, setScreenings] = useState<ScreeningRecord[]>(initialLocal.screenings);
  const [customPrompts, setCustomPrompts] = useState<CustomLibraryPrompt[]>(
    initialLocal.customPrompts || []
  );
  const [localSnapshotsByCompany, setLocalSnapshotsByCompany] = useState<
    Record<string, QuarterlySnapshot[]>
  >(initialLocal.snapshotsByCompany);
  const [cloudSnapshots, setCloudSnapshots] = useState<QuarterlySnapshot[]>([]);
  const [fxRates, setFxRates] = useState<Record<string, number>>(initialLocal.fxRates);
  const [fxUpdatedAt, setFxUpdatedAt] = useState(initialLocal.fxUpdatedAt);

  const [activeView, setActiveView] = useState<ViewId>('portefeuille');
  const [activeCompanyId, setActiveCompanyId] = useState<string>(
    initialLocal.companies[0]?.id || ''
  );
  const [activeWatchlistId, setActiveWatchlistId] = useState<string>(
    initialLocal.watchlists[0]?.id || ''
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [loadingSnapshots, setLoadingSnapshots] = useState(false);
  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setSidebarOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ id: Date.now(), text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const copyText = useCallback(
    async (text: string, successMsg: string) => {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          notify(successMsg, 'success');
          return;
        }
      } catch {
        // Repli textarea ci-dessous
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        notify(successMsg, 'success');
      } catch {
        notify('Copie bloquée par le navigateur.', 'error');
      }
    },
    [notify]
  );

  const applyLocalState = useCallback((local: ReturnType<typeof loadLocalWorkspace>) => {
    setCompanies(local.companies);
    setWatchlists(local.watchlists);
    setScreenings(local.screenings);
    setCustomPrompts(local.customPrompts || []);
    setLocalSnapshotsByCompany(local.snapshotsByCompany);
    setFxRates({ ...DEFAULT_FX_RATES_TO_EUR, ...local.fxRates });
    setFxUpdatedAt(local.fxUpdatedAt || '');
    setActiveCompanyId((prev) =>
      prev && local.companies.some((c) => c.id === prev) ? prev : local.companies[0]?.id || ''
    );
    setActiveWatchlistId((prev) =>
      prev && local.watchlists.some((w) => w.id === prev) ? prev : local.watchlists[0]?.id || ''
    );
  }, []);

  const reloadUserData = useCallback(async (uid: string) => {
    setLoadingData(true);
    try {
      await testConnection();
      const data = await loadAllUserData(uid);
      setCompanies(data.companies);
      setWatchlists(data.watchlists);
      setScreenings(data.screenings);
      setCustomPrompts(data.customPrompts || []);
      if (data.preferences.fxRates) {
        setFxRates({ ...DEFAULT_FX_RATES_TO_EUR, ...data.preferences.fxRates });
      }
      if (data.preferences.fxUpdatedAt) {
        setFxUpdatedAt(data.preferences.fxUpdatedAt);
      }
      setActiveCompanyId((prev) =>
        prev && data.companies.some((c) => c.id === prev) ? prev : data.companies[0]?.id || ''
      );
      setActiveWatchlistId((prev) =>
        prev && data.watchlists.some((w) => w.id === prev) ? prev : data.watchlists[0]?.id || ''
      );
    } catch {
      notify('Impossible de charger les données cloud.', 'error');
    } finally {
      setLoadingData(false);
    }
  }, [notify]);

  // Écoute optionnelle d'une session Google existante ou ouverte manuellement
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        void reloadUserData(nextUser.uid);
      } else {
        setCloudSnapshots([]);
        applyLocalState(loadLocalWorkspace());
      }
    });
    return unsub;
  }, [reloadUserData, applyLocalState]);

  // Sauvegarde automatique locale dès qu'un changement survient hors session cloud
  useEffect(() => {
    if (user) return;
    saveLocalWorkspace({
      companies,
      snapshotsByCompany: localSnapshotsByCompany,
      watchlists,
      screenings,
      customPrompts,
      fxRates,
      fxUpdatedAt,
    });
  }, [user, companies, localSnapshotsByCompany, watchlists, screenings, customPrompts, fxRates, fxUpdatedAt]);

  // Chargement des snapshots cloud uniquement quand un compte Google est connecté sur l'onglet suivi
  useEffect(() => {
    if (!user || !activeCompanyId || activeView !== 'suivi') return;
    let cancelled = false;
    setLoadingSnapshots(true);
    loadCompanySnapshots(user.uid, activeCompanyId)
      .then((list) => {
        if (!cancelled) setCloudSnapshots(list);
      })
      .finally(() => {
        if (!cancelled) setLoadingSnapshots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, activeCompanyId, activeView]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) || companies[0] || null,
    [companies, activeCompanyId]
  );

  const visibleSnapshots = useMemo(() => {
    if (!activeCompany) return [];
    if (user) return cloudSnapshots;
    return localSnapshotsByCompany[activeCompany.id] || [];
  }, [user, activeCompany, cloudSnapshots, localSnapshotsByCompany]);

  async function handleGoogleSync() {
    setSigningIn(true);
    try {
      await signInWithGoogle();
      notify('Synchronisation cloud Google activée.', 'success');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        notify('Connexion Google annulée ou indisponible.', 'error');
      }
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSignOut() {
    await signOutUser();
    notify('Retour en mode local (navigateur).', 'info');
  }

  // Actualisation groupée des cours (portefeuille + watchlists) et taux FX EUR
  async function handleRefreshAllPrices() {
    setRefreshingPrices(true);
    try {
      const symbolsSet = new Set<string>();
      const currenciesSet = new Set<string>();

      for (const c of companies) {
        if (c.ticker) symbolsSet.add(c.ticker.toUpperCase());
        if (c.currency && c.currency.toUpperCase() !== 'EUR') {
          currenciesSet.add(c.currency.toUpperCase());
        }
      }
      for (const w of watchlists) {
        for (const it of w.items) {
          if (it.ticker) symbolsSet.add(it.ticker.toUpperCase());
          if (it.currency && it.currency.toUpperCase() !== 'EUR') {
            currenciesSet.add(it.currency.toUpperCase());
          }
        }
      }

      const [quotesRes, fxRes] = await Promise.all([
        symbolsSet.size > 0
          ? fetchStockQuotes(Array.from(symbolsSet))
          : Promise.resolve({
              quotes: {} as Record<string, StockQuoteResult>,
              missing: [] as string[],
              updatedAt: new Date().toISOString(),
            }),
        currenciesSet.size > 0
          ? fetchFxRates(Array.from(currenciesSet))
          : Promise.resolve({
              base: 'EUR' as const,
              rates: { EUR: 1 },
              fallback: false,
              updatedAt: new Date().toISOString(),
            }),
      ]);

      const mergedFx = { ...fxRates, ...fxRes.rates, EUR: 1 };
      setFxRates(mergedFx);
      setFxUpdatedAt(fxRes.updatedAt);
      if (user) {
        await updatePreferencesFx(user.uid, mergedFx, fxRes.updatedAt);
      }

      const companyUpdates: Array<{
        id: string;
        currentPrice: number;
        changePercent: number;
        lastPriceUpdate: string;
      }> = [];

      const nextCompanies = companies.map((c) => {
        const q = quotesRes.quotes[c.ticker.toUpperCase()];
        if (!q) return c;
        companyUpdates.push({
          id: c.id,
          currentPrice: q.price,
          changePercent: q.changePercent,
          lastPriceUpdate: q.updatedAt,
        });
        return {
          ...c,
          currentPrice: q.price,
          changePercent: q.changePercent,
          lastPriceUpdate: q.updatedAt,
        };
      });

      if (companyUpdates.length > 0) {
        setCompanies(nextCompanies);
        if (user) {
          await batchUpdateCompanyPrices(user.uid, companyUpdates);
        }
      }

      // Mise à jour des prix dans les watchlists
      const nextWatchlists: WatchlistRecord[] = [];
      for (const w of watchlists) {
        let changed = false;
        const nextItems = w.items.map((it) => {
          const q = quotesRes.quotes[it.ticker.toUpperCase()];
          if (!q) return it;
          changed = true;
          return {
            ...it,
            price: q.price,
            currency: q.currency,
            lastPriceUpdate: q.updatedAt,
          };
        });
        if (changed && user) {
          await updateWatchlistItems(user.uid, w.id, nextItems);
        }
        nextWatchlists.push({ ...w, items: nextItems });
      }
      setWatchlists(nextWatchlists);

      const updatedCount = Object.keys(quotesRes.quotes).length;
      if (fxRes.fallback) {
        notify(
          `${updatedCount} cours mis à jour (taux de change de repli utilisés).`,
          'info'
        );
      } else {
        notify(`${updatedCount} cours et taux de change EUR actualisés.`, 'success');
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur lors de l’actualisation des cours.',
        'error'
      );
    } finally {
      setRefreshingPrices(false);
    }
  }

  async function handleRefreshSinglePrice(company: CompanyRecord) {
    try {
      const res = await fetchStockQuotes([company.ticker]);
      const q = res.quotes[company.ticker.toUpperCase()];
      if (!q) {
        notify(`Aucun cours retourné pour ${company.ticker}.`, 'error');
        return;
      }
      const patch = {
        currentPrice: q.price,
        changePercent: q.changePercent,
        lastPriceUpdate: q.updatedAt,
      };
      setCompanies((prev) => prev.map((c) => (c.id === company.id ? { ...c, ...patch } : c)));
      if (user) {
        await updateCompanyValuationFields(user.uid, company.id, patch);
      }
      notify(`Cours de ${company.ticker} actualisé (${formatMoney(q.price, q.currency)}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Actualisation impossible.', 'error');
    }
  }

  async function handleLoadDemo() {
    setDemoLoading(true);
    try {
      if (user) {
        await seedDemoDataForUser(user.uid);
        await reloadUserData(user.uid);
        notify('Exemples de démonstration chargés dans votre compte.', 'success');
      } else {
        applyLocalState(resetLocalWorkspace());
        notify('Exemples de démonstration chargés en local.', 'success');
      }
    } finally {
      setDemoLoading(false);
    }
  }

  async function handleUpdatePosition(
    id: string,
    patch: Partial<Pick<CompanyRecord, 'family' | 'sector' | 'qty' | 'pru' | 'currentPrice' | 'targetSizing'>>
  ) {
    setCompanies((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    if (user) {
      await updateCompanyPortfolioFields(user.uid, id, patch);
    }
  }

  async function handleAddPosition(payload: {
    ticker: string;
    name: string;
    currency: string;
    family: AssetFamily;
    sector: string;
    qty: number;
    pru: number;
    currentPrice: number;
    targetSizing: number;
  }) {
    const ticker = sanitizeTicker(payload.ticker);
    const existing = companies.find((c) => c.ticker.toUpperCase() === ticker);

    if (existing) {
      const patch = {
        family: payload.family,
        sector: payload.sector,
        inPortfolio: true,
        qty: payload.qty,
        pru: payload.pru,
        currentPrice: payload.currentPrice,
        targetSizing: payload.targetSizing,
      };
      setCompanies((prev) => prev.map((c) => (c.id === existing.id ? { ...c, ...patch } : c)));
      if (user) {
        await updateCompanyPortfolioFields(user.uid, existing.id, patch);
      }
      notify(`${existing.name} mise à jour dans le portefeuille.`, 'success');
      return;
    }

    const newCompany: Omit<CompanyRecord, 'createdAt' | 'updatedAt'> = {
      id: sanitizeDocId(`${ticker}-${Date.now()}`),
      ownerId: user?.uid || 'local',
      ticker,
      name: payload.name,
      currency: payload.currency,
      family: payload.family,
      sector: payload.sector,
      inPortfolio: true,
      qty: payload.qty,
      pru: payload.pru,
      currentPrice: payload.currentPrice,
      changePercent: 0,
      lastPriceUpdate: new Date().toISOString(),
      targetSizing: payload.targetSizing,
      moat: 'À compléter.',
      bearCase: 'À compléter.',
      bearType: 'cyclique',
      upsell: '',
      valMethod: defaultValMethodForFamily(payload.family),
      valParams: defaultValParamsForFamily(payload.family),
      savedValuation: null,
      reportMd: `# 1. Verdict et variant perception\nFiche créée pour **${payload.name} (${ticker})**.\n\nComplétez votre analyse dans l'onglet édition markdown.`,
      killSwitches: [],
    };

    if (user) {
      await createCompany(user.uid, newCompany);
    }
    setCompanies((prev) => [...prev, newCompany].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
    if (!activeCompanyId) setActiveCompanyId(newCompany.id);
    notify(`${payload.name} ajoutée au portefeuille.`, 'success');
  }

  async function handleRemoveFromPortfolio(id: string) {
    setCompanies((prev) =>
      prev.map((c) => (c.id === id ? { ...c, inPortfolio: false, qty: 0 } : c))
    );
    if (user) {
      await updateCompanyPortfolioFields(user.uid, id, { inPortfolio: false, qty: 0 });
    }
    notify('Ligne retirée du portefeuille (thèse conservée).', 'info');
  }

  async function handleImportRows(
    mode: 'merge' | 'replace',
    rows: Array<{
      ticker: string;
      name: string;
      family: AssetFamily;
      sector: string;
      qty: number;
      pru: number;
      currentPrice: number;
      currency: string;
      targetSizing: number;
    }>
  ) {
    if (user) {
      const summary = await applyPortfolioImport(user.uid, mode, companies, rows, (row) => ({
        id: sanitizeDocId(`${row.ticker}-${Date.now()}`),
        ownerId: user.uid,
        ticker: row.ticker,
        name: row.name,
        currency: row.currency,
        family: row.family,
        sector: row.sector,
        inPortfolio: true,
        qty: row.qty,
        pru: row.pru,
        currentPrice: row.currentPrice,
        changePercent: 0,
        lastPriceUpdate: todayIsoDate(),
        targetSizing: row.targetSizing,
        moat: 'À compléter.',
        bearCase: 'À compléter.',
        bearType: 'cyclique',
        upsell: '',
        valMethod: defaultValMethodForFamily(row.family),
        valParams: defaultValParamsForFamily(row.family),
        savedValuation: null,
        reportMd: `# 1. Verdict et variant perception\nLigne importée pour **${row.name} (${row.ticker})**.`,
        killSwitches: [],
      }));
      await reloadUserData(user.uid);
      notify(
        `Import terminé : ${summary.added} ajoutée(s), ${summary.updated} mise(s) à jour${
          summary.removed > 0 ? `, ${summary.removed} retirée(s)` : ''
        }.`,
        'success'
      );
      return;
    }

    // Mode local
    const byTicker = new Map(companies.map((c) => [c.ticker.toUpperCase(), c]));
    const importedTickers = new Set<string>();
    const nextList = companies.map((c) => ({ ...c }));
    let added = 0;
    let updated = 0;
    let removed = 0;

    for (const row of rows) {
      const ticker = sanitizeTicker(row.ticker);
      if (!ticker) continue;
      importedTickers.add(ticker);
      const existing = byTicker.get(ticker);
      if (existing) {
        const idx = nextList.findIndex((c) => c.id === existing.id);
        if (idx >= 0) {
          nextList[idx] = {
            ...nextList[idx],
            family: row.family,
            sector: row.sector,
            inPortfolio: true,
            qty: row.qty,
            pru: row.pru,
            currentPrice: row.currentPrice,
            currency: row.currency || nextList[idx].currency,
            targetSizing: row.targetSizing,
          };
          updated += 1;
        }
      } else {
        const created: CompanyRecord = {
          id: sanitizeDocId(`${ticker}-${Date.now()}-${added}`),
          ownerId: 'local',
          ticker,
          name: row.name,
          currency: row.currency,
          family: row.family,
          sector: row.sector,
          inPortfolio: true,
          qty: row.qty,
          pru: row.pru,
          currentPrice: row.currentPrice,
          changePercent: 0,
          lastPriceUpdate: todayIsoDate(),
          targetSizing: row.targetSizing,
          moat: 'À compléter.',
          bearCase: 'À compléter.',
          bearType: 'cyclique',
          upsell: '',
          valMethod: defaultValMethodForFamily(row.family),
          valParams: defaultValParamsForFamily(row.family),
          savedValuation: null,
          reportMd: `# 1. Verdict et variant perception\nLigne importée pour **${row.name} (${ticker})**.`,
          killSwitches: [],
        };
        nextList.push(created);
        byTicker.set(ticker, created);
        added += 1;
      }
    }

    if (mode === 'replace') {
      for (let i = 0; i < nextList.length; i++) {
        const c = nextList[i];
        if (c.inPortfolio && !importedTickers.has(c.ticker.toUpperCase())) {
          nextList[i] = { ...c, inPortfolio: false, qty: 0 };
          removed += 1;
        }
      }
    }

    nextList.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    setCompanies(nextList);
    if (!activeCompanyId && nextList[0]) setActiveCompanyId(nextList[0].id);
    notify(
      `Import terminé : ${added} ajoutée(s), ${updated} mise(s) à jour${
        removed > 0 ? `, ${removed} retirée(s)` : ''
      }.`,
      'success'
    );
  }

  async function handleOpenOrCreateThesisFromWatchlist(item: {
    ticker: string;
    name: string;
    family: AssetFamily;
    sector: string;
    price: number;
    currency: string;
  }) {
    const ticker = sanitizeTicker(item.ticker);
    const existing = companies.find((c) => c.ticker.toUpperCase() === ticker);
    if (existing) {
      setActiveCompanyId(existing.id);
      setActiveView('these');
      return;
    }

    const created: Omit<CompanyRecord, 'createdAt' | 'updatedAt'> = {
      id: sanitizeDocId(`${ticker}-${Date.now()}`),
      ownerId: user?.uid || 'local',
      ticker,
      name: item.name,
      currency: item.currency || 'EUR',
      family: item.family,
      sector: item.sector,
      inPortfolio: false,
      qty: 0,
      pru: item.price,
      currentPrice: item.price,
      changePercent: 0,
      lastPriceUpdate: todayIsoDate(),
      targetSizing: 5,
      moat: 'À compléter.',
      bearCase: 'À compléter.',
      bearType: 'cyclique',
      upsell: '',
      valMethod: defaultValMethodForFamily(item.family),
      valParams: defaultValParamsForFamily(item.family),
      savedValuation: null,
      reportMd: `# 1. Verdict et variant perception\nFiche ouverte depuis la watchlist pour **${item.name} (${ticker})**.`,
      killSwitches: [],
    };
    if (user) {
      await createCompany(user.uid, created);
    }
    setCompanies((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
    setActiveCompanyId(created.id);
    setActiveView('these');
  }

  async function handleCreateWatchlist(name: string) {
    const newWl: WatchlistRecord = {
      id: sanitizeDocId(`wl-${Date.now()}`),
      ownerId: user?.uid || 'local',
      name,
      items: [],
    };
    if (user) {
      await createWatchlist(user.uid, newWl);
    }
    setWatchlists((prev) => [...prev, newWl]);
    setActiveWatchlistId(newWl.id);
    notify(`Watchlist « ${name} » créée.`, 'success');
  }

  async function handleRenameWatchlist(id: string, name: string) {
    setWatchlists((prev) => prev.map((w) => (w.id === id ? { ...w, name } : w)));
    if (user) {
      await renameWatchlist(user.uid, id, name);
    }
    notify('Watchlist renommée.', 'success');
  }

  async function handleDeleteWatchlist(id: string) {
    const remaining = watchlists.filter((w) => w.id !== id);
    if (user) {
      await deleteWatchlist(user.uid, id);
    }
    setWatchlists(remaining);
    setActiveWatchlistId(remaining[0]?.id || '');
    notify('Watchlist supprimée.', 'info');
  }

  async function handleUpdateWatchlistItems(id: string, items: WatchlistItem[]) {
    setWatchlists((prev) => prev.map((w) => (w.id === id ? { ...w, items } : w)));
    if (user) {
      await updateWatchlistItems(user.uid, id, items);
    }
  }

  async function handleSaveScreening(
    record: Omit<ScreeningRecord, 'id' | 'ownerId' | 'createdAt'>
  ) {
    const created: ScreeningRecord = {
      ...record,
      id: sanitizeDocId(`scr-${Date.now()}`),
      ownerId: user?.uid || 'local',
    };
    if (user) {
      await createScreening(user.uid, created);
    }
    setScreenings((prev) => [created, ...prev]);
  }

  async function handleUpdateScreeningStatus(
    id: string,
    status: 'archivé' | 'envoyé en watchlist'
  ) {
    setScreenings((prev) => prev.map((s) => (s.id === id ? { ...s, status } : s)));
    if (user) {
      await updateScreeningStatus(user.uid, id, status);
    }
  }

  async function handleDeleteScreening(id: string) {
    setScreenings((prev) => prev.filter((s) => s.id !== id));
    if (user) {
      await deleteScreening(user.uid, id);
    }
    notify('Screening supprimé de l’historique.', 'info');
  }

  async function handleUpdateThesis(
    patch: Partial<
      Pick<
        CompanyRecord,
        | 'family'
        | 'sector'
        | 'targetSizing'
        | 'moat'
        | 'bearCase'
        | 'bearType'
        | 'upsell'
        | 'thesisMd'
        | 'thesisData'
        | 'reportMd'
        | 'deepDiveData'
      >
    >
  ) {
    if (!activeCompany) return;
    setCompanies((prev) => prev.map((c) => (c.id === activeCompany.id ? { ...c, ...patch } : c)));
    if (user) {
      await updateCompanyThesisFields(user.uid, activeCompany.id, patch);
    }
  }

  async function handleUpdateValuation(
    patch: Partial<
      Pick<
        CompanyRecord,
        'currentPrice' | 'changePercent' | 'lastPriceUpdate' | 'valMethod' | 'valParams' | 'savedValuation'
      >
    >
  ) {
    if (!activeCompany) return;
    setCompanies((prev) => prev.map((c) => (c.id === activeCompany.id ? { ...c, ...patch } : c)));
    if (user) {
      await updateCompanyValuationFields(user.uid, activeCompany.id, patch);
    }
  }

  async function handleUpdateKillSwitches(list: KillSwitch[]) {
    if (!activeCompany) return;
    setCompanies((prev) =>
      prev.map((c) => (c.id === activeCompany.id ? { ...c, killSwitches: list } : c))
    );
    if (user) {
      await updateCompanyKillSwitches(user.uid, activeCompany.id, list);
    }
  }

  async function handleApplyDeepDive(
    patch: Partial<
      Pick<
        CompanyRecord,
        | 'moat'
        | 'bearCase'
        | 'bearType'
        | 'upsell'
        | 'thesisMd'
        | 'thesisData'
        | 'reportMd'
        | 'deepDiveData'
        | 'valMethod'
        | 'valParams'
        | 'savedValuation'
        | 'killSwitches'
      >
    >
  ) {
    if (!activeCompany) return;
    setCompanies((prev) => prev.map((c) => (c.id === activeCompany.id ? { ...c, ...patch } : c)));
    if (user) {
      await updateCompanyDeepDiveFields(user.uid, activeCompany.id, patch);
    }
  }

  async function handleUpdateDocuments(documents: CompanyDocument[]) {
    if (!activeCompany) return;
    setCompanies((prev) =>
      prev.map((c) => (c.id === activeCompany.id ? { ...c, documents } : c))
    );
    if (user) {
      await updateCompanyDocuments(user.uid, activeCompany.id, documents);
    }
  }

  async function handleSaveDocContent(
    companyId: string,
    docId: string,
    payload: { text: string; fileBlob?: Blob; fileName?: string; mimeType?: string }
  ): Promise<'cloud' | 'local'> {
    await saveDocumentToVault(companyId, docId, payload);
    if (user) {
      try {
        await saveCompanyDocContent(user.uid, companyId, docId, {
          text: payload.text,
          fileName: payload.fileName,
          mimeType: payload.mimeType,
        });
        return 'cloud';
      } catch {
        return 'local';
      }
    }
    return 'local';
  }

  async function handleLoadDocContent(
    companyId: string,
    docId: string
  ): Promise<{ text: string; fileBlob?: Blob; fileName?: string; mimeType?: string } | null> {
    const localEntry = await getDocumentFromVault(companyId, docId);
    if (localEntry?.text) {
      return {
        text: localEntry.text,
        fileBlob: localEntry.fileBlob,
        fileName: localEntry.fileName,
        mimeType: localEntry.mimeType,
      };
    }
    if (user) {
      const cloudText = await loadCompanyDocContent(user.uid, companyId, docId);
      if (cloudText) {
        void saveDocumentToVault(companyId, docId, { text: cloudText });
        return { text: cloudText };
      }
    }
    return null;
  }

  async function handleDeleteDocContent(companyId: string, docId: string): Promise<void> {
    await deleteDocumentFromVault(companyId, docId);
    if (user) {
      await deleteCompanyDocContent(user.uid, companyId, docId);
    }
  }

  async function handleSaveAnalyses(advancedAnalyses: AdvancedAnalysisEntry[]) {
    if (!activeCompany) return;
    setCompanies((prev) =>
      prev.map((c) => (c.id === activeCompany.id ? { ...c, advancedAnalyses } : c))
    );
    if (user) {
      await updateCompanyAdvancedAnalyses(user.uid, activeCompany.id, advancedAnalyses);
    }
  }

  async function handleCreateCustomPrompt(
    prompt: Omit<CustomLibraryPrompt, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ): Promise<CustomLibraryPrompt> {
    const id = sanitizeDocId(`prompt-${Date.now()}`);
    const created: CustomLibraryPrompt = {
      ...prompt,
      id,
      ownerId: user?.uid || 'local',
      category: prompt.category || 'Perso',
      subtitle: prompt.subtitle || '',
    };
    if (user) {
      await createCustomPrompt(user.uid, created);
    }
    setCustomPrompts((prev) =>
      [...prev, created].sort((a, b) => a.title.localeCompare(b.title, 'fr'))
    );
    return created;
  }

  async function handleUpdateCustomPrompt(
    promptId: string,
    patch: Pick<
      CustomLibraryPrompt,
      'title' | 'subtitle' | 'category' | 'template' | 'inputLabel' | 'inputPlaceholder'
    >
  ) {
    if (user) {
      await updateCustomPrompt(user.uid, promptId, patch);
    }
    setCustomPrompts((prev) =>
      prev
        .map((p) => (p.id === promptId ? { ...p, ...patch } : p))
        .sort((a, b) => a.title.localeCompare(b.title, 'fr'))
    );
  }

  async function handleDeleteCustomPrompt(promptId: string) {
    if (user) {
      await deleteCustomPrompt(user.uid, promptId);
    }
    setCustomPrompts((prev) => prev.filter((p) => p.id !== promptId));
  }

  async function handleCreateAndOpenCompanyFromSearch(item: StockSearchResult) {
    const ticker = sanitizeTicker(item.symbol);
    if (!ticker) return;
    const existing = companies.find((c) => c.ticker.toUpperCase() === ticker);
    if (existing) {
      setActiveCompanyId(existing.id);
      setActiveView('these');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    let price = 0;
    let currency = 'USD';
    let sector = item.sector || 'Technologie';
    let name = item.name || ticker;
    let changePercent = 0;

    try {
      const profile = await fetchStockProfile(ticker);
      price = profile.quote.price || 0;
      currency = profile.quote.currency || currency;
      name = profile.quote.name || name;
      changePercent = profile.quote.changePercent || 0;
      if (profile.sector) sector = profile.sector;
    } catch {
      // Crée le dossier même si la fiche temps réel est momentanément indisponible
    }

    const family: AssetFamily = sector === 'Finance' ? 'Fonds propres' : 'Bénéfices';
    const created: Omit<CompanyRecord, 'createdAt' | 'updatedAt'> = {
      id: sanitizeDocId(`${ticker}-${Date.now()}`),
      ownerId: user?.uid || 'local',
      ticker,
      name,
      currency,
      family,
      sector,
      inPortfolio: false,
      qty: 0,
      pru: price,
      currentPrice: price,
      changePercent,
      lastPriceUpdate: todayIsoDate(),
      targetSizing: 5,
      moat: 'À compléter.',
      bearCase: 'À compléter.',
      bearType: 'cyclique',
      upsell: '',
      valMethod: defaultValMethodForFamily(family),
      valParams: defaultValParamsForFamily(family),
      savedValuation: null,
      reportMd: '',
      killSwitches: [],
    };
    if (user) {
      await createCompany(user.uid, created);
    }
    setCompanies((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
    setActiveCompanyId(created.id);
    setActiveView('these');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    notify(`Dossier créé pour ${name} (${ticker}).`, 'success');
  }

  async function handleArchiveSnapshot(
    payload: Omit<QuarterlySnapshot, 'id' | 'ownerId' | 'companyId' | 'createdAt'>
  ) {
    if (!activeCompany) return;
    const snap: QuarterlySnapshot = {
      ...payload,
      id: sanitizeDocId(`snap-${Date.now()}`),
      ownerId: user?.uid || 'local',
      companyId: activeCompany.id,
    };
    if (user) {
      await createSnapshot(user.uid, activeCompany.id, snap);
      setCloudSnapshots((prev) => [snap, ...prev]);
    } else {
      setLocalSnapshotsByCompany((prev) => ({
        ...prev,
        [activeCompany.id]: [snap, ...(prev[activeCompany.id] || [])],
      }));
    }
  }

  async function handleDeleteSnapshot(snapshotId: string) {
    if (!activeCompany) return;
    if (user) {
      setCloudSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
      await deleteSnapshot(user.uid, activeCompany.id, snapshotId);
    } else {
      setLocalSnapshotsByCompany((prev) => ({
        ...prev,
        [activeCompany.id]: (prev[activeCompany.id] || []).filter((s) => s.id !== snapshotId),
      }));
    }
    notify('Snapshot supprimé.', 'info');
  }

  const showCompanyBanner =
    (activeView === 'these' || activeView === 'valo' || activeView === 'suivi') &&
    Boolean(activeCompany);

  return (
    <div className="min-h-screen workspace-canvas flex flex-col lg:flex-row">
      {/* En-tête mobile */}
      <header className="no-print lg:hidden sticky top-0 z-30 bg-[#0b192c] text-white px-4 py-3 flex items-center justify-between shadow-sm">
        <span className="font-display text-sm font-bold tracking-tight whitespace-nowrap">
          Pilotage investissement
        </span>
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="Ouvrir le menu"
          className="p-2 rounded-lg border border-white/15 text-white hover:bg-white/10"
        >
          <Menu className="w-4 h-4" />
        </button>
      </header>

      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="no-print lg:hidden fixed inset-0 bg-slate-950/55 z-40"
        />
      )}

      {/* Barre latérale Midnight Navy (256px desktop) */}
      <aside
        className={`no-print fixed lg:sticky top-0 left-0 z-50 h-screen w-64 shrink-0 bg-[#0b192c] text-slate-200 border-r border-white/10 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <svg
              width="26"
              height="26"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect width="28" height="28" rx="7" fill="#1e3a5f" />
              <path d="M7 19L12 13L16 16L21 9" stroke="#38bdf8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="21" cy="9" r="2" fill="#34d399" />
            </svg>
            <div className="font-display text-[15px] font-bold tracking-tight text-white truncate">
              Pilotage invest.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Fermer le menu"
            className="lg:hidden p-1 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-3.5 pt-4 pb-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-white/12 bg-white/6 hover:bg-white/10 text-xs text-slate-300 transition-colors"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 shrink-0 text-sky-300" />
              Aller vers…
            </span>
            <kbd className="font-mono text-[10px] text-slate-400 border border-white/15 rounded px-1 py-0.5">
              ⌘K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveView(id);
                  setSidebarOpen(false);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm transition-colors text-left whitespace-nowrap ${
                  active
                    ? 'bg-sky-500/18 text-white font-semibold ring-1 ring-inset ring-sky-400/25'
                    : 'text-slate-400 hover:bg-white/6 hover:text-white font-medium'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2.5 bg-slate-950/25">
          {user ? (
            <>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {user.displayName || 'Compte Google'}
                </div>
                <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-white/15 bg-white/8 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Déconnexion
              </button>
            </>
          ) : (
            <>
              <div className="text-[11px] text-slate-400">
                Mode local · sauvegardé sur cet appareil
              </div>
              <button
                type="button"
                onClick={handleGoogleSync}
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 text-xs font-semibold text-sky-100 transition-colors disabled:opacity-60"
              >
                {signingIn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-sky-300" />
                )}
                Synchroniser (Google)
              </button>
              <button
                type="button"
                onClick={handleLoadDemo}
                disabled={demoLoading}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-medium text-slate-400 hover:text-white hover:bg-white/8 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Réinitialiser la démo
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Zone de contenu principale */}
      <div className="flex-1 min-w-0 flex flex-col">
        {showCompanyBanner && activeCompany && (() => {
          const baseTarget = activeCompany.savedValuation?.baseVal;
          const upside =
            baseTarget && activeCompany.currentPrice > 0
              ? ((baseTarget - activeCompany.currentPrice) / activeCompany.currentPrice) * 100
              : null;
          return (
            <div className="no-print sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-line px-4 lg:px-8 py-2.5 lg:py-0 lg:h-[56px] lg:flex lg:items-center shadow-[0_1px_0_rgba(15,23,42,0.04)]">
              <div className="w-full max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-3 flex-wrap">
                  <label htmlFor="active-company-select" className="text-xs font-medium text-muted">
                    Dossier
                  </label>
                  <select
                    id="active-company-select"
                    value={activeCompany.id}
                    onChange={(e) => setActiveCompanyId(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-line bg-slate-50 text-sm font-semibold text-navy focus:outline-none focus:border-accent"
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.ticker})
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-muted">
                    {activeCompany.family} · {activeCompany.sector}
                  </span>
                </div>
                <div className="flex items-center gap-5 text-xs">
                  <div>
                    <span className="text-muted">Cours</span>{' '}
                    <span className="font-mono tabular-nums font-bold text-navy ml-1">
                      {formatMoney(activeCompany.currentPrice, activeCompany.currency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted">Base</span>{' '}
                    <span className="font-mono tabular-nums font-bold text-sky-800 ml-1">
                      {baseTarget
                        ? formatMoney(baseTarget, activeCompany.currency)
                        : '—'}
                    </span>
                    {upside !== null && (
                      <span
                        className={`font-mono tabular-nums font-bold ml-1.5 ${
                          upside >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {upside >= 0 ? '+' : ''}
                        {upside.toFixed(0)} %
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 lg:px-8 py-6">
          {loadingData ? (
            <div className="py-20 flex items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              Chargement de vos données cloud…
            </div>
          ) : activeView === 'portefeuille' ? (
            <PortefeuilleView
              companies={companies}
              fxRates={fxRates}
              fxUpdatedAt={fxUpdatedAt}
              refreshingPrices={refreshingPrices}
              onRefreshAllPrices={handleRefreshAllPrices}
              onUpdatePosition={handleUpdatePosition}
              onAddPosition={handleAddPosition}
              onDeletePosition={handleRemoveFromPortfolio}
              onOpenThesis={(id) => {
                setActiveCompanyId(id);
                setActiveView('these');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onImportRows={handleImportRows}
              onLoadDemo={handleLoadDemo}
              demoLoading={demoLoading}
              onNotify={notify}
            />
          ) : activeView === 'watchlist' ? (
            <WatchlistView
              watchlists={watchlists}
              activeWatchlistId={activeWatchlistId}
              screenings={screenings}
              refreshingPrices={refreshingPrices}
              onSelectWatchlist={setActiveWatchlistId}
              onCreateWatchlist={handleCreateWatchlist}
              onRenameWatchlist={handleRenameWatchlist}
              onDeleteWatchlist={handleDeleteWatchlist}
              onUpdateWatchlistItems={handleUpdateWatchlistItems}
              onRefreshAllPrices={handleRefreshAllPrices}
              onOpenOrCreateThesis={handleOpenOrCreateThesisFromWatchlist}
              onSaveScreening={handleSaveScreening}
              onUpdateScreeningStatus={handleUpdateScreeningStatus}
              onDeleteScreening={handleDeleteScreening}
              onCopyText={copyText}
              onNotify={notify}
            />
          ) : !activeCompany ? (
            <div className="bg-white border border-line rounded-xl p-10 text-center space-y-3">
              <h2 className="text-base font-semibold text-navy">Aucun dossier sélectionné</h2>
              <p className="text-sm text-muted">
                Ajoutez une entreprise dans le portefeuille ou la watchlist pour ouvrir sa thèse, sa valorisation ou son suivi trimestriel.
              </p>
              <button
                type="button"
                onClick={() => setActiveView('portefeuille')}
                className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
              >
                Aller au portefeuille
              </button>
            </div>
          ) : activeView === 'these' ? (
            <TheseView
              company={activeCompany}
              isCloudSynced={Boolean(user)}
              onUpdateThesis={handleUpdateThesis}
              onUpdateKillSwitches={handleUpdateKillSwitches}
              onApplyDeepDive={handleApplyDeepDive}
              onUpdateDocuments={handleUpdateDocuments}
              onSaveDocContent={handleSaveDocContent}
              onLoadDocContent={handleLoadDocContent}
              onDeleteDocContent={handleDeleteDocContent}
              onSaveAnalyses={handleSaveAnalyses}
              customPrompts={customPrompts}
              onCreateCustomPrompt={handleCreateCustomPrompt}
              onUpdateCustomPrompt={handleUpdateCustomPrompt}
              onDeleteCustomPrompt={handleDeleteCustomPrompt}
              onGoToValo={() => setActiveView('valo')}
              onCopyText={copyText}
              onNotify={notify}
            />
          ) : activeView === 'valo' ? (
            <ValoView
              company={activeCompany}
              onUpdateValuation={handleUpdateValuation}
              onRefreshSinglePrice={handleRefreshSinglePrice}
              onNotify={notify}
            />
          ) : (
            <SuiviView
              company={activeCompany}
              snapshots={visibleSnapshots}
              loadingSnapshots={loadingSnapshots}
              onUpdateKillSwitches={handleUpdateKillSwitches}
              onArchiveSnapshot={handleArchiveSnapshot}
              onDeleteSnapshot={handleDeleteSnapshot}
              onCopyText={copyText}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        companies={companies}
        onClose={() => setPaletteOpen(false)}
        onSelectView={(v) => {
          setActiveView(v);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onSelectCompany={(companyId, view = 'these') => {
          setActiveCompanyId(companyId);
          setActiveView(view);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onCreateAndOpenCompany={handleCreateAndOpenCompanyFromSearch}
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
