import type {
  CompanyRecord,
  QuarterlySnapshot,
  ScreeningRecord,
  WatchlistRecord,
} from '../types/app';

const REPORT_GOOGL = `# 1. Verdict et variant perception
**Décision : cœur de portefeuille (sizing prévu 10 %)** | Famille : **Bénéfices**

Alphabet combine une domination mondiale sur la recherche et la vidéo (YouTube) avec une plateforme cloud rentable en forte croissance.

> Le marché craint une érosion durable de la publicité liée à l'IA. En réalité, l'infrastructure TPU propriétaire et la distribution mondiale préservent les marges et la génération de FCF.

# 2. Moteur économique
- **Google Services** : recherche, YouTube et abonnements grand public.
- **Google Cloud** : infrastructure cloud et solutions d'IA pour entreprises.
- **Other Bets** : Waymo (traité en upsell séparé).

# 3. Audit comptable
Retraiter les gains et pertes non-cash sur participations non cotées. Les SBC sont intégralement compensées par les rachats d'actions nets.

# 4. Gouvernance et promesses
Alignement élevé des fondateurs et discipline croissante sur les coûts opérationnels et l'allocation du capital.

# 5. Risques 3 couches
1. Risque opérationnel : évolution de la monétisation des requêtes conversationnelles.
2. Risque financier : faible grâce à une trésorerie nette confortable.
3. Risque externe : procédures réglementaires antitrust.

# 6. Valorisation adaptée
Approche principale par **FCF normalisé** avec un rendement 5 ans conservateur attractif.

# 7. Synthèse 1 page
Dossier solide offrant un bon équilibre entre croissance du cash-flow et qualité de bilan.`;

export function buildDemoSeed(ownerId: string): {
  companies: CompanyRecord[];
  snapshots: QuarterlySnapshot[];
  watchlists: WatchlistRecord[];
  screenings: ScreeningRecord[];
} {
  const nowLabel = 'Exemple initial';

  const companies: CompanyRecord[] = [
    {
      id: 'googl',
      ownerId,
      ticker: 'GOOGL',
      name: 'Alphabet',
      currency: 'USD',
      family: 'Bénéfices',
      sector: 'Technologie',
      inPortfolio: true,
      qty: 120,
      pru: 148.5,
      currentPrice: 192.4,
      changePercent: 0.85,
      lastPriceUpdate: nowLabel,
      targetSizing: 10,
      moat: 'Écosystème mondial Search, YouTube et Android protégé par de puissants effets de réseau. Infrastructure TPU propriétaire réduisant le coût d’inférence.',
      bearCase: 'Pression sur les marges publicitaires et Capex IA durablement élevé. Scénario bear jugé cyclique à horizon 10 ans.',
      bearType: 'cyclique',
      upsell: 'Montée en puissance commerciale de Waymo et accélération cloud IA.',
      valMethod: 'fcf',
      valParams: [
        { id: 'growth', label: 'Croissance 5 ans (%)', auto: 12.5, override: null, justification: '', date: '' },
        { id: 'margin', label: 'Marge FCF cible (%)', auto: 24.0, override: null, justification: '', date: '' },
        { id: 'discount', label: 'Taux d’actualisation (%)', auto: 9.5, override: null, justification: '', date: '' },
        { id: 'multiple', label: 'Multiple terminal (x)', auto: 20.0, override: null, justification: '', date: '' },
      ],
      savedValuation: {
        date: '2026-12-20',
        methodLabel: 'FCF normalisé',
        bearVal: 175.0,
        baseVal: 238.5,
        bullVal: 304.0,
        bearCagr: 7.4,
        baseCagr: 13.8,
        bullCagr: 19.6,
      },
      reportMd: REPORT_GOOGL,
      killSwitches: [
        { id: 'ks1', name: 'Part de marché search', value: '89,4 %', threshold: '< 82 %', status: 'vert', log: [] },
        { id: 'ks2', name: 'Croissance Google Cloud', value: '+31 %', threshold: '< 15 %', status: 'vert', log: [] },
        { id: 'ks3', name: 'Capex / CA', value: '27,5 %', threshold: '> 32 % sans ROI', status: 'orange', log: [] },
      ],
    },
    {
      id: 'mc-pa',
      ownerId,
      ticker: 'MC.PA',
      name: 'LVMH',
      currency: 'EUR',
      family: 'Bénéfices',
      sector: 'Consommation',
      inPortfolio: true,
      qty: 18,
      pru: 640.0,
      currentPrice: 682.5,
      changePercent: 0.42,
      lastPriceUpdate: nowLabel,
      targetSizing: 10,
      moat: 'Portefeuille inégalable de maisons de luxe centenaires (Louis Vuitton, Dior, Tiffany) avec pouvoir de prix structurel et distribution intégrée.',
      bearCase: 'Ralentissement prolongé de la consommation en Chine pesant sur les marges opérationnelles sur 18 à 24 mois.',
      bearType: 'cyclique',
      upsell: 'Redressement de Tiffany et montée en puissance des expériences hôtelières.',
      valMethod: 'owner_earnings',
      valParams: [
        { id: 'growth', label: 'Croissance 5 ans (%)', auto: 8.5, override: null, justification: '', date: '' },
        { id: 'margin', label: 'Marge op. cible (%)', auto: 25.0, override: null, justification: '', date: '' },
        { id: 'discount', label: 'Taux d’actualisation (%)', auto: 9.0, override: null, justification: '', date: '' },
        { id: 'multiple', label: 'Multiple terminal (x)', auto: 22.0, override: null, justification: '', date: '' },
      ],
      savedValuation: {
        date: '2026-12-19',
        methodLabel: 'owner earnings',
        bearVal: 585.0,
        baseVal: 765.0,
        bullVal: 940.0,
        bearCagr: 3.1,
        baseCagr: 9.2,
        bullCagr: 14.5,
      },
      reportMd: `# 1. Verdict et variant perception\n**Famille : Bénéfices** — valorisation principale par **owner earnings**.\n\nLVMH traverse un creux cyclique dans la mode et maroquinerie tout en préservant des flux de trésorerie très élevés.`,
      killSwitches: [
        { id: 'ks-mc1', name: 'Croissance organique mode', value: '-2 %', threshold: '< -8 % sur 3 trimestres', status: 'orange', log: [] },
        { id: 'ks-mc2', name: 'Marge opérationnelle groupe', value: '23,1 %', threshold: '< 19 %', status: 'vert', log: [] },
      ],
    },
    {
      id: 'tpl',
      ownerId,
      ticker: 'TPL',
      name: 'Texas Pacific Land',
      currency: 'USD',
      family: 'Actifs',
      sector: 'Énergie',
      inPortfolio: true,
      qty: 12,
      pru: 810.0,
      currentPrice: 1125.0,
      changePercent: -0.31,
      lastPriceUpdate: nowLabel,
      targetSizing: 5,
      moat: 'Actifs fonciers et redevances pétrolières irremplaçables dans le bassin permien, sans Capex de forage et avec une marge opérationnelle exceptionnelle.',
      bearCase: 'Baisse prolongée du baril réduisant temporairement les flux de redevances. Les terres restent intactes.',
      bearType: 'cyclique',
      upsell: 'Expansion des services d’eau et projets de centres de données sur les terrains.',
      valMethod: 'nav_sotp',
      valParams: [
        { id: 'growth', label: 'Croissance 5 ans (%)', auto: 9.0, override: null, justification: '', date: '' },
        { id: 'margin', label: 'Marge cible (%)', auto: 68.0, override: null, justification: '', date: '' },
        { id: 'discount', label: 'Taux d’actualisation (%)', auto: 9.0, override: null, justification: '', date: '' },
        { id: 'multiple', label: 'Multiple terminal (x)', auto: 1.05, override: null, justification: '', date: '' },
      ],
      savedValuation: {
        date: '2026-12-18',
        methodLabel: 'NAV / SOTP',
        bearVal: 860.0,
        baseVal: 1210.0,
        bullVal: 1490.0,
        bearCagr: 3.1,
        baseCagr: 9.8,
        bullCagr: 15.2,
      },
      reportMd: `# 1. Verdict et variant perception\n**Famille : Actifs** — valorisation par **NAV / SOTP**.\n\nTexas Pacific Land détient des droits de redevance uniques dans le bassin permien avec une rentabilité quasi pure sur les volumes produits.`,
      killSwitches: [
        { id: 'ks-tpl1', name: 'Volumes de redevances', value: '+8,2 %', threshold: '< -10 % sur 2 trimestres', status: 'vert', log: [] },
        { id: 'ks-tpl2', name: 'Trésorerie nette', value: '520 M$', threshold: 'Endettement net > 1x', status: 'vert', log: [] },
      ],
    },
    {
      id: 'nu',
      ownerId,
      ticker: 'NU',
      name: 'Nu Holdings',
      currency: 'USD',
      family: 'Fonds propres',
      sector: 'Finance',
      inPortfolio: true,
      qty: 950,
      pru: 10.2,
      currentPrice: 12.85,
      changePercent: 1.15,
      lastPriceUpdate: nowLabel,
      targetSizing: 5,
      moat: 'Plateforme bancaire 100 % digitale à coût de service très inférieur aux banques traditionnelles en Amérique latine.',
      bearCase: 'Dégradation du cycle de crédit au Brésil pesant sur les NPL et le multiple P-TBV.',
      bearType: 'cyclique',
      upsell: 'Montée en puissance rentable du Mexique et de la Colombie.',
      valMethod: 'ptbv',
      valParams: [
        { id: 'growth', label: 'Croissance 5 ans (%)', auto: 20.0, override: null, justification: '', date: '' },
        { id: 'margin', label: 'ROE cible (%)', auto: 25.0, override: null, justification: '', date: '' },
        { id: 'discount', label: 'Taux d’actualisation (%)', auto: 12.5, override: null, justification: '', date: '' },
        { id: 'multiple', label: 'Multiple terminal (x)', auto: 3.1, override: null, justification: '', date: '' },
      ],
      savedValuation: {
        date: '2026-12-17',
        methodLabel: 'TBV / P-TBV',
        bearVal: 9.8,
        baseVal: 16.4,
        bullVal: 22.5,
        bearCagr: 5.2,
        baseCagr: 14.9,
        bullCagr: 21.8,
      },
      reportMd: `# 1. Verdict et variant perception\n**Famille : Fonds propres** — valorisation par **TBV / P-TBV**.\n\nNu Holdings conserve un avantage coût structurel et un ROE supérieur à 25 %.`,
      killSwitches: [
        { id: 'ks-nu1', name: 'Ratio NPL 90+ jours', value: '7,3 %', threshold: '> 8,5 %', status: 'orange', log: [] },
        { id: 'ks-nu2', name: 'ROE', value: '32 %', threshold: '< 18 % durablement', status: 'vert', log: [] },
      ],
    },
    {
      id: 'meli',
      ownerId,
      ticker: 'MELI',
      name: 'MercadoLibre',
      currency: 'USD',
      family: 'Promesse',
      sector: 'Technologie',
      inPortfolio: true,
      qty: 5,
      pru: 1710.0,
      currentPrice: 1965.0,
      changePercent: 0.62,
      lastPriceUpdate: nowLabel,
      targetSizing: 2,
      moat: 'Écosystème intégré commerce en ligne, logistique et services financiers (Mercado Pago) dominant en Amérique latine.',
      bearCase: 'Concurrence agressive et pression macroéconomique dans les pays émergents.',
      bearType: 'cyclique',
      upsell: 'Croissance de la régie publicitaire Mercado Ads et du crédit commerçant.',
      valMethod: 'arr',
      valParams: [
        { id: 'growth', label: 'Croissance 5 ans (%)', auto: 22.0, override: null, justification: '', date: '' },
        { id: 'margin', label: 'Marge op. cible (%)', auto: 14.0, override: null, justification: '', date: '' },
        { id: 'discount', label: 'Taux d’actualisation (%)', auto: 11.5, override: null, justification: '', date: '' },
        { id: 'multiple', label: 'Multiple terminal (x)', auto: 5.5, override: null, justification: '', date: '' },
      ],
      savedValuation: {
        date: '2026-12-19',
        methodLabel: 'CA / ARR',
        bearVal: 1580.0,
        baseVal: 2390.0,
        bullVal: 3050.0,
        bearCagr: 4.8,
        baseCagr: 13.5,
        bullCagr: 20.1,
      },
      reportMd: `# 1. Verdict et variant perception\n**Famille : Promesse** — valorisation par **CA / ARR**.\n\nL'écosystème logistique et paiement renforce durablement la rétention des vendeurs et acheteurs.`,
      killSwitches: [
        { id: 'ks-meli1', name: 'Croissance organique CA', value: '+35 %', threshold: '< 18 %', status: 'vert', log: [] },
        { id: 'ks-meli2', name: 'Marge opérationnelle', value: '12,6 %', threshold: '< 8 %', status: 'vert', log: [] },
      ],
    },
  ];

  const snapshots: QuarterlySnapshot[] = [
    {
      id: 'snap-googl-t3',
      ownerId,
      companyId: 'googl',
      date: '2026-10-29',
      quarter: 'T3 2026',
      price: 178.2,
      currency: 'USD',
      guidance: 'maintenue',
      impact: 'intacte',
      comment: 'Excellente dynamique cloud, vigilance maintenue sur la trajectoire du Capex serveurs.',
      kpis: [
        { name: 'Croissance CA', value: '+14,0 %' },
        { name: 'Marge FCF', value: '25,8 %' },
        { name: 'ROCE', value: '28,9 %' },
        { name: 'Dette nette / FCF', value: '-1,1x' },
      ],
      killSwitches: [
        { name: 'Part de marché search', value: '89,4 %', threshold: '< 82 %', status: 'vert' },
        { name: 'Croissance Google Cloud', value: '+31 %', threshold: '< 15 %', status: 'vert' },
        { name: 'Capex / CA', value: '27,5 %', threshold: '> 32 % sans ROI', status: 'orange' },
      ],
    },
    {
      id: 'snap-googl-t2',
      ownerId,
      companyId: 'googl',
      date: '2026-07-24',
      quarter: 'T2 2026',
      price: 171.5,
      currency: 'USD',
      guidance: 'relevée',
      impact: 'renforcée',
      comment: 'Bonne maîtrise des coûts opérationnels et croissance publicitaire résiliente.',
      kpis: [
        { name: 'Croissance CA', value: '+13,2 %' },
        { name: 'Marge FCF', value: '26,4 %' },
        { name: 'ROCE', value: '28,1 %' },
        { name: 'Dette nette / FCF', value: '-1,0x' },
      ],
      killSwitches: [
        { name: 'Part de marché search', value: '90,1 %', threshold: '< 82 %', status: 'vert' },
        { name: 'Croissance Google Cloud', value: '+29 %', threshold: '< 15 %', status: 'vert' },
        { name: 'Capex / CA', value: '24,1 %', threshold: '> 32 % sans ROI', status: 'vert' },
      ],
    },
    {
      id: 'snap-tpl-t3',
      ownerId,
      companyId: 'tpl',
      date: '2026-11-05',
      quarter: 'T3 2026',
      price: 1090.0,
      currency: 'USD',
      guidance: 'maintenue',
      impact: 'intacte',
      comment: 'Progression régulière des volumes d’eau et bilan sans dette.',
      kpis: [
        { name: 'Production / revenus', value: '+11 %' },
        { name: 'Marge brute', value: '86 %' },
        { name: 'NAV estimée', value: '1 180 $' },
        { name: 'Trésorerie nette', value: '520 M$' },
      ],
      killSwitches: [
        { name: 'Volumes de redevances', value: '+8,2 %', threshold: '< -10 % sur 2 trimestres', status: 'vert' },
        { name: 'Trésorerie nette', value: '520 M$', threshold: 'Endettement net > 1x', status: 'vert' },
      ],
    },
    {
      id: 'snap-nu-t3',
      ownerId,
      companyId: 'nu',
      date: '2026-11-13',
      quarter: 'T3 2026',
      price: 13.1,
      currency: 'USD',
      guidance: 'maintenue',
      impact: 'intacte',
      comment: 'Excellente rentabilité des fonds propres, surveillance des NPL en Amérique latine.',
      kpis: [
        { name: 'ROE', value: '32 %' },
        { name: 'Ratio NPL', value: '7,3 %' },
        { name: 'Ratio CET1', value: '14,8 %' },
        { name: 'Croissance TBV', value: '+24 %' },
      ],
      killSwitches: [
        { name: 'Ratio NPL 90+ jours', value: '7,3 %', threshold: '> 8,5 %', status: 'orange' },
        { name: 'ROE', value: '32 %', threshold: '< 18 % durablement', status: 'vert' },
      ],
    },
    {
      id: 'snap-meli-t3',
      ownerId,
      companyId: 'meli',
      date: '2026-11-06',
      quarter: 'T3 2026',
      price: 1890.0,
      currency: 'USD',
      guidance: 'relevée',
      impact: 'renforcée',
      comment: 'Gain de parts de marché au Brésil et au Mexique.',
      kpis: [
        { name: 'Croissance CA / ARR', value: '+35 %' },
        { name: 'Marge brute', value: '46,2 %' },
        { name: 'Marge op.', value: '12,6 %' },
        { name: 'SBC / CA', value: '1,4 %' },
      ],
      killSwitches: [
        { name: 'Croissance organique CA', value: '+35 %', threshold: '< 18 %', status: 'vert' },
        { name: 'Marge opérationnelle', value: '12,6 %', threshold: '< 8 %', status: 'vert' },
      ],
    },
  ];

  const watchlists: WatchlistRecord[] = [
    {
      id: 'wl-prio',
      ownerId,
      name: 'Idées prioritaires',
      items: [
        {
          ticker: 'ASML.AS',
          name: 'ASML Holding',
          family: 'Bénéfices',
          sector: 'Technologie',
          price: 685.0,
          currency: 'EUR',
          verdict: 'deep dive à lancer',
          date: '2026-12-18',
        },
        {
          ticker: 'HLMA.L',
          name: 'Halma',
          family: 'Bénéfices',
          sector: 'Industrie',
          price: 27.4,
          currency: 'GBP',
          verdict: 'qualité exceptionnelle',
          date: '2026-12-15',
        },
      ],
    },
    {
      id: 'wl-repli',
      ownerId,
      name: 'À surveiller sur repli',
      items: [
        {
          ticker: 'DDOG',
          name: 'Datadog',
          family: 'Promesse',
          sector: 'Technologie',
          price: 138.5,
          currency: 'USD',
          verdict: 'attendre détente multiple',
          date: '2026-12-12',
        },
      ],
    },
  ];

  const screenings: ScreeningRecord[] = [
    {
      id: 'scr-asml',
      ownerId,
      date: '2026-12-18',
      ticker: 'ASML.AS',
      name: 'ASML Holding',
      family: 'Bénéfices',
      sector: 'Technologie',
      price: 685.0,
      currency: 'EUR',
      bearType: 'cyclique',
      verdict: 'oui',
      status: 'envoyé en watchlist',
      notes: 'Monopole lithographie EUV, carnet de commandes solide malgré le cycle semi-conducteurs.',
      criteria: [
        { label: 'Croissance du CA ≥ 10 %/an', status: 'oui', value: '+12,4 %' },
        { label: 'Croissance du FCF normalisé ≥ 10 %/an', status: 'oui', value: '+14,1 %' },
        { label: 'ROCE moyen ≥ 15 %', status: 'oui', value: '36 %' },
        { label: 'Dette nette / FCF < 5x', status: 'oui', value: 'trésorerie nette' },
        { label: 'Dilution nette ≤ 0 %', status: 'oui', value: '-1,1 %' },
        { label: 'Marge FCF moyenne > 10 %', status: 'oui', value: '27 %' },
      ],
    },
    {
      id: 'scr-ddog',
      ownerId,
      date: '2026-12-12',
      ticker: 'DDOG',
      name: 'Datadog',
      family: 'Promesse',
      sector: 'Technologie',
      price: 138.5,
      currency: 'USD',
      bearType: 'structurel',
      verdict: 'non',
      status: 'archivé',
      notes: 'Bonne exécution produit mais SBC trop élevées à surveiller avant un deep dive.',
      criteria: [
        { label: 'Croissance organique CA ou ARR ≥ 20 %', status: 'oui', value: '+25 %' },
        { label: 'Marge brute élevée et résiliente', status: 'oui', value: '81 %' },
        { label: 'Trajectoire de marge opérationnelle', status: 'limite', value: 'en hausse' },
        { label: 'Trésorerie et absence de risque de liquidité', status: 'oui', value: 'solide' },
        { label: 'Maîtrise de la dilution et des SBC', status: 'non', value: 'SBC élevés' },
      ],
    },
  ];

  return { companies, snapshots, watchlists, screenings };
}
