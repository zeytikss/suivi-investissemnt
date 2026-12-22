import type {
  AssetFamily,
  BearType,
  CompanyDocument,
  DeepDiveHistoricalPoint,
  DeepDiveVisualData,
  DocumentSummaryPresetKey,
  GuidanceTrend,
  KillSwitch,
  KillSwitchStatus,
  LibraryPromptKey,
  ScreeningCriterionStatus,
  ThesisImpact,
  ThesisStructuredData,
  TranscriptSearchResult,
  ValMethodKey,
} from '../types/app';

export interface AiSourceLink {
  url: string;
  title?: string;
}

export interface AiScreeningResponse {
  bearType: BearType;
  verdict: 'oui' | 'non';
  notes: string;
  criteria: Array<{
    id: string;
    label: string;
    value: string;
    status: ScreeningCriterionStatus;
  }>;
  sources: AiSourceLink[];
  webGrounded?: boolean;
}

export interface AiThesisResponse {
  thesisMd: string;
  thesisData?: ThesisStructuredData;
  moat: string;
  bearCase: string;
  bearType: BearType;
  upsell: string;
  valMethod: ValMethodKey;
  valParams: Array<{
    id: 'growth' | 'margin' | 'discount' | 'multiple';
    value: number;
    justification: string;
  }>;
  killSwitches?: Array<{
    name: string;
    threshold: string;
    value: string;
    status: KillSwitchStatus;
  }>;
  sources: AiSourceLink[];
  webGrounded?: boolean;
}

export interface AiDeepDiveResponse {
  moat: string;
  bearCase: string;
  bearType: BearType;
  upsell: string;
  valMethod: ValMethodKey;
  valParams: Array<{
    id: 'growth' | 'margin' | 'discount' | 'multiple';
    value: number;
    justification: string;
  }>;
  killSwitches: Array<{
    name: string;
    threshold: string;
    value: string;
    status: KillSwitchStatus;
  }>;
  reportMd: string;
  deepDiveData?: DeepDiveVisualData | null;
  sources: AiSourceLink[];
  webGrounded?: boolean;
}

export interface AiSuiviResponse {
  quarter: string;
  targetPrice?: number;
  guidance: GuidanceTrend;
  impact: ThesisImpact;
  comment: string;
  sheetsBlock: string;
  fullBlockMd: string;
  kpis: Array<{ name: string; value: string }>;
  killSwitchUpdates: Array<{
    name: string;
    value: string;
    suggestedStatus: KillSwitchStatus;
  }>;
  sources: AiSourceLink[];
  webGrounded?: boolean;
}

export interface AiLibraryResponse {
  promptKey: LibraryPromptKey;
  contentMd: string;
  sources: AiSourceLink[];
  webGrounded?: boolean;
}

export interface AiDocSummaryResponse {
  preset: DocumentSummaryPresetKey;
  label: string;
  contentMd: string;
}

export interface EdgarFilingItem {
  id: string;
  formType: string;
  filingDate: string;
  reportDate: string;
  title: string;
  url: string;
  primaryDocument: string;
}

export interface EdgarFilingsResponse {
  found: boolean;
  cik: string | null;
  companyTitle: string | null;
  matchedTicker: string | null;
  filings: EdgarFilingItem[];
  message?: string;
}

async function postAiJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || "Erreur lors de l'analyse automatique.");
  }
  return data;
}

function compactDocsForPayload(
  documents?: CompanyDocument[],
  documentTexts?: Record<string, string>
) {
  if (!documents || documents.length === 0) return [];
  const texts = documentTexts || {};
  return documents
    .filter((d) => {
      if (d.includeInAnalysis === false) return false;
      const hasSummaries = Boolean(d.summaries && d.summaries.length > 0);
      const hasFullText = Boolean(texts[d.id] && texts[d.id].trim().length > 0);
      return hasSummaries || hasFullText;
    })
    .slice(0, 10)
    .map((d) => ({
      id: d.id,
      title: d.title,
      formType: d.formType,
      filingDate: d.filingDate,
      charCount: d.charCount,
      summaries: (d.summaries || []).slice(0, 3).map((s) => ({
        label: s.label,
        contentMd: s.contentMd.slice(0, 3000),
        date: s.date,
      })),
      ...(texts[d.id] ? { fullText: texts[d.id].slice(0, 10_000) } : {}),
    }));
}

export function runAiScreening(payload: {
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  price: number;
  currency: string;
}): Promise<AiScreeningResponse> {
  return postAiJson<AiScreeningResponse>('/api/ai/screening', payload);
}

export function runAiThesis(payload: {
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  price: number;
  currency: string;
  documents?: CompanyDocument[];
  documentTexts?: Record<string, string>;
}): Promise<AiThesisResponse> {
  return postAiJson<AiThesisResponse>('/api/ai/these', {
    ...payload,
    documents: compactDocsForPayload(payload.documents, payload.documentTexts),
    documentTexts: undefined,
  });
}

export function runAiDeepDive(payload: {
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  price: number;
  currency: string;
  documents?: CompanyDocument[];
  documentTexts?: Record<string, string>;
}): Promise<AiDeepDiveResponse> {
  return postAiJson<AiDeepDiveResponse>('/api/ai/deep-dive', {
    ...payload,
    documents: compactDocsForPayload(payload.documents, payload.documentTexts),
    documentTexts: undefined,
  });
}

export function runAiSuivi(payload: {
  ticker: string;
  name: string;
  family: AssetFamily;
  quarter: string;
  kpiNames: string[];
  killSwitches: Array<Pick<KillSwitch, 'name' | 'threshold' | 'value' | 'status'>>;
  documents?: CompanyDocument[];
  documentTexts?: Record<string, string>;
}): Promise<AiSuiviResponse> {
  return postAiJson<AiSuiviResponse>('/api/ai/suivi', {
    ...payload,
    documents: compactDocsForPayload(payload.documents, payload.documentTexts),
    documentTexts: undefined,
  });
}

export function runAiLibrary(payload: {
  promptKey: LibraryPromptKey;
  ticker: string;
  name: string;
  family: AssetFamily;
  sector: string;
  price?: number;
  currency?: string;
  customInput?: string;
  customPromptTitle?: string;
  customPromptTemplate?: string;
  documents?: CompanyDocument[];
  documentTexts?: Record<string, string>;
}): Promise<AiLibraryResponse> {
  return postAiJson<AiLibraryResponse>('/api/ai/library', {
    ...payload,
    documents: compactDocsForPayload(payload.documents, payload.documentTexts),
    documentTexts: undefined,
  });
}

export function runAiSummarizeDoc(payload: {
  preset: DocumentSummaryPresetKey;
  companyName: string;
  ticker: string;
  family: AssetFamily;
  documentTitle: string;
  formType: string;
  filingDate: string;
  documentText: string;
}): Promise<AiDocSummaryResponse> {
  return postAiJson<AiDocSummaryResponse>('/api/ai/summarize-doc', payload);
}

export async function fetchEdgarFilings(ticker: string): Promise<EdgarFilingsResponse> {
  const res = await fetch(`/api/edgar/filings?ticker=${encodeURIComponent(ticker)}`);
  const data = (await res.json().catch(() => ({}))) as { error?: string } & EdgarFilingsResponse;
  if (!res.ok) {
    throw new Error(data.error || 'Impossible de récupérer les dépôts SEC EDGAR.');
  }
  return data;
}

export async function fetchEdgarDocumentText(url: string): Promise<{
  text: string;
  charCount: number;
  truncated: boolean;
}> {
  const res = await fetch(`/api/edgar/document-text?url=${encodeURIComponent(url)}`);
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    text: string;
    charCount: number;
    truncated: boolean;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Impossible de lire ce dépôt SEC EDGAR.');
  }
  return data;
}

export async function extractUploadedDocumentText(payload: {
  fileName: string;
  mimeType: string;
  base64Data: string;
}): Promise<{ fileName: string; charCount: number; truncated: boolean; text: string }> {
  return postAiJson('/api/documents/extract', payload);
}

export function searchWebTranscripts(payload: {
  ticker: string;
  name: string;
  quarter?: string;
  docType?: 'all' | 'transcript' | 'release' | 'presentation';
}): Promise<{
  results: TranscriptSearchResult[];
  quickLinks: TranscriptSearchResult[];
  webGrounded?: boolean;
  note?: string;
}> {
  return postAiJson('/api/documents/search-transcripts', payload);
}

export function searchInvestorRelations(payload: {
  ticker: string;
  name: string;
  irUrl?: string;
  quarter?: string;
  docType?: 'all' | 'transcript' | 'release' | 'presentation' | 'filing';
}): Promise<{
  websiteUrl: string | null;
  irUrl: string | null;
  visitedPages: string[];
  directPdfCount?: number;
  directBlocked?: boolean;
  results: TranscriptSearchResult[];
  quickLinks?: TranscriptSearchResult[];
  note?: string;
}> {
  return postAiJson('/api/documents/search-ir', payload);
}

export function fetchPublicDocumentUrl(url: string): Promise<{
  title: string;
  url: string;
  source: string;
  charCount: number;
  truncated: boolean;
  text: string;
}> {
  return postAiJson('/api/documents/fetch-url', { url });
}

export interface MarketFinancialsResponse {
  ticker: string;
  currency: string;
  unit: string;
  historicalSeries: DeepDiveHistoricalPoint[];
  dataSources?: string[];
  profile?: {
    summary?: string;
    sector?: string;
    industry?: string;
    country?: string;
    city?: string;
    employees?: number;
    website?: string;
    ceo?: string;
  } | null;
  ltm: {
    revenueBn: number | null;
    netIncomeBn: number | null;
    ebitdaBn: number | null;
    ocfBn: number | null;
    fcfBn: number | null;
    totalDebtBn?: number | null;
    totalCashBn?: number | null;
    grossMarginPct: number | null;
    operatingMarginPct: number | null;
    roePct: number | null;
    evToEbitda: number | null;
    priceToBook: number | null;
  } | null;
}

export async function fetchMarketFinancials(ticker: string): Promise<MarketFinancialsResponse> {
  const res = await fetch(`/api/market/financials?ticker=${encodeURIComponent(ticker)}`);
  const data = (await res.json().catch(() => ({}))) as MarketFinancialsResponse;
  if (!res.ok) {
    return { ticker, currency: 'EUR', unit: 'Md', historicalSeries: [], ltm: null, dataSources: [] };
  }
  return data;
}

export interface CompanyMediaResponse {
  title: string;
  extract: string;
  pageUrl: string;
  logoUrl: string | null;
  images: Array<{
    url: string;
    caption: string;
    sourceUrl: string;
  }>;
}

export async function fetchCompanyMedia(
  ticker: string,
  name: string
): Promise<CompanyMediaResponse> {
  const res = await fetch(
    `/api/market/company-media?ticker=${encodeURIComponent(ticker)}&name=${encodeURIComponent(name)}`
  );
  if (!res.ok) {
    return { title: name, extract: '', pageUrl: '', logoUrl: null, images: [] };
  }
  return (await res.json()) as CompanyMediaResponse;
}
