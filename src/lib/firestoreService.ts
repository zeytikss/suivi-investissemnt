import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_FX_RATES_TO_EUR,
  LIMITS,
  sanitizeDocId,
  sanitizeTicker,
  todayIsoDate,
} from './constants';
import { buildDemoSeed } from './demoData';
import { db, handleFirestoreError } from './firebase';
import {
  OperationType,
  type AdvancedAnalysisEntry,
  type CompanyDocument,
  type CompanyRecord,
  type CustomLibraryPrompt,
  type KillSwitch,
  type QuarterlySnapshot,
  type ScreeningRecord,
  type UserPreferences,
  type ValParam,
  type WatchlistItem,
  type WatchlistRecord,
} from '../types/app';

function cleanStr(val: string | undefined | null, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function cleanNum(val: number | undefined | null, min = 0, max = 10000000): number {
  const n = Number(val);
  if (Number.isNaN(n) || !Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function cleanCurrency(raw: string | undefined | null): string {
  const c = String(raw || 'EUR')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, LIMITS.currencyMax);
  return c.length >= 3 ? c : 'EUR';
}

function cleanValParams(params: ValParam[]): ValParam[] {
  return params.slice(0, LIMITS.valParamsMax).map((p) => ({
    id: cleanStr(p.id, 30),
    label: cleanStr(p.label, 80),
    auto: Number(p.auto) || 0,
    override: p.override === null || p.override === undefined || Number.isNaN(Number(p.override)) ? null : Number(p.override),
    justification: cleanStr(p.justification, 500),
    date: cleanStr(p.date, 20),
  }));
}

function cleanKillSwitches(list: KillSwitch[]): KillSwitch[] {
  return list.slice(0, LIMITS.killSwitchesMax).map((ks) => ({
    id: cleanStr(ks.id, 40),
    name: cleanStr(ks.name, 120),
    value: cleanStr(ks.value, 80),
    threshold: cleanStr(ks.threshold, 120),
    status: ks.status === 'orange' || ks.status === 'rouge' ? ks.status : 'vert',
    log: Array.isArray(ks.log)
      ? ks.log.slice(-20).map((entry) => ({
          date: cleanStr(entry.date, 20),
          note: cleanStr(entry.note, 500),
        }))
      : [],
  }));
}

function cleanDocuments(list: CompanyDocument[] | undefined): CompanyDocument[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMITS.documentsMax).map((d) => ({
    id: cleanStr(d.id, 64),
    title: cleanStr(d.title, 180),
    formType: cleanStr(d.formType, 30),
    filingDate: cleanStr(d.filingDate, 20),
    sourceType:
      d.sourceType === 'sec_edgar' || d.sourceType === 'upload' || d.sourceType === 'paste'
        ? d.sourceType
        : 'paste',
    ...(d.url && /^https:\/\//.test(d.url) ? { url: cleanStr(d.url, 400) } : {}),
    ...(d.fileName ? { fileName: cleanStr(d.fileName, 140) } : {}),
    ...(d.mimeType ? { mimeType: cleanStr(d.mimeType, 100) } : {}),
    ...(typeof d.fileSizeBytes === 'number' && Number.isFinite(d.fileSizeBytes)
      ? { fileSizeBytes: cleanNum(d.fileSizeBytes, 0, 60_000_000) }
      : {}),
    charCount: cleanNum(d.charCount, 0, 50_000_000),
    ...(d.includeInAnalysis !== undefined ? { includeInAnalysis: Boolean(d.includeInAnalysis) } : {}),
    ...(d.hasStoredText !== undefined ? { hasStoredText: Boolean(d.hasStoredText) } : {}),
    ...(d.hasStoredFile !== undefined ? { hasStoredFile: Boolean(d.hasStoredFile) } : {}),
    ...(d.storedLocation === 'local' || d.storedLocation === 'cloud'
      ? { storedLocation: d.storedLocation }
      : {}),
    ...(d.notes ? { notes: cleanStr(d.notes, 600) } : {}),
    addedAt: cleanStr(d.addedAt, 40),
    summaries: Array.isArray(d.summaries)
      ? d.summaries.slice(0, 8).map((s) => ({
          preset: s.preset,
          label: cleanStr(s.label, 80),
          contentMd: cleanStr(s.contentMd, 16000),
          date: cleanStr(s.date, 20),
        }))
      : [],
  }));
}

function cleanAdvancedAnalyses(list: AdvancedAnalysisEntry[] | undefined): AdvancedAnalysisEntry[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMITS.advancedAnalysesMax).map((a) => ({
    id: cleanStr(a.id, 64),
    promptKey: a.promptKey,
    title: cleanStr(a.title, 160),
    date: cleanStr(a.date, 20),
    ...(a.inputs ? { inputs: cleanStr(a.inputs, 4000) } : {}),
    contentMd: cleanStr(a.contentMd, 30000),
  }));
}

function cleanWatchlistItems(items: WatchlistItem[]): WatchlistItem[] {
  return items.slice(0, LIMITS.watchlistItemsMax).map((it) => ({
    ticker: sanitizeTicker(it.ticker || 'TITRE'),
    name: cleanStr(it.name || it.ticker, LIMITS.nameMax),
    family: it.family,
    sector: cleanStr(it.sector || 'Technologie', LIMITS.sectorMax),
    price: cleanNum(it.price, 0, 10000000),
    currency: cleanCurrency(it.currency || 'EUR'),
    verdict: cleanStr(it.verdict, 200),
    date: cleanStr(it.date || todayIsoDate(), LIMITS.dateMax),
    lastPriceUpdate: cleanStr(it.lastPriceUpdate, LIMITS.lastPriceUpdateMax),
  }));
}

// --- Préférences utilisateur ---
export async function loadOrCreatePreferences(uid: string): Promise<UserPreferences> {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserPreferences;
    }
    const payload = {
      ownerId: uid,
      baseCurrency: 'EUR' as const,
      fxRates: { ...DEFAULT_FX_RATES_TO_EUR },
      fxUpdatedAt: '',
      demoSeeded: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      ownerId: uid,
      baseCurrency: 'EUR',
      fxRates: { ...DEFAULT_FX_RATES_TO_EUR },
      fxUpdatedAt: '',
      demoSeeded: false,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function updatePreferencesFx(
  uid: string,
  fxRates: Record<string, number>,
  fxUpdatedAt: string
): Promise<void> {
  const path = `users/${uid}/settings/preferences`;
  try {
    await updateDoc(doc(db, 'users', uid, 'settings', 'preferences'), {
      fxRates,
      fxUpdatedAt: cleanStr(fxUpdatedAt, LIMITS.lastPriceUpdateMax),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Chargement initial complet (borné par limit) ---
export async function loadAllUserData(uid: string): Promise<{
  preferences: UserPreferences;
  companies: CompanyRecord[];
  watchlists: WatchlistRecord[];
  screenings: ScreeningRecord[];
  customPrompts: CustomLibraryPrompt[];
}> {
  const preferences = await loadOrCreatePreferences(uid);

  let companies: CompanyRecord[] = [];
  const companiesPath = `users/${uid}/companies`;
  try {
    const q = query(
      collection(db, 'users', uid, 'companies'),
      where('ownerId', '==', uid),
      limit(150)
    );
    const snap = await getDocs(q);
    companies = snap.docs.map((d) => ({ ...(d.data() as CompanyRecord), id: d.id }));
    companies.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, companiesPath);
  }

  let watchlists: WatchlistRecord[] = [];
  const watchlistsPath = `users/${uid}/watchlists`;
  try {
    const q = query(
      collection(db, 'users', uid, 'watchlists'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    watchlists = snap.docs.map((d) => ({ ...(d.data() as WatchlistRecord), id: d.id }));
    watchlists.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, watchlistsPath);
  }

  let screenings: ScreeningRecord[] = [];
  const screeningsPath = `users/${uid}/screenings`;
  try {
    const q = query(
      collection(db, 'users', uid, 'screenings'),
      where('ownerId', '==', uid),
      orderBy('date', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    screenings = snap.docs.map((d) => ({ ...(d.data() as ScreeningRecord), id: d.id }));
  } catch {
    // Repli sans orderBy si l'index n'est pas encore requis
    try {
      const qFallback = query(
        collection(db, 'users', uid, 'screenings'),
        where('ownerId', '==', uid),
        limit(100)
      );
      const snap = await getDocs(qFallback);
      screenings = snap.docs.map((d) => ({ ...(d.data() as ScreeningRecord), id: d.id }));
      screenings.sort((a, b) => b.date.localeCompare(a.date));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, screeningsPath);
    }
  }

  let customPrompts: CustomLibraryPrompt[] = [];
  const promptsPath = `users/${uid}/customPrompts`;
  try {
    const q = query(
      collection(db, 'users', uid, 'customPrompts'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    customPrompts = snap.docs.map((d) => ({ ...(d.data() as CustomLibraryPrompt), id: d.id }));
    customPrompts.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, promptsPath);
  }

  return { preferences, companies, watchlists, screenings, customPrompts };
}

// --- Chargement des snapshots d'un dossier ---
export async function loadCompanySnapshots(
  uid: string,
  companyId: string
): Promise<QuarterlySnapshot[]> {
  const path = `users/${uid}/companies/${companyId}/snapshots`;
  try {
    const q = query(
      collection(db, 'users', uid, 'companies', companyId, 'snapshots'),
      where('ownerId', '==', uid),
      limit(80)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ ...(d.data() as QuarterlySnapshot), id: d.id }));
    list.sort((a, b) => b.date.localeCompare(a.date));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Dossiers / Positions ---
export async function createCompany(uid: string, company: Omit<CompanyRecord, 'createdAt' | 'updatedAt'>): Promise<void> {
  const id = sanitizeDocId(company.id || `${company.ticker}-${Date.now()}`);
  const path = `users/${uid}/companies/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'companies', id), {
      ownerId: uid,
      ticker: sanitizeTicker(company.ticker),
      name: cleanStr(company.name, LIMITS.nameMax),
      currency: cleanCurrency(company.currency),
      family: company.family,
      sector: cleanStr(company.sector, LIMITS.sectorMax),
      inPortfolio: Boolean(company.inPortfolio),
      qty: cleanNum(company.qty, 0, 100000000),
      pru: cleanNum(company.pru, 0, 10000000),
      currentPrice: cleanNum(company.currentPrice, 0, 10000000),
      changePercent: cleanNum(company.changePercent ?? 0, -100, 10000),
      lastPriceUpdate: cleanStr(company.lastPriceUpdate, LIMITS.lastPriceUpdateMax),
      targetSizing: cleanNum(company.targetSizing, 0, 100),
      moat: cleanStr(company.moat, LIMITS.moatMax),
      bearCase: cleanStr(company.bearCase, LIMITS.bearCaseMax),
      bearType: company.bearType === 'structurel' ? 'structurel' : 'cyclique',
      upsell: cleanStr(company.upsell, LIMITS.upsellMax),
      valMethod: company.valMethod,
      valParams: cleanValParams(company.valParams),
      savedValuation: company.savedValuation ?? null,
      reportMd: cleanStr(company.reportMd, LIMITS.reportMdMax),
      killSwitches: cleanKillSwitches(company.killSwitches),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCompanyPortfolioFields(
  uid: string,
  companyId: string,
  patch: Partial<
    Pick<
      CompanyRecord,
      'family' | 'sector' | 'inPortfolio' | 'qty' | 'pru' | 'currentPrice' | 'changePercent' | 'lastPriceUpdate' | 'targetSizing'
    >
  >
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.family !== undefined) cleanPatch.family = patch.family;
  if (patch.sector !== undefined) cleanPatch.sector = cleanStr(patch.sector, LIMITS.sectorMax);
  if (patch.inPortfolio !== undefined) cleanPatch.inPortfolio = Boolean(patch.inPortfolio);
  if (patch.qty !== undefined) cleanPatch.qty = cleanNum(patch.qty, 0, 100000000);
  if (patch.pru !== undefined) cleanPatch.pru = cleanNum(patch.pru, 0, 10000000);
  if (patch.currentPrice !== undefined) cleanPatch.currentPrice = cleanNum(patch.currentPrice, 0, 10000000);
  if (patch.changePercent !== undefined) cleanPatch.changePercent = cleanNum(patch.changePercent, -100, 10000);
  if (patch.lastPriceUpdate !== undefined) cleanPatch.lastPriceUpdate = cleanStr(patch.lastPriceUpdate, LIMITS.lastPriceUpdateMax);
  if (patch.targetSizing !== undefined) cleanPatch.targetSizing = cleanNum(patch.targetSizing, 0, 100);

  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanyThesisFields(
  uid: string,
  companyId: string,
  patch: Partial<
    Pick<
      CompanyRecord,
      'family' | 'sector' | 'targetSizing' | 'moat' | 'bearCase' | 'bearType' | 'upsell' | 'thesisMd' | 'thesisData' | 'reportMd' | 'deepDiveData'
    >
  >
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.family !== undefined) cleanPatch.family = patch.family;
  if (patch.sector !== undefined) cleanPatch.sector = cleanStr(patch.sector, LIMITS.sectorMax);
  if (patch.targetSizing !== undefined) cleanPatch.targetSizing = cleanNum(patch.targetSizing, 0, 100);
  if (patch.moat !== undefined) cleanPatch.moat = cleanStr(patch.moat, LIMITS.moatMax);
  if (patch.bearCase !== undefined) cleanPatch.bearCase = cleanStr(patch.bearCase, LIMITS.bearCaseMax);
  if (patch.bearType !== undefined) cleanPatch.bearType = patch.bearType;
  if (patch.upsell !== undefined) cleanPatch.upsell = cleanStr(patch.upsell, LIMITS.upsellMax);
  if (patch.thesisMd !== undefined) cleanPatch.thesisMd = cleanStr(patch.thesisMd, LIMITS.thesisMdMax);
  if (patch.thesisData !== undefined) cleanPatch.thesisData = patch.thesisData;
  if (patch.reportMd !== undefined) cleanPatch.reportMd = cleanStr(patch.reportMd, LIMITS.reportMdMax);
  if (patch.deepDiveData !== undefined) cleanPatch.deepDiveData = patch.deepDiveData;

  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanyValuationFields(
  uid: string,
  companyId: string,
  patch: Partial<
    Pick<CompanyRecord, 'currentPrice' | 'changePercent' | 'lastPriceUpdate' | 'valMethod' | 'valParams' | 'savedValuation'>
  >
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.currentPrice !== undefined) cleanPatch.currentPrice = cleanNum(patch.currentPrice, 0, 10000000);
  if (patch.changePercent !== undefined) cleanPatch.changePercent = cleanNum(patch.changePercent, -100, 10000);
  if (patch.lastPriceUpdate !== undefined) cleanPatch.lastPriceUpdate = cleanStr(patch.lastPriceUpdate, LIMITS.lastPriceUpdateMax);
  if (patch.valMethod !== undefined) cleanPatch.valMethod = patch.valMethod;
  if (patch.valParams !== undefined) cleanPatch.valParams = cleanValParams(patch.valParams);
  if (patch.savedValuation !== undefined) cleanPatch.savedValuation = patch.savedValuation;

  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanyKillSwitches(
  uid: string,
  companyId: string,
  killSwitches: KillSwitch[]
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), {
      killSwitches: cleanKillSwitches(killSwitches),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanyDeepDiveFields(
  uid: string,
  companyId: string,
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
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.moat !== undefined) cleanPatch.moat = cleanStr(patch.moat, LIMITS.moatMax);
  if (patch.bearCase !== undefined) cleanPatch.bearCase = cleanStr(patch.bearCase, LIMITS.bearCaseMax);
  if (patch.bearType !== undefined) cleanPatch.bearType = patch.bearType;
  if (patch.upsell !== undefined) cleanPatch.upsell = cleanStr(patch.upsell, LIMITS.upsellMax);
  if (patch.thesisMd !== undefined) cleanPatch.thesisMd = cleanStr(patch.thesisMd, LIMITS.thesisMdMax);
  if (patch.thesisData !== undefined) cleanPatch.thesisData = patch.thesisData;
  if (patch.reportMd !== undefined) cleanPatch.reportMd = cleanStr(patch.reportMd, LIMITS.reportMdMax);
  if (patch.deepDiveData !== undefined) cleanPatch.deepDiveData = patch.deepDiveData;
  if (patch.valMethod !== undefined) cleanPatch.valMethod = patch.valMethod;
  if (patch.valParams !== undefined) cleanPatch.valParams = cleanValParams(patch.valParams);
  if (patch.savedValuation !== undefined) cleanPatch.savedValuation = patch.savedValuation;
  if (patch.killSwitches !== undefined) cleanPatch.killSwitches = cleanKillSwitches(patch.killSwitches);

  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanyDocuments(
  uid: string,
  companyId: string,
  documents: CompanyDocument[]
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), {
      documents: cleanDocuments(documents),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveCompanyDocContent(
  uid: string,
  companyId: string,
  docId: string,
  payload: { text: string; fileName?: string; mimeType?: string }
): Promise<void> {
  const safeDocId = sanitizeDocId(docId);
  const path = `users/${uid}/companies/${companyId}/docContents/${safeDocId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'companies', companyId, 'docContents', safeDocId), {
      ownerId: uid,
      companyId,
      text: cleanStr(payload.text, 145_000),
      ...(payload.fileName ? { fileName: cleanStr(payload.fileName, 160) } : {}),
      ...(payload.mimeType ? { mimeType: cleanStr(payload.mimeType, 100) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCompanyDocContent(
  uid: string,
  companyId: string,
  docId: string
): Promise<string | null> {
  const safeDocId = sanitizeDocId(docId);
  const ref = doc(db, 'users', uid, 'companies', companyId, 'docContents', safeDocId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as { text?: string };
    return typeof data.text === 'string' ? data.text : null;
  } catch {
    return null;
  }
}

export async function deleteCompanyDocContent(
  uid: string,
  companyId: string,
  docId: string
): Promise<void> {
  const safeDocId = sanitizeDocId(docId);
  const ref = doc(db, 'users', uid, 'companies', companyId, 'docContents', safeDocId);
  try {
    await deleteDoc(ref);
  } catch {
    // Ignore si le document texte n'existe pas en cloud
  }
}

export async function updateCompanyAdvancedAnalyses(
  uid: string,
  companyId: string,
  advancedAnalyses: AdvancedAnalysisEntry[]
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'companies', companyId), {
      advancedAnalyses: cleanAdvancedAnalyses(advancedAnalyses),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCompany(uid: string, companyId: string): Promise<void> {
  const path = `users/${uid}/companies/${companyId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'companies', companyId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Snapshots trimestriels ---
export async function createSnapshot(
  uid: string,
  companyId: string,
  snapshot: Omit<QuarterlySnapshot, 'createdAt'>
): Promise<void> {
  const id = sanitizeDocId(snapshot.id || `snap-${Date.now()}`);
  const path = `users/${uid}/companies/${companyId}/snapshots/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'companies', companyId, 'snapshots', id), {
      ownerId: uid,
      companyId,
      date: cleanStr(snapshot.date, LIMITS.dateMax),
      quarter: cleanStr(snapshot.quarter, LIMITS.quarterMax),
      price: cleanNum(snapshot.price, 0, 10000000),
      ...(typeof snapshot.targetPrice === 'number' &&
      Number.isFinite(snapshot.targetPrice) &&
      snapshot.targetPrice >= 0
        ? { targetPrice: cleanNum(snapshot.targetPrice, 0, 10000000) }
        : {}),
      currency: cleanCurrency(snapshot.currency),
      guidance: snapshot.guidance,
      impact: snapshot.impact,
      comment: cleanStr(snapshot.comment, LIMITS.commentMax),
      kpis: snapshot.kpis.slice(0, LIMITS.kpisMax).map((k) => ({
        name: cleanStr(k.name, 80),
        value: cleanStr(k.value, 80),
      })),
      killSwitches: snapshot.killSwitches.slice(0, LIMITS.killSwitchesMax).map((k) => ({
        name: cleanStr(k.name, 120),
        value: cleanStr(k.value, 80),
        threshold: cleanStr(k.threshold, 120),
        status: k.status === 'orange' || k.status === 'rouge' ? k.status : 'vert',
      })),
      ...(snapshot.sheetsBlock ? { sheetsBlock: cleanStr(snapshot.sheetsBlock, 3000) } : {}),
      ...(snapshot.fullBlockMd ? { fullBlockMd: cleanStr(snapshot.fullBlockMd, 20000) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteSnapshot(
  uid: string,
  companyId: string,
  snapshotId: string
): Promise<void> {
  const path = `users/${uid}/companies/${companyId}/snapshots/${snapshotId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'companies', companyId, 'snapshots', snapshotId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Watchlists ---
export async function createWatchlist(
  uid: string,
  watchlist: Omit<WatchlistRecord, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const id = sanitizeDocId(watchlist.id || `wl-${Date.now()}`);
  const path = `users/${uid}/watchlists/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'watchlists', id), {
      ownerId: uid,
      name: cleanStr(watchlist.name, LIMITS.watchlistNameMax),
      items: cleanWatchlistItems(watchlist.items),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function renameWatchlist(uid: string, watchlistId: string, name: string): Promise<void> {
  const path = `users/${uid}/watchlists/${watchlistId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'watchlists', watchlistId), {
      name: cleanStr(name.trim(), LIMITS.watchlistNameMax),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateWatchlistItems(
  uid: string,
  watchlistId: string,
  items: WatchlistItem[]
): Promise<void> {
  const path = `users/${uid}/watchlists/${watchlistId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'watchlists', watchlistId), {
      items: cleanWatchlistItems(items),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWatchlist(uid: string, watchlistId: string): Promise<void> {
  const path = `users/${uid}/watchlists/${watchlistId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlists', watchlistId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Screenings ---
export async function createScreening(
  uid: string,
  screening: Omit<ScreeningRecord, 'createdAt'>
): Promise<void> {
  const id = sanitizeDocId(screening.id || `scr-${Date.now()}`);
  const path = `users/${uid}/screenings/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'screenings', id), {
      ownerId: uid,
      date: cleanStr(screening.date, LIMITS.dateMax),
      ticker: sanitizeTicker(screening.ticker),
      name: cleanStr(screening.name, LIMITS.nameMax),
      family: screening.family,
      sector: cleanStr(screening.sector, LIMITS.sectorMax),
      price: cleanNum(screening.price, 0, 10000000),
      currency: cleanCurrency(screening.currency),
      bearType: screening.bearType === 'structurel' ? 'structurel' : 'cyclique',
      verdict: screening.verdict === 'oui' ? 'oui' : 'non',
      status: screening.status === 'envoyé en watchlist' ? 'envoyé en watchlist' : 'archivé',
      criteria: screening.criteria.slice(0, LIMITS.criteriaMax).map((c) => ({
        label: cleanStr(c.label, 120),
        status: c.status,
        value: cleanStr(c.value, 60),
      })),
      notes: cleanStr(screening.notes, LIMITS.notesMax),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateScreeningStatus(
  uid: string,
  screeningId: string,
  status: 'archivé' | 'envoyé en watchlist',
  notes?: string
): Promise<void> {
  const path = `users/${uid}/screenings/${screeningId}`;
  const patch: Record<string, unknown> = { status };
  if (notes !== undefined) patch.notes = cleanStr(notes, LIMITS.notesMax);
  try {
    await updateDoc(doc(db, 'users', uid, 'screenings', screeningId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteScreening(uid: string, screeningId: string): Promise<void> {
  const path = `users/${uid}/screenings/${screeningId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'screenings', screeningId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Chargement explicite des exemples de démonstration ---
export async function seedDemoDataForUser(uid: string): Promise<void> {
  const seed = buildDemoSeed(uid);
  const path = `users/${uid}`;
  try {
    const batch = writeBatch(db);

    for (const c of seed.companies) {
      batch.set(doc(db, 'users', uid, 'companies', c.id), {
        ownerId: uid,
        ticker: c.ticker,
        name: c.name,
        currency: c.currency,
        family: c.family,
        sector: c.sector,
        inPortfolio: c.inPortfolio,
        qty: c.qty,
        pru: c.pru,
        currentPrice: c.currentPrice,
        changePercent: c.changePercent ?? 0,
        lastPriceUpdate: c.lastPriceUpdate ?? '',
        targetSizing: c.targetSizing,
        moat: c.moat,
        bearCase: c.bearCase,
        bearType: c.bearType,
        upsell: c.upsell,
        valMethod: c.valMethod,
        valParams: c.valParams,
        savedValuation: c.savedValuation ?? null,
        reportMd: c.reportMd,
        killSwitches: c.killSwitches,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const w of seed.watchlists) {
      batch.set(doc(db, 'users', uid, 'watchlists', w.id), {
        ownerId: uid,
        name: w.name,
        items: w.items,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const s of seed.screenings) {
      batch.set(doc(db, 'users', uid, 'screenings', s.id), {
        ownerId: uid,
        date: s.date,
        ticker: s.ticker,
        name: s.name,
        family: s.family,
        sector: s.sector,
        price: s.price,
        currency: s.currency,
        bearType: s.bearType,
        verdict: s.verdict,
        status: s.status,
        criteria: s.criteria,
        notes: s.notes,
        createdAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, 'users', uid, 'settings', 'preferences'),
      {
        demoSeeded: true,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    await batch.commit();

    // Création des snapshots liés aux dossiers existants (après commit parent)
    const snapBatch = writeBatch(db);
    for (const snap of seed.snapshots) {
      snapBatch.set(
        doc(db, 'users', uid, 'companies', snap.companyId, 'snapshots', snap.id),
        {
          ownerId: uid,
          companyId: snap.companyId,
          date: snap.date,
          quarter: snap.quarter,
          price: snap.price,
          currency: snap.currency,
          guidance: snap.guidance,
          impact: snap.impact,
          comment: snap.comment,
          kpis: snap.kpis,
          killSwitches: snap.killSwitches,
          createdAt: serverTimestamp(),
        }
      );
    }
    await snapBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Mise à jour batch des cours (portefeuille + watchlists) ---
export async function batchUpdateCompanyPrices(
  uid: string,
  updates: Array<{ id: string; currentPrice: number; changePercent: number; lastPriceUpdate: string }>
): Promise<void> {
  if (updates.length === 0) return;
  const path = `users/${uid}/companies`;
  try {
    const batch = writeBatch(db);
    for (const u of updates.slice(0, 400)) {
      batch.update(doc(db, 'users', uid, 'companies', u.id), {
        currentPrice: cleanNum(u.currentPrice, 0, 10000000),
        changePercent: cleanNum(u.changePercent, -100, 10000),
        lastPriceUpdate: cleanStr(u.lastPriceUpdate, LIMITS.lastPriceUpdateMax),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Import portefeuille Excel / CSV (fusionner ou remplacer) ---
export async function applyPortfolioImport(
  uid: string,
  mode: 'merge' | 'replace',
  existingCompanies: CompanyRecord[],
  importedRows: Array<{
    ticker: string;
    name: string;
    family: CompanyRecord['family'];
    sector: string;
    qty: number;
    pru: number;
    currentPrice: number;
    currency: string;
    targetSizing: number;
  }>,
  buildNewCompany: (row: {
    ticker: string;
    name: string;
    family: CompanyRecord['family'];
    sector: string;
    qty: number;
    pru: number;
    currentPrice: number;
    currency: string;
    targetSizing: number;
  }) => Omit<CompanyRecord, 'createdAt' | 'updatedAt'>
): Promise<{ added: number; updated: number; removed: number }> {
  const path = `users/${uid}/companies`;
  let added = 0;
  let updated = 0;
  let removed = 0;

  try {
    const batch = writeBatch(db);
    const seenTickers = new Set<string>();
    const byTicker = new Map<string, CompanyRecord>();
    existingCompanies.forEach((c) => byTicker.set(c.ticker.toUpperCase(), c));

    for (const row of importedRows) {
      const ticker = sanitizeTicker(row.ticker);
      if (!ticker) continue;
      seenTickers.add(ticker);
      const existing = byTicker.get(ticker);

      if (existing) {
        batch.update(doc(db, 'users', uid, 'companies', existing.id), {
          name: cleanStr(row.name || existing.name, LIMITS.nameMax),
          currency: cleanCurrency(row.currency || existing.currency),
          family: row.family,
          sector: cleanStr(row.sector || existing.sector, LIMITS.sectorMax),
          inPortfolio: true,
          qty: cleanNum(row.qty, 0, 100000000),
          pru: cleanNum(row.pru > 0 ? row.pru : existing.pru, 0, 10000000),
          currentPrice: cleanNum(row.currentPrice > 0 ? row.currentPrice : existing.currentPrice, 0, 10000000),
          targetSizing: row.targetSizing,
          updatedAt: serverTimestamp(),
        });
        updated++;
      } else {
        const created = buildNewCompany({ ...row, ticker });
        const docId = sanitizeDocId(`${ticker}-${Date.now()}-${added}`);
        batch.set(doc(db, 'users', uid, 'companies', docId), {
          ownerId: uid,
          ticker: created.ticker,
          name: cleanStr(created.name, LIMITS.nameMax),
          currency: cleanCurrency(created.currency),
          family: created.family,
          sector: cleanStr(created.sector, LIMITS.sectorMax),
          inPortfolio: true,
          qty: cleanNum(created.qty, 0, 100000000),
          pru: cleanNum(created.pru, 0, 10000000),
          currentPrice: cleanNum(created.currentPrice, 0, 10000000),
          changePercent: 0,
          lastPriceUpdate: cleanStr(created.lastPriceUpdate, LIMITS.lastPriceUpdateMax),
          targetSizing: created.targetSizing,
          moat: cleanStr(created.moat, LIMITS.moatMax),
          bearCase: cleanStr(created.bearCase, LIMITS.bearCaseMax),
          bearType: created.bearType,
          upsell: cleanStr(created.upsell, LIMITS.upsellMax),
          valMethod: created.valMethod,
          valParams: cleanValParams(created.valParams),
          savedValuation: null,
          reportMd: cleanStr(created.reportMd, LIMITS.reportMdMax),
          killSwitches: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        added++;
      }
    }

    if (mode === 'replace') {
      for (const existing of existingCompanies) {
        if (existing.inPortfolio && !seenTickers.has(existing.ticker.toUpperCase())) {
          batch.update(doc(db, 'users', uid, 'companies', existing.id), {
            inPortfolio: false,
            qty: 0,
            updatedAt: serverTimestamp(),
          });
          removed++;
        }
      }
    }

    await batch.commit();
    return { added, updated, removed };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Prompts personnalisés (bibliothèque Approfondir) ---
export async function createCustomPrompt(
  uid: string,
  prompt: Omit<CustomLibraryPrompt, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const id = sanitizeDocId(prompt.id || `prompt-${Date.now()}`);
  const path = `users/${uid}/customPrompts/${id}`;
  const inputLabel = prompt.inputLabel ? cleanStr(prompt.inputLabel.trim(), LIMITS.customPromptInputLabelMax) : '';
  const inputPlaceholder = prompt.inputPlaceholder
    ? cleanStr(prompt.inputPlaceholder.trim(), LIMITS.customPromptInputPlaceholderMax)
    : '';
  try {
    await setDoc(doc(db, 'users', uid, 'customPrompts', id), {
      ownerId: uid,
      title: cleanStr(prompt.title.trim(), LIMITS.customPromptTitleMax),
      subtitle: cleanStr((prompt.subtitle || '').trim(), LIMITS.customPromptSubtitleMax),
      category: cleanStr((prompt.category || 'Analyse').trim(), LIMITS.customPromptCategoryMax),
      template: cleanStr(prompt.template.trim(), LIMITS.customPromptTemplateMax),
      ...(inputLabel ? { inputLabel } : {}),
      ...(inputPlaceholder ? { inputPlaceholder } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCustomPrompt(
  uid: string,
  promptId: string,
  patch: Pick<
    CustomLibraryPrompt,
    'title' | 'subtitle' | 'category' | 'template' | 'inputLabel' | 'inputPlaceholder'
  >
): Promise<void> {
  const safeId = sanitizeDocId(promptId);
  const path = `users/${uid}/customPrompts/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'customPrompts', safeId), {
      title: cleanStr(patch.title.trim(), LIMITS.customPromptTitleMax),
      subtitle: cleanStr((patch.subtitle || '').trim(), LIMITS.customPromptSubtitleMax),
      category: cleanStr((patch.category || 'Analyse').trim(), LIMITS.customPromptCategoryMax),
      template: cleanStr(patch.template.trim(), LIMITS.customPromptTemplateMax),
      inputLabel: cleanStr((patch.inputLabel || '').trim(), LIMITS.customPromptInputLabelMax),
      inputPlaceholder: cleanStr(
        (patch.inputPlaceholder || '').trim(),
        LIMITS.customPromptInputPlaceholderMax
      ),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCustomPrompt(uid: string, promptId: string): Promise<void> {
  const safeId = sanitizeDocId(promptId);
  const path = `users/${uid}/customPrompts/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'customPrompts', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
