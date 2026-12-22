import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Copy,
  Maximize2,
  Minimize2,
  Printer,
  Send,
  Upload,
} from 'lucide-react';

interface MarkdownReportPanelProps {
  title: string;
  subtitle: string;
  value: string;
  emptyText: string;
  maxLength?: number;
  onChange: (next: string) => void;
  onBlurSave: (next: string) => void;
  onCopyText: (text: string, msg: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onSendExcerptToE?: (excerpt: string) => void;
}

function slugifyHeading(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function MarkdownReportPanel({
  title,
  subtitle,
  value,
  emptyText,
  maxLength = 120000,
  onChange,
  onBlurSave,
  onCopyText,
  onNotify,
  onSendExcerptToE,
}: MarkdownReportPanelProps) {
  const [mode, setMode] = useState<'read' | 'edit'>('read');
  const [fullscreen, setFullscreen] = useState(false);
  const readerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!fullscreen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setFullscreen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const tocItems = useMemo(() => {
    const items: Array<{ title: string; id: string }> = [];
    for (const line of (value || '').split('\n')) {
      const m = line.match(/^# (.+)/);
      if (m) {
        const heading = m[1].trim();
        items.push({ title: heading, id: `sec-${slugifyHeading(heading)}` });
      }
    }
    return items;
  }, [value]);

  const wordCount = useMemo(() => {
    const trimmed = (value || '').trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [value]);

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '').slice(0, maxLength);
      onChange(content);
      onBlurSave(content);
      onNotify('Document importé et sauvegardé.', 'success');
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  function handlePrint() {
    setMode('read');
    window.setTimeout(() => window.print(), 140);
  }

  function handleSendSelection() {
    if (!onSendExcerptToE) return;
    const selection = window.getSelection()?.toString().trim() || '';
    if (selection.length >= 10) {
      onSendExcerptToE(selection);
      return;
    }
    // Si rien n'est sélectionné, envoie la première section / extrait indicatif
    onNotify('Sélectionnez d’abord un passage du texte avec la souris, puis cliquez ici.', 'info');
  }

  return (
    <div
      className={`bg-white border border-line overflow-hidden ${
        fullscreen ? 'fixed inset-0 z-50 flex flex-col rounded-none border-0' : 'rounded-xl shadow-[0_1px_2px_rgba(11,25,44,0.03)]'
      }`}
    >
      <div className="no-print px-5 py-3.5 border-b border-line bg-slate-50/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-navy">{title}</h2>
            <span className="text-xs text-muted font-mono tabular-nums">
              {wordCount.toLocaleString('fr-FR')} mots · ~{Math.max(1, Math.ceil(wordCount / 400))} p. ·{' '}
              {Math.max(1, Math.ceil(wordCount / 220))} min
            </span>
          </div>
          <p className="text-xs text-muted mt-0.5">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-0.5 rounded-lg bg-slate-200/70 border border-line">
            <button
              type="button"
              onClick={() => setMode('read')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'read' ? 'bg-white text-navy shadow-sm' : 'text-slate-600 hover:text-navy'
              }`}
            >
              Lecture
            </button>
            <button
              type="button"
              onClick={() => setMode('edit')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'edit' ? 'bg-white text-navy shadow-sm' : 'text-slate-600 hover:text-navy'
              }`}
            >
              Édition
            </button>
          </div>

          {onSendExcerptToE && mode === 'read' && (
            <button
              type="button"
              onClick={handleSendSelection}
              title="Envoyer la sélection vers le module E (surlignage)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-slate-100 text-xs font-semibold text-accent whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              Vers E
            </button>
          )}

          <button
            type="button"
            onClick={() => onCopyText(value || '', 'Contenu markdown copié.')}
            aria-label="Copier le markdown"
            title="Copier le markdown"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-line bg-white hover:bg-slate-100 text-navy transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <label
            title="Importer un fichier .md ou .txt"
            className="inline-flex items-center justify-center gap-1.5 px-2.5 h-8 rounded-lg border border-line bg-white hover:bg-slate-100 text-xs font-semibold text-navy cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Importer
            <input
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              onChange={handleImportFile}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            PDF
          </button>

          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            aria-label={fullscreen ? 'Quitter le plein écran' : 'Afficher en plein écran'}
            title={fullscreen ? 'Quitter le plein écran (Échap)' : 'Plein écran'}
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-line bg-white hover:bg-slate-100 text-navy transition-colors"
          >
            {fullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {mode === 'read' ? (
        <div className={`flex flex-col lg:flex-row ${fullscreen ? 'flex-1 min-h-0' : ''}`}>
          <nav
            className={`no-print lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-line bg-slate-50/40 p-4 overflow-y-auto ${
              fullscreen ? 'lg:h-full' : 'max-h-48 lg:max-h-[700px]'
            }`}
          >
            <div className="text-[11px] font-semibold text-muted mb-2">Sommaire</div>
            {tocItems.length === 0 ? (
              <p className="text-xs text-muted">Ajoutez des titres `#` pour générer le sommaire.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {tocItems.map((h) => (
                  <li key={h.id}>
                    <button
                      type="button"
                      onClick={() =>
                        document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth' })
                      }
                      className="w-full text-left py-1.5 px-2 rounded-md hover:bg-slate-200/60 font-medium text-navy truncate transition-colors"
                    >
                      {h.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>

          <div
            ref={readerRef}
            className={`print-report-root flex-1 p-6 lg:p-8 markdown-prose overflow-y-auto ${
              fullscreen ? 'h-full' : 'max-h-[700px]'
            }`}
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                h1: ({ children }) => {
                  const text = String(children);
                  return <h1 id={`sec-${slugifyHeading(text)}`}>{children}</h1>;
                },
                h2: ({ children }) => {
                  const text = String(children);
                  return <h2 id={`sec-${slugifyHeading(text)}`}>{children}</h2>;
                },
              }}
            >
              {value || emptyText}
            </ReactMarkdown>
          </div>
        </div>
      ) : (
        <div className={`p-4 bg-slate-50 ${fullscreen ? 'flex-1 min-h-0 flex flex-col' : ''}`}>
          <textarea
            value={value}
            maxLength={maxLength}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => onBlurSave(value)}
            className={`w-full p-4 text-sm font-mono bg-white border border-line rounded-lg text-slate-800 focus:outline-none focus:border-accent leading-relaxed ${
              fullscreen ? 'flex-1' : 'h-[620px]'
            }`}
          />
        </div>
      )}
    </div>
  );
}
