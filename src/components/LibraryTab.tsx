import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  Copy,
  Edit3,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AiSourcesBar } from './AiSourcesBar';
import { runAiLibrary, type AiSourceLink } from '../lib/aiApi';
import { todayIsoDate } from '../lib/constants';
import {
  LIBRARY_PROMPTS_META,
  buildLibraryPrompt,
  renderCustomLibraryPrompt,
} from '../lib/prompts';
import type {
  AdvancedAnalysisEntry,
  CompanyRecord,
  CustomLibraryPrompt,
  LibraryPromptKey,
} from '../types/app';

interface LibraryTabProps {
  company: CompanyRecord;
  customPrompts: CustomLibraryPrompt[];
  highlightedExcerpt?: string;
  onClearExcerpt?: () => void;
  onLoadDocTexts?: () => Promise<Record<string, string>>;
  onSaveAnalyses: (list: AdvancedAnalysisEntry[]) => Promise<void>;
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
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const TEMPLATE_VARIABLES = [
  { token: '{{nom}}', label: 'Nom' },
  { token: '{{ticker}}', label: 'Ticker' },
  { token: '{{famille}}', label: 'Famille' },
  { token: '{{secteur}}', label: 'Secteur' },
  { token: '{{cours}}', label: 'Cours' },
  { token: '{{entree}}', label: 'Saisie libre' },
];

const SUGGESTED_CATEGORIES = ['Secteur', 'Audit', 'Risques', 'Direction', 'Valorisation', 'Réflexion', 'Perso'];

interface PromptEditorState {
  mode: 'create' | 'edit';
  promptId?: string;
  title: string;
  subtitle: string;
  category: string;
  template: string;
  inputLabel: string;
  inputPlaceholder: string;
}

const EMPTY_EDITOR: PromptEditorState = {
  mode: 'create',
  title: '',
  subtitle: '',
  category: 'Perso',
  template:
    "Agis comme un analyste indépendant pragmatique. Analyse {{nom}} ({{ticker}}, secteur {{secteur}}, cours {{cours}}) sous l'angle suivant :\n\n{{entree}}\n\nStructure ta réponse en points clairs, chiffrés et sourcés ([VÉRIFIÉ] / [ESTIMÉ] / [MANQUANT]).",
  inputLabel: 'Angle ou question précise',
  inputPlaceholder: 'Précisez un point à creuser pour ce dossier…',
};

export function LibraryTab({
  company,
  customPrompts,
  highlightedExcerpt,
  onClearExcerpt,
  onLoadDocTexts,
  onSaveAnalyses,
  onCreateCustomPrompt,
  onUpdateCustomPrompt,
  onDeleteCustomPrompt,
  onCopyText,
  onNotify,
}: LibraryTabProps) {
  const [activeKey, setActiveKey] = useState<LibraryPromptKey>('A');
  const [searchQuery, setSearchQuery] = useState('');
  const [customInputs, setCustomInputs] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [aiSources, setAiSources] = useState<AiSourceLink[]>([]);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [editor, setEditor] = useState<PromptEditorState | null>(null);
  const [savingPrompt, setSavingPrompt] = useState(false);

  useEffect(() => {
    if (highlightedExcerpt && highlightedExcerpt.trim()) {
      setActiveKey('E');
      setCustomInputs((prev) => ({
        ...prev,
        E: prev.E ? `${prev.E}\n\n---\n${highlightedExcerpt}` : highlightedExcerpt,
      }));
      onClearExcerpt?.();
    }
  }, [highlightedExcerpt, onClearExcerpt]);

  const analyses = company.advancedAnalyses || [];

  const allEntries = useMemo(() => {
    const builtins = LIBRARY_PROMPTS_META.map((m) => ({
      key: m.key,
      title: m.title,
      subtitle: m.subtitle,
      category: m.category || 'Analyse',
      inputLabel: m.inputLabel,
      inputPlaceholder: m.inputPlaceholder,
      inputMultiline: m.inputMultiline ?? true,
      isCustom: false as const,
      customPrompt: null as CustomLibraryPrompt | null,
    }));

    const customs = customPrompts.map((cp) => ({
      key: cp.id,
      title: cp.title,
      subtitle: cp.subtitle || 'Prompt personnalisé',
      category: cp.category || 'Perso',
      inputLabel: cp.inputLabel || undefined,
      inputPlaceholder: cp.inputPlaceholder || 'Précisez un élément à intégrer au prompt…',
      inputMultiline: true,
      isCustom: true as const,
      customPrompt: cp,
    }));

    return { builtins, customs, all: [...builtins, ...customs] };
  }, [customPrompts]);

  const activeEntry =
    allEntries.all.find((e) => e.key === activeKey) || allEntries.builtins[0];

  useEffect(() => {
    if (!allEntries.all.some((e) => e.key === activeKey)) {
      setActiveKey(allEntries.builtins[0].key);
    }
  }, [allEntries, activeKey]);

  const q = searchQuery.trim().toLowerCase();
  const filteredBuiltins = allEntries.builtins.filter(
    (e) =>
      !q ||
      e.title.toLowerCase().includes(q) ||
      e.subtitle.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q)
  );
  const filteredCustoms = allEntries.customs.filter(
    (e) =>
      !q ||
      e.title.toLowerCase().includes(q) ||
      e.subtitle.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q)
  );

  const activeInput = customInputs[activeEntry.key] || '';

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

  const prefilledPrompt = useMemo(() => {
    if (activeEntry.isCustom && activeEntry.customPrompt) {
      return renderCustomLibraryPrompt(activeEntry.customPrompt.template, promptCtx, activeInput);
    }
    return buildLibraryPrompt(activeEntry.key, promptCtx, activeInput);
  }, [activeEntry, promptCtx, activeInput]);

  const selectedHistoryEntry =
    analyses.find((a) => a.id === selectedHistoryId) ||
    analyses.find((a) => a.promptKey === activeEntry.key) ||
    null;

  async function handleRun() {
    setRunning(true);
    setAiSources([]);
    try {
      const documentTexts = onLoadDocTexts ? await onLoadDocTexts() : undefined;
      const res = await runAiLibrary({
        promptKey: activeEntry.key,
        ticker: company.ticker,
        name: company.name,
        family: company.family,
        sector: company.sector,
        price: company.currentPrice,
        currency: company.currency,
        customInput: activeInput,
        ...(activeEntry.isCustom && activeEntry.customPrompt
          ? {
              customPromptTitle: activeEntry.customPrompt.title,
              customPromptTemplate: activeEntry.customPrompt.template,
            }
          : {}),
        documents: company.documents,
        documentTexts,
      });

      const newEntry: AdvancedAnalysisEntry = {
        id: `adv-${Date.now()}`,
        promptKey: activeEntry.key,
        title: activeEntry.title,
        date: todayIsoDate(),
        ...(activeInput.trim() ? { inputs: activeInput.trim() } : {}),
        contentMd: res.contentMd,
      };

      const nextList = [newEntry, ...analyses].slice(0, 40);
      await onSaveAnalyses(nextList);
      setSelectedHistoryId(newEntry.id);
      setAiSources(res.sources || []);
      onNotify(`Analyse « ${activeEntry.title} » enregistrée dans l'historique.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Échec de l'exécution du prompt.",
        'error'
      );
    } finally {
      setRunning(false);
    }
  }

  async function handleDeleteHistoryEntry(id: string) {
    const next = analyses.filter((a) => a.id !== id);
    await onSaveAnalyses(next);
    if (selectedHistoryId === id) setSelectedHistoryId(null);
    onNotify('Analyse supprimée.', 'info');
  }

  function openCreateEditor() {
    setEditor({ ...EMPTY_EDITOR });
  }

  function openEditEditor(cp: CustomLibraryPrompt) {
    setEditor({
      mode: 'edit',
      promptId: cp.id,
      title: cp.title,
      subtitle: cp.subtitle || '',
      category: cp.category || 'Perso',
      template: cp.template,
      inputLabel: cp.inputLabel || '',
      inputPlaceholder: cp.inputPlaceholder || '',
    });
  }

  async function handleSavePromptEditor(e: React.FormEvent) {
    e.preventDefault();
    if (!editor) return;
    const title = editor.title.trim();
    const template = editor.template.trim();
    if (!title) {
      onNotify('Donnez un titre à votre prompt.', 'error');
      return;
    }
    if (template.length < 10) {
      onNotify('Le texte du prompt doit contenir au moins 10 caractères.', 'error');
      return;
    }

    setSavingPrompt(true);
    try {
      if (editor.mode === 'create') {
        const created = await onCreateCustomPrompt({
          title,
          subtitle: editor.subtitle.trim(),
          category: editor.category.trim() || 'Perso',
          template,
          ...(editor.inputLabel.trim() ? { inputLabel: editor.inputLabel.trim() } : {}),
          ...(editor.inputPlaceholder.trim()
            ? { inputPlaceholder: editor.inputPlaceholder.trim() }
            : {}),
        });
        setActiveKey(created.id);
        setSelectedHistoryId(null);
        onNotify(`Prompt « ${title} » ajouté à la bibliothèque.`, 'success');
      } else if (editor.promptId) {
        await onUpdateCustomPrompt(editor.promptId, {
          title,
          subtitle: editor.subtitle.trim(),
          category: editor.category.trim() || 'Perso',
          template,
          inputLabel: editor.inputLabel.trim(),
          inputPlaceholder: editor.inputPlaceholder.trim(),
        });
        onNotify(`Prompt « ${title} » mis à jour.`, 'success');
      }
      setEditor(null);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Impossible d'enregistrer le prompt.",
        'error'
      );
    } finally {
      setSavingPrompt(false);
    }
  }

  async function handleDeletePrompt(cp: CustomLibraryPrompt) {
    try {
      await onDeleteCustomPrompt(cp.id);
      if (activeKey === cp.id) {
        setActiveKey('A');
        setSelectedHistoryId(null);
      }
      onNotify(`Prompt « ${cp.title} » supprimé de la bibliothèque.`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossible de supprimer ce prompt.',
        'error'
      );
    }
  }

  function insertToken(token: string) {
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            template: prev.template.endsWith(' ') || prev.template.endsWith('\n') || !prev.template
              ? `${prev.template}${token}`
              : `${prev.template} ${token}`,
          }
        : prev
    );
  }

  return (
    <div className="space-y-4">
      {/* Barre d'en-tête de la bibliothèque */}
      <div className="card-surface px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher un prompt dans la bibliothèque…"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
            />
          </div>
          <span className="hidden md:inline text-xs text-muted whitespace-nowrap">
            {allEntries.all.length} prompts disponibles
          </span>
        </div>

        <button
          type="button"
          onClick={openCreateEditor}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Nouveau prompt
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Colonne gauche : bibliothèque de prompts */}
        <div className="lg:col-span-4 space-y-4">
          {filteredCustoms.length > 0 && (
            <div className="space-y-2">
              <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                Mes prompts
              </div>
              {filteredCustoms.map((entry) => {
                const active = activeEntry.key === entry.key;
                const count = analyses.filter((a) => a.promptKey === entry.key).length;
                return (
                  <div
                    key={entry.key}
                    className={`rounded-xl border transition-colors ${
                      active
                        ? 'bg-white border-accent shadow-sm'
                        : 'bg-white border-line hover:border-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveKey(entry.key);
                        setSelectedHistoryId(null);
                      }}
                      className="w-full text-left p-3.5 pb-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className={`text-xs font-bold ${active ? 'text-accent' : 'text-navy'}`}>
                          {entry.title}
                        </span>
                        <span className="text-[10.5px] font-medium text-muted shrink-0">
                          {entry.category}
                          {count > 0 ? ` · ${count}` : ''}
                        </span>
                      </div>
                      <p className="text-xs text-muted mt-1 leading-relaxed line-clamp-2">
                        {entry.subtitle}
                      </p>
                    </button>
                    {entry.customPrompt && (
                      <div className="px-3.5 pb-2.5 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                        <button
                          type="button"
                          onClick={() => openEditEditor(entry.customPrompt!)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-navy"
                        >
                          <Edit3 className="w-3 h-3" />
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePrompt(entry.customPrompt!)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-danger"
                        >
                          <Trash2 className="w-3 h-3" />
                          Supprimer
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {filteredBuiltins.length > 0 && (
            <div className="space-y-2">
              <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                Prompts intégrés
              </div>
              {filteredBuiltins.map((entry) => {
                const active = activeEntry.key === entry.key;
                const count = analyses.filter((a) => a.promptKey === entry.key).length;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setActiveKey(entry.key);
                      setSelectedHistoryId(null);
                    }}
                    className={`w-full text-left p-3.5 rounded-xl border transition-colors ${
                      active
                        ? 'bg-white border-accent shadow-sm'
                        : 'bg-white border-line hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={`text-xs font-bold ${active ? 'text-accent' : 'text-navy'}`}>
                        {entry.title}
                      </span>
                      <span className="text-[10.5px] font-medium text-muted shrink-0">
                        {entry.category}
                        {count > 0 ? ` · ${count}` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-muted mt-1 leading-relaxed">{entry.subtitle}</p>
                  </button>
                );
              })}
            </div>
          )}

          {filteredBuiltins.length === 0 && filteredCustoms.length === 0 && (
            <div className="card-surface p-5 text-center space-y-2">
              <p className="text-xs text-muted">
                Aucun prompt ne correspond à « {searchQuery} ».
              </p>
              <button
                type="button"
                onClick={openCreateEditor}
                className="text-xs font-semibold text-accent hover:underline"
              >
                Créer un nouveau prompt
              </button>
            </div>
          )}

          {analyses.length > 0 && (
            <div className="card-surface p-4 space-y-2">
              <div className="text-xs font-semibold text-muted">Historique enregistré</div>
              <div className="space-y-1 max-h-64 overflow-y-auto">
                {analyses.map((a) => (
                  <div
                    key={a.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                      selectedHistoryEntry?.id === a.id
                        ? 'bg-slate-100 text-navy font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveKey(a.promptKey);
                        setSelectedHistoryId(a.id);
                      }}
                      className="flex-1 text-left truncate"
                    >
                      <span className="font-medium truncate block">{a.title}</span>
                      <span className="font-mono text-[10.5px] text-muted">{a.date}</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Supprimer cette analyse"
                      onClick={() => handleDeleteHistoryEntry(a.id)}
                      className="p-1 text-slate-400 hover:text-danger shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Colonne droite : exécution, copie et lecture du résultat */}
        <div className="lg:col-span-8 space-y-4">
          <div className="card-surface p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-accent">
                    {activeEntry.category}
                  </span>
                  {activeEntry.isCustom && (
                    <span className="text-[10.5px] text-muted">· Prompt personnel</span>
                  )}
                </div>
                <h2 className="text-base font-bold text-navy">{activeEntry.title}</h2>
                <p className="text-xs text-muted">{activeEntry.subtitle}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeEntry.isCustom && activeEntry.customPrompt && (
                  <button
                    type="button"
                    onClick={() => openEditEditor(activeEntry.customPrompt!)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Modifier
                  </button>
                )}
                <button
                  type="button"
                  disabled={running}
                  onClick={handleRun}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  {running ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Analyse en cours…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Lancer avec l&apos;IA
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCopyText(prefilledPrompt, `Prompt « ${activeEntry.title} » copié.`)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line bg-white hover:bg-slate-50 text-xs font-semibold text-navy whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copier le prompt
                </button>
              </div>
            </div>

            {activeEntry.inputLabel && (
              <div>
                <label className="block text-xs font-medium text-muted mb-1">
                  {activeEntry.inputLabel}
                </label>
                {activeEntry.inputMultiline ? (
                  <textarea
                    rows={4}
                    value={activeInput}
                    onChange={(e) =>
                      setCustomInputs((prev) => ({ ...prev, [activeEntry.key]: e.target.value }))
                    }
                    placeholder={activeEntry.inputPlaceholder}
                    className="w-full p-3 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent leading-relaxed"
                  />
                ) : (
                  <input
                    type="text"
                    value={activeInput}
                    onChange={(e) =>
                      setCustomInputs((prev) => ({ ...prev, [activeEntry.key]: e.target.value }))
                    }
                    placeholder={activeEntry.inputPlaceholder}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
                  />
                )}
              </div>
            )}

            <details className="rounded-lg border border-line overflow-hidden">
              <summary className="px-3.5 py-2 bg-slate-50 text-xs font-medium text-muted hover:text-navy cursor-pointer select-none">
                Aperçu du prompt pré-rempli
              </summary>
              <pre className="p-3.5 text-[11px] font-mono text-slate-700 whitespace-pre-wrap max-h-56 overflow-y-auto bg-white border-t border-line leading-relaxed">
                {prefilledPrompt}
              </pre>
            </details>

            <AiSourcesBar sources={aiSources} />
          </div>

          <div className="card-surface p-6">
            {selectedHistoryEntry ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-line">
                  <div>
                    <div className="text-sm font-bold text-navy">{selectedHistoryEntry.title}</div>
                    <div className="text-xs font-mono text-muted mt-0.5">
                      {selectedHistoryEntry.date}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onCopyText(selectedHistoryEntry.contentMd, 'Analyse copiée en markdown.')
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-line text-xs font-semibold text-navy hover:bg-slate-50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copier
                  </button>
                </div>
                <div className="markdown-prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {selectedHistoryEntry.contentMd}
                  </ReactMarkdown>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center space-y-2 text-sm text-muted">
                <BookOpen className="w-5 h-5 mx-auto text-slate-300" />
                <p>
                  Aucune analyse enregistrée pour ce prompt. Lancez-le avec l&apos;IA ou copiez le texte pré-rempli.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal de création / édition de prompt personnalisé */}
      {editor && (
        <div
          className="no-print fixed inset-0 z-[75] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setEditor(null)}
        >
          <form
            onSubmit={handleSavePromptEditor}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border border-line rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="px-5 py-4 border-b border-line flex items-center justify-between bg-slate-50/70">
              <div>
                <h3 className="text-sm font-bold text-navy">
                  {editor.mode === 'create'
                    ? 'Ajouter un prompt à la bibliothèque'
                    : 'Modifier le prompt'}
                </h3>
                <p className="text-xs text-muted mt-0.5">
                  Réutilisable sur toutes vos entreprises avec insertion automatique des données et documents du dossier.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditor(null)}
                aria-label="Fermer"
                className="p-1.5 rounded-lg text-muted hover:text-navy hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-navy mb-1">
                    Titre du prompt
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={editor.title}
                    onChange={(e) => setEditor((p) => (p ? { ...p, title: e.target.value } : p))}
                    placeholder="ex. Analyse du pouvoir de prix et des concurrents"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-navy mb-1">
                    Catégorie
                  </label>
                  <input
                    type="text"
                    list="library-prompt-categories"
                    maxLength={40}
                    value={editor.category}
                    onChange={(e) => setEditor((p) => (p ? { ...p, category: e.target.value } : p))}
                    placeholder="ex. Valorisation"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                  />
                  <datalist id="library-prompt-categories">
                    {SUGGESTED_CATEGORIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-navy mb-1">
                  Description courte
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={editor.subtitle}
                  onChange={(e) => setEditor((p) => (p ? { ...p, subtitle: e.target.value } : p))}
                  placeholder="À quoi sert ce prompt en une phrase…"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-navy">
                    Instructions du prompt
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    {TEMPLATE_VARIABLES.map((v) => (
                      <button
                        key={v.token}
                        type="button"
                        onClick={() => insertToken(v.token)}
                        title={`Insérer ${v.token}`}
                        className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-[11px] font-mono text-navy transition-colors"
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  required
                  rows={8}
                  maxLength={12000}
                  value={editor.template}
                  onChange={(e) => setEditor((p) => (p ? { ...p, template: e.target.value } : p))}
                  placeholder="Rédigez ici le texte complet de votre prompt…"
                  className="w-full p-3 text-xs font-mono leading-relaxed rounded-lg border border-line bg-slate-50 focus:bg-white focus:outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-muted mb-1">
                    Libellé du champ de saisie libre
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={editor.inputLabel}
                    onChange={(e) => setEditor((p) => (p ? { ...p, inputLabel: e.target.value } : p))}
                    placeholder="Laisser vide si aucune saisie nécessaire"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted mb-1">
                    Exemple affiché dans ce champ
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={editor.inputPlaceholder}
                    onChange={(e) =>
                      setEditor((p) => (p ? { ...p, inputPlaceholder: e.target.value } : p))
                    }
                    placeholder="ex. Comparer au concurrent principal…"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-white focus:outline-none focus:border-accent"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-line bg-slate-50/70 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditor(null)}
                className="px-3.5 py-2 rounded-lg border border-line bg-white text-xs font-semibold text-navy hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingPrompt}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-60"
              >
                {savingPrompt && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editor.mode === 'create' ? 'Ajouter à la bibliothèque' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
