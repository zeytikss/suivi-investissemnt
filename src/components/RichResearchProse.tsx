import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface RichResearchProseProps {
  markdown: string;
  compact?: boolean;
  dropCap?: boolean;
}

/**
 * Balises d'auditabilité sobres et typographiques (sans capsules ni bordures lourdes)
 */
function renderAuditTags(node: React.ReactNode): React.ReactNode {
  if (typeof node === 'string') {
    const parts = node.split(/(\[\s*V[EÉ]RIFI[EÉ]\s*\]|\[\s*ESTIM[EÉ]\s*\]|\[\s*MANQUANT\s*\])/gi);
    if (parts.length === 1) return node;
    return parts.map((part, idx) => {
      if (/^\[\s*V[EÉ]RIFI[EÉ]\s*\]$/i.test(part)) {
        return (
          <sup
            key={idx}
            title="Donnée vérifiée"
            className="ml-0.5 mr-1 text-[10px] font-medium text-emerald-700 tracking-tight whitespace-nowrap"
          >
            vérifié
          </sup>
        );
      }
      if (/^\[\s*ESTIM[EÉ]\s*\]$/i.test(part)) {
        return (
          <sup
            key={idx}
            title="Donnée estimée"
            className="ml-0.5 mr-1 text-[10px] font-medium text-amber-700 tracking-tight whitespace-nowrap"
          >
            estimé
          </sup>
        );
      }
      if (/^\[\s*MANQUANT\s*\]$/i.test(part)) {
        return (
          <sup
            key={idx}
            title="Donnée manquante"
            className="ml-0.5 mr-1 text-[10px] font-medium text-rose-700 underline decoration-dotted underline-offset-2 whitespace-nowrap"
          >
            manquant
          </sup>
        );
      }
      return part;
    });
  }
  if (Array.isArray(node)) {
    return node.map((child, i) => <React.Fragment key={i}>{renderAuditTags(child)}</React.Fragment>);
  }
  return node;
}

export function RichResearchProse({
  markdown,
  compact = false,
  dropCap = false,
}: RichResearchProseProps) {
  if (!markdown || !markdown.trim()) return null;
  let firstParagraphSeen = false;

  return (
    <div
      className={
        compact
          ? 'text-[13.5px] leading-[1.7] text-stone-700'
          : 'text-[15px] leading-[1.78] text-stone-700'
      }
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h2: ({ children }) => (
            <h4 className="font-editorial text-[22px] font-medium text-navy mt-8 mb-3 pt-2 tracking-tight">
              {renderAuditTags(children)}
            </h4>
          ),
          h3: ({ children }) => (
            <h5 className="text-[13px] font-semibold text-navy mt-6 mb-2 tracking-tight">
              {renderAuditTags(children)}
            </h5>
          ),
          p: ({ children }) => {
            const applyCap = dropCap && !firstParagraphSeen;
            firstParagraphSeen = true;
            return (
              <p
                className={`mb-4 max-w-[70ch] ${
                  applyCap
                    ? 'first-letter:font-editorial first-letter:text-[3.1rem] first-letter:font-medium first-letter:text-navy first-letter:float-left first-letter:mr-2.5 first-letter:leading-[0.88] first-letter:mt-1'
                    : ''
                }`}
              >
                {renderAuditTags(children)}
              </p>
            );
          },
          ul: ({ children }) => (
            <ul className="mb-4 space-y-2 max-w-[70ch] list-none pl-0">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-4 pl-5 space-y-2 list-decimal marker:text-stone-400 marker:font-mono marker:text-xs max-w-[70ch]">
              {children}
            </ol>
          ),
          li: ({ children }) => (
            <li className="relative pl-4 before:content-['–'] before:absolute before:left-0 before:text-stone-400">
              {renderAuditTags(children)}
            </li>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-navy">{renderAuditTags(children)}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-6 py-4 px-5 bg-[#f7f5f0] border-t border-b border-stone-200 font-editorial italic text-[17px] leading-relaxed text-navy max-w-[66ch]">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="my-6 overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px] min-w-[480px] tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-stone-300 text-stone-500 text-[11px] font-medium">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-stone-200/70">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-[#f7f5f0]/60 transition-colors">{children}</tr>,
          th: ({ children }) => (
            <th className="py-2.5 pr-4 first:pl-0 font-semibold text-navy whitespace-nowrap">
              {renderAuditTags(children)}
            </th>
          ),
          td: ({ children }) => (
            <td className="py-3 pr-4 first:pl-0 text-stone-700 align-top leading-snug">
              {renderAuditTags(children)}
            </td>
          ),
          code: ({ children }) => (
            <code className="px-1.5 py-0.5 rounded bg-stone-100 text-navy font-mono text-[12px]">
              {children}
            </code>
          ),
          hr: () => <hr className="my-8 border-stone-200" />,
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
