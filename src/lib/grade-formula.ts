export type FormulaFactor = {
  id: string;
  name: string;
  period: "DAILY" | "MONTHLY" | "OCCASIONAL";
  kind: "INPUT" | "CALCULATED";
  minGrade: number | null;
  maxGrade: number | null;
  operation?: string | null;
  scaleToMax?: number | null;
  sources: Array<{ sourceId: string; position: number }>;
};

export type GradeSample = { periodKey: string; value: number };

function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function orderedSources(factor: FormulaFactor) {
  return [...factor.sources].sort((a, b) => a.position - b.position);
}

export function calculationOrder(factors: FormulaFactor[]) {
  const calculated = factors.filter((factor) => factor.kind === "CALCULATED");
  const calculatedIds = new Set(calculated.map((factor) => factor.id));
  const pending = new Map(calculated.map((factor) => [
    factor.id,
    orderedSources(factor).map((source) => source.sourceId).filter((id) => calculatedIds.has(id)),
  ]));
  const ready = calculated.filter((factor) => (pending.get(factor.id) ?? []).length === 0);
  const ordered: FormulaFactor[] = [];
  while (ready.length) {
    const next = ready.shift()!;
    ordered.push(next);
    for (const [id, deps] of pending) {
      const left = deps.filter((dep) => dep !== next.id);
      pending.set(id, left);
      if (deps.length > 0 && left.length === 0 && !ordered.some((factor) => factor.id === id) && !ready.some((factor) => factor.id === id)) {
        const factor = calculated.find((item) => item.id === id);
        if (factor) ready.push(factor);
      }
    }
  }
  for (const factor of calculated) {
    if (!ordered.some((item) => item.id === factor.id)) ordered.push(factor);
  }
  return ordered;
}

function sourceSamples(
  source: FormulaFactor,
  operation: string,
  numbers: Map<string, number>,
  dailySamples: Map<string, number[]>,
  mode: "day" | "month",
) {
  if (mode === "day" || source.period === "MONTHLY") {
    const value = numbers.get(source.id);
    if (value == null) return [];
    return [value];
  }
  const values = dailySamples.get(source.id) ?? [];
  if (!values.length) return [];
  if (operation === "SUM") return [values.reduce((sum, value) => sum + value, 0)];
  if (operation === "AVERAGE") return values;
  return [values.reduce((sum, value) => sum + value, 0) / values.length];
}

function evaluate(
  factor: FormulaFactor,
  catalog: FormulaFactor[],
  numbers: Map<string, number>,
  dailySamples: Map<string, number[]>,
  mode: "day" | "month",
) {
  if (!factor.operation) return null;
  const links = orderedSources(factor);
  const samples = links.map((link) => {
    const source = catalog.find((item) => item.id === link.sourceId);
    if (!source) return [];
    return sourceSamples(source, factor.operation!, numbers, dailySamples, mode);
  });
  if (samples.some((sample) => sample.length === 0)) return null;
  let value: number;
  if (factor.operation === "AVERAGE") {
    const flat = samples.flat();
    value = flat.reduce((sum, item) => sum + item, 0) / flat.length;
  } else if (factor.operation === "SUM") {
    value = samples.reduce((sum, sample) => sum + sample.reduce((inner, item) => inner + item, 0) / sample.length, 0);
  } else if (factor.operation === "SCALE") {
    const source = catalog.find((item) => item.id === links[0]?.sourceId);
    const fromMax = source?.maxGrade ?? 0;
    if (!fromMax || factor.scaleToMax == null) return null;
    const number = samples[0].reduce((sum, item) => sum + item, 0) / samples[0].length;
    value = number * factor.scaleToMax / fromMax;
  } else {
    if (!samples[0]?.length || !samples[1]?.length) return null;
    const left = samples[0].reduce((sum, item) => sum + item, 0) / samples[0].length;
    const right = samples[1].reduce((sum, item) => sum + item, 0) / samples[1].length;
    if (factor.operation === "SUBTRACT") value = left - right;
    else if (factor.operation === "MULTIPLY") value = left * right;
    else {
      if (right === 0) return null;
      value = left / right;
    }
  }
  return round2(value);
}

export function outsideRange(factor: { minGrade: number | null; maxGrade: number | null }, value: number | null | undefined) {
  return rangeWarning(factor, value) !== "";
}

export function rangeWarning(factor: { minGrade: number | null; maxGrade: number | null }, value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "";
  if (factor.minGrade != null && value < factor.minGrade) return `کمتر از کمینه ${factor.minGrade}`;
  if (factor.maxGrade != null && value > factor.maxGrade) return `بیشتر از بیشینه ${factor.maxGrade}`;
  return "";
}

export function rangeLabel(min: number | null, max: number | null) {
  if (min == null && max == null) return "بدون بازه";
  if (min == null) return `تا ${max}`;
  if (max == null) return `از ${min}`;
  return `${min} تا ${max}`;
}

export function boundValue(raw: string) {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : Number.NaN;
}

export function boundsMessage(kind: "INPUT" | "CALCULATED", minRaw: string, maxRaw: string) {
  const min = boundValue(minRaw);
  const max = boundValue(maxRaw);
  if (Number.isNaN(min) || Number.isNaN(max)) return "کمینه و بیشینه باید عدد باشند";
  if (kind === "INPUT" && (min == null || max == null)) return "کمینه و بیشینه نمره را وارد کنید";
  if (min != null && max != null && min >= max) return "کمینه نمره باید از بیشینه کمتر باشد";
  return "";
}

export function liveValues(
  factors: FormulaFactor[],
  numbers: Map<string, number>,
  dailySamples: Map<string, number[]>,
  mode: "day" | "month",
  catalog: FormulaFactor[] = factors,
) {
  const known = new Map(numbers);
  const result = new Map<string, number | null>();
  for (const factor of calculationOrder(factors)) {
    const value = evaluate(factor, catalog, known, dailySamples, mode);
    result.set(factor.id, value);
    if (value != null) known.set(factor.id, value);
  }
  return result;
}

export function dependsOnPeriod(factor: FormulaFactor, factors: FormulaFactor[], period: "DAILY" | "OCCASIONAL", seen = new Set<string>()): boolean {
  if (seen.has(factor.id)) return false;
  seen.add(factor.id);
  for (const link of factor.sources) {
    const source = factors.find((item) => item.id === link.sourceId);
    if (!source) continue;
    if (source.period === period) return true;
    if (source.kind === "CALCULATED" && dependsOnPeriod(source, factors, period, seen)) return true;
  }
  return false;
}

export function dailySeries(saved: GradeSample[], date: string | null, draft: number | null) {
  const values = new Map(saved.map((sample) => [sample.periodKey, sample.value]));
  if (date) {
    if (draft == null) values.delete(date);
    else values.set(date, draft);
  }
  return [...values.entries()].map(([periodKey, value]) => ({ periodKey, value }));
}

export function samplesByFactor(factors: FormulaFactor[], inputSamples: Map<string, GradeSample[]>) {
  const byDate = new Map<string, Map<string, number>>();
  for (const [id, samples] of inputSamples) {
    byDate.set(id, new Map(samples.map((sample) => [sample.periodKey, sample.value])));
  }
  for (const period of ["DAILY", "OCCASIONAL"] as const) {
    const periodDates = new Set<string>();
    for (const factor of factors) {
      if (factor.period !== period) continue;
      for (const sample of inputSamples.get(factor.id) ?? []) periodDates.add(sample.periodKey);
    }
    const calculated = factors.filter((factor) => factor.period === period && factor.kind === "CALCULATED");
    for (const factor of calculated) byDate.set(factor.id, new Map());
    for (const date of periodDates) {
      const numbers = new Map<string, number>();
      for (const [id, values] of byDate) {
        const owner = factors.find((factor) => factor.id === id);
        if (owner && owner.period !== period) continue;
        const value = values.get(date);
        if (value != null) numbers.set(id, value);
      }
      const live = liveValues(factors.filter((factor) => factor.period === period), numbers, new Map(), "day");
      for (const factor of calculated) {
        const value = live.get(factor.id);
        if (value != null) byDate.get(factor.id)?.set(date, value);
      }
    }
  }
  const result = new Map<string, number[]>();
  for (const [id, values] of byDate) result.set(id, [...values.values()]);
  return result;
}
