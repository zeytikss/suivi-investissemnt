export type AssetFamily = 'Bénéfices' | 'Actifs' | 'Fonds propres' | 'Promesse';

export type BearType = 'cyclique' | 'structurel';

export type ValMethodKey =
  | 'fcf'
  | 'owner_earnings'
  | 'per'
  | 'ptbv'
  | 'arr'
  | 'nav_sotp'
  | 'ebitda';

export type KillSwitchStatus = 'vert' | 'orange' | 'rouge';

export type GuidanceTrend = 'relevée' | 'maintenue' | 'abaissée';

export type ThesisImpact = 'renforcée' | 'intacte' | 'fragilisée' | 'invalidée';

export type ScreeningCriterionStatus = 'oui' | 'limite' | 'non' | 'ND';

export type ViewId = 'portefeuille' | 'watchlist' | 'these' | 'valo' | 'suivi';

export interface ValParam {
  id: string;
  label: string;
  auto: number;
  override: number | null;
  justification: string;
  date: string;
}

export interface SavedValuation {
  date: string;
  methodLabel: string;
  bearVal: number;
  baseVal: number;
  bullVal: number;
  bearCagr: number;
  baseCagr: number;
  bullCagr: number;
}

export interface KillSwitchLogEntry {
  date: string;
  note: string;
}

export interface KillSwitch {
  id: string;
  name: string;
  value: string;
  threshold: string;
  status: KillSwitchStatus;
  log: KillSwitchLogEntry[];
}

export interface SnapshotKpi {
  name: string;
  value: string;
}

export interface SnapshotKillSwitch {
  name: string;
  value: string;
  threshold: string;
  status: KillSwitchStatus;
}

export type DocumentSourceType = 'sec_edgar' | 'upload' | 'paste';

export type DocumentSummaryPresetKey =
  | 'executive'
  | 'risks_footnotes'
  | 'forensic_accounting'
  | 'management_tone'
  | 'kpis_kill_switches';

export type BuiltInLibraryPromptKey = 'A' | 'B' | 'C' | 'D' | 'E';

export type LibraryPromptKey = string;

export interface CustomLibraryPrompt {
  id: string;
  ownerId: string;
  title: string;
  subtitle: string;
  category: string;
  template: string;
  inputLabel?: string;
  inputPlaceholder?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentSummary {
  preset: DocumentSummaryPresetKey;
  label: string;
  contentMd: string;
  date: string;
}

export interface CompanyDocument {
  id: string;
  title: string;
  formType: string;
  filingDate: string;
  sourceType: DocumentSourceType;
  url?: string;
  fileName?: string;
  mimeType?: string;
  fileSizeBytes?: number;
  charCount: number;
  includeInAnalysis?: boolean;
  hasStoredText?: boolean;
  hasStoredFile?: boolean;
  storedLocation?: 'local' | 'cloud';
  notes?: string;
  summaries: DocumentSummary[];
  addedAt: string;
}

export interface AdvancedAnalysisEntry {
  id: string;
  promptKey: LibraryPromptKey;
  title: string;
  date: string;
  inputs?: string;
  contentMd: string;
}

export interface QuarterlySnapshot {
  id: string;
  ownerId: string;
  companyId: string;
  date: string;
  quarter: string;
  price: number;
  targetPrice?: number;
  currency: string;
  guidance: GuidanceTrend;
  impact: ThesisImpact;
  comment: string;
  kpis: SnapshotKpi[];
  killSwitches: SnapshotKillSwitch[];
  sheetsBlock?: string;
  fullBlockMd?: string;
  createdAt?: unknown;
}

export interface ThesisStructuredData {
  summary: string;
  whatWeOwn: string;
  variantPerception: string;
  catalyst: string;
  decision: 'Conviction forte' | 'À approfondir' | 'Watchlist' | 'Rejet';
  quantiScore: number;
  qualiScore: number;
  globalScore: number;
  generatedAt: string;
}

export interface DeepDiveHistoricalPoint {
  period: string;
  revenue?: number;
  grossProfit?: number;
  operatingIncome?: number;
  ebitda?: number;
  netIncome?: number;
  operatingCashFlow?: number;
  capex?: number;
  fcf?: number;
  totalDebt?: number;
  cash?: number;
  netDebt?: number;
  equity?: number;
  grossMarginPct?: number;
  operatingMarginPct?: number;
  netMarginPct?: number;
  fcfMarginPct?: number;
}

export interface DeepDiveBridgeItem {
  label: string;
  value: number;
  note?: string;
}

export interface DeepDiveRadarScore {
  axis: string;
  score: number;
}

export interface DeepDivePromiseRow {
  objective: string;
  horizon: string;
  actual: string;
  status: 'Tenu' | 'Partiel' | 'Manqué' | 'En cours';
}

export interface DeepDiveRiskItem {
  layer: 'Opérationnel' | 'Financier' | 'Externe';
  title: string;
  probability: 'Faible' | 'Moyenne' | 'Élevée';
  impact: 'Faible' | 'Moyen' | 'Élevé';
  reversible: boolean;
  detail: string;
}

export interface DeepDivePeerRow {
  name: string;
  ticker: string;
  growth: string;
  margin: string;
  roicOrRoe: string;
  multiple: string;
}

export interface DeepDiveSummaryCard {
  keyStrength: string;
  keyRisk: string;
  deceptiveMetricNote: string;
  targetWeightPct?: number;
}

export interface DeepDiveSegmentDatum {
  name: string;
  revenuePct: number;
  marginPct?: number;
  trend: string;
}

export interface DeepDiveCapitalAllocation {
  dividendsPct?: number;
  buybacksPct?: number;
  capexPct?: number;
  maPct?: number;
  debtRepayPct?: number;
  note?: string;
}

export interface DeepDiveStressTest {
  scenario: string;
  impactMargins: string;
  impactCash: string;
  impactDebt: string;
  severity: 'Faible' | 'Modéré' | 'Élevé';
}

export interface DeepDiveVisualData {
  forensicVerdict: 'Propre' | 'À surveiller' | 'Drapeau rouge';
  forensicSummary: string;
  decision: 'Conviction forte' | 'À approfondir' | 'Watchlist' | 'Rejet';
  bearProb: number;
  baseProb: number;
  bullProb: number;
  historicalSeries: DeepDiveHistoricalPoint[];
  earningsBridge: DeepDiveBridgeItem[];
  radarScores: DeepDiveRadarScore[];
  promises: DeepDivePromiseRow[];
  risks: DeepDiveRiskItem[];
  peers: DeepDivePeerRow[];
  callQuestions: string[];
  summaryCard?: DeepDiveSummaryCard;
  segmentsData?: DeepDiveSegmentDatum[];
  capitalAllocation?: DeepDiveCapitalAllocation;
  stressTests?: DeepDiveStressTest[];
  imageQueries?: string[];
  missingData?: string[];
  updatedAt: string;
}

export interface TranscriptSearchResult {
  title: string;
  source: string;
  url: string;
  date?: string;
  quarter?: string;
  docType: 'transcript' | 'release' | 'presentation' | 'filing';
  snippet: string;
  scrapeable: boolean;
}

export interface CompanyRecord {
  id: string;
  ownerId: string;
  ticker: string;
  name: string;
  currency: string;
  family: AssetFamily;
  sector: string;
  inPortfolio: boolean;
  qty: number;
  pru: number;
  currentPrice: number;
  changePercent?: number;
  lastPriceUpdate?: string;
  targetSizing: number;
  moat: string;
  bearCase: string;
  bearType: BearType;
  upsell: string;
  valMethod: ValMethodKey;
  valParams: ValParam[];
  savedValuation?: SavedValuation | null;
  thesisMd?: string;
  thesisData?: ThesisStructuredData | null;
  reportMd: string;
  deepDiveData?: DeepDiveVisualData | null;
  documents?: CompanyDocument[];
  advancedAnalyses?: AdvancedAnalysisEntry[];
  killSwitches: KillSwitch[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WatchlistItem {
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  price: number;
  currency: string;
  verdict: string;
  date: string;
  lastPriceUpdate?: string;
}

export interface WatchlistRecord {
  id: string;
  ownerId: string;
  name: string;
  items: WatchlistItem[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ScreeningCriterionRecord {
  label: string;
  status: ScreeningCriterionStatus;
  value: string;
}

export interface ScreeningRecord {
  id: string;
  ownerId: string;
  date: string;
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  price: number;
  currency: string;
  bearType: BearType;
  verdict: 'oui' | 'non';
  status: 'archivé' | 'envoyé en watchlist';
  criteria: ScreeningCriterionRecord[];
  notes: string;
  createdAt?: unknown;
}

export interface UserPreferences {
  ownerId: string;
  baseCurrency: 'EUR';
  fxRates: Record<string, number>;
  fxUpdatedAt: string;
  demoSeeded: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StockSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
  sector?: string;
}

export interface StockQuoteResult {
  symbol: string;
  name: string;
  price: number;
  currency: string;
  changePercent: number;
  exchange: string;
  updatedAt: string;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}
