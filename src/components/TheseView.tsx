import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, FileText, Layers, LineChart } from 'lucide-react';
import { AiSourcesBar } from './AiSourcesBar';
import { DeepDiveInteractiveView } from './DeepDiveInteractiveView';
import { DocumentsTab } from './DocumentsTab';
import { LibraryTab } from './LibraryTab';
import { ThesisCardView } from './ThesisCardView';
import { runAiDeepDive, runAiThesis, type AiSourceLink } from '../lib/aiApi';
import { defaultValParamsForFamily, todayIsoDate } from '../lib/constants';
import { buildDeepDivePrompt, buildThesisPrompt } from '../lib/prompts';
import { computeValuation } from '../lib/valuation';
import type {
  AdvancedAnalysisEntry,
  CompanyDocument,
  CompanyRecord,
  CustomLibraryPrompt,
  DeepDiveVisualData,
  KillSwitch,
  ValParam,
} from '../types/app';

interface StoredDocPayload {
  text: string;
  fileBlob?: Blob;
  fileName?: string;
  mimeType?: string;
}

interface TheseViewProps {
  company: CompanyRecord;
  isCloudSynced: boolean;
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
        | 'reportMd'
        | 'deepDiveData'
      >
    >
  ) => void;
  onUpdateKillSwitches: (list: KillSwitch[]) => void;
  onApplyDeepDive: (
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
  ) => Promise<void>;
  onUpdateDocuments: (docs: CompanyDocument[]) => Promise<void>;
  onSaveDocContent: (
    companyId: string,
    docId: string,
    payload: StoredDocPayload
  ) => Promise<'cloud' | 'local'>;
  onLoadDocContent: (companyId: string, docId: string) => Promise<StoredDocPayload | null>;
  onDeleteDocContent: (companyId: string, docId: string) => Promise<void>;
  onSaveAnalyses: (list: AdvancedAnalysisEntry[]) => Promise<void>;
  customPrompts: CustomLibraryPrompt[];
  onCreateCustomPrompt: (
    prompt: Omit<CustomLibraryPrompt, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<CustomLibraryPrompt>;
  onUpdateCustomPrompt: (
    promptId: string,
    patch: Pick<
      CustomLibraryPrompt,
      'title' | 'subtitle' | 'category' | 'template' | 'inputLabel' | 'inputPlaceholder'
    >
  ) => Promise<void>;
  onDeleteCustomPrompt: (promptId: string) => Promise<void>;
  onGoToValo: () => void;
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type TheseSubtab = 'these' | 'deep_dive' | 'documents' | 'library';

export function TheseView({
  company,
  isCloudSynced,
  onUpdateThesis,
  onUpdateKillSwitches,
  onApplyDeepDive,
  onUpdateDocuments,
  onSaveDocContent,
  onLoadDocContent,
  onDeleteDocContent,
  onSaveAnalyses,
  customPrompts,
  onCreateCustomPrompt,
  onUpdateCustomPrompt,
  onDeleteCustomPrompt,
  onGoToValo,
  onCopyText,
  onNotify,
}: TheseViewProps) {
  const [subtab, setSubtab] = useState<TheseSubtab>('these');
  const [generatingThesis, setGeneratingThesis] = useState(false);
  const [generatingDeepDive, setGeneratingDeepDive] = useState(false);
  const [aiSources, setAiSources] = useState<AiSourceLink[]>([]);
  const [excerptForE, setExcerptForE] = useState('');

  const [reportDraft, setReportDraft] = useState(company.reportMd);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    setReportDraft(company.reportMd);
    setAiSources([]);
  }, [company.id, company.reportMd]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  function scheduleReportSave(next: string) {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      onUpdateThesis({ reportMd: next });
    }, 900);
  }

  const promptCtx = useMemo(
    () => ({
      name: company.name,
      ticker: company.ticker,
      family: company.family,
      sector: company.sector,
      price: company.currentPrice,
      currency: company.currency,
      documents: company.documents,
    }),
    [
      company.name,
      company.ticker,
      company.family,
      company.sector,
      company.currentPrice,
      company.currency,
      company.documents,
    ]
  );

  const thesisPrompt = useMemo(() => buildThesisPrompt(promptCtx), [promptCtx]);
  const deepDivePrompt = useMemo(() => buildDeepDivePrompt(promptCtx), [promptCtx]);

  const docsCount = company.documents?.length || 0;

  function mergeKillSwitches(
    existingKs: KillSwitch[],
    incoming:
      | Array<{
          name: string;
          threshold: string;
          value: string;
          status: KillSwitch['status'];
        }>
      | undefined
  ): KillSwitch[] | undefined {
    const MAX_KS = 5;
    if (!incoming || incoming.length === 0) {
      return existingKs.length > MAX_KS ? existingKs.slice(0, MAX_KS) : undefined;
    }
    const cleanExisting = existingKs.slice(0, MAX_KS);
    if (cleanExisting.length === 0) {
      return incoming.slice(0, MAX_KS).map((k, idx) => ({
        id: `ks-ai-${Date.now()}-${idx}`,
        name: k.name,
        threshold: k.threshold,
        value: k.value,
        status: k.status,
        log: [],
      }));
    }
    // Conserve les kill switches existants sans jamais dépasser 5 au total
    const remaining = MAX_KS - cleanExisting.length;
    if (remaining <= 0) {
      return existingKs.length > MAX_KS ? cleanExisting : undefined;
    }
    const existingNames = new Set(cleanExisting.map((k) => k.name.trim().toLowerCase()));
    const additions = incoming
      .filter((k) => !existingNames.has(k.name.trim().toLowerCase()))
      .slice(0, remaining)
      .map((k, idx) => ({
        id: `ks-ai-${Date.now()}-${idx}`,
        name: k.name,
        threshold: k.threshold,
        value: k.value,
        status: k.status,
        log: [],
      }));
    return [...cleanExisting, ...additions].slice(0, MAX_KS);
  }

  async function loadActiveDocTexts(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const activeDocs = (company.documents || []).filter((d) => d.includeInAnalysis !== false);
    let total = 0;
    for (const d of activeDocs) {
      if (total >= 36_000) break;
      const stored = await onLoadDocContent(company.id, d.id);
      if (!stored?.text) continue;
      const slice = stored.text.slice(0, Math.min(10_000, 36_000 - total));
      out[d.id] = slice;
      total += slice.length;
    }
    return out;
  }

  async function handleGenerateThesis() {
    setGeneratingThesis(true);
    setAiSources([]);
    try {
      const documentTexts = await loadActiveDocTexts();
      const result = await runAiThesis({
        ticker: company.ticker,
        name: company.name,
        family: company.family,
        sector: company.sector,
        price: company.currentPrice,
        currency: company.currency,
        documents: company.documents,
        documentTexts,
      });

      const today = todayIsoDate();
      const baseParams = defaultValParamsForFamily(company.family);
      const valParams = baseParams.map((bp) => {
        const aiParam = result.valParams.find((p) => p.id === bp.id);
        return {
          ...bp,
          auto: aiParam ? aiParam.value : bp.auto,
          override: null,
          justification: aiParam ? aiParam.justification : '',
          date: today,
        };
      });

      const computed = computeValuation({
        valMethod: result.valMethod,
        valParams,
        currentPrice: company.currentPrice,
      });

      const nextKs = mergeKillSwitches(company.killSwitches || [], result.killSwitches);

      await onApplyDeepDive({
        thesisMd: result.thesisMd,
        thesisData: result.thesisData || null,
        moat: result.moat,
        bearCase: result.bearCase,
        bearType: result.bearType,
        upsell: result.upsell,
        valMethod: result.valMethod,
        valParams,
        savedValuation: { ...computed, date: today },
        ...(nextKs ? { killSwitches: nextKs } : {}),
      });

      setAiSources(result.sources || []);
      setSubtab('these');
      onNotify(
        'Thèse générée avec score de conviction et valorisation.',
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Échec de la génération de la thèse.',
        'error'
      );
    } finally {
      setGeneratingThesis(false);
    }
  }

  async function handleGenerateDeepDive() {
    setGeneratingDeepDive(true);
    setAiSources([]);
    try {
      const documentTexts = await loadActiveDocTexts();
      const result = await runAiDeepDive({
        ticker: company.ticker,
        name: company.name,
        family: company.family,
        sector: company.sector,
        price: company.currentPrice,
        currency: company.currency,
        documents: company.documents,
        documentTexts,
      });

      const today = todayIsoDate();
      const baseParams = defaultValParamsForFamily(company.family);
      const valParams = baseParams.map((bp) => {
        const aiParam = result.valParams.find((p) => p.id === bp.id);
        return {
          ...bp,
          auto: aiParam ? aiParam.value : bp.auto,
          override: null,
          justification: aiParam ? aiParam.justification : '',
          date: today,
        };
      });

      const computed = computeValuation({
        valMethod: result.valMethod,
        valParams,
        currentPrice: company.currentPrice,
      });

      const nextKs = mergeKillSwitches(company.killSwitches || [], result.killSwitches);

      await onApplyDeepDive({
        moat: result.moat,
        bearCase: result.bearCase,
        bearType: result.bearType,
        upsell: result.upsell,
        reportMd: result.reportMd,
        deepDiveData: result.deepDiveData || null,
        valMethod: result.valMethod,
        valParams,
        savedValuation: { ...computed, date: today },
        ...(nextKs ? { killSwitches: nextKs } : {}),
      });

      setReportDraft(result.reportMd);
      setAiSources(result.sources || []);
      setSubtab('deep_dive');
      onNotify(
        'Deep dive interactif généré : graphiques, bridge forensic, DCF modifiable et kill switches mis à jour.',
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Échec de la génération du deep dive.',
        'error'
      );
    } finally {
      setGeneratingDeepDive(false);
    }
  }

  async function handleSaveValuationFromDeepDive(patch: {
    valMethod?: CompanyRecord['valMethod'];
    valParams: ValParam[];
    savedValuation: NonNullable<CompanyRecord['savedValuation']>;
    deepDiveData?: DeepDiveVisualData | null;
  }) {
    await onApplyDeepDive({
      ...(patch.valMethod ? { valMethod: patch.valMethod } : {}),
      valParams: patch.valParams,
      savedValuation: patch.savedValuation,
      ...(patch.deepDiveData !== undefined ? { deepDiveData: patch.deepDiveData } : {}),
    });
  }

  const tabs: Array<{ id: TheseSubtab; label: string; icon: typeof FileText }> = [
    { id: 'these', label: 'Thèse (1 page)', icon: FileText },
    { id: 'deep_dive', label: 'Deep dive interactif', icon: LineChart },
    {
      id: 'documents',
      label: docsCount > 0 ? `Documents (${docsCount})` : 'Documents',
      icon: Layers,
    },
    {
      id: 'library',
      label: 'Approfondir',
      icon: BookOpen,
    },
  ];

  return (
    <div className="animate-view space-y-5">
      {/* Page de garde visible uniquement à l'impression PDF */}
      <div className="print-cover-page">
        <div className="space-y-4">
          <div className="text-xs font-medium text-muted">
            Pilotage investissement ·{' '}
            {subtab === 'deep_dive' ? 'rapport deep dive' : "thèse d'investissement"}
          </div>
          <h1 className="text-4xl font-bold text-navy leading-tight">
            {company.name} ({company.ticker})
          </h1>
          <div className="text-sm text-slate-600">
            Famille : {company.family} · secteur : {company.sector} · sizing prévu :{' '}
            {company.targetSizing} %
          </div>
          <div className="pt-8 border-t border-line space-y-2">
            <div className="text-xs font-semibold text-muted">Le moat en 3 phrases</div>
            <p className="text-sm text-slate-800 leading-relaxed">{company.moat}</p>
          </div>
        </div>
        <div className="text-xs text-muted">
          Généré le {new Date().toLocaleDateString('fr-FR')}
        </div>
      </div>

      {/* Navigation par sous-onglets segmentés épurés (boutons de génération séparés dans chaque sous-onglet) */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-navy tracking-tight">
            {company.name}{' '}
            <span className="font-mono text-sm font-semibold text-muted ml-1">
              {company.ticker}
            </span>
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Famille {company.family.toLowerCase()} · secteur {company.sector.toLowerCase()} ·{' '}
            {docsCount} document{docsCount > 1 ? 's' : ''} rattaché{docsCount > 1 ? 's' : ''}
          </p>
        </div>

        <nav
          aria-label="Sous-onglets du dossier"
          className="inline-flex items-center p-1 rounded-xl bg-white border border-line shadow-xs overflow-x-auto max-w-full"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = subtab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubtab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-navy text-white shadow-xs'
                    : 'text-slate-600 hover:text-navy hover:bg-slate-100/80'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      <AiSourcesBar sources={aiSources} />

      {/* Contenu dédié par sous-onglet */}
      {subtab === 'these' ? (
        <ThesisCardView
          company={company}
          generating={generatingThesis}
          thesisPrompt={thesisPrompt}
          onGenerateThesis={handleGenerateThesis}
          onUpdateThesis={onUpdateThesis}
          onUpdateKillSwitches={onUpdateKillSwitches}
          onSaveValuation={handleSaveValuationFromDeepDive}
          onGoToValo={onGoToValo}
          onGoToDeepDive={() => setSubtab('deep_dive')}
          onCopyText={onCopyText}
          onNotify={onNotify}
        />
      ) : subtab === 'deep_dive' ? (
        <DeepDiveInteractiveView
          company={company}
          generating={generatingDeepDive}
          deepDivePrompt={deepDivePrompt}
          reportDraft={reportDraft}
          aiSources={aiSources}
          onReportChange={(next) => {
            setReportDraft(next);
            scheduleReportSave(next);
          }}
          onReportBlurSave={(next) => {
            if (next !== company.reportMd) onUpdateThesis({ reportMd: next });
          }}
          onGenerateDeepDive={handleGenerateDeepDive}
          onSaveValuationFromDeepDive={handleSaveValuationFromDeepDive}
          onGoToDocuments={() => setSubtab('documents')}
          onCopyText={onCopyText}
          onNotify={onNotify}
          onSendExcerptToE={(excerpt) => {
            setExcerptForE(excerpt);
            setSubtab('library');
            onNotify('Extrait envoyé vers le module E (surlignage).', 'success');
          }}
        />
      ) : subtab === 'documents' ? (
        <DocumentsTab
          company={company}
          isCloudSynced={isCloudSynced}
          onUpdateDocuments={onUpdateDocuments}
          onSaveDocContent={onSaveDocContent}
          onLoadDocContent={onLoadDocContent}
          onDeleteDocContent={onDeleteDocContent}
          onNotify={onNotify}
        />
      ) : (
        <LibraryTab
          company={company}
          customPrompts={customPrompts}
          highlightedExcerpt={excerptForE}
          onClearExcerpt={() => setExcerptForE('')}
          onLoadDocTexts={loadActiveDocTexts}
          onSaveAnalyses={onSaveAnalyses}
          onCreateCustomPrompt={onCreateCustomPrompt}
          onUpdateCustomPrompt={onUpdateCustomPrompt}
          onDeleteCustomPrompt={onDeleteCustomPrompt}
          onCopyText={onCopyText}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
