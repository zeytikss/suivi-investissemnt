import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowRight,
  Copy,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { AiSourcesBar } from './AiSourcesBar';
import { runAiSuivi, type AiSourceLink } from '../lib/aiApi';
import { KPI_TEMPLATES_BY_FAMILY, formatMoney, formatPct, todayIsoDate } from '../lib/constants';
import { buildSuiviPrompt } from '../lib/prompts';
import type {
  CompanyRecord,
  GuidanceTrend,
  KillSwitch,
  KillSwitchStatus,
  QuarterlySnapshot,
  ThesisImpact,
} from '../types/app';

interface SuiviViewProps {
  company: CompanyRecord;
  snapshots: QuarterlySnapshot[];
  loadingSnapshots: boolean;
  onUpdateKillSwitches: (list: KillSwitch[]) => Promise<void>;
  onArchiveSnapshot: (snapshot: Omit<QuarterlySnapshot, 'id' | 'ownerId' | 'companyId' | 'createdAt'>) => Promise<void>;
  onDeleteSnapshot: (snapshotId: string) => Promise<void>;
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface PendingGovernance {
  type: 'status' | 'threshold';
  ksId: string;
  nextStatus?: KillSwitchStatus;
}

export function SuiviView({
  company,
  snapshots,
  loadingSnapshots,
  onUpdateKillSwitches,
  onArchiveSnapshot,
  onDeleteSnapshot,
  onCopyText,
  onNotify,
}: SuiviViewProps) {
  const kpiNames = KPI_TEMPLATES_BY_FAMILY[company.family] || KPI_TEMPLATES_BY_FAMILY.Bénéfices;

  const [quarter, setQuarter] = useState('T4 2026');
  const [guidance, setGuidance] = useState<GuidanceTrend>('maintenue');
  const [impact, setImpact] = useState<ThesisImpact>('intacte');
  const [targetPrice, setTargetPrice] = useState<string>(
    company.savedValuation?.baseVal
      ? String(Number(company.savedValuation.baseVal.toFixed(2)))
      : ''
  );
  const [comment, setComment] = useState('');
  const [kpiValues, setKpiValues] = useState<Record<string, string>>({});
  const [archiving, setArchiving] = useState(false);
  const [runningAiSuivi, setRunningAiSuivi] = useState(false);
  const [aiSources, setAiSources] = useState<AiSourceLink[]>([]);

  // Ajout d'un nouveau kill switch
  const [newKsName, setNewKsName] = useState('');
  const [newKsThreshold, setNewKsThreshold] = useState('');
  const [newKsValue, setNewKsValue] = useState('');
  const [addingKs, setAddingKs] = useState(false);

  // Modale gouvernance anti-biais
  const [pendingGov, setPendingGov] = useState<PendingGovernance | null>(null);
  const [govNewThreshold, setGovNewThreshold] = useState('');
  const [govReason, setGovReason] = useState('');
  const [govError, setGovError] = useState('');

  // Panneau latéral détail snapshot & recherche
  const [drawerSnapshot, setDrawerSnapshot] = useState<QuarterlySnapshot | null>(null);
  const [historyQuery, setHistoryQuery] = useState('');

  const filteredSnapshots = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return snapshots;
    return snapshots.filter(
      (s) =>
        s.quarter.toLowerCase().includes(q) ||
        s.date.toLowerCase().includes(q) ||
        s.comment.toLowerCase().includes(q) ||
        s.impact.toLowerCase().includes(q) ||
        s.guidance.toLowerCase().includes(q)
    );
  }, [snapshots, historyQuery]);

  useEffect(() => {
    setKpiValues({});
    setComment('');
    setTargetPrice(
      company.savedValuation?.baseVal
        ? String(Number(company.savedValuation.baseVal.toFixed(2)))
        : ''
    );
    setDrawerSnapshot(null);
    setAiSources([]);
  }, [company.id, company.savedValuation?.baseVal]);

  const parsedTargetPrice = useMemo(() => {
    const raw = targetPrice.replace(',', '.').trim();
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 && n < 10_000_000 ? Number(n.toFixed(2)) : undefined;
  }, [targetPrice]);

  const targetPriceUpside = useMemo(() => {
    if (parsedTargetPrice === undefined || company.currentPrice <= 0) return null;
    return ((parsedTargetPrice - company.currentPrice) / company.currentPrice) * 100;
  }, [parsedTargetPrice, company.currentPrice]);

  const ksList = company.killSwitches || [];
  const vertCount = ksList.filter((k) => k.status === 'vert').length;
  const orangeCount = ksList.filter((k) => k.status === 'orange').length;
  const rougeCount = ksList.filter((k) => k.status === 'rouge').length;

  async function handleAddKillSwitch(e: React.FormEvent) {
    e.preventDefault();
    if (!newKsName.trim() || !newKsThreshold.trim()) {
      onNotify('Indiquez un nom et un seuil pour ce kill switch.', 'error');
      return;
    }
    const next: KillSwitch[] = [
      ...ksList,
      {
        id: `ks-${Date.now()}`,
        name: newKsName.trim(),
        threshold: newKsThreshold.trim(),
        value: newKsValue.trim(),
        status: 'vert',
        log: [],
      },
    ];
    await onUpdateKillSwitches(next);
    setNewKsName('');
    setNewKsThreshold('');
    setNewKsValue('');
    setAddingKs(false);
    onNotify('Kill switch ajouté.', 'success');
  }

  async function handleUpdateKsValue(id: string, value: string) {
    const next = ksList.map((k) => (k.id === id ? { ...k, value } : k));
    await onUpdateKillSwitches(next);
  }

  async function handleRemoveKs(id: string) {
    const next = ksList.filter((k) => k.id !== id);
    await onUpdateKillSwitches(next);
    onNotify('Kill switch retiré.', 'info');
  }

  function requestStatusChange(ks: KillSwitch, nextStatus: KillSwitchStatus) {
    if (ks.status === nextStatus) return;
    if (ks.status === 'rouge' && nextStatus === 'vert') {
      setPendingGov({ type: 'status', ksId: ks.id, nextStatus });
      setGovReason('');
      setGovError('');
      return;
    }
    const next = ksList.map((k) => (k.id === ks.id ? { ...k, status: nextStatus } : k));
    void onUpdateKillSwitches(next);
  }

  function requestThresholdEdit(ks: KillSwitch) {
    setPendingGov({ type: 'threshold', ksId: ks.id });
    setGovNewThreshold(ks.threshold);
    setGovReason('');
    setGovError('');
  }

  async function confirmGovernanceChange(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingGov) return;
    if (govReason.trim().length < 8) {
      setGovError('Veuillez saisir une justification factuelle d’au moins 8 caractères.');
      return;
    }
    const next = ksList.map((k) => {
      if (k.id !== pendingGov.ksId) return k;
      const entry = { date: todayIsoDate(), note: govReason.trim() };
      if (pendingGov.type === 'status' && pendingGov.nextStatus) {
        return {
          ...k,
          status: pendingGov.nextStatus,
          log: [...(k.log || []), entry],
        };
      }
      return {
        ...k,
        threshold: govNewThreshold.trim() || k.threshold,
        log: [...(k.log || []), entry],
      };
    });
    await onUpdateKillSwitches(next);
    setPendingGov(null);
    onNotify('Modification enregistrée avec justification datée.', 'success');
  }

  async function handleArchive() {
    setArchiving(true);
    try {
      await onArchiveSnapshot({
        date: todayIsoDate(),
        quarter: quarter.trim() || 'T4 2026',
        price: company.currentPrice,
        ...(parsedTargetPrice !== undefined ? { targetPrice: parsedTargetPrice } : {}),
        currency: company.currency,
        guidance,
        impact,
        comment: comment.trim() || 'Aucun commentaire.',
        kpis: kpiNames.map((name) => ({
          name,
          value: kpiValues[name]?.trim() || '—',
        })),
        killSwitches: ksList.map((k) => ({
          name: k.name,
          value: k.value || '—',
          threshold: k.threshold,
          status: k.status,
        })),
      });
      setKpiValues({});
      setComment('');
      onNotify('Snapshot trimestriel enregistré dans l’historique.', 'success');
    } finally {
      setArchiving(false);
    }
  }

  function handleCopySheets() {
    const s = snapshots[0];
    if (!s) {
      onNotify('Enregistrez d’abord un snapshot trimestriel.', 'info');
      return;
    }
    if (s.sheetsBlock && s.sheetsBlock.trim()) {
      onCopyText(s.sheetsBlock, 'Bloc Google Sheets (3 lignes) copié.');
      return;
    }
    const line = [
      s.date,
      s.quarter,
      company.name,
      company.ticker,
      company.family,
      s.price,
      s.targetPrice !== undefined ? s.targetPrice : '',
      s.guidance,
      s.impact,
      s.kpis.map((k) => `${k.name}: ${k.value}`).join(' | '),
      s.killSwitches.map((k) => `${k.name}: ${k.value} (${k.status})`).join(' | '),
      s.comment,
    ].join('\t');
    onCopyText(line, 'Ligne prête pour Google Sheets copiée.');
  }

  function handleCopyPrompt() {
    const text = buildSuiviPrompt(
      {
        name: company.name,
        ticker: company.ticker,
        family: company.family,
        killSwitches: ksList,
        documents: company.documents,
      },
      quarter
    );
    onCopyText(text, 'Prompt de suivi trimestriel complet copié.');
  }

  async function handleRunAiSuivi() {
    setRunningAiSuivi(true);
    setAiSources([]);
    try {
      const result = await runAiSuivi({
        ticker: company.ticker,
        name: company.name,
        family: company.family,
        quarter,
        kpiNames,
        killSwitches: ksList.map((k) => ({
          name: k.name,
          threshold: k.threshold,
          value: k.value,
          status: k.status,
        })),
        documents: company.documents,
      });

      const nextKpis: Record<string, string> = {};
      for (const item of result.kpis) {
        nextKpis[item.name] = item.value;
      }

      // Gouvernance anti-biais : ne jamais passer automatiquement un kill switch de rouge à vert
      let blockedGreen = false;
      const nextKsList: KillSwitch[] = ksList.map((k) => {
        const upd = result.killSwitchUpdates.find(
          (u) => u.name.trim().toLowerCase() === k.name.trim().toLowerCase()
        );
        if (!upd) return k;
        let nextStatus = upd.suggestedStatus;
        if (k.status === 'rouge' && upd.suggestedStatus === 'vert') {
          nextStatus = 'rouge';
          blockedGreen = true;
        }
        return {
          ...k,
          value: upd.value,
          status: nextStatus,
        };
      });

      if (nextKsList.length > 0) {
        await onUpdateKillSwitches(nextKsList);
      }

      const resolvedTargetPrice =
        typeof result.targetPrice === 'number' && result.targetPrice > 0
          ? result.targetPrice
          : parsedTargetPrice;

      setQuarter(result.quarter);
      setGuidance(result.guidance);
      setImpact(result.impact);
      setComment(result.comment);
      if (resolvedTargetPrice !== undefined) {
        setTargetPrice(String(resolvedTargetPrice));
      }
      setKpiValues(nextKpis);
      setAiSources(result.sources || []);

      await onArchiveSnapshot({
        date: todayIsoDate(),
        quarter: result.quarter,
        price: company.currentPrice,
        ...(resolvedTargetPrice !== undefined ? { targetPrice: resolvedTargetPrice } : {}),
        currency: company.currency,
        guidance: result.guidance,
        impact: result.impact,
        comment: result.comment,
        kpis: kpiNames.map((name) => ({
          name,
          value: nextKpis[name] || 'ND',
        })),
        killSwitches: nextKsList.map((k) => ({
          name: k.name,
          value: k.value || '—',
          threshold: k.threshold,
          status: k.status,
        })),
        sheetsBlock: result.sheetsBlock,
        fullBlockMd: result.fullBlockMd,
      });

      if (blockedGreen) {
        onNotify(
          `Suivi ${result.quarter} archivé. Un kill switch rouge est resté bloqué (validation manuelle requise pour passer à vert).`,
          'info'
        );
      } else {
        onNotify(
          `Suivi ${result.quarter} récupéré, KPI et kill switches mis à jour puis archivés.`,
          'success'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Échec de la mise à jour trimestrielle.',
        'error'
      );
    } finally {
      setRunningAiSuivi(false);
    }
  }

  const pendingKs = pendingGov ? ksList.find((k) => k.id === pendingGov.ksId) : null;

  return (
    <div className="animate-view space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy tracking-tight">Suivi trimestriel</h1>
          <p className="text-sm text-muted mt-1">
            Saisie des KPI, évolution de la guidance, gouvernance des kill switches et historique détaillé.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningAiSuivi}
            onClick={handleRunAiSuivi}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
          >
            {runningAiSuivi ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Recherche des résultats…
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                Mettre à jour via l'IA
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleCopySheets}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
          >
            <Table2 className="w-3.5 h-3.5 text-accent" />
            Export Google Sheets
          </button>
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            Copier le prompt
          </button>
        </div>
      </div>

      <AiSourcesBar sources={aiSources} />

      {/* Parcours en 4 étapes */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-line rounded-xl p-4 space-y-2">
          <div className="text-xs font-medium text-muted">Étape 1</div>
          <div className="text-sm font-semibold text-navy">Trimestre et KPI maîtres</div>
          <input
            type="text"
            value={quarter}
            onChange={(e) => setQuarter(e.target.value)}
            placeholder="ex. T4 2026"
            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-line bg-slate-50 focus:bg-white focus:border-accent"
          />
        </div>

        <div className="bg-white border border-line rounded-xl p-4 space-y-2">
          <div className="text-xs font-medium text-muted">Étape 2</div>
          <div className="text-sm font-semibold text-navy">Évolution de la guidance</div>
          <select
            value={guidance}
            onChange={(e) => setGuidance(e.target.value as GuidanceTrend)}
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line bg-white font-medium text-navy"
          >
            <option value="relevée">Relevée</option>
            <option value="maintenue">Maintenue</option>
            <option value="abaissée">Abaissée</option>
          </select>
        </div>

        <div className="bg-white border border-line rounded-xl p-4 space-y-2">
          <div className="text-xs font-medium text-muted">Étape 3</div>
          <div className="text-sm font-semibold text-navy">Audit des kill switches</div>
          <div className="text-xs font-semibold pt-1.5 flex items-center gap-2">
            <span className="text-ok">{vertCount} vert</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-warn">{orangeCount} orange</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-danger">{rougeCount} rouge</span>
          </div>
        </div>

        <div className="bg-white border border-line rounded-xl p-4 space-y-2">
          <div className="text-xs font-medium text-muted">Étape 4</div>
          <div className="text-sm font-semibold text-navy">Impact sur la thèse</div>
          <div className="flex gap-2">
            <select
              value={impact}
              onChange={(e) => setImpact(e.target.value as ThesisImpact)}
              className="flex-1 min-w-0 px-2 py-1.5 text-xs rounded-md border border-line bg-white font-medium text-navy"
            >
              <option value="renforcée">Renforcée</option>
              <option value="intacte">Intacte</option>
              <option value="fragilisée">Fragilisée</option>
              <option value="invalidée">Invalidée</option>
            </select>
            <button
              type="button"
              disabled={archiving}
              onClick={handleArchive}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-ok hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {archiving && <Loader2 className="w-3 h-3 animate-spin" />}
              Archiver
            </button>
          </div>
        </div>
      </div>

      {/* Saisie des KPI maîtres */}
      <div className="bg-white border border-line rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-navy">
            KPI maîtres — famille {company.family.toLowerCase()}
          </h2>
          <span className="text-xs text-muted">
            Ces valeurs exactes seront archivées dans l'historique trimestriel
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {kpiNames.map((name) => (
            <div key={name}>
              <label className="block text-xs font-medium text-muted mb-1">{name}</label>
              <input
                type="text"
                value={kpiValues[name] || ''}
                onChange={(e) => setKpiValues((prev) => ({ ...prev, [name]: e.target.value }))}
                placeholder="ex. +12,4 %"
                className="w-full px-2.5 py-2 text-xs font-mono tabular-nums rounded-lg border border-line bg-slate-50 focus:bg-white focus:border-accent"
              />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
          <div className="md:col-span-4 lg:col-span-3">
            <label htmlFor="suivi-target-price" className="block text-xs font-medium text-muted mb-1">
              Prix cible ({company.currency})
            </label>
            <div className="flex items-center gap-2">
              <input
                id="suivi-target-price"
                type="number"
                step="0.01"
                min="0"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                placeholder={
                  company.savedValuation?.baseVal
                    ? company.savedValuation.baseVal.toFixed(2)
                    : 'ex. 120,00'
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums font-semibold rounded-lg border border-line bg-slate-50 focus:bg-white focus:border-accent focus:outline-none"
              />
              {targetPriceUpside !== null && (
                <span
                  className={`text-xs font-mono tabular-nums font-semibold whitespace-nowrap ${
                    targetPriceUpside >= 0 ? 'text-ok' : 'text-danger'
                  }`}
                >
                  {formatPct(targetPriceUpside)}
                </span>
              )}
            </div>
          </div>

          <div className="md:col-span-8 lg:col-span-9">
            <label className="block text-xs font-medium text-muted mb-1">
              Commentaire ou justification trimestrielle
            </label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="ex. demande solide, hausse ponctuelle des investissements…"
              className="w-full px-3 py-2 text-sm rounded-lg border border-line bg-slate-50 focus:bg-white focus:border-accent"
            />
          </div>
        </div>
      </div>

      {/* Kill switches actifs */}
      <div className="bg-white border border-line rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-navy">Kill switches actifs</h2>
            <p className="text-xs text-muted mt-0.5">
              Passer de rouge à vert ou modifier un seuil exige une justification factuelle datée.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddingKs((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter un kill switch
          </button>
        </div>

        {addingKs && (
          <form
            onSubmit={handleAddKillSwitch}
            className="p-4 bg-slate-50 border-b border-line grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
          >
            <div>
              <label className="block text-[11px] font-medium text-muted mb-1">
                Critère surveillé
              </label>
              <input
                type="text"
                value={newKsName}
                onChange={(e) => setNewKsName(e.target.value)}
                placeholder="ex. marge brute"
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted mb-1">
                Seuil d'alerte
              </label>
              <input
                type="text"
                value={newKsThreshold}
                onChange={(e) => setNewKsThreshold(e.target.value)}
                placeholder="ex. < 40 %"
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-line bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-muted mb-1">
                Valeur actuelle
              </label>
              <input
                type="text"
                value={newKsValue}
                onChange={(e) => setNewKsValue(e.target.value)}
                placeholder="ex. 46,2 %"
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-line bg-white"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
              >
                Ajouter
              </button>
              <button
                type="button"
                onClick={() => setAddingKs(false)}
                className="px-3 py-1.5 rounded-md border border-line bg-white text-xs text-slate-600"
              >
                Annuler
              </button>
            </div>
          </form>
        )}

        {ksList.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted">
            Aucun kill switch configuré pour ce dossier.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {ksList.map((k) => (
              <div key={k.id} className="p-4 space-y-2">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm text-navy">{k.name}</div>
                    <div className="text-xs text-muted mt-0.5">
                      Seuil d'alerte :{' '}
                      <span className="font-mono text-slate-700">{k.threshold}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      defaultValue={k.value}
                      key={`ksv-${company.id}-${k.id}-${k.value}`}
                      placeholder="valeur du trimestre"
                      onBlur={(e) => {
                        if (e.target.value !== k.value) {
                          void handleUpdateKsValue(k.id, e.target.value);
                        }
                      }}
                      className="w-32 px-2.5 py-1 text-xs font-mono tabular-nums rounded-md border border-line bg-slate-50 focus:bg-white focus:border-accent"
                    />
                    <div className="inline-flex gap-1">
                      {(['vert', 'orange', 'rouge'] as KillSwitchStatus[]).map((st) => {
                        const active = k.status === st;
                        const activeCls =
                          st === 'vert'
                            ? 'bg-ok text-white border-ok'
                            : st === 'orange'
                              ? 'bg-warn text-white border-warn'
                              : 'bg-danger text-white border-danger';
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => requestStatusChange(k, st)}
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                              active ? activeCls : 'bg-white text-muted border-line hover:text-navy'
                            }`}
                          >
                            {st}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => requestThresholdEdit(k)}
                      className="px-2.5 py-1 rounded-md border border-line text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Modifier le seuil
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveKs(k.id)}
                      aria-label={`Supprimer ${k.name}`}
                      className="p-1.5 text-slate-400 hover:text-danger rounded-md"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {k.log && k.log.length > 0 && (
                  <div className="text-[11px] text-muted pt-1">
                    Dernière justification ({k.log[k.log.length - 1].date}) :{' '}
                    <span className="text-slate-700">{k.log[k.log.length - 1].note}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Historique trimestriel détaillé avec recherche */}
      <div className="bg-white border border-line rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(11,25,44,0.03)]">
        <div className="px-5 py-3.5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-navy">
            Historique trimestriel ({filteredSnapshots.length})
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="Rechercher trimestre, impact…"
              className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        {loadingSnapshots ? (
          <div className="p-8 text-center text-xs text-muted flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-accent" />
            Chargement de l'historique trimestriel…
          </div>
        ) : filteredSnapshots.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            Aucun snapshot trimestriel enregistré pour ce dossier.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[980px]">
              <thead>
                <tr className="bg-slate-50/80 border-b border-line text-xs font-semibold text-muted">
                  <th className="px-4 py-3">Trimestre / date</th>
                  <th className="px-3 py-3 text-right">Prix d'époque</th>
                  <th className="px-3 py-3 text-right">Prix cible</th>
                  <th className="px-3 py-3">Guidance</th>
                  <th className="px-3 py-3">KPI principaux relevés</th>
                  <th className="px-3 py-3">Kill switches relevés</th>
                  <th className="px-3 py-3">Impact thèse</th>
                  <th className="px-4 py-3 text-right">Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredSnapshots.map((s) => {
                  const snapCur = s.currency || company.currency;
                  const snapUpside =
                    typeof s.targetPrice === 'number' && s.targetPrice > 0 && s.price > 0
                      ? ((s.targetPrice - s.price) / s.price) * 100
                      : null;
                  return (
                  <tr
                    key={s.id}
                    onClick={() => setDrawerSnapshot(s)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors align-top"
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-semibold text-navy">{s.quarter}</div>
                      <div className="font-mono text-xs text-muted">{s.date}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-semibold text-navy whitespace-nowrap">
                      {formatMoney(s.price, snapCur)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                      {typeof s.targetPrice === 'number' && s.targetPrice > 0 ? (
                        <div>
                          <div className="font-semibold text-navy">
                            {formatMoney(s.targetPrice, snapCur)}
                          </div>
                          {snapUpside !== null && (
                            <div
                              className={`text-[11px] font-semibold ${
                                snapUpside >= 0 ? 'text-ok' : 'text-danger'
                              }`}
                            >
                              {formatPct(snapUpside)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {s.guidance}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700 space-y-0.5">
                      {s.kpis.map((kpi, idx) => (
                        <div key={`${kpi.name}-${idx}`}>
                          <span className="text-muted">{kpi.name} :</span>{' '}
                          <span className="font-mono tabular-nums font-medium text-navy">
                            {kpi.value}
                          </span>
                        </div>
                      ))}
                    </td>
                    <td className="px-3 py-3 text-xs space-y-0.5">
                      {s.killSwitches.length === 0 ? (
                        <span className="text-muted">—</span>
                      ) : (
                        s.killSwitches.map((ks, idx) => (
                          <div key={`${ks.name}-${idx}`} className="flex flex-wrap items-center gap-1">
                            <span className="text-navy font-medium">{ks.name} :</span>
                            <span className="font-mono tabular-nums text-slate-700">{ks.value}</span>
                            <span
                              className={`font-semibold ${
                                ks.status === 'vert'
                                  ? 'text-ok'
                                  : ks.status === 'orange'
                                    ? 'text-warn'
                                    : 'text-danger'
                              }`}
                            >
                              ({ks.status})
                            </span>
                          </div>
                        ))
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs font-semibold whitespace-nowrap">
                      <span
                        className={
                          s.impact === 'renforcée'
                            ? 'text-ok'
                            : s.impact === 'intacte'
                              ? 'text-accent'
                              : s.impact === 'fragilisée'
                                ? 'text-warn'
                                : 'text-danger'
                        }
                      >
                        {s.impact}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent">
                        Voir
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modale gouvernance anti-biais */}
      {pendingGov && pendingKs && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={confirmGovernanceChange}
            className="bg-white border border-line rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <div>
              <div className="text-xs font-semibold text-danger">Gouvernance anti-biais</div>
              <h2 className="text-base font-bold text-navy mt-0.5">
                {pendingGov.type === 'status' ? 'Passage rouge vers vert' : 'Modification de seuil'}
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {pendingGov.type === 'status'
                ? `Une justification factuelle est requise pour lever l'alerte sur « ${pendingKs.name} ».`
                : `Tout changement de seuil sur « ${pendingKs.name} » doit être justifié et horodaté.`}
            </p>
            {pendingGov.type === 'threshold' && (
              <div>
                <label className="block text-xs font-medium text-navy mb-1">
                  Nouveau seuil chiffré
                </label>
                <input
                  type="text"
                  value={govNewThreshold}
                  onChange={(e) => setGovNewThreshold(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-line"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-navy mb-1">
                Justification datée
              </label>
              <textarea
                rows={3}
                value={govReason}
                onChange={(e) => setGovReason(e.target.value)}
                placeholder="Expliquez factuellement pourquoi ce seuil ou ce statut change…"
                className="w-full px-3 py-2 text-sm rounded-lg border border-line"
              />
              {govError && <p className="text-xs text-danger font-medium mt-1">{govError}</p>}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingGov(null)}
                className="px-4 py-2 rounded-lg border border-line text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold"
              >
                Valider et horodater
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tiroir latéral détail snapshot archivé */}
      {drawerSnapshot && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={() => setDrawerSnapshot(null)}
            className="absolute inset-0 bg-slate-900/40"
          />
          <div className="relative w-full max-w-xl bg-white h-full shadow-2xl border-l border-line flex flex-col">
            <div className="px-5 py-4 border-b border-line flex items-start justify-between bg-slate-50/70">
              <div>
                <div className="text-xs font-medium text-muted">Snapshot trimestriel archivé</div>
                <h2 className="text-base font-bold text-navy mt-0.5">
                  {company.name} — {drawerSnapshot.quarter}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDrawerSnapshot(null)}
                aria-label="Fermer le panneau"
                className="p-1.5 rounded-md text-muted hover:text-navy hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-lg bg-slate-50 border border-line">
                    <div className="text-muted">Date d'archivage</div>
                    <div className="font-mono font-bold text-navy mt-0.5">{drawerSnapshot.date}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-line">
                    <div className="text-muted">Prix de l'époque</div>
                    <div className="font-mono tabular-nums font-bold text-navy mt-0.5">
                      {formatMoney(drawerSnapshot.price, drawerSnapshot.currency || company.currency)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-line">
                    <div className="text-muted">Prix cible</div>
                    {typeof drawerSnapshot.targetPrice === 'number' && drawerSnapshot.targetPrice > 0 ? (
                      <div className="flex items-baseline gap-2 mt-0.5">
                        <span className="font-mono tabular-nums font-bold text-navy">
                          {formatMoney(
                            drawerSnapshot.targetPrice,
                            drawerSnapshot.currency || company.currency
                          )}
                        </span>
                        {drawerSnapshot.price > 0 && (
                          <span
                            className={`font-mono tabular-nums text-[11px] font-semibold ${
                              drawerSnapshot.targetPrice >= drawerSnapshot.price
                                ? 'text-ok'
                                : 'text-danger'
                            }`}
                          >
                            {formatPct(
                              ((drawerSnapshot.targetPrice - drawerSnapshot.price) /
                                drawerSnapshot.price) *
                                100
                            )}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="font-mono text-muted mt-0.5">—</div>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-slate-50 border border-line">
                    <div className="text-muted">Guidance</div>
                    <div className="font-semibold text-navy mt-0.5">{drawerSnapshot.guidance}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-line">
                    <div className="text-muted">Impact thèse</div>
                    <div className="font-bold text-accent mt-0.5">{drawerSnapshot.impact}</div>
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-muted mb-2">KPI relevés à cette date</div>
                <div className="border border-line rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-line text-muted">
                      <tr>
                        <th className="px-3 py-2 text-left">KPI</th>
                        <th className="px-3 py-2 text-right">Valeur relevée</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drawerSnapshot.kpis.map((k, idx) => (
                        <tr key={`${k.name}-${idx}`}>
                          <td className="px-3 py-2 text-navy">{k.name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                            {k.value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-muted mb-2">
                  Détail des kill switches à cette date
                </div>
                <div className="border border-line rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-line text-muted">
                      <tr>
                        <th className="px-3 py-2 text-left">Kill switch</th>
                        <th className="px-3 py-2 text-right">Valeur</th>
                        <th className="px-3 py-2 text-right">Seuil</th>
                        <th className="px-3 py-2 text-center">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drawerSnapshot.killSwitches.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-3 py-4 text-center text-muted">
                            Aucun kill switch archivé.
                          </td>
                        </tr>
                      ) : (
                        drawerSnapshot.killSwitches.map((k, idx) => (
                          <tr key={`${k.name}-${idx}`}>
                            <td className="px-3 py-2 text-navy font-medium">{k.name}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{k.value}</td>
                            <td className="px-3 py-2 text-right font-mono text-muted">
                              {k.threshold}
                            </td>
                            <td
                              className={`px-3 py-2 text-center font-semibold ${
                                k.status === 'vert'
                                  ? 'text-ok'
                                  : k.status === 'orange'
                                    ? 'text-warn'
                                    : 'text-danger'
                              }`}
                            >
                              {k.status}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-muted mb-1.5">
                  Commentaire / justification
                </div>
                <p className="text-xs text-slate-700 bg-slate-50 border border-line rounded-lg p-3 leading-relaxed">
                  {drawerSnapshot.comment || '—'}
                </p>
              </div>

              {drawerSnapshot.sheetsBlock && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="text-xs font-semibold text-muted">
                      Bloc Google Sheets (3 lignes)
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onCopyText(drawerSnapshot.sheetsBlock!, 'Bloc Google Sheets copié.')
                      }
                      className="text-[11px] font-semibold text-accent hover:underline"
                    >
                      Copier
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-700 bg-slate-50 border border-line rounded-lg p-3 whitespace-pre-wrap leading-relaxed">
                    {drawerSnapshot.sheetsBlock}
                  </pre>
                </div>
              )}

              {drawerSnapshot.fullBlockMd && (
                <div className="pt-2 border-t border-line">
                  <div className="text-xs font-semibold text-muted mb-2">
                    Analyse complète (5 blocs)
                  </div>
                  <div className="markdown-prose text-xs">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {drawerSnapshot.fullBlockMd}
                    </ReactMarkdown>
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-line bg-slate-50 flex justify-between">
              <button
                type="button"
                onClick={async () => {
                  await onDeleteSnapshot(drawerSnapshot.id);
                  setDrawerSnapshot(null);
                }}
                className="px-3 py-1.5 rounded-md border border-red-200 text-xs font-semibold text-danger hover:bg-red-50"
              >
                Supprimer ce snapshot
              </button>
              <button
                type="button"
                onClick={() => setDrawerSnapshot(null)}
                className="px-4 py-1.5 rounded-md border border-line bg-white text-xs font-semibold text-navy"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
