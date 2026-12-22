import { CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;

  const isError = toast.tone === 'error';
  const isSuccess = toast.tone === 'success';

  return (
    <div
      role="status"
      className={`no-print fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-lg text-xs font-medium shadow-md border animate-view max-w-sm ${
        isError
          ? 'bg-red-950 text-white border-red-800'
          : isSuccess
            ? 'bg-navy text-white border-slate-700'
            : 'bg-navy text-white border-slate-700'
      }`}
    >
      {isError ? (
        <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />
      ) : (
        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
      )}
      <span className="leading-snug">{toast.text}</span>
      <button
        onClick={onDismiss}
        aria-label="Fermer la notification"
        className="ml-1 text-slate-400 hover:text-white transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
