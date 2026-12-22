import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  HelpCircle,
  Lightbulb,
  Loader2,
  Printer,
  RotateCcw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import deepDiveCoverImg from '../assets/images/deep_dive_cover_1797847918979.jpg';
import forensicAuditImg from '../assets/images/forensic_audit_art_1797847921188.jpg';
import valuationPrismImg from '../assets/images/valuation_prism_art_1797847921133.jpg';
import { RichResearchProse } from './RichResearchProse';
import {
  fetchCompanyMedia,
  fetchMarketFinancials,
  type AiSourceLink,
  type CompanyMediaResponse,
  type MarketFinancialsResponse,
} from '../lib/aiApi';
import { VAL_METHODS, formatMoney, formatPct, todayIsoDate } from '../lib/constants';
import { parseDeepDiveReport } from '../lib/deepDiveParser';
import {
  computeGrowthSteps,
  computeMultipleSteps,
  computeValuation,
  effectiveParamValue,
} from '../lib/valuation';
import type {
  CompanyRecord,
  DeepDiveHistoricalPoint,
  DeepDiveVisualData,
  ValMethodKey,
  ValParam,
} from '../types/app';

interface DeepDiveInteractiveViewProps {
  company: CompanyRecord;
  generating: boolean;
  deepDivePrompt: string;
  reportDraft: string;
  aiSources: AiSourceLink[];
  onReportChange: (next: string) => void;
  onReportBlurSave: (next: string) => void;
  onGenerateDeepDive: () => void;
  onSaveValuationFromDeepDive: (patch: {
    valMethod?: ValMethodKey;
    valParams: ValParam[];
    savedValuation: NonNullable<CompanyRecord['savedValuation']>;
    deepDiveData?: DeepDiveVisualData | null;
  }) => Promise<void>;
  onGoToDocuments: () => void;
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onSendExcerptToE: (excerpt: string) => void;
}

const METHOD_KEYS = Object.keys(VAL_METHODS) as ValMethodKey[];

function fmtNum(v: number | undefined | null, suffix = ''): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1).replace('.', ',')}${suffix}`;
}

function MiniTrendBars({ values, tone = 'navy' }: { values: Array<number | undefined>; tone?: 'navy' | 'emerald' | 'sky' }) {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (nums.length < 2) return null;
  const max = Math.max(...nums.map((n) => Math.abs(n)), 0.01);
  const color =
    tone === 'emerald' ? 'bg-emerald-600/80' : tone === 'sky' ? 'bg-sky-700/75' : 'bg-[#1e3a5f]/70';
  return (
    <span className="inline-flex items-end gap-[2px] h-3.5 ml-2 align-middle" aria-hidden="true">
      {values.map((v, i) => {
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          return <span key={i} className="w-[3px] h-[2px] bg-stone-200 rounded-[1px]" />;
        }
        const pct = Math.max(18, Math.round((Math.abs(v) / max) * 100));
        return (
          <span
            key={i}
            style={{ height: `${pct}%` }}
            className={`w-[3px] rounded-[1px] ${v < 0 ? 'bg-rose-500/80' : color}`}
          />
        );
      })}
    </span>
  );
}

function SectionBandHeader({
  num,
  eyebrow,
  title,
  rightSlot,
}: {
  num: string;
  eyebrow: string;
  title: string;
  rightSlot?: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#0b192c] text-white font-mono text-sm font-bold shrink-0">
          {num}
        </span>
        <span className="text-[11.5px] uppercase tracking-[0.14em] font-bold text-slate-500 whitespace-nowrap">
          {eyebrow}
        </span>
        <span className="flex-1 h-px bg-stone-300/90" aria-hidden="true" />
      </div>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <h3 className="font-editorial text-2xl sm:text-[32px] font-medium text-navy leading-[1.15] max-w-3xl">
          {title}
        </h3>
        {rightSlot}
      </div>
    </div>
  );
}

export function DeepDiveInteractiveView({
  company,
  generating,
  deepDivePrompt,
  reportDraft,
  aiSources,
  onReportChange,
  onReportBlurSave,
  onGenerateDeepDive,
  onSaveValuationFromDeepDive,
  onGoToDocuments,
  onCopyText,
  onNotify,
  onSendExcerptToE,
}: DeepDiveInteractiveViewProps) {
  const [finData, setFinData] = useState<MarketFinancialsResponse | null>(null);
  const [loadingFin, setLoadingFin] = useState(false);
  const [media, setMedia] = useState<CompanyMediaResponse | null>(null);
  const [lightboxImg, setLightboxImg] = useState<{
    url: string;
    caption: string;
    sourceUrl: string;
  } | null>(null);

  const [chartMode, setChartMode] = useState<'rev' | 'margins' | 'balance'>('rev');
  const [riskFilter, setRiskFilter] = useState<'Tout' | 'Opérationnel' | 'Financier' | 'Externe'>('Tout');
  const [promiseFilter, setPromiseFilter] = useState<'Tout' | 'Tenu' | 'Partiel' | 'Manqué' | 'En cours'>('Tout');
  const [activeChapter, setActiveChapter] = useState<string>('dd-overview');
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);

  const getParamObj = (id: string, fallback: number): ValParam =>
    company.valParams.find((p) => p.id === id) || {
      id,
      label: id,
      auto: fallback,
      override: null,
      justification: '',
      date: '',
    };

  const [simMethod, setSimMethod] = useState<ValMethodKey>(company.valMethod || 'fcf');
  const [simGrowth, setSimGrowth] = useState<number>(() => effectiveParamValue(getParamObj('growth', 10)));
  const [simMargin, setSimMargin] = useState<number>(() => effectiveParamValue(getParamObj('margin', 20)));
  const [simDiscount, setSimDiscount] = useState<number>(() => effectiveParamValue(getParamObj('discount', 9.5)));
  const [simMultiple, setSimMultiple] = useState<number>(() => effectiveParamValue(getParamObj('multiple', 18)));
  const [justifications, setJustifications] = useState<Record<string, string>>(() => ({
    growth: getParamObj('growth', 10).justification || '',
    margin: getParamObj('margin', 20).justification || '',
    discount: getParamObj('discount', 9.5).justification || '',
    multiple: getParamObj('multiple', 18).justification || '',
  }));
  const [bearProb, setBearProb] = useState<number>(company.deepDiveData?.bearProb ?? 25);
  const [baseProb, setBaseProb] = useState<number>(company.deepDiveData?.baseProb ?? 50);
  const [bullProb, setBullProb] = useState<number>(company.deepDiveData?.bullProb ?? 25);
  const [savingDcf, setSavingDcf] = useState(false);

  useEffect(() => {
    setSimMethod(company.valMethod || 'fcf');
    setSimGrowth(effectiveParamValue(getParamObj('growth', 10)));
    setSimMargin(effectiveParamValue(getParamObj('margin', 20)));
    setSimDiscount(effectiveParamValue(getParamObj('discount', 9.5)));
    setSimMultiple(effectiveParamValue(getParamObj('multiple', 18)));
    setJustifications({
      growth: getParamObj('growth', 10).justification || '',
      margin: getParamObj('margin', 20).justification || '',
      discount: getParamObj('discount', 9.5).justification || '',
      multiple: getParamObj('multiple', 18).justification || '',
    });
    setBearProb(company.deepDiveData?.bearProb ?? 25);
    setBaseProb(company.deepDiveData?.baseProb ?? 50);
    setBullProb(company.deepDiveData?.bullProb ?? 25);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    company.id,
    company.valMethod,
    company.valParams,
    company.deepDiveData?.bearProb,
    company.deepDiveData?.baseProb,
    company.deepDiveData?.bullProb,
  ]);

  useEffect(() => {
    if (!company.ticker) return;
    let cancelled = false;
    setLoadingFin(true);
    setMedia(null);

    fetchMarketFinancials(company.ticker)
      .then((res) => {
        if (!cancelled) setFinData(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingFin(false);
      });

    fetchCompanyMedia(company.ticker, company.name).then((m) => {
      if (!cancelled) setMedia(m);
    });

    return () => {
      cancelled = true;
    };
  }, [company.ticker, company.name]);

  const parsed = useMemo(() => parseDeepDiveReport(reportDraft), [reportDraft]);

  const chapters = useMemo(
    () => [
      { id: 'dd-overview', num: '01', label: 'En bref' },
      { id: 'dd-segments', num: '02', label: 'Divisions' },
      { id: 'dd-governance', num: '03', label: 'Direction' },
      { id: 'dd-moat', num: '04', label: 'Moat' },
      { id: 'dd-insight', num: '05', label: 'Point clé' },
      { id: 'dd-risks', num: '06', label: 'Risques' },
      { id: 'dd-financials', num: '07', label: 'Chiffres' },
      { id: 'dd-thesis', num: '08', label: 'Thèse' },
      { id: 'dd-valuation', num: '09', label: 'Juste prix' },
    ],
    []
  );

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target?.id) {
          setActiveChapter(visible[0].target.id);
        }
      },
      { rootMargin: '-128px 0px -55% 0px', threshold: 0.04 }
    );
    for (const c of chapters) {
      const el = document.getElementById(c.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [chapters]);

  const activeIdx = Math.max(0, chapters.findIndex((c) => c.id === activeChapter));
  const progressPct = ((activeIdx + 1) / chapters.length) * 100;

  const dd = company.deepDiveData;
  const histCurrency = finData?.currency || company.currency || 'EUR';
  const liveHistory: DeepDiveHistoricalPoint[] = finData?.historicalSeries?.length
    ? finData.historicalSeries
    : dd?.historicalSeries || [];
  const profile = finData?.profile;
  const ltm = finData?.ltm;
  const docs = company.documents || [];
  const activeDocsCount = docs.filter((d) => d.includeInAnalysis !== false).length;

  const simCompany = useMemo(() => ({ ...company, valMethod: simMethod }), [company, simMethod]);
  const simVal = useMemo(
    () => computeValuation(simCompany, simDiscount, simGrowth, simMultiple, simMargin),
    [simCompany, simDiscount, simGrowth, simMultiple, simMargin]
  );

  const probTotal = Math.max(1, bearProb + baseProb + bullProb);
  const weightedTarget =
    (simVal.bearVal * bearProb + simVal.baseVal * baseProb + simVal.bullVal * bullProb) / probTotal;
  const weightedUpside =
    ((weightedTarget - company.currentPrice) / Math.max(0.01, company.currentPrice)) * 100;

  const growths = useMemo(() => computeGrowthSteps(simGrowth), [simGrowth]);
  const multiples = useMemo(() => computeMultipleSteps(simMultiple), [simMultiple]);

  const gaugeMin = Math.min(company.currentPrice, simVal.bearVal) * 0.85;
  const gaugeMax = Math.max(company.currentPrice, simVal.bullVal) * 1.15;
  const gaugeSpan = Math.max(1, gaugeMax - gaugeMin);
  const pctOnGauge = (v: number) => Math.max(2, Math.min(98, ((v - gaugeMin) / gaugeSpan) * 100));

  const projectionSeries = useMemo(() => {
    const start = Math.max(0.01, company.currentPrice);
    return [0, 1, 2, 3, 4, 5].map((yr) => ({
      horizon: yr === 0 ? 'A0' : `A+${yr}`,
      Bear: Number((start * Math.pow(1 + simVal.bearCagr / 100, yr)).toFixed(2)),
      Base: Number((start * Math.pow(1 + simVal.baseCagr / 100, yr)).toFixed(2)),
      Bull: Number((start * Math.pow(1 + simVal.bullCagr / 100, yr)).toFixed(2)),
    }));
  }, [company.currentPrice, simVal.bearCagr, simVal.baseCagr, simVal.bullCagr]);

  const scenarioBars = useMemo(
    () => [
      { label: 'Bear', value: Number(simVal.bearVal.toFixed(2)), fill: '#be123c' },
      { label: 'Cours', value: Number(company.currentPrice.toFixed(2)), fill: '#0b192c' },
      { label: 'Base', value: Number(simVal.baseVal.toFixed(2)), fill: '#1e3a5f' },
      { label: 'Bull', value: Number(simVal.bullVal.toFixed(2)), fill: '#047857' },
    ],
    [simVal.bearVal, simVal.baseVal, simVal.bullVal, company.currentPrice]
  );

  async function handleSaveDcf() {
    setSavingDcf(true);
    try {
      const today = todayIsoDate();
      const mapOverride: Record<string, number> = {
        growth: simGrowth,
        margin: simMargin,
        discount: simDiscount,
        multiple: simMultiple,
      };
      const nextParams: ValParam[] = company.valParams.map((p) => {
        const nextVal = mapOverride[p.id];
        if (nextVal === undefined) return p;
        return {
          ...p,
          override: Number(nextVal.toFixed(2)),
          justification:
            justifications[p.id] || p.justification || 'Ajusté dans le DCF du deep dive',
          date: today,
        };
      });
      const nextDd: DeepDiveVisualData | null = dd
        ? { ...dd, bearProb, baseProb, bullProb, updatedAt: today }
        : null;

      await onSaveValuationFromDeepDive({
        valMethod: simMethod,
        valParams: nextParams,
        savedValuation: { date: today, ...simVal },
        deepDiveData: nextDd,
      });
      onNotify(
        'Hypothèses DCF enregistrées dans le deep dive, la thèse et Valorisation.',
        'success'
      );
    } finally {
      setSavingDcf(false);
    }
  }

  function handleResetToAuto() {
    setSimGrowth(getParamObj('growth', 10).auto);
    setSimMargin(getParamObj('margin', 20).auto);
    setSimDiscount(getParamObj('discount', 9.5).auto);
    setSimMultiple(getParamObj('multiple', 18).auto);
    onNotify('Paramètres réinitialisés sur les valeurs automatiques.', 'info');
  }

  function handleSendSelectionToE() {
    const selection = window.getSelection()?.toString().trim() || '';
    if (selection.length >= 10) {
      onSendExcerptToE(selection);
    } else {
      onNotify(
        'Surlignez d’abord un passage du rapport avec la souris, puis cliquez sur « Vers E ».',
        'info'
      );
    }
  }

  const coverImage = media?.images?.[0]?.url || deepDiveCoverImg;
  const dcfParamsConfig = [
    { id: 'growth', label: 'Croissance 5 ans (g)', val: simGrowth, set: setSimGrowth, min: -10, max: 35, step: 0.5, unit: ' %' },
    { id: 'margin', label: 'Marge cible', val: simMargin, set: setSimMargin, min: 0, max: 70, step: 0.5, unit: ' %' },
    { id: 'discount', label: 'Actualisation (WACC)', val: simDiscount, set: setSimDiscount, min: 5.5, max: 16, step: 0.25, unit: ' %' },
    { id: 'multiple', label: 'Multiple de sortie', val: simMultiple, set: setSimMultiple, min: 1, max: 45, step: 0.5, unit: 'x' },
  ];

  const dataSourcesUsed = Array.from(
    new Set([
      ...(finData?.dataSources || []),
      ...(media?.images?.length || media?.logoUrl ? ['Wikimedia Commons'] : []),
      ...(activeDocsCount > 0
        ? [`${activeDocsCount} document${activeDocsCount > 1 ? 's' : ''} rattaché${activeDocsCount > 1 ? 's' : ''}`]
        : []),
    ])
  );

  const filteredRisks = (dd?.risks || []).filter((r) => riskFilter === 'Tout' || r.layer === riskFilter);
  const filteredPromises = (dd?.promises || []).filter(
    (p) => promiseFilter === 'Tout' || p.status === promiseFilter
  );

  const variantItems = [
    { num: '01', label: 'Consensus pricé', value: parsed.variant.consensusPriced },
    { num: '02', label: 'Driver non-consensus', value: parsed.variant.nonConsensusDriver },
    { num: '03', label: 'Preuve vérifiable', value: parsed.variant.verifiableProof },
    { num: '04', label: 'Catalyseur & re-pricing', value: parsed.variant.catalystPath },
  ];
  const hasVariantItems = variantItems.some((v) => v.value.length > 0);

  const copyArchiveSheet = () => {
    const text =
      parsed.archiveSummary ||
      [
        `# ${company.name} (${company.ticker}) — Fiche 1 page`,
        `Décision : ${dd?.decision || company.thesisData?.decision || 'À approfondir'}`,
        `Audit comptable : ${dd?.forensicVerdict || 'À évaluer'}`,
        '',
        `## Moat\n${company.moat}`,
        '',
        `## Bear case (${company.bearType})\n${company.bearCase}`,
        '',
        `## Kill switches`,
        ...(company.killSwitches || []).slice(0, 5).map((k) => `- ${k.name} : ${k.value} (seuil ${k.threshold})`),
      ].join('\n');
    onCopyText(text, 'Fiche synthèse prête à archiver copiée.');
  };

  const capitalAllocItems = useMemo(() => {
    const ca = dd?.capitalAllocation;
    if (!ca) return [];
    const raw = [
      { key: 'div', label: 'Dividendes', pct: ca.dividendsPct ?? 0, color: '#0b192c' },
      { key: 'buy', label: 'Rachats d’actions', pct: ca.buybacksPct ?? 0, color: '#1e3a5f' },
      { key: 'cap', label: 'CapEx & croissance', pct: ca.capexPct ?? 0, color: '#0284c7' },
      { key: 'ma', label: 'Acquisitions (M&A)', pct: ca.maPct ?? 0, color: '#059669' },
      { key: 'debt', label: 'Désendettement', pct: ca.debtRepayPct ?? 0, color: '#d97706' },
    ].filter((item) => item.pct > 0);
    const total = raw.reduce((sum, item) => sum + item.pct, 0);
    if (total <= 0) return [];
    return raw.map((item) => ({ ...item, share: (item.pct / total) * 100 }));
  }, [dd?.capitalAllocation]);

  const missingDataList =
    dd?.missingData && dd.missingData.length > 0 ? dd.missingData : parsed.missingItems;

  const visibleKillSwitches = (company.killSwitches || []).slice(0, 5);

  const ledgerRows = [
    { label: "Chiffre d'affaires", key: 'revenue' as const, fmt: (v: number) => fmtNum(v), strong: true, spark: 'navy' as const },
    { label: 'Marge brute', key: 'grossMarginPct' as const, fmt: (v: number) => fmtNum(v, ' %'), spark: 'sky' as const },
    { label: 'Résultat opérationnel', key: 'operatingIncome' as const, fmt: (v: number) => fmtNum(v), spark: 'navy' as const },
    { label: 'Marge opérationnelle', key: 'operatingMarginPct' as const, fmt: (v: number) => fmtNum(v, ' %'), spark: 'sky' as const },
    { label: 'Résultat net', key: 'netIncome' as const, fmt: (v: number) => fmtNum(v), spark: 'navy' as const },
    { label: 'Cash-flow opérationnel', key: 'operatingCashFlow' as const, fmt: (v: number) => fmtNum(v), spark: 'emerald' as const },
    { label: 'Investissements (CapEx)', key: 'capex' as const, fmt: (v: number) => fmtNum(v), spark: 'navy' as const },
    { label: 'Free cash-flow', key: 'fcf' as const, fmt: (v: number) => fmtNum(v), highlight: true, spark: 'emerald' as const },
    { label: 'Marge FCF', key: 'fcfMarginPct' as const, fmt: (v: number) => fmtNum(v, ' %'), spark: 'emerald' as const },
    { label: 'Trésorerie', key: 'cash' as const, fmt: (v: number) => fmtNum(v), spark: 'emerald' as const },
    { label: 'Dette totale', key: 'totalDebt' as const, fmt: (v: number) => fmtNum(v), spark: 'navy' as const },
    { label: 'Capitaux propres', key: 'equity' as const, fmt: (v: number) => fmtNum(v), spark: 'sky' as const },
  ].filter((r) => liveHistory.some((h) => h[r.key] !== undefined));

  const introSummary =
    parsed.companyIntro ||
    media?.extract ||
    profile?.summary ||
    `Rapport d'initiation de couverture : présentation du métier, analyse sectorielle, comptes multi-sources, audit comptable, risques, thèse d'investissement et valorisation interactive.`;

  return (
    <div className="animate-view space-y-6">
      <article className="bg-[#fcfbf8] border border-stone-200/90 rounded-2xl shadow-[0_14px_38px_-24px_rgba(11,25,44,0.18)] overflow-x-clip">
        {/* COUVERTURE ÉDITORIALE INSTITUTIONNELLE */}
        <header className="relative overflow-hidden rounded-t-2xl bg-[#0b192c] text-white min-h-[270px] flex flex-col justify-end">
          <img
            src={coverImage}
            alt={company.name}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-40"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b192c] via-[#0b192c]/80 to-[#0b192c]/30" />

          <div className="relative z-10 px-6 sm:px-12 pt-12 pb-9 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
            <div className="space-y-4 max-w-3xl">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {media?.logoUrl && (
                  <div className="h-9 px-3 rounded-lg bg-white/95 inline-flex items-center justify-center shrink-0">
                    <img
                      src={media.logoUrl}
                      alt={`Logo ${company.name}`}
                      referrerPolicy="no-referrer"
                      className="max-h-5 max-w-[92px] object-contain"
                    />
                  </div>
                )}
                <div className="text-[12px] text-slate-300 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span>Note d&apos;initiation &amp; recherche fondamentale</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-white">{company.ticker}</span>
                  <span aria-hidden="true">·</span>
                  <span>{company.family}</span>
                  {dd?.decision && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-sky-300 font-medium">{dd.decision}</span>
                    </>
                  )}
                </div>
              </div>

              <h2 className="font-editorial text-4xl sm:text-5xl font-medium tracking-tight text-white leading-[1.06]">
                {company.name}
              </h2>

              <p className="text-[14.5px] text-slate-200/95 leading-relaxed max-w-2xl line-clamp-2">
                {introSummary}
              </p>

              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-300 font-mono tabular-nums">
                <span>Cours : {formatMoney(company.currentPrice, company.currency)}</span>
                {parsed.auditCounts.total > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-300">{parsed.auditCounts.verified} vérifiés</span>
                    <span className="text-amber-300">{parsed.auditCounts.estimated} estimés</span>
                    <span className="text-rose-300">{parsed.auditCounts.missing} manquants</span>
                  </>
                )}
              </div>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2 self-start lg:self-end shrink-0">
              <div className="inline-flex items-center">
                <button
                  type="button"
                  disabled={generating}
                  onClick={onGenerateDeepDive}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-l-lg bg-white hover:bg-stone-100 text-navy text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {generating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Rédaction…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 text-accent" />
                      Générer le deep dive
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onCopyText(deepDivePrompt, 'Prompt deep dive complet copié.')}
                  aria-label="Copier le prompt deep dive"
                  title="Copier le prompt deep dive"
                  className="inline-flex items-center justify-center h-[36px] px-3 rounded-r-lg border-l border-stone-200 bg-white/95 hover:bg-stone-100 text-navy transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={handleSendSelectionToE}
                title="Envoyer la sélection surlignée vers le module E"
                className="inline-flex items-center gap-1.5 h-[36px] px-3 rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Vers E
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                aria-label="Imprimer le rapport"
                title="Imprimer le rapport"
                className="inline-flex items-center justify-center h-[36px] w-[36px] rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* NAVIGATION STICKY TOUJOURS VISIBLE SOUS LA BARRE DOSSIER */}
        <nav
          aria-label="Chapitres du rapport"
          className="no-print sticky top-[52px] lg:top-[56px] z-10 bg-white/97 backdrop-blur-md border-b border-stone-300 shadow-[0_8px_20px_-14px_rgba(11,25,44,0.28)]"
        >
          <div className="px-4 sm:px-8 py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
              {chapters.map((c) => {
                const active = activeChapter === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      document.getElementById(c.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#0b192c] text-white font-semibold'
                        : 'text-stone-600 hover:text-navy hover:bg-stone-100 font-medium'
                    }`}
                  >
                    <span
                      className={`font-mono text-[10px] ${
                        active ? 'text-sky-300' : 'text-stone-400'
                      }`}
                    >
                      {c.num}
                    </span>
                    {c.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setEditDrawerOpen(true)}
              title="Modifier directement le texte brut du rapport"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-stone-600 hover:text-navy hover:bg-stone-100 shrink-0 whitespace-nowrap"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Éditer
            </button>
          </div>
          <div className="h-[2.5px] w-full bg-stone-200/70">
            <div
              className="h-full bg-sky-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </nav>

        {/* Bandeau discret si aucun rapport n'est encore rédigé */}
        {!parsed.hasContent && (
          <div className="px-6 sm:px-12 py-5 bg-[#f2efe7] border-b border-stone-300/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5 text-[13px] text-stone-700">
              <span className="font-semibold text-navy">Données en direct déjà chargées. </span>
              Cliquez sur <strong>Générer le deep dive</strong> pour rédiger les 9 chapitres complets
              {activeDocsCount > 0
                ? ` à partir de vos ${activeDocsCount} document${activeDocsCount > 1 ? 's' : ''} rattaché${activeDocsCount > 1 ? 's' : ''}.`
                : ' directement dans cette page.'}
            </div>
            <button
              type="button"
              onClick={onGoToDocuments}
              className="text-xs font-semibold text-accent hover:underline whitespace-nowrap shrink-0 inline-flex items-center gap-1"
            >
              Documents ({docs.length})
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 01 · EN BREF & CE QUE FAIT VRAIMENT L'ENTREPRISE
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-overview" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#fcfbf8] border-b-2 border-stone-200 space-y-10">
          <SectionBandHeader
            num="01"
            eyebrow="En bref & ce que fait vraiment l'entreprise"
            title={`Qui est ${company.name} et comment elle gagne son argent`}
            rightSlot={
              dd?.summaryCard?.targetWeightPct != null ? (
                <div className="px-3.5 py-2 rounded-lg bg-[#f2efe7] text-right shrink-0">
                  <div className="text-[11px] text-stone-500">Poids cible suggéré</div>
                  <div className="font-mono text-sm font-bold text-navy tabular-nums">
                    {fmtNum(dd.summaryCard.targetWeightPct, ' %')}
                  </div>
                </div>
              ) : undefined
            }
          />

          {dd?.summaryCard &&
            (dd.summaryCard.keyStrength ||
              dd.summaryCard.keyRisk ||
              dd.summaryCard.deceptiveMetricNote) && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {dd.summaryCard.keyStrength && (
                  <div className="rounded-xl bg-emerald-50/75 border border-emerald-200/70 p-4 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-800">
                      Point fort décisif
                    </div>
                    <p className="text-[13.5px] text-emerald-950 leading-relaxed">
                      {dd.summaryCard.keyStrength}
                    </p>
                  </div>
                )}
                {dd.summaryCard.keyRisk && (
                  <div className="rounded-xl bg-rose-50/75 border border-rose-200/70 p-4 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-rose-800">
                      Principale réserve
                    </div>
                    <p className="text-[13.5px] text-rose-950 leading-relaxed">
                      {dd.summaryCard.keyRisk}
                    </p>
                  </div>
                )}
                {dd.summaryCard.deceptiveMetricNote && (
                  <div className="rounded-xl bg-sky-50/80 border border-sky-200/70 p-4 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-sky-900">
                      Ce qu&apos;une lecture rapide rate
                    </div>
                    <p className="text-[13.5px] text-sky-950 leading-relaxed">
                      {dd.summaryCard.deceptiveMetricNote}
                    </p>
                  </div>
                )}
              </div>
            )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-7 space-y-5">
              {parsed.chapters.overview ? (
                <RichResearchProse markdown={parsed.chapters.overview} dropCap />
              ) : (
                <p className="text-[15.5px] leading-[1.8] text-stone-700 max-w-[68ch] first-letter:font-editorial first-letter:text-[3.2rem] first-letter:font-medium first-letter:text-navy first-letter:float-left first-letter:mr-2.5 first-letter:leading-[0.88] first-letter:mt-1">
                  {media?.extract || profile?.summary || `${company.name} (${company.ticker}) opère dans le secteur ${profile?.industry || company.sector}. Générez le rapport pour obtenir une présentation limpide du modèle économique, des clients clés et de la famille d'actif retenue.`}
                </p>
              )}
            </div>

            {/* Encart fiche d'identité institutionnelle */}
            <aside className="lg:col-span-5 bg-[#f2efe7] rounded-xl p-6 space-y-5">
              <div className="text-[12px] font-semibold text-navy pb-2 border-b border-stone-200/90">
                Fiche d&apos;identité
              </div>
              <dl className="divide-y divide-stone-200/75 text-[13px]">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Symbole</dt>
                  <dd className="font-mono font-semibold text-navy">{company.ticker}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Famille d&apos;actif</dt>
                  <dd className="font-semibold text-navy">{company.family}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Industrie</dt>
                  <dd className="font-medium text-navy text-right">
                    {profile?.industry || profile?.sector || company.sector}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Siège</dt>
                  <dd className="font-medium text-navy text-right">
                    {[profile?.city, profile?.country].filter(Boolean).join(', ') || '—'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Direction</dt>
                  <dd className="font-medium text-navy text-right">{profile?.ceo || '—'}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Effectifs</dt>
                  <dd className="font-mono tabular-nums text-navy">
                    {profile?.employees ? profile.employees.toLocaleString('fr-FR') : '—'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-stone-500">Site officiel</dt>
                  <dd className="text-right">
                    {profile?.website ? (
                      <a
                        href={profile.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-accent font-medium hover:underline"
                      >
                        {profile.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
              </dl>
            </aside>
          </div>

          {/* Ruban sobre de 4 repères LTM */}
          {ltm && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 pt-6 border-t border-stone-200/90">
              <div>
                <div className="text-[12px] text-stone-500">Chiffre d&apos;affaires LTM</div>
                <div className="font-editorial text-2xl sm:text-3xl font-medium text-navy tabular-nums mt-1">
                  {ltm.revenueBn != null ? `${fmtNum(ltm.revenueBn)} Md` : '—'}
                </div>
                <div className="text-[11px] font-mono text-stone-500 mt-0.5">{histCurrency}</div>
              </div>
              <div>
                <div className="text-[12px] text-stone-500">Marge brute</div>
                <div className="font-editorial text-2xl sm:text-3xl font-medium text-navy tabular-nums mt-1">
                  {fmtNum(ltm.grossMarginPct, ' %')}
                </div>
                <div className="text-[11px] font-mono text-stone-500 mt-0.5">
                  Opé. {fmtNum(ltm.operatingMarginPct, ' %')}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-stone-500">Free cash-flow LTM</div>
                <div className="font-editorial text-2xl sm:text-3xl font-medium text-emerald-800 tabular-nums mt-1">
                  {ltm.fcfBn != null ? `${fmtNum(ltm.fcfBn)} Md` : '—'}
                </div>
                <div className="text-[11px] font-mono text-stone-500 mt-0.5">{histCurrency}</div>
              </div>
              <div>
                <div className="text-[12px] text-stone-500">
                  {ltm.roePct != null ? 'Rentabilité (ROE)' : ltm.evToEbitda != null ? 'EV / EBITDA' : 'P / B'}
                </div>
                <div className="font-editorial text-2xl sm:text-3xl font-medium text-navy tabular-nums mt-1">
                  {ltm.roePct != null
                    ? fmtNum(ltm.roePct, ' %')
                    : ltm.evToEbitda != null
                      ? `${fmtNum(ltm.evToEbitda)}x`
                      : ltm.priceToBook != null
                        ? `${fmtNum(ltm.priceToBook)}x`
                        : '—'}
                </div>
                <div className="text-[11px] font-mono text-stone-500 mt-0.5">
                  {ltm.evToEbitda != null ? `EV/EBITDA ${fmtNum(ltm.evToEbitda)}x` : 'donnée LTM'}
                </div>
              </div>
            </div>
          )}

          {/* Galerie photo authentique façon catalogue */}
          {media?.images && media.images.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-[12px] text-stone-500">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Building2 className="w-3.5 h-3.5" />
                  Aperçu visuel — actifs, sites &amp; produits
                </span>
                {media.pageUrl && (
                  <a
                    href={media.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-navy inline-flex items-center gap-1"
                  >
                    Wikimedia Commons
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                {media.images.slice(0, 3).map((img, i) => (
                  <figure key={`${img.url}-${i}`} className="group space-y-2">
                    <button
                      type="button"
                      onClick={() => setLightboxImg(img)}
                      className="w-full block aspect-[4/3] rounded-xl overflow-hidden bg-stone-200"
                    >
                      <img
                        src={img.url}
                        alt={img.caption}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </button>
                    <figcaption className="font-editorial italic text-[12.5px] text-stone-500 leading-snug">
                      Fig. {i + 1} — {img.caption}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 02 · POURQUOI CE SECTEUR & DÉCOUPAGE PAR DIVISION
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-segments" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#f2efe7]/75 border-b-2 border-stone-200 space-y-8">
          <SectionBandHeader
            num="02"
            eyebrow="Pourquoi ce secteur & divisions"
            title="Environnement sectoriel et poids réel de chaque métier"
          />

          {dd?.segmentsData && dd.segmentsData.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center bg-white/90 rounded-xl p-5 sm:p-6 border border-stone-200/80">
              <div className="lg:col-span-7 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={dd.segmentsData}
                    layout="vertical"
                    margin={{ top: 4, right: 24, left: 10, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" horizontal={false} />
                    <XAxis
                      type="number"
                      unit="%"
                      domain={[0, 100]}
                      tick={{ fontSize: 11, fill: '#78716c' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={130}
                      tick={{ fontSize: 11.5, fill: '#0b192c', fontWeight: 500 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        `${Number(val).toFixed(1).replace('.', ',')} %`,
                        name === 'revenuePct' ? 'Part du CA' : 'Marge opé.',
                      ]}
                      contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }}
                    />
                    <Bar dataKey="revenuePct" name="revenuePct" fill="#0b192c" radius={[0, 5, 5, 0]} maxBarSize={22} />
                    {dd.segmentsData.some((s) => typeof s.marginPct === 'number') && (
                      <Bar dataKey="marginPct" name="marginPct" fill="#0284c7" radius={[0, 5, 5, 0]} maxBarSize={14} />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="lg:col-span-5 divide-y divide-stone-200/75 text-[12.5px]">
                {dd.segmentsData.map((seg, i) => (
                  <div key={`${seg.name}-${i}`} className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-navy">{seg.name}</div>
                      <div className="text-stone-500 text-[11.5px] leading-snug">{seg.trend}</div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="font-semibold text-navy">{fmtNum(seg.revenuePct, ' % CA')}</div>
                      {seg.marginPct != null && (
                        <div className="text-[11px] text-sky-700">marge {fmtNum(seg.marginPct, ' %')}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {parsed.chapters.segments ? (
            <div className="bg-white/80 rounded-xl p-6 sm:p-8 border border-stone-200/80">
              <RichResearchProse markdown={parsed.chapters.segments} />
            </div>
          ) : (
            <p className="text-[14.5px] leading-relaxed text-stone-600 max-w-3xl">
              L&apos;intérêt structurel du secteur et le découpage concret par division (produits, clients clés, part du CA et dynamique de marge) seront détaillés ici dès la génération du rapport.
            </p>
          )}
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 03 · DIRECTION & ACTIONNARIAT
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-governance" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#fcfbf8] border-b-2 border-stone-200 space-y-8">
          <SectionBandHeader
            num="03"
            eyebrow="Direction & actionnariat"
            title={`Qui pilote ${company.name}, alignement et crédibilité`}
            rightSlot={
              profile?.ceo ? (
                <div className="text-[13px] text-stone-600 sm:text-right shrink-0">
                  <div className="text-[11px] text-stone-500">Dirigeant principal</div>
                  <div className="font-semibold text-navy">{profile.ceo}</div>
                </div>
              ) : undefined
            }
          />

          {parsed.chapters.governance ? (
            <RichResearchProse markdown={parsed.chapters.governance} />
          ) : (
            <p className="text-[14.5px] leading-relaxed text-stone-600 max-w-3xl">
              Profil du dirigeant, actionnariat de référence, incitations de rémunération et bilan « Promesses vs Réalisations » apparaîtront ici dès la génération du rapport.
            </p>
          )}

          {dd?.promises && dd.promises.length > 0 && (
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h4 className="text-[13px] font-semibold text-navy">
                  Promesses du management vs réalisations
                </h4>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-stone-200/60 text-[11px]">
                  {(['Tout', 'Tenu', 'Partiel', 'Manqué', 'En cours'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setPromiseFilter(st)}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                        promiseFilter === st
                          ? 'bg-white text-navy shadow-xs font-semibold'
                          : 'text-stone-600 hover:text-navy'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px] min-w-[540px]">
                  <thead>
                    <tr className="border-b border-stone-300 text-stone-500 text-[11.5px]">
                      <th className="py-2.5 pr-4 font-medium">Objectif annoncé</th>
                      <th className="py-2.5 px-3 font-medium">Échéance</th>
                      <th className="py-2.5 px-3 font-medium">Réalisé &amp; écart</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70">
                    {filteredPromises.map((p, idx) => (
                      <tr key={idx} className="hover:bg-white/60">
                        <td className="py-3 pr-4 font-medium text-navy">{p.objective}</td>
                        <td className="py-3 px-3 font-mono text-stone-500 whitespace-nowrap">{p.horizon}</td>
                        <td className="py-3 px-3 text-stone-700">{p.actual}</td>
                        <td
                          className={`py-3 pl-3 text-right font-semibold whitespace-nowrap ${
                            p.status === 'Tenu'
                              ? 'text-emerald-700'
                              : p.status === 'Manqué'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {p.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 04 · AVANTAGES CONCURRENTIELS (MOAT) & CONCURRENCE
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-moat" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#f2efe7]/75 border-b-2 border-stone-200 space-y-10">
          <SectionBandHeader
            num="04"
            eyebrow="Avantages concurrentiels & concurrence"
            title="Pourquoi les clients restent et qui menace vraiment la part de marché"
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-7">
              {parsed.chapters.moat ? (
                <RichResearchProse markdown={parsed.chapters.moat} />
              ) : (
                <p className="text-[14.5px] leading-relaxed text-stone-600">
                  L&apos;analyse du moat concret (coûts de changement, réseau, échelle, marque) et de la concurrence directe apparaîtra ici lors de la génération du rapport.
                </p>
              )}
            </div>

            <aside className="lg:col-span-5 space-y-6">
              {company.moat && (
                <div className="bg-[#f7f5f0] rounded-xl p-6 space-y-2">
                  <div className="text-[12px] font-semibold text-navy">
                    Source de l&apos;avantage concurrentiel
                  </div>
                  <p className="font-editorial italic text-[16px] leading-relaxed text-navy">
                    {company.moat}
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[12px] font-semibold text-navy">
                  {dd?.radarScores && dd.radarScores.length >= 3
                    ? 'Profil fondamental (5 axes)'
                    : 'Cours vs valeurs intrinsèques'}
                </div>
                <div className="h-64 w-full bg-white rounded-xl p-3 border border-stone-200/80">
                  {dd?.radarScores && dd.radarScores.length >= 3 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart data={dd.radarScores}>
                        <PolarGrid stroke="#e5e2dc" />
                        <PolarAngleAxis dataKey="axis" tick={{ fontSize: 11, fill: '#292524' }} />
                        <PolarRadiusAxis domain={[0, 10]} tick={{ fontSize: 9, fill: '#a8a29e' }} />
                        <Radar
                          name="Score /10"
                          dataKey="score"
                          stroke="#1e3a5f"
                          strokeWidth={2}
                          fill="#1e3a5f"
                          fillOpacity={0.18}
                        />
                        <Tooltip contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }} />
                      </RadarChart>
                    </ResponsiveContainer>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={scenarioBars} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#44403c', fontWeight: 500 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: '#78716c' }} axisLine={false} tickLine={false} />
                        <Tooltip
                          formatter={(v: unknown) => formatMoney(Number(v), company.currency)}
                          contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }}
                        />
                        <ReferenceLine y={company.currentPrice} stroke="#0b192c" strokeDasharray="4 4" />
                        <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={48}>
                          {scenarioBars.map((b) => (
                            <Cell key={b.label} fill={b.fill} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
            </aside>
          </div>

        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 05 · LE POINT QUI CHANGE TOUT
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-insight" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#fcfbf8] border-b-2 border-stone-200 space-y-7">
          <SectionBandHeader
            num="05"
            eyebrow="Le point qui change tout"
            title="Le piège comptable ou l'avantage caché qu'une lecture rapide rate"
          />

          <div className="rounded-2xl bg-[#0b192c] text-white p-6 sm:p-9 space-y-5 shadow-[0_14px_30px_-20px_rgba(11,25,44,0.45)]">
            <div className="flex items-center gap-2.5 text-sky-300 text-[12px] font-semibold uppercase tracking-[0.1em]">
              <Lightbulb className="w-4 h-4 shrink-0" />
              Lecture décisive du dossier
            </div>
            {dd?.summaryCard?.deceptiveMetricNote && (
              <p className="font-editorial italic text-xl sm:text-[23px] leading-[1.4] text-white/95 max-w-4xl">
                « {dd.summaryCard.deceptiveMetricNote} »
              </p>
            )}
            {parsed.chapters.keyInsight ? (
              <div className="rounded-xl bg-white/95 text-stone-900 p-5 sm:p-7">
                <RichResearchProse markdown={parsed.chapters.keyInsight} />
              </div>
            ) : !dd?.summaryCard?.deceptiveMetricNote ? (
              <p className="text-[14.5px] leading-relaxed text-slate-200/90 max-w-3xl">
                Cette section isole la subtilité comptable, cyclique ou opérationnelle la plus importante pour éviter les pièges (ex. : marge faciale trompeuse, captive financière, M&amp;A récurrent, effet de devise ou levier opérationnel caché).
              </p>
            ) : null}
          </div>
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 06 · RISQUES CONCRETS & STRESS-TESTS
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-risks" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#f2efe7]/75 border-b-2 border-stone-200 space-y-9">
          <SectionBandHeader
            num="06"
            eyebrow="Risques concrets & stress-tests"
            title="Ce qui peut mal tourner et comment le bilan encaisse"
            rightSlot={
              company.bearCase ? (
                <div className="px-4 py-3 rounded-xl bg-rose-50/90 border border-rose-200/70 max-w-sm text-[12.5px] space-y-1">
                  <div className="text-[11px] font-semibold text-rose-800">
                    Bear case · {company.bearType}
                  </div>
                  <p className="text-rose-950/90 leading-snug line-clamp-2">{company.bearCase}</p>
                </div>
              ) : undefined
            }
          />

          {dd?.stressTests && dd.stressTests.length > 0 && (
            <div className="bg-white/90 rounded-xl p-5 sm:p-6 border border-stone-200/80 space-y-3">
              <div className="text-[13px] font-semibold text-navy">
                Scénarios de stress-tests
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px] min-w-[600px]">
                  <thead>
                    <tr className="border-b border-stone-300 text-stone-500 text-[11.5px]">
                      <th className="py-2.5 pr-4 font-medium">Scénario</th>
                      <th className="py-2.5 px-3 font-medium">Impact marges</th>
                      <th className="py-2.5 px-3 font-medium">Impact cash</th>
                      <th className="py-2.5 px-3 font-medium">Impact dette</th>
                      <th className="py-2.5 pl-3 text-right font-medium">Sévérité</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70">
                    {dd.stressTests.map((st, idx) => (
                      <tr key={idx} className="hover:bg-[#f7f5f0]/70">
                        <td className="py-3 pr-4 font-semibold text-navy">{st.scenario}</td>
                        <td className="py-3 px-3 text-stone-700">{st.impactMargins}</td>
                        <td className="py-3 px-3 text-stone-700">{st.impactCash}</td>
                        <td className="py-3 px-3 text-stone-700">{st.impactDebt}</td>
                        <td
                          className={`py-3 pl-3 text-right font-semibold whitespace-nowrap ${
                            st.severity === 'Élevé'
                              ? 'text-rose-700'
                              : st.severity === 'Modéré'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {st.severity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {parsed.chapters.risks ? (
            <div className="bg-white/80 rounded-xl p-6 sm:p-8 border border-stone-200/80">
              <RichResearchProse markdown={parsed.chapters.risks} />
            </div>
          ) : (
            <p className="text-[14.5px] leading-relaxed text-stone-600 max-w-3xl">
              Les vrais risques opérationnels, financiers et externes (avec ce qui s&apos;est passé lors des dernières crises) seront détaillés ici dès la génération du rapport.
            </p>
          )}

          {dd?.risks && dd.risks.length > 0 && (
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h4 className="text-[13px] font-semibold text-navy">Matrice des risques (3 couches)</h4>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-stone-200/60 text-[11px]">
                  {(['Tout', 'Opérationnel', 'Financier', 'Externe'] as const).map((layer) => (
                    <button
                      key={layer}
                      type="button"
                      onClick={() => setRiskFilter(layer)}
                      className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                        riskFilter === layer
                          ? 'bg-white text-navy shadow-xs font-semibold'
                          : 'text-stone-600 hover:text-navy'
                      }`}
                    >
                      {layer}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px] min-w-[560px]">
                  <thead>
                    <tr className="border-b border-stone-300 text-stone-500 text-[11.5px]">
                      <th className="py-2.5 pr-4 font-medium">Risque identifié</th>
                      <th className="py-2.5 px-3 font-medium">Probabilité</th>
                      <th className="py-2.5 px-3 font-medium">Impact</th>
                      <th className="py-2.5 px-3 font-medium">Nature</th>
                      <th className="py-2.5 pl-3 font-medium">Analyse</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70">
                    {filteredRisks.map((risk, idx) => (
                      <tr key={idx} className="hover:bg-white/60">
                        <td className="py-3.5 pr-4 align-top">
                          <div className="font-semibold text-navy">{risk.title}</div>
                          <div className="text-[11.5px] text-stone-500">{risk.layer}</div>
                        </td>
                        <td
                          className={`py-3.5 px-3 align-top font-medium whitespace-nowrap ${
                            risk.probability === 'Élevée'
                              ? 'text-rose-700'
                              : risk.probability === 'Moyenne'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {risk.probability}
                        </td>
                        <td
                          className={`py-3.5 px-3 align-top font-medium whitespace-nowrap ${
                            risk.impact === 'Élevé'
                              ? 'text-rose-700'
                              : risk.impact === 'Moyen'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {risk.impact}
                        </td>
                        <td className="py-3.5 px-3 align-top whitespace-nowrap text-stone-600">
                          {risk.reversible ? 'Réversible' : 'Irréversible'}
                        </td>
                        <td className="py-3.5 pl-3 align-top text-stone-700 max-w-md leading-snug">
                          {risk.detail}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 07 · CROISSANCE, CHIFFRES CLÉS & DIVIDENDES
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-financials" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#fcfbf8] border-b-2 border-stone-200 space-y-10">
          <SectionBandHeader
            num="07"
            eyebrow="Croissance, chiffres clés & dividendes"
            title={`Trajectoire financière consolidée (${histCurrency}, en milliards)`}
            rightSlot={
              <p className="text-[12px] text-stone-500 sm:text-right">
                Sources :{' '}
                {finData?.dataSources?.length ? finData.dataSources.join(' · ') : 'flux marché'}
                {loadingFin ? ' · actualisation…' : ''}
              </p>
            }
          />
          <div className="flex items-center justify-end">

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-stone-100 self-start sm:self-end">
              {[
                { id: 'rev' as const, label: 'Revenus & FCF' },
                { id: 'margins' as const, label: 'Marges %' },
                { id: 'balance' as const, label: 'Bilan' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChartMode(m.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    chartMode === m.id ? 'bg-white text-navy shadow-xs font-semibold' : 'text-stone-600 hover:text-navy'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Graphique principal large & respirant */}
          <div className="h-72 w-full bg-white rounded-xl p-4 sm:p-5 border border-stone-200/80">
            {liveHistory.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-stone-500">
                Données graphiques indisponibles pour ce ticker.
              </div>
            ) : chartMode === 'rev' ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={liveHistory} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#44403c', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#78716c' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(v: unknown) => `${Number(v).toFixed(2)} Md ${histCurrency}`}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="revenue" name="Chiffre d'affaires" fill="#0b192c" radius={[4, 4, 0, 0]} maxBarSize={38} />
                  <Bar dataKey="fcf" name="Free cash-flow" fill="#047857" radius={[4, 4, 0, 0]} maxBarSize={38} />
                  <Line type="monotone" dataKey="netIncome" name="Résultat net" stroke="#1e3a5f" strokeWidth={2.4} dot={{ r: 3.5, fill: '#1e3a5f' }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : chartMode === 'margins' ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={liveHistory} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#44403c', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                  <YAxis unit="%" tick={{ fontSize: 11, fill: '#78716c' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(v: unknown) => `${Number(v).toFixed(1)} %`}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line type="monotone" dataKey="grossMarginPct" name="Marge brute" stroke="#0b192c" strokeWidth={2.4} dot={{ r: 3.5 }} />
                  <Line type="monotone" dataKey="operatingMarginPct" name="Marge opé." stroke="#1e3a5f" strokeWidth={2.4} dot={{ r: 3.5 }} />
                  <Line type="monotone" dataKey="fcfMarginPct" name="Marge FCF" stroke="#047857" strokeWidth={2.4} dot={{ r: 3.5 }} />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={liveHistory} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#44403c', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#78716c' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(v: unknown) => `${Number(v).toFixed(2)} Md ${histCurrency}`}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="cash" name="Trésorerie" fill="#047857" radius={[4, 4, 0, 0]} maxBarSize={32} />
                  <Bar dataKey="totalDebt" name="Dette totale" fill="#be123c" radius={[4, 4, 0, 0]} maxBarSize={32} />
                  <Bar dataKey="equity" name="Capitaux propres" fill="#1e3a5f" radius={[4, 4, 0, 0]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Tableau éditorial allégé avec mini sparkbars intégrés */}
          {ledgerRows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-[13px] font-mono tabular-nums min-w-[580px]">
                <thead>
                  <tr className="border-b border-stone-300 text-stone-500 font-sans text-[11.5px]">
                    <th className="py-3 pr-4 text-left font-medium">Ligne (en Md {histCurrency} ou %)</th>
                    {liveHistory.map((row) => (
                      <th key={row.period} className="py-3 px-3 font-semibold text-navy">
                        {row.period}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/65">
                  {ledgerRows.map((r) => (
                    <tr
                      key={r.key}
                      className={
                        r.highlight
                          ? 'bg-emerald-50/45'
                          : 'hover:bg-[#f7f5f0]/80 transition-colors'
                      }
                    >
                      <td
                        className={`py-3 pr-4 text-left font-sans whitespace-nowrap ${
                          r.strong || r.highlight
                            ? 'font-semibold text-navy'
                            : 'font-normal text-stone-700'
                        }`}
                      >
                        {r.label}
                        <MiniTrendBars
                          values={liveHistory.map((h) => h[r.key])}
                          tone={r.spark}
                        />
                      </td>
                      {liveHistory.map((h) => {
                        const val = h[r.key];
                        return (
                          <td
                            key={`${r.key}-${h.period}`}
                            className={`py-3 px-3 ${
                              r.strong || r.highlight
                                ? 'font-semibold text-navy'
                                : 'text-stone-700'
                            }`}
                          >
                            {typeof val === 'number' ? r.fmt(val) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Encart Audit comptable condensé (forensic) + Bridge RN -> FCF */}
          <div className="pt-6 border-t border-stone-200/80 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
            <div className="md:col-span-8 space-y-2.5">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className={`w-5 h-5 shrink-0 ${
                    dd?.forensicVerdict === 'Propre'
                      ? 'text-emerald-700'
                      : dd?.forensicVerdict === 'Drapeau rouge'
                        ? 'text-rose-700'
                        : 'text-amber-700'
                  }`}
                />
                <h4 className="font-editorial text-2xl font-medium text-navy">
                  {dd?.forensicVerdict
                    ? `Qualité comptable : ${dd.forensicVerdict}`
                    : 'Contrôle qualité comptable & allocation du capital'}
                </h4>
              </div>
              <p className="text-[14px] text-stone-700 leading-relaxed max-w-2xl">
                {dd?.forensicSummary ||
                  'Vérification de la reconnaissance du CA, des créances clients (DSO), des retraitements non-GAAP, de la dilution (SBC), des CapEx et de l’usage du cash (dividendes, rachats, M&A).'}
              </p>
            </div>
            <div className="md:col-span-4 aspect-[16/9] rounded-xl overflow-hidden bg-stone-100">
              <img src={forensicAuditImg} alt="Audit comptable" className="w-full h-full object-cover" />
            </div>
          </div>

          {dd?.earningsBridge && dd.earningsBridge.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-[13px] font-semibold text-navy">
                Bridge résultat net vers cash-flow libre
              </h4>
              <div className="h-52 w-full bg-white rounded-xl p-3 border border-stone-200/80">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dd.earningsBridge} margin={{ top: 10, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#44403c' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#78716c' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }} />
                    <Bar dataKey="value" radius={[5, 5, 0, 0]} maxBarSize={50}>
                      {dd.earningsBridge.map((b, idx) => (
                        <Cell
                          key={`${b.label}-${idx}`}
                          fill={
                            idx === dd.earningsBridge.length - 1
                              ? '#047857'
                              : idx === 0
                                ? '#0b192c'
                                : '#1e3a5f'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {capitalAllocItems.length > 0 && (
            <div className="rounded-xl bg-[#f2efe7]/85 p-5 sm:p-6 border border-stone-200/80 space-y-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-[13px] font-semibold text-navy">
                  Usage du cash (allocation du capital)
                </h4>
                {dd?.capitalAllocation?.note && (
                  <p className="text-[12px] text-stone-600">{dd.capitalAllocation.note}</p>
                )}
              </div>
              <div className="h-4 w-full rounded-full overflow-hidden flex bg-stone-200/80">
                {capitalAllocItems.map((item) => (
                  <div
                    key={item.key}
                    title={`${item.label} : ${Math.round(item.pct)} %`}
                    style={{ width: `${item.share}%`, backgroundColor: item.color }}
                    className="h-full transition-all"
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-[12px]">
                {capitalAllocItems.map((item) => (
                  <div key={item.key} className="inline-flex items-center gap-2 text-stone-700">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span>{item.label}</span>
                    <span className="font-mono font-semibold text-navy tabular-nums">
                      {Math.round(item.pct)} %
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {company.upsell && (
            <div className="bg-emerald-50/70 border border-emerald-200/70 rounded-xl p-5 space-y-1">
              <div className="text-[11.5px] font-semibold text-emerald-800">
                Relais de croissance / optionnalité identifiée
              </div>
              <p className="text-[13.5px] text-emerald-950 leading-relaxed">{company.upsell}</p>
            </div>
          )}

          {parsed.chapters.growthFinancials && (
            <div className="pt-4 border-t border-stone-200/70">
              <RichResearchProse markdown={parsed.chapters.growthFinancials} />
            </div>
          )}
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 08 · MA THÈSE & CE QUI ME FERAIT CHANGER D'AVIS
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-thesis" className="scroll-mt-32 px-6 sm:px-12 py-12 bg-[#f2efe7]/75 border-b-2 border-stone-200 space-y-10">
          <SectionBandHeader
            num="08"
            eyebrow="Ma thèse & ce qui me ferait changer d'avis"
            title="Verdict, écart face au marché & kill switches (5 max)"
            rightSlot={
              <div className="flex flex-col sm:items-end gap-2 shrink-0">
                {parsed.decisionLine && (
                  <div className="text-[13px] font-semibold text-navy max-w-sm sm:text-right">
                    {parsed.decisionLine}
                  </div>
                )}
                <button
                  type="button"
                  onClick={copyArchiveSheet}
                  className="no-print inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-xs font-semibold text-navy self-start sm:self-end whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copier la fiche 1 page
                </button>
              </div>
            }
          />

          {(parsed.centralThesis || company.thesisData?.summary) && (
            <blockquote className="py-5 border-t border-b border-stone-300/90 font-editorial italic text-xl sm:text-[24px] text-navy leading-[1.4] max-w-4xl">
              « {parsed.centralThesis || company.thesisData?.summary} »
            </blockquote>
          )}

          {hasVariantItems && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              {variantItems.map((vc) => (
                <div key={vc.num} className="space-y-2 border-t border-stone-300 pt-3.5">
                  <div className="flex items-baseline justify-between text-[12px] text-stone-500">
                    <span className="font-semibold text-navy">{vc.label}</span>
                    <span className="font-mono text-stone-400">{vc.num}</span>
                  </div>
                  <p className="text-[13.5px] text-stone-700 leading-relaxed">
                    {vc.value || 'Non précisé dans cette version du rapport.'}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 pt-4 border-t border-stone-300/70">
            <div>
              <div className="text-[12px] font-semibold text-navy mb-3">
                Kill switches surveillés ({visibleKillSwitches.length}/5)
              </div>
              {visibleKillSwitches.length > 0 ? (
                <div className="divide-y divide-stone-200/80 text-[13px]">
                  {visibleKillSwitches.map((ks) => (
                    <div key={ks.id} className="py-2.5 flex items-baseline justify-between gap-3">
                      <span className="font-medium text-navy">{ks.name}</span>
                      <span
                        className={`font-mono text-[12px] whitespace-nowrap ${
                          ks.status === 'rouge'
                            ? 'text-rose-700 font-semibold'
                            : ks.status === 'orange'
                              ? 'text-amber-700 font-semibold'
                              : 'text-emerald-700'
                        }`}
                      >
                        seuil {ks.threshold} · {ks.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-stone-500">
                  Les kill switches chiffrés sont alimentés automatiquement lors de la génération du rapport.
                </p>
              )}
            </div>

            {dd?.callQuestions && dd.callQuestions.length > 0 && (
              <div className="space-y-3">
                <h4 className="text-[12px] font-semibold text-navy inline-flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-accent" />
                  Questions critiques pour le prochain call
                </h4>
                <ol className="divide-y divide-stone-200/80">
                  {dd.callQuestions.map((q, idx) => (
                    <li
                      key={idx}
                      className="py-2.5 flex items-start justify-between gap-3 text-[13px] text-stone-800 leading-snug"
                    >
                      <div>
                        <span className="font-mono text-xs text-stone-400 mr-2">0{idx + 1}</span>
                        {q}
                      </div>
                      <button
                        type="button"
                        onClick={() => onCopyText(q, 'Question copiée.')}
                        aria-label="Copier la question"
                        className="p-1 text-stone-400 hover:text-navy shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>

          {parsed.chapters.thesis && (
            <div className="bg-white/85 rounded-xl p-6 sm:p-8 border border-stone-200/80">
              <RichResearchProse markdown={parsed.chapters.thesis} compact />
            </div>
          )}
        </section>

        {/* ════════════════════════════════════════════════════════════════
            CHAPITRE 09 · VALORISATION, MULTIPLES & MON JUSTE PRIX
           ════════════════════════════════════════════════════════════════ */}
        <section id="dd-valuation" className="scroll-mt-32 rounded-b-2xl bg-[#fcfbf8]">
          <div className="relative overflow-hidden bg-[#0b192c] text-white px-6 sm:px-12 py-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <img
              src={valuationPrismImg}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0b192c] via-[#0b192c]/85 to-[#0b192c]/60" />

            <div className="relative z-10 flex items-center gap-3.5">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-sky-400 text-slate-950 font-mono text-sm font-bold shrink-0">
                09
              </span>
              <div>
                <div className="text-[11.5px] uppercase tracking-[0.12em] text-sky-300 font-bold inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Juste prix &amp; modèle DCF interactif
                </div>
                <h3 className="font-editorial text-2xl sm:text-3xl font-medium text-white">
                  {VAL_METHODS[simMethod]?.label || 'Valorisation intrinsèque'}
                </h3>
              </div>
            </div>

            <div className="no-print relative z-10 flex flex-wrap items-center gap-2 shrink-0">
              <select
                value={simMethod}
                aria-label="Méthode de valorisation"
                onChange={(e) => setSimMethod(e.target.value as ValMethodKey)}
                className="px-3 py-2 rounded-lg border border-white/20 bg-white/10 text-xs font-medium text-white focus:outline-none cursor-pointer"
              >
                {METHOD_KEYS.map((mk) => (
                  <option key={mk} value={mk} className="bg-slate-900 text-white">
                    {VAL_METHODS[mk].label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleResetToAuto}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-medium text-white whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Auto
              </button>
              <button
                type="button"
                disabled={savingDcf}
                onClick={handleSaveDcf}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
              >
                {savingDcf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Enregistrer ce modèle
              </button>
            </div>
          </div>

          <div className="px-6 sm:px-12 py-10 space-y-9">
            {/* Jauge + bandeau plat Bear / Base / Bull / Pondérée */}
            <div className="space-y-5">
              <div className="relative h-2.5 rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500">
                <div
                  title={`Base : ${formatMoney(simVal.baseVal, company.currency)}`}
                  style={{ left: `${pctOnGauge(simVal.baseVal)}%` }}
                  className="absolute top-0 bottom-0 w-0.5 bg-white -translate-x-1/2"
                />
                <div
                  title={`Cours actuel : ${formatMoney(company.currentPrice, company.currency)}`}
                  style={{ left: `${pctOnGauge(company.currentPrice)}%` }}
                  className="absolute -top-1.5 -bottom-1.5 w-3.5 rounded-full bg-navy border-2 border-white shadow -translate-x-1/2 transition-all"
                />
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-stone-200/80 border border-stone-200/80">
                <div className="p-4 bg-rose-50/55">
                  <div className="flex justify-between text-[11.5px] font-medium text-rose-800">
                    <span>Scénario Bear</span>
                    <span className="font-mono">{bearProb} %</span>
                  </div>
                  <div className="font-editorial text-2xl font-medium text-rose-950 tabular-nums mt-1">
                    {formatMoney(simVal.bearVal, company.currency)}
                  </div>
                  <div className="text-[12px] font-mono text-rose-800">
                    {simVal.bearCagr.toFixed(1).replace('.', ',')} %/an
                  </div>
                </div>
                <div className="p-4 bg-sky-50/55">
                  <div className="flex justify-between text-[11.5px] font-medium text-sky-900">
                    <span>Scénario Base</span>
                    <span className="font-mono">{baseProb} %</span>
                  </div>
                  <div className="font-editorial text-2xl font-medium text-sky-950 tabular-nums mt-1">
                    {formatMoney(simVal.baseVal, company.currency)}
                  </div>
                  <div className="text-[12px] font-mono text-sky-900">
                    {simVal.baseCagr.toFixed(1).replace('.', ',')} %/an
                  </div>
                </div>
                <div className="p-4 bg-emerald-50/55">
                  <div className="flex justify-between text-[11.5px] font-medium text-emerald-800">
                    <span>Scénario Bull</span>
                    <span className="font-mono">{bullProb} %</span>
                  </div>
                  <div className="font-editorial text-2xl font-medium text-emerald-950 tabular-nums mt-1">
                    {formatMoney(simVal.bullVal, company.currency)}
                  </div>
                  <div className="text-[12px] font-mono text-emerald-800">
                    {simVal.bullCagr.toFixed(1).replace('.', ',')} %/an
                  </div>
                </div>
                <div className="p-4 bg-navy text-white">
                  <div className="text-[11.5px] text-slate-300 font-medium">
                    Valeur pondérée
                  </div>
                  <div className="font-editorial text-2xl font-medium tabular-nums mt-1">
                    {formatMoney(weightedTarget, company.currency)}
                  </div>
                  <div
                    className={`text-[12px] font-mono font-semibold ${
                      weightedUpside >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {formatPct(weightedUpside)} vs cours
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
              {/* Sliders */}
              <div className="xl:col-span-5 space-y-5">
                <div className="divide-y divide-stone-200/80 border-t border-b border-stone-200/80">
                  {dcfParamsConfig.map((p) => (
                    <div key={p.id} className="py-3.5 space-y-2">
                      <div className="flex items-center justify-between text-[13px] gap-2">
                        <span className="font-medium text-navy">{p.label}</span>
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min={p.min}
                            max={p.max}
                            step={p.step}
                            value={p.val}
                            onChange={(e) => p.set(Number(e.target.value) || 0)}
                            className="w-16 text-right font-mono tabular-nums font-semibold text-navy bg-white border border-stone-200 rounded px-1.5 py-0.5 focus:outline-none focus:border-navy"
                          />
                          <span className="font-mono text-stone-500 w-4">{p.unit.trim()}</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        value={p.val}
                        onChange={(e) => p.set(Number(e.target.value))}
                        className="w-full accent-[#0b192c] cursor-pointer"
                      />
                      <input
                        type="text"
                        value={justifications[p.id] || ''}
                        onChange={(e) =>
                          setJustifications((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        placeholder="Justification courte…"
                        className="inline-editorial-input w-full text-[11.5px] text-stone-600 px-2 py-1 -ml-2"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[11.5px] font-medium text-rose-800 mb-1">Prob. Bear %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={bearProb}
                      onChange={(e) => setBearProb(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      className="w-full px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50/40 font-mono text-center font-semibold text-rose-950"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-sky-900 mb-1">Prob. Base %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={baseProb}
                      onChange={(e) => setBaseProb(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      className="w-full px-2 py-1.5 rounded-lg border border-sky-200 bg-sky-50/40 font-mono text-center font-semibold text-sky-950"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-emerald-800 mb-1">Prob. Bull %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={bullProb}
                      onChange={(e) => setBullProb(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      className="w-full px-2 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50/40 font-mono text-center font-semibold text-emerald-950"
                    />
                  </div>
                </div>
              </div>

              {/* Projection + Heatmap épurée */}
              <div className="xl:col-span-7 space-y-7">
                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-navy">Projection de valeur sur 5 ans</div>
                  <div className="h-48 w-full bg-white rounded-xl p-3 border border-stone-200/80">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={projectionSeries} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" vertical={false} />
                        <XAxis dataKey="horizon" tick={{ fontSize: 11, fill: '#44403c' }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: '#78716c' }} axisLine={false} tickLine={false} />
                        <Tooltip
                          formatter={(v: unknown) => formatMoney(Number(v), company.currency)}
                          contentStyle={{ borderRadius: '10px', border: '1px solid #d6d3d1', fontSize: '12px' }}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Area type="monotone" dataKey="Bull" stroke="#047857" fill="#047857" fillOpacity={0.1} strokeWidth={2} />
                        <Area type="monotone" dataKey="Base" stroke="#1e3a5f" fill="#1e3a5f" fillOpacity={0.1} strokeWidth={2} />
                        <Area type="monotone" dataKey="Bear" stroke="#be123c" fill="#be123c" fillOpacity={0.08} strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="overflow-x-auto space-y-2">
                  <div className="text-[13px] font-semibold text-navy">
                    Sensibilité — Multiple (ordonnées) × Croissance g (abscisses)
                  </div>
                  <table className="w-full text-center border-separate border-spacing-[3px] min-w-[440px] text-[11.5px] font-mono tabular-nums">
                    <thead>
                      <tr>
                        <th className="p-2 text-stone-500 font-sans text-[11px] font-medium">Mult. \ g</th>
                        {growths.map((g) => (
                          <th key={g} className="p-2 text-navy font-semibold">
                            {g > 0 ? '+' : ''}
                            {g.toFixed(1).replace('.', ',')} %
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {multiples.map((mult) => (
                        <tr key={mult}>
                          <td className="p-2 font-semibold text-navy whitespace-nowrap">
                            {mult.toFixed(1).replace('.', ',')}x
                          </td>
                          {growths.map((g) => {
                            const v = computeValuation(simCompany, simDiscount, g, mult, simMargin).baseVal;
                            const upside =
                              ((v - company.currentPrice) / Math.max(0.01, company.currentPrice)) * 100;
                            const center =
                              Math.abs(mult - simMultiple) < 0.05 && Math.abs(g - simGrowth) < 0.05;
                            const tone =
                              upside >= 15
                                ? 'bg-emerald-100/75 text-emerald-950'
                                : upside >= -10
                                  ? 'bg-amber-50 text-amber-950'
                                  : 'bg-rose-100/75 text-rose-950';
                            return (
                              <td
                                key={`${mult}-${g}`}
                                className={`p-2 rounded-md ${tone} ${
                                  center ? 'ring-2 ring-navy font-bold' : ''
                                }`}
                              >
                                <div className="font-semibold">{formatMoney(v, company.currency)}</div>
                                <div className="text-[10px] opacity-75">{formatPct(upside)}</div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {dd?.peers && dd.peers.length > 0 && (
              <div className="overflow-x-auto bg-white rounded-xl p-5 border border-stone-200/80 space-y-3">
                <h4 className="text-[13px] font-semibold text-navy">
                  Comparables &amp; multiples directs
                </h4>
                <table className="w-full text-left border-collapse text-[13px] min-w-[520px] tabular-nums">
                  <thead>
                    <tr className="border-b border-stone-300 text-stone-500 text-[11.5px]">
                      <th className="py-2.5 pr-4 font-medium">Société comparable</th>
                      <th className="py-2.5 px-3 font-medium">Ticker</th>
                      <th className="py-2.5 px-3 text-right font-medium">Croissance</th>
                      <th className="py-2.5 px-3 text-right font-medium">Marge</th>
                      <th className="py-2.5 px-3 text-right font-medium">ROIC / ROE</th>
                      <th className="py-2.5 pl-3 text-right font-medium">Multiple</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/75">
                    {dd.peers.map((peer, idx) => (
                      <tr key={`${peer.ticker}-${idx}`} className="hover:bg-[#f7f5f0]/70">
                        <td className="py-3 pr-4 font-semibold text-navy">{peer.name}</td>
                        <td className="py-3 px-3 font-mono text-stone-500">{peer.ticker}</td>
                        <td className="py-3 px-3 text-right font-mono">{peer.growth}</td>
                        <td className="py-3 px-3 text-right font-mono">{peer.margin}</td>
                        <td className="py-3 px-3 text-right font-mono text-emerald-800 font-medium">
                          {peer.roicOrRoe}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono font-semibold text-navy">
                          {peer.multiple}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {parsed.chapters.valuation && (
              <div className="pt-5 border-t border-stone-200/70">
                <RichResearchProse markdown={parsed.chapters.valuation} />
              </div>
            )}

            {/* Sources, Documents rattachés & Points manquants */}
            <div className="pt-8 border-t-2 border-stone-200 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-[13px] font-semibold text-navy">
                  Base documentaire &amp; flux vérifiés
                </div>
              <button
                type="button"
                onClick={onGoToDocuments}
                className="no-print inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
              >
                Gérer les documents rattachés
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold text-navy inline-flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-accent" />
                  Documents rattachés ({docs.length})
                </div>
                {docs.length === 0 ? (
                  <p className="text-[12.5px] text-stone-500 leading-relaxed">
                    Aucun document stocké. Importez vos rapports ou scannez la page Investor Relations dans{' '}
                    <button type="button" onClick={onGoToDocuments} className="text-accent underline">
                      Documents
                    </button>
                    .
                  </p>
                ) : (
                  <ul className="divide-y divide-stone-200/80 text-[12.5px]">
                    {docs.slice(0, 8).map((d) => (
                      <li key={d.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-navy truncate">{d.title}</div>
                          <div className="text-[11px] text-stone-500">
                            {d.formType} · <span className="font-mono">{d.filingDate}</span>
                          </div>
                        </div>
                        {d.url && (
                          <a
                            href={d.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Ouvrir la source"
                            className="p-1 text-stone-400 hover:text-navy shrink-0"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold text-navy inline-flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-emerald-700" />
                  Flux financiers croisés
                </div>
                <ul className="divide-y divide-stone-200/80 text-[12.5px]">
                  {dataSourcesUsed.map((src) => (
                    <li key={src} className="py-2 text-stone-700 font-medium">
                      {src}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold text-navy inline-flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-accent" />
                  Liens web cités ({aiSources.length})
                </div>
                {aiSources.length === 0 ? (
                  <p className="text-[12.5px] text-stone-500 leading-relaxed">
                    Les liens primaires vérifiés lors de la rédaction apparaissent ici.
                  </p>
                ) : (
                  <ul className="divide-y divide-stone-200/80 text-[12.5px]">
                    {aiSources.slice(0, 8).map((s, idx) => (
                      <li key={`${s.url}-${idx}`} className="py-2">
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 text-accent hover:underline"
                        >
                          <span className="truncate font-medium">
                            {s.title || s.url.replace(/^https?:\/\/(www\.)?/, '')}
                          </span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {missingDataList.length > 0 && (
              <div className="pt-4 border-t border-stone-200 space-y-2">
                <div className="text-[12px] font-semibold text-rose-800 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Données signalées comme manquantes à vérifier
                </div>
                <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1.5 text-[12.5px] text-stone-700">
                  {missingDataList.map((m, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="text-rose-500">–</span>
                      <span>{m}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            </div>
          </div>
        </section>
      </article>

      {/* Drawer discret d'édition directe du texte brut (uniquement sur clic) */}
      {editDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            onReportBlurSave(reportDraft);
            setEditDrawerOpen(false);
          }}
        >
          <div
            className="bg-white w-full max-w-4xl h-[85vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between bg-[#f7f5f0]">
              <div>
                <h3 className="text-sm font-semibold text-navy">Édition du texte source</h3>
                <p className="text-[11.5px] text-stone-500">
                  Les sections # 1. à # 9. sont réparties automatiquement dans les 9 chapitres du rapport.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onCopyText(reportDraft, 'Texte du deep dive copié.')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-medium text-navy"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copier
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onReportBlurSave(reportDraft);
                    setEditDrawerOpen(false);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-navy text-white text-xs font-semibold"
                >
                  Enregistrer &amp; fermer
                </button>
              </div>
            </div>
            <textarea
              value={reportDraft}
              onChange={(e) => onReportChange(e.target.value)}
              className="flex-1 w-full p-5 font-mono text-xs leading-relaxed text-stone-800 focus:outline-none resize-none"
            />
          </div>
        </div>
      )}

      {/* Lightbox galerie produits */}
      {lightboxImg && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxImg(null)}
        >
          <div
            className="max-w-3xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 max-h-[70vh] flex items-center justify-center overflow-hidden">
              <img
                src={lightboxImg.url}
                alt={lightboxImg.caption}
                referrerPolicy="no-referrer"
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
            <div className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
              <div>
                <div className="font-semibold text-navy">{lightboxImg.caption}</div>
                <a
                  href={lightboxImg.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent hover:underline inline-flex items-center gap-1 mt-0.5"
                >
                  Source Wikimedia Commons
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <button
                type="button"
                onClick={() => setLightboxImg(null)}
                aria-label="Fermer"
                className="p-1.5 rounded-lg hover:bg-stone-100 text-navy"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
