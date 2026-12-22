import { DEFAULT_FX_RATES_TO_EUR } from './constants';
import { buildDemoSeed } from './demoData';
import type {
  CompanyRecord,
  CustomLibraryPrompt,
  QuarterlySnapshot,
  ScreeningRecord,
  WatchlistRecord,
} from '../types/app';

const LOCAL_STORAGE_KEY = 'pilotage_investissement_local_v2';

export interface LocalWorkspaceState {
  companies: CompanyRecord[];
  snapshotsByCompany: Record<string, QuarterlySnapshot[]>;
  watchlists: WatchlistRecord[];
  screenings: ScreeningRecord[];
  customPrompts: CustomLibraryPrompt[];
  fxRates: Record<string, number>;
  fxUpdatedAt: string;
}

export function createDemoLocalState(): LocalWorkspaceState {
  const seed = buildDemoSeed('local');
  const snapshotsByCompany: Record<string, QuarterlySnapshot[]> = {};
  for (const snap of seed.snapshots) {
    if (!snapshotsByCompany[snap.companyId]) {
      snapshotsByCompany[snap.companyId] = [];
    }
    snapshotsByCompany[snap.companyId].push(snap);
  }
  return {
    companies: seed.companies,
    snapshotsByCompany,
    watchlists: seed.watchlists,
    screenings: seed.screenings,
    customPrompts: [],
    fxRates: { ...DEFAULT_FX_RATES_TO_EUR },
    fxUpdatedAt: '',
  };
}

export function loadLocalWorkspace(): LocalWorkspaceState {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalWorkspaceState>;
      if (parsed && Array.isArray(parsed.companies)) {
        return {
          companies: parsed.companies,
          snapshotsByCompany: parsed.snapshotsByCompany || {},
          watchlists: Array.isArray(parsed.watchlists) ? parsed.watchlists : [],
          screenings: Array.isArray(parsed.screenings) ? parsed.screenings : [],
          customPrompts: Array.isArray(parsed.customPrompts) ? parsed.customPrompts : [],
          fxRates: { ...DEFAULT_FX_RATES_TO_EUR, ...(parsed.fxRates || {}) },
          fxUpdatedAt: parsed.fxUpdatedAt || '',
        };
      }
    }
  } catch {
    // Repli vers les données de démonstration si localStorage est indisponible
  }
  const demo = createDemoLocalState();
  saveLocalWorkspace(demo);
  return demo;
}

export function saveLocalWorkspace(state: LocalWorkspaceState): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore silencieusement si le stockage navigateur est plein ou bloqué
  }
}

export function resetLocalWorkspace(): LocalWorkspaceState {
  const demo = createDemoLocalState();
  saveLocalWorkspace(demo);
  return demo;
}
