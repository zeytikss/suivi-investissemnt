import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Une erreur inattendue est survenue.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Erreur interface capturée :', error);
  }

  render() {
    if (this.state.hasError) {
      let readable = 'Une erreur inattendue a interrompu l’affichage.';
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; operationType?: string; path?: string };
        if (parsed.error) {
          readable = `Accès aux données refusé ou impossible (${parsed.operationType ?? 'opération'} sur ${parsed.path ?? 'ressource'}).`;
        }
      } catch {
        if (this.state.message && this.state.message.length < 180) {
          readable = this.state.message;
        }
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-surface p-6">
          <div className="max-w-md w-full bg-white border border-line rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-danger">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-base font-bold text-navy">Incident d'affichage</h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{readable}</p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Recharger l'application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
