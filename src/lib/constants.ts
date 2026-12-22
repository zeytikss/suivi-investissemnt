import type { AssetFamily, ValMethodKey, ValParam } from '../types/app';

export const ASSET_FAMILIES: AssetFamily[] = [
  'Bénéfices',
  'Actifs',
  'Fonds propres',
  'Promesse',
];

export const SECTORS: string[] = [
  'Technologie',
  'Finance',
  'Énergie',
  'Santé',
  'Industrie',
  'Consommation',
  'Immobilier',
  'Services aux collectivités',
  'Télécoms',
  'Matériaux',
];

export const TARGET_SIZINGS: Array<2 | 5 | 10> = [2, 5, 10];

export const FAMILY_COLORS: Record<AssetFamily, string> = {
  Bénéfices: '#1E3A5F',
  Actifs: '#D97706',
  'Fonds propres': '#059669',
  Promesse: '#6D28D9',
};

export const FAMILY_FORBIDDEN: Record<AssetFamily, string> = {
  Bénéfices: 'Éviter le PER brut non retraité des éléments non-cash et des SBC.',
  Actifs: 'Éviter le PER classique : privilégier NAV, SOTP et coût de production.',
  'Fonds propres': 'Éviter EV/EBITDA et dette nette / FCF : privilégier ROE, TBV et P-TBV.',
  Promesse: 'Éviter le PER : privilégier croissance CA/ARR, marge brute et dilution.',
};

export const SCREEN_CRITERIA_BY_FAMILY: Record<AssetFamily, Array<{ id: string; label: string }>> = {
  Bénéfices: [
    { id: 'rev_g', label: 'Croissance du CA ≥ 10 %/an' },
    { id: 'fcf_g', label: 'Croissance du FCF normalisé ≥ 10 %/an' },
    { id: 'roce', label: 'ROCE moyen ≥ 15 %' },
    { id: 'nd_fcf', label: 'Dette nette / FCF < 5x' },
    { id: 'dil', label: 'Dilution nette ≤ 0 %' },
    { id: 'fcf_m', label: 'Marge FCF moyenne > 10 %' },
    { id: 'fcf_conv', label: 'Conversion FCF / RN ≥ 80 %' },
  ],
  Actifs: [
    { id: 'nav_disc', label: 'Décote sur NAV conservatrice ≥ 20 %' },
    { id: 'reserves', label: 'Qualité et durée de vie des actifs' },
    { id: 'cost_q', label: 'Coût de production compétitif' },
    { id: 'bilan', label: 'Solidité du bilan (faible endettement)' },
    { id: 'capex', label: 'Discipline sur le Capex de maintenance' },
  ],
  'Fonds propres': [
    { id: 'roe', label: 'ROE durable ≥ 15 %' },
    { id: 'npl', label: 'Qualité de crédit (NPL et couverture)' },
    { id: 'cet1', label: 'Ratio de solvabilité CET1 solide' },
    { id: 'tbv_g', label: 'Croissance de la TBV ≥ 10 %/an' },
    { id: 'ptbv', label: 'Multiple P-TBV attractif face au ROE' },
  ],
  Promesse: [
    { id: 'arr_g', label: 'Croissance organique CA ou ARR ≥ 20 %' },
    { id: 'gm', label: 'Marge brute élevée et résiliente' },
    { id: 'r40', label: 'Trajectoire de marge opérationnelle' },
    { id: 'runway', label: 'Trésorerie et absence de risque de liquidité' },
    { id: 'sbc', label: 'Maîtrise de la dilution et des SBC' },
  ],
};

export const KPI_TEMPLATES_BY_FAMILY: Record<AssetFamily, string[]> = {
  Bénéfices: ['Croissance CA', 'Marge FCF', 'ROCE', 'Dette nette / FCF'],
  Actifs: ['Production / revenus', 'Marge brute', 'NAV estimée', 'Trésorerie nette'],
  'Fonds propres': ['ROE', 'Ratio NPL', 'Ratio CET1', 'Croissance TBV'],
  Promesse: ['Croissance CA / ARR', 'Marge brute', 'Marge op.', 'SBC / CA'],
};

export interface ValMethodMeta {
  label: string;
  recommended: AssetFamily[];
  warning: Partial<Record<AssetFamily, string>>;
  factor: number;
}

export const VAL_METHODS: Record<ValMethodKey, ValMethodMeta> = {
  fcf: {
    label: 'FCF normalisé',
    recommended: ['Bénéfices'],
    warning: {
      Actifs: 'Attention : le FCF normalisé est moins pertinent sur une société d’actifs cyclique (préférez NAV / SOTP).',
      'Fonds propres': 'Attention : pour les banques et assureurs, privilégiez TBV / P-TBV.',
      Promesse: 'Attention : si la rentabilité n’est pas encore mature, privilégiez CA / ARR.',
    },
    factor: 1.0,
  },
  owner_earnings: {
    label: 'owner earnings',
    recommended: ['Bénéfices'],
    warning: {
      Actifs: 'Attention : préférez NAV / SOTP pour valoriser les actifs physiques.',
      'Fonds propres': 'Attention : privilégiez TBV / P-TBV pour le secteur financier.',
      Promesse: 'Attention : privilégiez CA / ARR pour les sociétés de promesse.',
    },
    factor: 0.98,
  },
  per: {
    label: 'BPA / PER',
    recommended: ['Bénéfices'],
    warning: {
      Actifs: 'Attention : le PER est trompeur sur les valeurs cycliques d’actifs (préférez NAV / SOTP).',
      'Fonds propres': 'Attention : TBV / P-TBV est généralement mieux adapté aux bilans financiers.',
      Promesse: 'Attention : le PER n’est pas pertinent pour les sociétés en phase d’investissement.',
    },
    factor: 1.01,
  },
  ptbv: {
    label: 'TBV / P-TBV',
    recommended: ['Fonds propres'],
    warning: {
      Bénéfices: 'Attention : le P-TBV ignore la valeur des actifs immatériels (préférez FCF normalisé ou owner earnings).',
      Actifs: 'Attention : pour une société d’actifs, privilégiez NAV / SOTP.',
      Promesse: 'Attention : le P-TBV est inadapté aux sociétés en forte croissance.',
    },
    factor: 0.99,
  },
  arr: {
    label: 'CA / ARR',
    recommended: ['Promesse'],
    warning: {
      Bénéfices: 'Attention : sur une entreprise mature, préférez FCF normalisé ou BPA / PER.',
      Actifs: 'Attention : le multiple de CA / ARR est inadapté aux sociétés d’actifs.',
      'Fonds propres': 'Attention : privilégiez TBV / P-TBV pour les banques et assureurs.',
    },
    factor: 1.04,
  },
  nav_sotp: {
    label: 'NAV / SOTP',
    recommended: ['Actifs'],
    warning: {
      Bénéfices: 'Attention : sauf conglomérat complexe, préférez FCF normalisé ou owner earnings.',
      'Fonds propres': 'Attention : privilégiez TBV / P-TBV pour les institutions financières.',
      Promesse: 'Attention : la NAV est inadaptée aux entreprises asset-light en croissance.',
    },
    factor: 0.97,
  },
  ebitda: {
    label: 'EBITDA / EV-EBITDA',
    recommended: ['Bénéfices', 'Actifs'],
    warning: {
      'Fonds propres': 'Attention : EV/EBITDA est inapplicable aux banques et assureurs (la dette est leur matière première).',
      Promesse: 'Attention : privilégiez CA / ARR tant que l’EBITDA n’est pas normalisé.',
    },
    factor: 1.0,
  },
};

export const DEFAULT_FX_RATES_TO_EUR: Record<string, number> = {
  EUR: 1,
  USD: 0.92,
  GBP: 1.18,
  CHF: 1.06,
  JPY: 0.0061,
  CAD: 0.67,
  SEK: 0.088,
  DKK: 0.134,
  NOK: 0.086,
  HKD: 0.118,
  AUD: 0.6,
};

// Bornes synchronisées avec firebase-blueprint.json et firestore.rules
export const LIMITS = {
  tickerMax: 24,
  tickerPattern: /^[A-Z0-9.\-^=]+$/,
  nameMax: 120,
  currencyMax: 5,
  currencyPattern: /^[A-Z]{3,5}$/,
  sectorMax: 50,
  moatMax: 3000,
  bearCaseMax: 3000,
  upsellMax: 1000,
  reportMdMax: 120000,
  thesisMdMax: 100000,
  documentsMax: 25,
  advancedAnalysesMax: 40,
  commentMax: 3000,
  notesMax: 2000,
  watchlistNameMax: 80,
  watchlistItemsMax: 100,
  killSwitchesMax: 5,
  valParamsMax: 10,
  kpisMax: 20,
  criteriaMax: 20,
  quarterMax: 30,
  dateMax: 20,
  lastPriceUpdateMax: 40,
  customPromptTitleMax: 120,
  customPromptSubtitleMax: 240,
  customPromptCategoryMax: 40,
  customPromptTemplateMax: 12000,
  customPromptInputLabelMax: 120,
  customPromptInputPlaceholderMax: 200,
} as const;

export function defaultValParamsForFamily(family: AssetFamily): ValParam[] {
  if (family === 'Fonds propres') {
    return [
      { id: 'growth', label: 'Croissance 5 ans (%)', auto: 14, override: null, justification: '', date: '' },
      { id: 'margin', label: 'ROE cible (%)', auto: 18, override: null, justification: '', date: '' },
      { id: 'discount', label: 'Taux d’actualisation (%)', auto: 11, override: null, justification: '', date: '' },
      { id: 'multiple', label: 'Multiple terminal (x)', auto: 2.2, override: null, justification: '', date: '' },
    ];
  }
  if (family === 'Actifs') {
    return [
      { id: 'growth', label: 'Croissance 5 ans (%)', auto: 7, override: null, justification: '', date: '' },
      { id: 'margin', label: 'Marge cible (%)', auto: 35, override: null, justification: '', date: '' },
      { id: 'discount', label: 'Taux d’actualisation (%)', auto: 9.5, override: null, justification: '', date: '' },
      { id: 'multiple', label: 'Multiple terminal (x)', auto: 1.0, override: null, justification: '', date: '' },
    ];
  }
  if (family === 'Promesse') {
    return [
      { id: 'growth', label: 'Croissance 5 ans (%)', auto: 22, override: null, justification: '', date: '' },
      { id: 'margin', label: 'Marge op. cible (%)', auto: 15, override: null, justification: '', date: '' },
      { id: 'discount', label: 'Taux d’actualisation (%)', auto: 11.5, override: null, justification: '', date: '' },
      { id: 'multiple', label: 'Multiple terminal (x)', auto: 6, override: null, justification: '', date: '' },
    ];
  }
  return [
    { id: 'growth', label: 'Croissance 5 ans (%)', auto: 10, override: null, justification: '', date: '' },
    { id: 'margin', label: 'Marge FCF cible (%)', auto: 20, override: null, justification: '', date: '' },
    { id: 'discount', label: 'Taux d’actualisation (%)', auto: 9.5, override: null, justification: '', date: '' },
    { id: 'multiple', label: 'Multiple terminal (x)', auto: 18, override: null, justification: '', date: '' },
  ];
}

export function defaultValMethodForFamily(family: AssetFamily): ValMethodKey {
  if (family === 'Actifs') return 'nav_sotp';
  if (family === 'Fonds propres') return 'ptbv';
  if (family === 'Promesse') return 'arr';
  return 'fcf';
}

export function formatMoney(val: number | undefined | null, currency = 'EUR'): string {
  const num = Number(val);
  if (val === undefined || val === null || Number.isNaN(num)) return '—';
  const curr = currency.toUpperCase();
  const sym =
    curr === 'EUR'
      ? '€'
      : curr === 'USD'
        ? '$'
        : curr === 'GBP'
          ? '£'
          : curr === 'CHF'
            ? 'CHF'
            : curr;
  return `${num.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${sym}`;
}

export function formatPct(val: number, withSign = true): string {
  if (Number.isNaN(val)) return '—';
  const sign = withSign && val >= 0 ? '+' : '';
  return `${sign}${val.toFixed(1).replace('.', ',')} %`;
}

export function toEur(amount: number, currency: string, fxRates: Record<string, number>): number {
  const curr = currency.toUpperCase();
  if (curr === 'EUR') return amount;
  const rate = fxRates[curr] ?? DEFAULT_FX_RATES_TO_EUR[curr] ?? 1;
  return amount * rate;
}

export function sanitizeDocId(raw: string): string {
  const clean = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (clean || 'item').slice(0, 64);
}

export function sanitizeTicker(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.\-^=]/g, '')
    .slice(0, LIMITS.tickerMax);
}

export function formatShortDateTime(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return typeof isoOrDate === 'string' ? isoOrDate : '—';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}
