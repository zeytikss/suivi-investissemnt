import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Check, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { VAL_METHODS, formatMoney, formatPct, formatShortDateTime, todayIsoDate } from '../lib/constants';
import {
  computeGrowthSteps,
  computeMultipleSteps,
  computeValuation,
  effectiveParamValue,
} from '../lib/valuation';
import type { CompanyRecord, ValMethodKey, ValParam } from '../types/app';

interface ValoViewProps {
  company: CompanyRecord;
  onUpdateValuation: (
    patch: Partial<
      Pick<
        CompanyRecord,
        'currentPrice' | 'changePercent' | 'lastPriceUpdate' | 'valMethod' | 'valParams' | 'savedValuation'
      >
    >
  ) => void;
  onRefreshSinglePrice: (company: CompanyRecord) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const METHOD_KEYS: ValMethodKey[] = [
  'fcf',
  'owner_earnings',
  'per',
  'ptbv',
  'arr',
  'nav_sotp',
  'ebitda',
];

export function ValoView({
  company,
  onUpdateValuation,
  onRefreshSinglePrice,
  onNotify,
}: ValoViewProps) {
  const [refreshing, setRefreshing] = useState(false);

  const methodKey = company.valMethod || 'fcf';
  const methodMeta = VAL_METHODS[methodKey] || VAL_METHODS.fcf;
  const warning = methodMeta.warning[company.family];

  const valuation = useMemo(() => computeValuation(company), [company]);

  const growthCenter = effectiveParamValue(
    company.valParams.find((p) => p.id === 'growth') || {
      id: 'growth',
      label: '',
      auto: 10,
      override: null,
      justification: '',
      date: '',
    }
  );
  const multipleCenter = effectiveParamValue(
    company.valParams.find((p) => p.id === 'multiple') || {
      id: 'multiple',
      label: '',
      auto: 18,
      override: null,
      justification: '',
      date: '',
    }
  );

  // Matrice : Multiple en ordonnées (lignes) et Croissance en abscisses (colonnes)
  const growths = useMemo(() => computeGrowthSteps(growthCenter), [growthCenter]);
  const multiples = useMemo(() => computeMultipleSteps(multipleCenter), [multipleCenter]);

  async function handleRefreshPrice() {
    setRefreshing(true);
    try {
      await onRefreshSinglePrice(company);
    } finally {
      setRefreshing(false);
    }
  }

  function updateParam(id: string, patch: Partial<ValParam>) {
    const nextParams = company.valParams.map((p) => (p.id === id ? { ...p, ...patch } : p));
    onUpdateValuation({ valParams: nextParams });
  }

  function handleResetAllAuto() {
    const nextParams = company.valParams.map((p) => ({
      ...p,
      override: null,
      justification: '',
      date: '',
    }));
    onUpdateValuation({ valParams: nextParams });
    onNotify('Hypothèses réinitialisées aux valeurs par défaut.', 'info');
  }

  function handleSaveToThesis() {
    onUpdateValuation({
      savedValuation: {
        date: todayIsoDate(),
        ...valuation,
      },
    });
    onNotify('Hypothèses enregistrées dans la thèse d’investissement.', 'success');
  }

  const minP = Math.min(company.currentPrice, valuation.bearVal) * 0.85;
  const maxP = Math.max(company.currentPrice, valuation.bullVal) * 1.1;
  const posPct = (val: number) =>
    Math.max(2, Math.min(98, ((val - minP) / Math.max(0.01, maxP - minP)) * 100));

  const scenarios = [
    {
      label: 'Scénario bear',
      val: valuation.bearVal,
      cagr: valuation.bearCagr,
      cardClass: 'bg-rose-50/85 border-rose-200',
      labelClass: 'text-rose-700',
      valueClass: 'text-rose-950',
      dividerClass: 'border-rose-200/70',
      barColor: '#be123c',
    },
    {
      label: 'Scénario base',
      val: valuation.baseVal,
      cagr: valuation.baseCagr,
      cardClass: 'bg-sky-50/85 border-sky-200',
      labelClass: 'text-sky-800',
      valueClass: 'text-sky-950',
      dividerClass: 'border-sky-200/70',
      barColor: '#0369a1',
    },
    {
      label: 'Scénario bull',
      val: valuation.bullVal,
      cagr: valuation.bullCagr,
      cardClass: 'bg-emerald-50/85 border-emerald-200',
      labelClass: 'text-emerald-700',
      valueClass: 'text-emerald-950',
      dividerClass: 'border-emerald-200/70',
      barColor: '#047857',
    },
  ];

  const barChartData = [
    { name: 'Bear', prix: valuation.bearVal, fill: '#be123c' },
    { name: 'Cours', prix: company.currentPrice, fill: '#0b192c' },
    { name: 'Base', prix: valuation.baseVal, fill: '#0369a1' },
    { name: 'Bull', prix: valuation.bullVal, fill: '#047857' },
  ];

  const weightedVal = valuation.bearVal * 0.25 + valuation.baseVal * 0.5 + valuation.bullVal * 0.25;
  const weightedUpside = ((weightedVal - company.currentPrice) / Math.max(0.01, company.currentPrice)) * 100;

  return (
    <div className="animate-view space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy tracking-tight">Valorisation</h1>
          <p className="text-sm text-muted mt-1">
            {company.name} (<span className="font-mono">{company.ticker}</span>) · famille{' '}
            {company.family.toLowerCase()} · valeur pondérée (25/50/25) :{' '}
            <span className="font-mono font-semibold text-navy">
              {formatMoney(weightedVal, company.currency)}
            </span>{' '}
            <span className={`font-mono font-semibold ${weightedUpside >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              ({formatPct(weightedUpside)})
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetAllAuto}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Réinitialiser
          </button>
          <button
            type="button"
            onClick={handleSaveToThesis}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-ok hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            Enregistrer dans la thèse
          </button>
        </div>
      </div>

      {/* 4 cartes KPI avec encarts Bear / Base / Bull colorés */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-navy text-white rounded-xl p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">Prix actuel</span>
              <button
                type="button"
                disabled={refreshing}
                onClick={handleRefreshPrice}
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-white disabled:opacity-50"
              >
                {refreshing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                Actualiser
              </button>
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <input
                type="number"
                step="0.01"
                min="0.01"
                defaultValue={company.currentPrice}
                key={`vp-${company.id}-${company.currentPrice}`}
                onBlur={(e) => {
                  const v = Number(e.target.value);
                  if (v > 0 && v !== company.currentPrice) {
                    onUpdateValuation({
                      currentPrice: v,
                      lastPriceUpdate: new Date().toISOString(),
                    });
                  }
                }}
                className="w-32 px-2.5 py-1.5 text-lg font-mono tabular-nums font-bold text-white bg-white/10 border border-white/20 rounded-lg focus:outline-none focus:border-sky-300"
              />
              <span className="text-xs font-mono font-semibold text-slate-300">
                {company.currency}
              </span>
            </div>
          </div>
          <div className="text-[11px] text-slate-400 mt-3">
            {company.lastPriceUpdate
              ? `Mis à jour : ${formatShortDateTime(company.lastPriceUpdate)}`
              : 'Saisie manuelle ou cours en direct'}
          </div>
        </div>

        {scenarios.map((sc) => {
          const diff = sc.val - company.currentPrice;
          const pct = (diff / Math.max(0.01, company.currentPrice)) * 100;
          return (
            <div
              key={sc.label}
              className={`border rounded-xl p-5 flex flex-col justify-between transition-colors ${sc.cardClass}`}
            >
              <div>
                <div className={`text-xs font-bold ${sc.labelClass}`}>{sc.label}</div>
                <div className={`text-2xl font-mono tabular-nums font-bold mt-1.5 ${sc.valueClass}`}>
                  {formatMoney(sc.val, company.currency)}
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 mt-0.5">
                  {sc.cagr.toFixed(1).replace('.', ',')} %/an (5 ans)
                </div>
              </div>
              <div
                className={`mt-3 pt-2.5 border-t text-xs font-mono tabular-nums font-bold ${sc.dividerClass} ${
                  diff >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatPct(pct)} ({diff >= 0 ? '+' : ''}
                {formatMoney(diff, company.currency)})
              </div>
            </div>
          );
        })}
      </div>

      {/* Sélecteur des 7 indicateurs */}
      <div className="card-surface p-5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <label htmlFor="valo-method" className="block text-sm font-semibold text-navy">
              Indicateur de valorisation
            </label>
            <p className="text-xs text-muted mt-0.5">
              Sélectionnez l'indicateur adapté à la famille {company.family.toLowerCase()}.
            </p>
          </div>
          <select
            id="valo-method"
            value={methodKey}
            onChange={(e) => onUpdateValuation({ valMethod: e.target.value as ValMethodKey })}
            className="w-full md:w-80 px-3.5 py-2.5 text-sm font-semibold text-navy bg-slate-50 border border-line rounded-lg focus:outline-none focus:border-accent"
          >
            {METHOD_KEYS.map((key) => (
              <option key={key} value={key}>
                {VAL_METHODS[key].label}
              </option>
            ))}
          </select>
        </div>

        {warning && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
            <span>{warning}</span>
          </div>
        )}
      </div>

      {/* Tableau des hypothèses (colonne unique pré-remplie et modifiable) */}
      <div className="card-surface overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-navy">
              Hypothèses de valorisation
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Valeurs pré-remplies automatiquement (modifiable directement).
            </p>
          </div>
          <span
            className={`text-xs font-semibold ${
              valuation.bearCagr >= 6 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {valuation.bearCagr >= 6
              ? `Marge de sécurité validée : bear ${valuation.bearCagr.toFixed(1).replace('.', ',')} %/an`
              : `Vigilance : bear ${valuation.bearCagr.toFixed(1).replace('.', ',')} %/an (< 6 %)`}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="bg-slate-50/80 border-b border-line text-xs font-semibold text-muted">
                <th className="px-4 py-3">Paramètre</th>
                <th className="px-3 py-3 text-right">Hypothèse</th>
                <th className="px-3 py-3">Justification datée</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {company.valParams.map((p) => {
                const isManual = p.override !== null && !Number.isNaN(Number(p.override));
                const activeValue = effectiveParamValue(p);
                return (
                  <tr key={p.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-medium text-navy">{p.label}</td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <input
                        type="number"
                        step="0.1"
                        defaultValue={String(activeValue)}
                        key={`hyp-${company.id}-${p.id}-${activeValue}`}
                        aria-label={p.label}
                        title={isManual ? `Valeur par défaut : ${p.auto}` : 'Valeur automatique modifiable'}
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          if (raw === '') {
                            if (p.override !== null) {
                              updateParam(p.id, { override: null, date: '' });
                            }
                            return;
                          }
                          const parsed = Number(raw);
                          if (Number.isNaN(parsed)) return;
                          const nextOverride = Math.abs(parsed - p.auto) < 0.0001 ? null : parsed;
                          if (nextOverride !== p.override) {
                            updateParam(p.id, {
                              override: nextOverride,
                              date: nextOverride !== null ? todayIsoDate() : '',
                            });
                          }
                        }}
                        className={`w-28 px-2.5 py-1.5 text-right font-mono tabular-nums text-xs font-semibold rounded-md border focus:bg-white focus:border-accent focus:outline-none ${
                          isManual
                            ? 'border-sky-300 bg-sky-50/60 text-sky-950'
                            : 'border-line bg-slate-50 text-navy'
                        }`}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <input
                        type="text"
                        defaultValue={p.justification}
                        key={`just-${company.id}-${p.id}-${p.justification}`}
                        placeholder="justification datée…"
                        onBlur={(e) => {
                          if (e.target.value !== p.justification) {
                            updateParam(p.id, {
                              justification: e.target.value,
                              date: todayIsoDate(),
                            });
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line bg-white focus:border-accent focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={!isManual && !p.justification}
                        onClick={() => updateParam(p.id, { override: null, justification: '', date: '' })}
                        className="text-xs font-medium text-muted hover:text-navy disabled:opacity-40 disabled:cursor-default"
                      >
                        Réinit.
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Jauge colorée + graphique comparatif + matrice de sensibilité Multiple (Y) × Croissance (X) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 card-surface p-5 flex flex-col justify-between space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-navy">Jauge horizontale de prix</h2>
            <p className="text-xs text-muted mt-0.5">
              Position du cours actuel face aux scénarios bear, base et bull.
            </p>
          </div>

          <div className="space-y-4">
            <div className="relative h-4 rounded-full bg-gradient-to-r from-rose-300 via-sky-200 to-emerald-300 border border-slate-300/80">
              <div
                style={{ left: `${posPct(valuation.bearVal)}%` }}
                className="absolute -top-1 -translate-x-1/2 w-1.5 h-6 bg-rose-700 rounded"
                title={`Bear : ${formatMoney(valuation.bearVal, company.currency)}`}
              />
              <div
                style={{ left: `${posPct(valuation.baseVal)}%` }}
                className="absolute -top-1 -translate-x-1/2 w-1.5 h-6 bg-sky-700 rounded"
                title={`Base : ${formatMoney(valuation.baseVal, company.currency)}`}
              />
              <div
                style={{ left: `${posPct(valuation.bullVal)}%` }}
                className="absolute -top-1 -translate-x-1/2 w-1.5 h-6 bg-emerald-700 rounded"
                title={`Bull : ${formatMoney(valuation.bullVal, company.currency)}`}
              />
              <div
                style={{ left: `${posPct(company.currentPrice)}%` }}
                className="absolute -top-2 -translate-x-1/2 w-4 h-8 bg-navy border-2 border-white rounded-full shadow-md"
                title={`Cours actuel : ${formatMoney(company.currentPrice, company.currency)}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs text-muted">
              <div className="flex items-center justify-between">
                <span className="text-rose-700 font-semibold">Bear</span>
                <span className="font-mono tabular-nums text-rose-900 font-semibold">
                  {formatMoney(valuation.bearVal, company.currency)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sky-800 font-semibold">Base</span>
                <span className="font-mono tabular-nums text-sky-900 font-semibold">
                  {formatMoney(valuation.baseVal, company.currency)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-emerald-700 font-semibold">Bull</span>
                <span className="font-mono tabular-nums text-emerald-900 font-semibold">
                  {formatMoney(valuation.bullVal, company.currency)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-navy font-semibold">Cours</span>
                <span className="font-mono tabular-nums text-navy font-bold">
                  {formatMoney(company.currentPrice, company.currency)}
                </span>
              </div>
            </div>
          </div>

          <div className="h-44 w-full pt-2 border-t border-slate-100">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155', fontWeight: 600 }} />
                <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                <Tooltip
                  formatter={(v: unknown) => formatMoney(Number(v), company.currency)}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
                <ReferenceLine y={company.currentPrice} stroke="#0b192c" strokeDasharray="4 4" />
                <Bar dataKey="prix" radius={[6, 6, 0, 0]} maxBarSize={44}>
                  {barChartData.map((d) => (
                    <Cell key={d.name} fill={d.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-7 card-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-navy">
                Matrice de sensibilité 2D (scénario base)
              </h2>
              <p className="text-xs text-muted mt-0.5">
                Multiple de sortie en ordonnées (lignes) · croissance annuelle en abscisses (colonnes)
              </p>
            </div>
            <span className="text-xs text-navy font-mono font-semibold">
              Multiple (x) × Croissance (%)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-center border-collapse min-w-[520px] text-xs font-mono tabular-nums">
              <thead>
                <tr>
                  <th className="p-2.5 bg-navy text-white border border-navy font-semibold">
                    Mult. \ g
                  </th>
                  {growths.map((g) => {
                    const isBaseCol = Math.abs(g - growthCenter) < 0.05;
                    return (
                      <th
                        key={g}
                        className={`p-2.5 border border-line font-semibold ${
                          isBaseCol ? 'bg-sky-100 text-sky-950' : 'bg-slate-100 text-navy'
                        }`}
                      >
                        {g > 0 ? '+' : ''}
                        {g.toFixed(1).replace('.', ',')} %
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {multiples.map((mult) => {
                  const isBaseRow = Math.abs(mult - multipleCenter) < 0.05;
                  return (
                    <tr key={mult}>
                      <td
                        className={`p-2.5 border border-line font-semibold whitespace-nowrap ${
                          isBaseRow ? 'bg-sky-100 text-sky-950' : 'bg-slate-50 text-navy'
                        }`}
                      >
                        {mult.toFixed(1).replace('.', ',')}x
                      </td>
                      {growths.map((g) => {
                        const val = computeValuation(company, undefined, g, mult).baseVal;
                        const upside = ((val - company.currentPrice) / Math.max(0.01, company.currentPrice)) * 100;
                        const isCenter = isBaseRow && Math.abs(g - growthCenter) < 0.05;
                        const cellTone =
                          upside >= 15
                            ? 'bg-emerald-100/80 text-emerald-950 font-semibold'
                            : upside >= -10
                              ? 'bg-amber-100/85 text-amber-950 font-medium'
                              : 'bg-rose-100/85 text-rose-950 font-medium';
                        return (
                          <td
                            key={`${mult}-${g}`}
                            className={`p-2 border border-line ${cellTone} ${
                              isCenter ? 'ring-2 ring-inset ring-navy font-bold' : ''
                            }`}
                          >
                            <div>{formatMoney(val, company.currency)}</div>
                            <div className="text-[10px] opacity-80">
                              {upside >= 0 ? '+' : ''}
                              {upside.toFixed(0)} %
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="text-xs text-muted flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
            <span className="text-emerald-700 font-semibold">vert : marge ≥ +15 %</span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-700 font-semibold">orange : zone neutre (-10 % à +15 %)</span>
            <span aria-hidden="true">·</span>
            <span className="text-rose-700 font-semibold">rouge : surévalué (&lt; -10 %)</span>
            <span aria-hidden="true">·</span>
            <span className="text-navy font-semibold">encadré : hypothèse base</span>
          </div>
        </div>
      </div>
    </div>
  );
}
