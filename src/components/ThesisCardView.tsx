import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Lightbulb,
  Loader2,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ASSET_FAMILIES,
  SECTORS,
  VAL_METHODS,
  formatMoney,
  formatPct,
  todayIsoDate,
} from '../lib/constants';
import { computeValuation, effectiveParamValue } from '../lib/valuation';
import type {
  AssetFamily,
  BearType,
  CompanyRecord,
  DeepDiveVisualData,
  KillSwitch,
  KillSwitchStatus,
  ThesisStructuredData,
  ValMethodKey,
  ValParam,
} from '../types/app';

const MAX_KILL_SWITCHES = 5;
const METHOD_KEYS = Object.keys(VAL_METHODS) as ValMethodKey[];

interface ThesisCardViewProps {
  company: CompanyRecord;
  generating: boolean;
  thesisPrompt: string;
  onGenerateThesis: () => void;
  onUpdateThesis: (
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
      >
    >
  ) => void;
  onUpdateKillSwitches: (list: KillSwitch[]) => void;
  onSaveValuation: (patch: {
    valMethod?: ValMethodKey;
    valParams: ValParam[];
    savedValuation: NonNullable<CompanyRecord['savedValuation']>;
    deepDiveData?: DeepDiveVisualData | null;
  }) => Promise<void>;
  onGoToValo: () => void;
  onGoToDeepDive: () => void;
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const DECISIONS: Array<ThesisStructuredData['decision']> = [
  'Conviction forte',
  'À approfondir',
  'Watchlist',
  'Rejet',
];

const KS_STATUS_META: Record<
  KillSwitchStatus,
  { label: string; dot: string; text: string; activeBtn: string }
> = {
  vert: {
    label: 'Vert',
    dot: 'bg-emerald-500',
    text: 'text-emerald-700',
    activeBtn: 'bg-emerald-600 text-white border-emerald-600',
  },
  orange: {
    label: 'Orange',
    dot: 'bg-amber-500',
    text: 'text-amber-700',
    activeBtn: 'bg-amber-500 text-white border-amber-500',
  },
  rouge: {
    label: 'Rouge',
    dot: 'bg-rose-600',
    text: 'text-rose-700',
    activeBtn: 'bg-rose-600 text-white border-rose-600',
  },
};

function decisionMeta(d: ThesisStructuredData['decision']): { dot: string; text: string } {
  if (d === 'Conviction forte') return { dot: 'bg-emerald-400', text: 'text-emerald-200' };
  if (d === 'À approfondir') return { dot: 'bg-sky-400', text: 'text-sky-200' };
  if (d === 'Watchlist') return { dot: 'bg-amber-400', text: 'text-amber-200' };
  return { dot: 'bg-rose-400', text: 'text-rose-200' };
}

function cloneKillSwitches(list: KillSwitch[] | undefined): KillSwitch[] {
  return (list || []).map((k) => ({ ...k, log: k.log ? [...k.log] : [] }));
}

function splitSummarySentences(raw: string): string[] {
  const clean = (raw || '').trim();
  if (!clean) return [];
  return clean
    .split(/(?<=[.!?])\s+(?=[A-ZÉÈÊÀÂÎÏÔÙÛÇ«"0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ThesisCardView({
  company,
  generating,
  thesisPrompt,
  onGenerateThesis,
  onUpdateThesis,
  onUpdateKillSwitches,
  onSaveValuation,
  onGoToValo,
  onGoToDeepDive,
  onCopyText,
  onNotify,
}: ThesisCardViewProps) {
  const td = company.thesisData;

  const [isEditing, setIsEditing] = useState(false);
  const [editingKs, setEditingKs] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  // Brouillon mode édition
  const [decisionDraft, setDecisionDraft] = useState<ThesisStructuredData['decision']>(
    td?.decision || 'À approfondir'
  );
  const [familyDraft, setFamilyDraft] = useState<AssetFamily>(company.family);
  const [sectorDraft, setSectorDraft] = useState(company.sector);
  const [sizingDraft, setSizingDraft] = useState<number>(Number(company.targetSizing) || 0);
  const [summaryDraft, setSummaryDraft] = useState(td?.summary || '');
  const [whatWeOwnDraft, setWhatWeOwnDraft] = useState(td?.whatWeOwn || '');
  const [variantDraft, setVariantDraft] = useState(td?.variantPerception || '');
  const [catalystDraft, setCatalystDraft] = useState(td?.catalyst || '');
  const [moatDraft, setMoatDraft] = useState(company.moat || '');
  const [upsellDraft, setUpsellDraft] = useState(company.upsell || '');
  const [bearTypeDraft, setBearTypeDraft] = useState<BearType>(company.bearType);
  const [bearDraft, setBearDraft] = useState(company.bearCase || '');
  const [quantiDraft, setQuantiDraft] = useState<number>(td?.quantiScore ?? 6.5);
  const [qualiDraft, setQualiDraft] = useState<number>(td?.qualiScore ?? 6.5);
  const [ksDraft, setKsDraft] = useState<KillSwitch[]>(() =>
    cloneKillSwitches(company.killSwitches)
  );

  // Module DCF interactif intégré à la thèse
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
  const [savingDcf, setSavingDcf] = useState(false);

  function syncDraftFromCompany() {
    const cur = company.thesisData;
    setDecisionDraft(cur?.decision || 'À approfondir');
    setFamilyDraft(company.family);
    setSectorDraft(company.sector);
    setSizingDraft(Number(company.targetSizing) || 0);
    setSummaryDraft(cur?.summary || '');
    setWhatWeOwnDraft(cur?.whatWeOwn || '');
    setVariantDraft(cur?.variantPerception || '');
    setCatalystDraft(cur?.catalyst || '');
    setMoatDraft(company.moat || '');
    setUpsellDraft(company.upsell || '');
    setBearTypeDraft(company.bearType);
    setBearDraft(company.bearCase || '');
    setQuantiDraft(cur?.quantiScore ?? 6.5);
    setQualiDraft(cur?.qualiScore ?? 6.5);
    setKsDraft(cloneKillSwitches(company.killSwitches).slice(0, MAX_KILL_SWITCHES));
  }

  useEffect(() => {
    setIsEditing(false);
    setEditingKs(false);
    syncDraftFromCompany();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id]);

  useEffect(() => {
    if (!isEditing && !editingKs) {
      syncDraftFromCompany();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    company.thesisData,
    company.moat,
    company.bearCase,
    company.bearType,
    company.upsell,
    company.killSwitches,
    company.family,
    company.sector,
    company.targetSizing,
  ]);

  useEffect(() => {
    setSimMethod(company.valMethod || 'fcf');
    setSimGrowth(effectiveParamValue(getParamObj('growth', 10)));
    setSimMargin(effectiveParamValue(getParamObj('margin', 20)));
    setSimDiscount(effectiveParamValue(getParamObj('discount', 9.5)));
    setSimMultiple(effectiveParamValue(getParamObj('multiple', 18)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id, company.valMethod, company.valParams]);

  const simCompany = useMemo(() => ({ ...company, valMethod: simMethod }), [company, simMethod]);
  const simVal = useMemo(
    () => computeValuation(simCompany, simDiscount, simGrowth, simMultiple, simMargin),
    [simCompany, simDiscount, simGrowth, simMultiple, simMargin]
  );

  const savedVal = company.savedValuation || simVal;
  const pct = (v: number) =>
    company.currentPrice > 0 ? ((v - company.currentPrice) / company.currentPrice) * 100 : 0;

  const gaugeMin = Math.min(company.currentPrice, simVal.bearVal) * 0.85;
  const gaugeMax = Math.max(company.currentPrice, simVal.bullVal) * 1.15;
  const gaugeSpan = Math.max(1, gaugeMax - gaugeMin);
  const pctOnGauge = (v: number) => Math.max(2, Math.min(98, ((v - gaugeMin) / gaugeSpan) * 100));

  const globalScore = isEditing
    ? Number(((quantiDraft + qualiDraft) / 2).toFixed(1))
    : (td?.globalScore ?? 6.5);
  const quantiScore = td?.quantiScore ?? 6.5;
  const qualiScore = td?.qualiScore ?? 6.5;
  const decision: ThesisStructuredData['decision'] = td?.decision || 'À approfondir';
  const dMeta = decisionMeta(isEditing ? decisionDraft : decision);

  const ringRadius = 26;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - Math.min(10, Math.max(0, globalScore)) / 10);
  const ringColor =
    globalScore >= 8
      ? '#059669'
      : globalScore >= 6.5
        ? '#0284c7'
        : globalScore >= 5
          ? '#d97706'
          : '#e11d48';

  const summarySentences = useMemo(() => splitSummarySentences(td?.summary || ''), [td?.summary]);
  const summaryLead = summarySentences[0] || '';
  const summaryBullets = summarySentences.slice(1, 5);

  const ksList = company.killSwitches || [];
  const ksEditable = isEditing || editingKs;
  const hasTooManyKs = ksList.length > MAX_KILL_SWITCHES;

  function handleSaveAll() {
    const nextThesisData: ThesisStructuredData = {
      summary: summaryDraft.trim(),
      whatWeOwn: whatWeOwnDraft.trim(),
      variantPerception: variantDraft.trim(),
      catalyst: catalystDraft.trim(),
      decision: decisionDraft,
      quantiScore: Math.max(0, Math.min(10, Number(quantiDraft) || 0)),
      qualiScore: Math.max(0, Math.min(10, Number(qualiDraft) || 0)),
      globalScore: Number(((quantiDraft + qualiDraft) / 2).toFixed(1)),
      generatedAt: td?.generatedAt || todayIsoDate(),
    };

    onUpdateThesis({
      family: familyDraft,
      sector: sectorDraft.trim() || company.sector,
      targetSizing: Math.max(0, Math.min(100, Math.round(sizingDraft))),
      moat: moatDraft.trim(),
      upsell: upsellDraft.trim(),
      bearType: bearTypeDraft,
      bearCase: bearDraft.trim(),
      thesisData: nextThesisData,
    });

    const cleanedKs = ksDraft
      .map((k) => ({ ...k, name: k.name.trim(), threshold: k.threshold.trim(), value: k.value.trim() }))
      .filter((k) => k.name.length > 0 || k.threshold.length > 0)
      .slice(0, MAX_KILL_SWITCHES);
    onUpdateKillSwitches(cleanedKs);

    setIsEditing(false);
    setEditingKs(false);
    onNotify('Fiche thèse enregistrée.', 'success');
  }

  function handleCancelAll() {
    syncDraftFromCompany();
    setIsEditing(false);
    setEditingKs(false);
  }

  function handleSaveKillSwitchesOnly() {
    const cleanedKs = ksDraft
      .map((k) => ({ ...k, name: k.name.trim(), threshold: k.threshold.trim(), value: k.value.trim() }))
      .filter((k) => k.name.length > 0 || k.threshold.length > 0)
      .slice(0, MAX_KILL_SWITCHES);
    onUpdateKillSwitches(cleanedKs);
    setEditingKs(false);
    onNotify('Kill switches mis à jour.', 'success');
  }

  function handleTrimKillSwitchesToFive() {
    onUpdateKillSwitches(ksList.slice(0, MAX_KILL_SWITCHES));
    setKsDraft(cloneKillSwitches(ksList.slice(0, MAX_KILL_SWITCHES)));
    onNotify('Liste réduite aux 5 kill switches principaux.', 'success');
  }

  function addKillSwitchRow() {
    if (ksDraft.length >= MAX_KILL_SWITCHES) return;
    setKsDraft((prev) => [
      ...prev,
      {
        id: `ks-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: '',
        threshold: '',
        value: '',
        status: 'vert',
        log: [],
      },
    ]);
  }

  function updateKsRow(id: string, patch: Partial<KillSwitch>) {
    setKsDraft((prev) => prev.map((k) => (k.id === id ? { ...k, ...patch } : k)));
  }

  function removeKsRow(id: string) {
    setKsDraft((prev) => prev.filter((k) => k.id !== id));
  }

  async function handleSaveDcfFromThesis() {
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
          justification: p.justification || 'Ajusté dans la thèse',
          date: today,
        };
      });
      await onSaveValuation({
        valMethod: simMethod,
        valParams: nextParams,
        savedValuation: { date: today, ...simVal },
      });
      onNotify('Hypothèses DCF enregistrées et synchronisées avec Valorisation et Deep dive.', 'success');
    } finally {
      setSavingDcf(false);
    }
  }

  function handleResetDcfAuto() {
    setSimGrowth(getParamObj('growth', 10).auto);
    setSimMargin(getParamObj('margin', 20).auto);
    setSimDiscount(getParamObj('discount', 9.5).auto);
    setSimMultiple(getParamObj('multiple', 18).auto);
    onNotify('Hypothèses remises sur les valeurs automatiques.', 'info');
  }

  const dcfParamsConfig = [
    { id: 'growth', label: 'Croissance 5 ans', val: simGrowth, set: setSimGrowth, min: -10, max: 35, step: 0.5, unit: '%' },
    { id: 'margin', label: 'Marge cible', val: simMargin, set: setSimMargin, min: 0, max: 70, step: 0.5, unit: '%' },
    { id: 'discount', label: 'Actualisation (WACC)', val: simDiscount, set: setSimDiscount, min: 5.5, max: 16, step: 0.25, unit: '%' },
    { id: 'multiple', label: 'Multiple de sortie', val: simMultiple, set: setSimMultiple, min: 1, max: 45, step: 0.5, unit: 'x' },
  ];

  const pillarCards = [
    {
      num: '01',
      title: "Ce qu'on achète",
      icon: Compass,
      accent: 'text-slate-600',
      border: 'border-stone-200',
      bg: 'bg-white',
      value: td?.whatWeOwn || '',
      draft: whatWeOwnDraft,
      setDraft: setWhatWeOwnDraft,
      placeholder: "Décrivez le modèle économique et la qualité de l'actif…",
    },
    {
      num: '02',
      title: 'Écart face au marché',
      icon: Lightbulb,
      accent: 'text-sky-700',
      border: 'border-sky-200/80',
      bg: 'bg-sky-50/40',
      value: td?.variantPerception || '',
      draft: variantDraft,
      setDraft: setVariantDraft,
      placeholder: 'Quel levier le marché sous-estime ou mal-évalue aujourd’hui ?',
    },
    {
      num: '03',
      title: 'Catalyseur & horizon',
      icon: Target,
      accent: 'text-emerald-700',
      border: 'border-emerald-200/80',
      bg: 'bg-emerald-50/40',
      value: td?.catalyst || '',
      draft: catalystDraft,
      setDraft: setCatalystDraft,
      placeholder: 'Quel événement datable forcera le marché à réviser ses attentes ?',
    },
  ];

  return (
    <div className="animate-view space-y-5">
      {/* 1. EN-TÊTE + RUBAN DE VALORISATION */}
      <article className="editorial-sheet overflow-hidden">
        <header className="bg-[#0b192c] text-white px-6 sm:px-8 py-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] uppercase tracking-[0.14em] text-slate-300/90 font-semibold">
                <span className="text-sky-300">Fiche thèse</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tracking-normal text-white">{company.ticker}</span>
                {td?.generatedAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="normal-case tracking-normal font-normal text-slate-300">
                      {td.generatedAt}
                    </span>
                  </>
                )}
              </div>

              <h2 className="font-editorial text-3xl sm:text-[34px] font-medium tracking-tight text-white leading-tight">
                {company.name}
              </h2>

              {!isEditing && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5 text-[12.5px] text-slate-300">
                  <span className={`inline-flex items-center gap-1.5 font-semibold ${dMeta.text}`}>
                    <span className={`w-2 h-2 rounded-full ${dMeta.dot}`} />
                    {decision}
                  </span>
                  <span aria-hidden="true" className="text-white/25">
                    |
                  </span>
                  <span className="text-slate-100">{company.family}</span>
                  <span aria-hidden="true" className="text-white/25">
                    |
                  </span>
                  <span className="text-slate-200">{company.sector}</span>
                  <span aria-hidden="true" className="text-white/25">
                    |
                  </span>
                  <span>
                    Poids cible{' '}
                    <span className="font-mono tabular-nums font-semibold text-white">
                      {company.targetSizing} %
                    </span>
                  </span>
                </div>
              )}
            </div>

            <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={handleCancelAll}
                    className="inline-flex items-center gap-1.5 h-[36px] px-3.5 rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white text-xs font-medium transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAll}
                    className="inline-flex items-center gap-1.5 h-[36px] px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Enregistrer
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      syncDraftFromCompany();
                      setIsEditing(true);
                    }}
                    className="inline-flex items-center gap-1.5 h-[36px] px-3.5 rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Modifier
                  </button>

                  <div className="inline-flex items-center">
                    <button
                      type="button"
                      disabled={generating}
                      onClick={onGenerateThesis}
                      className="inline-flex items-center gap-1.5 h-[36px] px-4 rounded-l-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {generating ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Génération…
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          Générer la thèse
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCopyText(thesisPrompt, 'Prompt thèse copié.')}
                      aria-label="Copier le prompt thèse"
                      title="Copier le prompt thèse"
                      className="inline-flex items-center justify-center h-[36px] px-2.5 rounded-r-lg border border-l-0 border-white/20 bg-white/10 hover:bg-white/20 text-white transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    aria-label="Imprimer la note"
                    title="Imprimer en PDF"
                    className="inline-flex items-center justify-center h-[36px] w-[36px] rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-white transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {isEditing && (
            <div className="mt-6 pt-5 border-t border-white/12 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 text-xs">
              <div className="space-y-1.5">
                <span className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                  Décision
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {DECISIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDecisionDraft(d)}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold transition-colors ${
                        decisionDraft === d
                          ? 'bg-sky-400 text-slate-950 border-sky-400'
                          : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/12'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                  Famille d&apos;actif
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {ASSET_FAMILIES.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFamilyDraft(f)}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold transition-colors ${
                        familyDraft === f
                          ? 'bg-white text-navy border-white'
                          : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/12'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="thesis-sector-edit"
                  className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold block"
                >
                  Secteur
                </label>
                <input
                  id="thesis-sector-edit"
                  list="thesis-sectors-options"
                  value={sectorDraft}
                  onChange={(e) => setSectorDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-md border border-white/20 bg-white/10 text-white placeholder-slate-400 text-xs focus:outline-none focus:border-sky-300"
                />
                <datalist id="thesis-sectors-options">
                  {SECTORS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div className="space-y-1.5">
                <span className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold block">
                  Poids cible (%)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSizingDraft((v) => Math.max(0, v - 1))}
                    className="w-8 h-8 rounded-md border border-white/20 bg-white/10 hover:bg-white/20 font-mono text-sm font-bold"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={sizingDraft}
                    onChange={(e) =>
                      setSizingDraft(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                    }
                    className="w-20 text-center px-2 py-1.5 rounded-md border border-white/20 bg-white/10 font-mono text-sm font-bold text-white focus:outline-none focus:border-sky-300"
                  />
                  <button
                    type="button"
                    onClick={() => setSizingDraft((v) => Math.min(100, v + 1))}
                    className="w-8 h-8 rounded-md border border-white/20 bg-white/10 hover:bg-white/20 font-mono text-sm font-bold"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
          )}
        </header>

        {/* Ruban de valorisation chiffrée */}
        <div className="grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-200 bg-white">
          <div className="px-5 py-4">
            <div className="text-[10.5px] uppercase tracking-wider text-muted font-semibold">
              Cours actuel
            </div>
            <div className="text-lg font-mono tabular-nums font-bold text-navy mt-1">
              {formatMoney(company.currentPrice, company.currency)}
            </div>
          </div>

          <div className="px-5 py-4 bg-rose-50/45">
            <div className="text-[10.5px] uppercase tracking-wider text-rose-700 font-semibold">
              Prudent (Bear)
            </div>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-mono tabular-nums font-bold text-rose-950">
                {formatMoney(savedVal.bearVal, company.currency)}
              </span>
              <span className="text-[11px] font-mono text-rose-700">
                {formatPct(pct(savedVal.bearVal))}
              </span>
            </div>
            <div className="text-[11px] font-mono text-rose-800/80">
              {savedVal.bearCagr.toFixed(1).replace('.', ',')} %/an
            </div>
          </div>

          <div className="px-5 py-4 bg-sky-50/55">
            <div className="text-[10.5px] uppercase tracking-wider text-sky-800 font-semibold">
              Central (Base)
            </div>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-mono tabular-nums font-bold text-sky-950">
                {formatMoney(savedVal.baseVal, company.currency)}
              </span>
              <span className="text-[11px] font-mono text-sky-800 font-semibold">
                {formatPct(pct(savedVal.baseVal))}
              </span>
            </div>
            <div className="text-[11px] font-mono text-sky-800/80">
              {savedVal.baseCagr.toFixed(1).replace('.', ',')} %/an
            </div>
          </div>

          <div className="px-5 py-4 bg-emerald-50/45">
            <div className="text-[10.5px] uppercase tracking-wider text-emerald-700 font-semibold">
              Optimiste (Bull)
            </div>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-lg font-mono tabular-nums font-bold text-emerald-950">
                {formatMoney(savedVal.bullVal, company.currency)}
              </span>
              <span className="text-[11px] font-mono text-emerald-700">
                {formatPct(pct(savedVal.bullVal))}
              </span>
            </div>
            <div className="text-[11px] font-mono text-emerald-800/80">
              {savedVal.bullCagr.toFixed(1).replace('.', ',')} %/an
            </div>
          </div>

          <div className="col-span-2 md:col-span-1 px-5 py-4 flex items-center gap-3">
            <div className="relative w-12 h-12 shrink-0">
              <svg className="w-12 h-12 -rotate-90" viewBox="0 0 64 64">
                <circle cx="32" cy="32" r={ringRadius} fill="none" stroke="#e2e8f0" strokeWidth="5" />
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center font-mono text-xs font-bold text-navy tabular-nums">
                {globalScore.toFixed(1).replace('.', ',')}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] uppercase tracking-wider text-muted font-semibold">
                Conviction
              </div>
              <div className="text-xs text-slate-700 font-medium mt-0.5 leading-snug">
                {globalScore >= 8
                  ? 'Qualité rare'
                  : globalScore >= 6.5
                    ? 'Qualité solide'
                    : globalScore >= 5
                      ? 'Intermédiaire'
                      : 'Hors critères'}
              </div>
            </div>
          </div>
        </div>
      </article>

      {/* 2. CORPS MODULAIRE : COLONNE PRINCIPALE (8) + RAIL DISCIPLINE (4) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-5">
          {/* Module Synthèse — structuré et aéré, plus jamais un gros pavé */}
          <section className="bg-white border border-stone-200/90 rounded-2xl p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] uppercase tracking-[0.14em] font-bold text-slate-500">
                Synthèse
              </h3>
              <span className="text-[11px] text-stone-400">En un coup d&apos;œil</span>
            </div>

            {isEditing ? (
              <textarea
                rows={4}
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                placeholder="2 à 3 phrases courtes et limpides : la conviction centrale, pourquoi maintenant et le principal risque…"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-[14px] text-navy leading-relaxed focus:outline-none focus:border-accent resize-y"
              />
            ) : summaryLead ? (
              <div className="space-y-3">
                <p className="font-editorial text-[19px] sm:text-[21px] text-navy leading-[1.42]">
                  {summaryLead}
                </p>
                {summaryBullets.length > 0 && (
                  <ul className="space-y-2 pt-2 border-t border-stone-200/80">
                    {summaryBullets.map((sentence, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-[13.5px] text-slate-700 leading-relaxed"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-600 mt-2 shrink-0" />
                        <span>{sentence}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <p className="text-[13.5px] text-stone-500 italic">
                Aucune synthèse enregistrée. Cliquez sur « Générer la thèse » ou sur « Modifier ».
              </p>
            )}
          </section>

          {/* 3 modules de lecture rapide */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {pillarCards.map((card) => {
              const Icon = card.icon;
              return (
                <section
                  key={card.num}
                  className={`rounded-2xl border ${card.border} ${card.bg} p-5 space-y-2.5 shadow-xs`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${card.accent}`}>
                      <Icon className="w-3.5 h-3.5" />
                      {card.title}
                    </span>
                    <span className="font-mono text-[10.5px] text-stone-400">{card.num}</span>
                  </div>
                  {isEditing ? (
                    <textarea
                      rows={4}
                      value={card.draft}
                      onChange={(e) => card.setDraft(e.target.value)}
                      placeholder={card.placeholder}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[13px] text-slate-800 leading-relaxed focus:outline-none focus:border-accent resize-y"
                    />
                  ) : card.value ? (
                    <p className="text-[13px] text-slate-700 leading-[1.62] whitespace-pre-line">
                      {card.value}
                    </p>
                  ) : (
                    <p className="text-[12.5px] text-stone-400 italic">Non renseigné.</p>
                  )}
                </section>
              );
            })}
          </div>

          {/* 2 modules équilibrés : Moat & Upsell */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="bg-white border border-stone-200/90 rounded-2xl p-5 space-y-2.5 shadow-xs">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] font-bold text-navy">
                <Shield className="w-3.5 h-3.5 text-slate-600" />
                Avantage concurrentiel (Moat)
              </div>
              {isEditing ? (
                <textarea
                  rows={4}
                  maxLength={3000}
                  value={moatDraft}
                  onChange={(e) => setMoatDraft(e.target.value)}
                  placeholder="Pourquoi les clients restent et preuves chiffrées…"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] text-slate-800 leading-relaxed focus:outline-none focus:border-accent resize-y"
                />
              ) : company.moat ? (
                <p className="text-[13.5px] text-slate-700 leading-[1.65] whitespace-pre-line">
                  {company.moat}
                </p>
              ) : (
                <p className="text-[13px] text-stone-400 italic">Non renseigné.</p>
              )}
            </section>

            <section className="bg-white border border-stone-200/90 rounded-2xl p-5 space-y-2.5 shadow-xs">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] font-bold text-emerald-800">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                Optionnalité (Upsell non pricé)
              </div>
              {isEditing ? (
                <textarea
                  rows={4}
                  maxLength={1000}
                  value={upsellDraft}
                  onChange={(e) => setUpsellDraft(e.target.value)}
                  placeholder="Levier bonus exclu du scénario central…"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13px] text-slate-800 leading-relaxed focus:outline-none focus:border-accent resize-y"
                />
              ) : company.upsell ? (
                <p className="text-[13.5px] text-slate-700 leading-[1.65] whitespace-pre-line">
                  {company.upsell}
                </p>
              ) : (
                <p className="text-[13px] text-stone-400 italic">Non renseigné.</p>
              )}
            </section>
          </div>
        </div>

        {/* Rail latéral droit : Score, Bear case, Kill switches (5 max) */}
        <aside className="lg:col-span-4 space-y-4">
          {/* Scoring */}
          <section className="bg-white border border-stone-200/90 rounded-2xl p-5 space-y-3.5 shadow-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] uppercase tracking-[0.12em] font-bold text-muted">
                Détail du scoring
              </h3>
              <span className="font-mono text-xs font-bold text-navy">
                {globalScore.toFixed(1).replace('.', ',')} / 10
              </span>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-navy">Quantitatif</span>
                  <span className="font-mono tabular-nums font-bold text-navy">
                    {(isEditing ? quantiDraft : quantiScore).toFixed(1).replace('.', ',')} / 10
                  </span>
                </div>
                {isEditing ? (
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={quantiDraft}
                    onChange={(e) => setQuantiDraft(Number(e.target.value))}
                    className="w-full accent-sky-600 cursor-pointer"
                  />
                ) : (
                  <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-600 transition-all"
                      style={{ width: `${Math.min(100, quantiScore * 10)}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-navy">Qualitatif</span>
                  <span className="font-mono tabular-nums font-bold text-navy">
                    {(isEditing ? qualiDraft : qualiScore).toFixed(1).replace('.', ',')} / 10
                  </span>
                </div>
                {isEditing ? (
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={qualiDraft}
                    onChange={(e) => setQualiDraft(Number(e.target.value))}
                    className="w-full accent-emerald-600 cursor-pointer"
                  />
                ) : (
                  <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all"
                      style={{ width: `${Math.min(100, qualiScore * 10)}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Bear case */}
          <section
            className={`rounded-2xl p-5 space-y-2 border shadow-xs ${
              (isEditing ? bearTypeDraft : company.bearType) === 'structurel'
                ? 'bg-rose-50/85 border-rose-200/80'
                : 'bg-amber-50/85 border-amber-200/80'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                className={`text-[11px] uppercase tracking-[0.12em] font-bold ${
                  (isEditing ? bearTypeDraft : company.bearType) === 'structurel'
                    ? 'text-rose-800'
                    : 'text-amber-900'
                }`}
              >
                Bear case
              </h3>
              {isEditing ? (
                <div className="inline-flex rounded-md border border-slate-300/80 bg-white overflow-hidden text-[11px]">
                  {(['cyclique', 'structurel'] as BearType[]).map((bt) => (
                    <button
                      key={bt}
                      type="button"
                      onClick={() => setBearTypeDraft(bt)}
                      className={`px-2 py-0.5 font-semibold capitalize transition-colors ${
                        bearTypeDraft === bt
                          ? bt === 'structurel'
                            ? 'bg-rose-600 text-white'
                            : 'bg-amber-500 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {bt}
                    </button>
                  ))}
                </div>
              ) : (
                <span
                  className={`text-[11.5px] font-semibold capitalize ${
                    company.bearType === 'structurel' ? 'text-rose-700' : 'text-amber-800'
                  }`}
                >
                  {company.bearType}
                </span>
              )}
            </div>

            {isEditing ? (
              <textarea
                rows={4}
                maxLength={3000}
                value={bearDraft}
                onChange={(e) => setBearDraft(e.target.value)}
                placeholder="Scénario adverse et pérennité du cash…"
                className="w-full rounded-md border border-slate-300/80 bg-white px-2.5 py-2 text-[12.5px] text-slate-800 leading-relaxed focus:outline-none focus:border-accent resize-y"
              />
            ) : company.bearCase ? (
              <p className="text-[12.5px] text-slate-800 leading-relaxed whitespace-pre-line">
                {company.bearCase}
              </p>
            ) : (
              <p className="text-[12.5px] text-stone-500 italic">Non renseigné.</p>
            )}
          </section>

          {/* Kill switches — strictement 5 max */}
          <section className="bg-white border border-stone-200/90 rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] uppercase tracking-[0.12em] font-bold text-muted">
                Kill switches ({ksEditable ? ksDraft.length : Math.min(ksList.length, MAX_KILL_SWITCHES)}/{MAX_KILL_SWITCHES})
              </h3>
              {!isEditing && (
                <div className="no-print flex items-center gap-1.5">
                  {editingKs ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setKsDraft(cloneKillSwitches(company.killSwitches).slice(0, MAX_KILL_SWITCHES));
                          setEditingKs(false);
                        }}
                        className="px-2 py-1 rounded text-[11px] font-medium text-stone-600 hover:bg-stone-200/70"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveKillSwitchesOnly}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-navy text-white text-[11px] font-semibold hover:bg-slate-800"
                      >
                        <Check className="w-3 h-3" />
                        OK
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setKsDraft(cloneKillSwitches(company.killSwitches).slice(0, MAX_KILL_SWITCHES));
                        setEditingKs(true);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:text-navy transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      Modifier
                    </button>
                  )}
                </div>
              )}
            </div>

            {!ksEditable && hasTooManyKs && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-[11.5px]">
                <span className="inline-flex items-center gap-1.5 text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  {ksList.length} enregistrés (max {MAX_KILL_SWITCHES})
                </span>
                <button
                  type="button"
                  onClick={handleTrimKillSwitchesToFive}
                  className="font-semibold text-amber-950 underline hover:no-underline whitespace-nowrap shrink-0"
                >
                  Réduire à 5
                </button>
              </div>
            )}

            {ksEditable ? (
              <div className="space-y-2.5">
                {ksDraft.length === 0 && (
                  <p className="text-xs text-muted italic">
                    Aucun kill switch. Ajoutez un critère ci-dessous (5 max).
                  </p>
                )}
                {ksDraft.map((k) => (
                  <div
                    key={k.id}
                    className="rounded-lg bg-stone-50 border border-stone-200 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={k.name}
                        onChange={(e) => updateKsRow(k.id, { name: e.target.value })}
                        placeholder="Critère (ex. Marge opérationnelle)"
                        className="flex-1 min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-navy font-medium focus:outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        onClick={() => removeKsRow(k.id)}
                        aria-label="Supprimer le kill switch"
                        className="p-1 text-stone-400 hover:text-rose-600 transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <input
                      type="text"
                      value={k.threshold}
                      onChange={(e) => updateKsRow(k.id, { threshold: e.target.value })}
                      placeholder="Seuil (ex. < 15 % sur 2 trimestres)"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-700 focus:outline-none focus:border-accent"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted">Couleur</span>
                      <div className="inline-flex items-center gap-1">
                        {(['vert', 'orange', 'rouge'] as KillSwitchStatus[]).map((st) => {
                          const meta = KS_STATUS_META[st];
                          const active = k.status === st;
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={() => updateKsRow(k.id, { status: st })}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold transition-colors ${
                                active
                                  ? meta.activeBtn
                                  : 'bg-white border-stone-200 text-stone-600 hover:border-stone-400'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  active ? 'bg-white' : meta.dot
                                }`}
                              />
                              {meta.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}

                {ksDraft.length < MAX_KILL_SWITCHES && (
                  <button
                    type="button"
                    onClick={addKillSwitchRow}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-dashed border-stone-300 hover:border-navy text-xs font-semibold text-navy bg-white hover:bg-stone-50 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter un kill switch ({ksDraft.length}/{MAX_KILL_SWITCHES})
                  </button>
                )}
              </div>
            ) : ksList.length === 0 ? (
              <p className="text-xs text-muted leading-relaxed">
                Aucun seuil défini. Générez la thèse ou cliquez sur « Modifier » (5 max).
              </p>
            ) : (
              <ul className="divide-y divide-stone-200/80 border-t border-stone-200/80">
                {ksList.slice(0, MAX_KILL_SWITCHES).map((k) => {
                  const meta = KS_STATUS_META[k.status] || KS_STATUS_META.vert;
                  return (
                    <li key={k.id} className="py-2.5 flex items-start gap-2.5 text-xs">
                      <span className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${meta.dot}`} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold text-navy leading-snug">{k.name}</span>
                          <span className={`text-[11px] font-semibold shrink-0 ${meta.text}`}>
                            {meta.label}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-muted mt-0.5">
                          Seuil : {k.threshold || '—'}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <button
            type="button"
            onClick={onGoToDeepDive}
            className="no-print w-full inline-flex items-center justify-between px-4 py-3 rounded-xl bg-navy hover:bg-slate-800 text-white text-xs font-semibold transition-colors shadow-xs"
          >
            Ouvrir l&apos;analyse complète (Deep dive)
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </aside>
      </div>

      {/* 3. MODULE DCF & HYPOTHÈSES DE VALORISATION INTÉGRÉ */}
      <section className="bg-white border border-stone-200/90 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 bg-[#f5f3ee] border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-navy shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-navy">
                Hypothèses de valorisation &amp; prix cibles (DCF)
              </h3>
              <p className="text-[11.5px] text-stone-500">
                Ajustez en direct et enregistrez : synchronisé avec Valorisation et Deep dive.
              </p>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={simMethod}
              aria-label="Méthode de valorisation"
              onChange={(e) => setSimMethod(e.target.value as ValMethodKey)}
              className="px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-medium text-navy focus:outline-none focus:border-accent"
            >
              {METHOD_KEYS.map((mk) => (
                <option key={mk} value={mk}>
                  {VAL_METHODS[mk].label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleResetDcfAuto}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-xs font-medium text-stone-700"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Auto
            </button>
            <button
              type="button"
              disabled={savingDcf}
              onClick={handleSaveDcfFromThesis}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-60"
            >
              {savingDcf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Enregistrer
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* 4 curseurs compacts en grille */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {dcfParamsConfig.map((p) => (
              <div key={p.id} className="space-y-2 rounded-xl bg-stone-50/80 border border-stone-200/75 p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-navy">{p.label}</span>
                  <div className="inline-flex items-center gap-0.5">
                    <input
                      type="number"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={p.val}
                      onChange={(e) => p.set(Number(e.target.value) || 0)}
                      className="w-14 text-right font-mono tabular-nums font-bold text-navy bg-white border border-stone-300 rounded px-1.5 py-0.5 text-xs focus:outline-none focus:border-accent"
                    />
                    <span className="font-mono text-[11px] text-stone-500 w-3.5">{p.unit}</span>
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
              </div>
            ))}
          </div>

          {/* Jauge visuelle + 3 prix cibles en direct */}
          <div className="space-y-3">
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-rose-50/70 border border-rose-200/70 px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-semibold text-rose-800">Prix cible Prudent</div>
                  <div className="font-mono text-base font-bold text-rose-950 tabular-nums">
                    {formatMoney(simVal.bearVal, company.currency)}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-semibold text-rose-700">{formatPct(pct(simVal.bearVal))}</div>
                  <div className="text-[11px] text-rose-800/80">
                    {simVal.bearCagr.toFixed(1).replace('.', ',')} %/an
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-sky-50/80 border border-sky-200/80 px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-semibold text-sky-900">Prix cible Central</div>
                  <div className="font-mono text-base font-bold text-sky-950 tabular-nums">
                    {formatMoney(simVal.baseVal, company.currency)}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-semibold text-sky-800">{formatPct(pct(simVal.baseVal))}</div>
                  <div className="text-[11px] text-sky-900/80">
                    {simVal.baseCagr.toFixed(1).replace('.', ',')} %/an
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-semibold text-emerald-800">Prix cible Optimiste</div>
                  <div className="font-mono text-base font-bold text-emerald-950 tabular-nums">
                    {formatMoney(simVal.bullVal, company.currency)}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-semibold text-emerald-700">{formatPct(pct(simVal.bullVal))}</div>
                  <div className="text-[11px] text-emerald-800/80">
                    {simVal.bullCagr.toFixed(1).replace('.', ',')} %/an
                  </div>
                </div>
              </div>
            </div>

            <div className="no-print flex justify-end pt-1">
              <button
                type="button"
                onClick={onGoToValo}
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-navy transition-colors"
              >
                Ouvrir la matrice complète dans Valorisation
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Pied discret : note markdown brute */}
      <div className="no-print flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className="self-start inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-navy transition-colors px-1"
        >
          {showRaw ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {showRaw ? 'Masquer la note markdown brute' : 'Éditer la note markdown brute'}
        </button>
        {showRaw && (
          <textarea
            rows={8}
            value={company.thesisMd || ''}
            onChange={(e) => onUpdateThesis({ thesisMd: e.target.value })}
            className="w-full p-4 rounded-xl border border-line bg-white font-mono text-xs text-slate-700 leading-relaxed focus:outline-none focus:border-accent"
          />
        )}
      </div>
    </div>
  );
}
