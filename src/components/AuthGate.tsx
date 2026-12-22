import { useState } from 'react';
import { ArrowRight, BarChart3, Bookmark, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogin() {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setError('La fenêtre de connexion a été fermée avant validation.');
      } else {
        setError('Connexion impossible pour le moment. Veuillez réessayer.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col lg:flex-row">
      <div className="flex-1 flex flex-col justify-between p-8 lg:p-14 bg-white border-b lg:border-b-0 lg:border-r border-line">
        <div>
          <div className="font-display text-lg font-bold tracking-tight text-navy">
            Pilotage investissement
          </div>
        </div>

        <div className="max-w-lg py-12 lg:py-0 space-y-6">
          <div className="text-xs font-medium text-muted">
            4 familles d'actifs · bénéfices · actifs · fonds propres · promesse
          </div>
          <h1 className="font-display text-3xl lg:text-4xl font-bold text-navy leading-tight tracking-tight">
            Un poste de pilotage rigoureux pour vos investissements actions
          </h1>
          <p className="text-base text-slate-600 leading-relaxed">
            Centralisez votre portefeuille multi-devises consolidé en EUR, vos watchlists, vos screenings archivés, vos thèses d'investissement, vos valorisations et votre suivi trimestriel dans un espace privé synchronisé dans le cloud.
          </p>

          <div className="pt-2 space-y-3">
            <button
              onClick={handleLogin}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )}
              <span>{loading ? 'Connexion en cours…' : 'Se connecter avec Google'}</span>
            </button>
            {error && <p className="text-xs text-danger font-medium">{error}</p>}
            <p className="text-xs text-muted flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-ok shrink-0" />
              Vos données sont strictement isolées et accessibles uniquement via votre compte.
            </p>
          </div>
        </div>

        <div className="text-xs text-muted">
          Cours et taux de change gratuits actualisés à la demande
        </div>
      </div>

      <div className="lg:w-[46%] p-8 lg:p-14 flex items-center justify-center bg-surface">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-2 pb-5 border-b border-line">
            <div className="flex items-center gap-2.5 text-navy font-display font-semibold text-sm">
              <BarChart3 className="w-4 h-4 text-accent" />
              <span>Portefeuille multi-devises consolidé</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed pl-6.5">
              Import Excel ou CSV avec choix fusionner ou remplacer, PRU et +/- latente calculés automatiquement dans chaque devise d'origine avec total consolidé en EUR.
            </p>
          </div>

          <div className="space-y-2 pb-5 border-b border-line">
            <div className="flex items-center gap-2.5 text-navy font-display font-semibold text-sm">
              <Bookmark className="w-4 h-4 text-accent" />
              <span>Watchlists multiples et screening archivé</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed pl-6.5">
              Recherche mondiale par autocomplétion, évaluation selon la famille d'actif, historique détaillé de chaque critère et envoi direct vers la watchlist de votre choix.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2.5 text-navy font-display font-semibold text-sm">
              <FileText className="w-4 h-4 text-accent" />
              <span>Thèses, valorisation et suivi trimestriel</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed pl-6.5">
              Rapports deep dive exportables en PDF, 7 indicateurs de valorisation et historique trimestriel conservant les valeurs exactes des KPI et kill switches.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
