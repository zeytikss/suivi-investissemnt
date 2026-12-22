import { ExternalLink } from 'lucide-react';
import type { AiSourceLink } from '../lib/aiApi';

interface AiSourcesBarProps {
  sources: AiSourceLink[];
}

export function AiSourcesBar({ sources }: AiSourcesBarProps) {
  if (!sources || sources.length === 0) return null;

  return (
    <div className="no-print bg-slate-50 border border-line rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
      <span className="font-semibold text-muted shrink-0">Sources vérifiées :</span>
      {sources.map((src, idx) => {
        let label = src.title;
        if (!label) {
          try {
            label = new URL(src.url).hostname.replace(/^www\./, '');
          } catch {
            label = `Source ${idx + 1}`;
          }
        }
        return (
          <a
            key={`${src.url}-${idx}`}
            href={src.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-accent hover:underline font-medium max-w-[240px]"
          >
            <span className="truncate">{label}</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
        );
      })}
    </div>
  );
}
