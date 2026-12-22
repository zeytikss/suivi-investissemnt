import type { CompanyRecord, SavedValuation, ValParam } from '../types/app';
import { VAL_METHODS } from './constants';

export function effectiveParamValue(param: ValParam): number {
  if (param.override !== null && !Number.isNaN(Number(param.override))) {
    return Number(param.override);
  }
  return Number(param.auto);
}

export function computeValuation(
  company: Pick<CompanyRecord, 'valMethod' | 'valParams' | 'currentPrice'>,
  customDiscountRate?: number,
  customGrowthRate?: number,
  customMultiple?: number,
  customMargin?: number
): Omit<SavedValuation, 'date'> {
  const methodKey = company.valMethod || 'fcf';
  const method = VAL_METHODS[methodKey] || VAL_METHODS.fcf;
  const factor = method.factor;

  const findParam = (id: string, fallback: number): ValParam =>
    company.valParams.find((p) => p.id === id) || {
      id,
      label: id,
      auto: fallback,
      override: null,
      justification: '',
      date: '',
    };

  const growthParam = findParam('growth', 10);
  const marginParam = findParam('margin', 20);
  const discountParam = findParam('discount', 9.5);
  const multipleParam = findParam('multiple', 18);

  const g = customGrowthRate !== undefined ? customGrowthRate : effectiveParamValue(growthParam);
  const m = customMargin !== undefined ? customMargin : effectiveParamValue(marginParam);
  const r = customDiscountRate !== undefined ? customDiscountRate : effectiveParamValue(discountParam);
  const mult = customMultiple !== undefined ? customMultiple : effectiveParamValue(multipleParam);
  const multAuto = Math.max(0.5, Number(multipleParam.auto) || 1);
  const price = Math.max(0.01, Number(company.currentPrice) || 1);

  const project = (gg: number, rr: number, mm: number, adj: number) =>
    Math.max(
      0.1,
      price *
        Math.pow((1 + gg / 100) / (1 + Math.max(0.04, rr / 100)), 5) *
        (Math.max(0.25, mm) / multAuto) *
        adj *
        factor *
        1.15
    );

  const marginAdj = 1.0 + (m - Number(marginParam.auto)) * 0.006;

  const bearVal = project(g - 5, r + 1.5, mult * 0.82, 0.9 * Math.max(0.75, marginAdj));
  const baseVal = project(g, r, mult, marginAdj);
  const bullVal = project(g + 4.5, Math.max(5.5, r - 1), mult * 1.18, 1.08 * marginAdj);

  const cagr = (target: number) => (Math.pow(Math.max(0.05, target) / price, 1 / 5) - 1) * 100;

  return {
    methodLabel: method.label,
    bearVal: Number(bearVal.toFixed(2)),
    baseVal: Number(baseVal.toFixed(2)),
    bullVal: Number(bullVal.toFixed(2)),
    bearCagr: Number(cagr(bearVal).toFixed(2)),
    baseCagr: Number(cagr(baseVal).toFixed(2)),
    bullCagr: Number(cagr(bullVal).toFixed(2)),
  };
}

/** Retourne 5 niveaux de croissance (%) centrés sur baseGrowth pour l'axe des abscisses. */
export function computeGrowthSteps(baseGrowth: number): number[] {
  const step = 2;
  return [
    Number((baseGrowth - 2 * step).toFixed(1)),
    Number((baseGrowth - step).toFixed(1)),
    Number(baseGrowth.toFixed(1)),
    Number((baseGrowth + step).toFixed(1)),
    Number((baseGrowth + 2 * step).toFixed(1)),
  ];
}

/** Retourne 5 niveaux de multiple (ordonnées, du plus élevé en haut au plus bas en bas). */
export function computeMultipleSteps(baseMultiple: number): number[] {
  const safeBase = Math.max(0.5, baseMultiple);
  const step = safeBase < 5 ? 0.4 : safeBase < 12 ? 1 : safeBase < 25 ? 2 : 3;
  return [2, 1, 0, -1, -2].map((i) =>
    Number(Math.max(0.3, safeBase + i * step).toFixed(safeBase < 5 ? 1 : 1))
  );
}
