import type { CurveFitKind } from "./types";

export type FitKind = Exclude<CurveFitKind, "none">;
export type FitPoint = [number, number];

export interface FitResult {
  kind: FitKind;
  label: string;
  formula: string;
  code: string;
  coefficients: number[];
  r2: number;
  points: number;
  predict: (x: number) => number;
}

export const FIT_OPTIONS: { value: CurveFitKind; label: string; minPoints: number }[] = [
  { value: "none", label: "No fit", minPoints: 0 },
  { value: "linear", label: "Linear", minPoints: 2 },
  { value: "quadratic", label: "Quadratic", minPoints: 3 },
  { value: "cubic", label: "Cubic", minPoints: 4 },
  { value: "exponential", label: "Exponential (y > 0)", minPoints: 2 },
  { value: "power", label: "Power (x > 0, y > 0)", minPoints: 2 },
  { value: "logarithmic", label: "Logarithmic (x > 0)", minPoints: 2 },
];

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "NaN";
  if (Object.is(value, -0)) value = 0;
  const absolute = Math.abs(value);
  if (absolute !== 0 && (absolute < 1e-4 || absolute >= 1e6)) {
    const [mantissa, exponent] = value.toExponential(4).split("e");
    return `${Number(mantissa)}e${exponent.replace("+", "")}`;
  }
  return Number(value.toPrecision(6)).toString();
}

function binomial(n: number, k: number): number {
  let result = 1;
  for (let index = 1; index <= k; index++) result = result * (n - k + index) / index;
  return result;
}

function solve(matrix: number[][], vector: number[]): number[] | null {
  const size = vector.length;
  const rows = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (!(Math.abs(rows[pivot][column]) > 1e-12)) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let index = column; index <= size; index++) rows[column][index] /= divisor;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      if (factor === 0) continue;
      for (let index = column; index <= size; index++) rows[row][index] -= factor * rows[column][index];
    }
  }
  return rows.map((row) => row[size]);
}

function linearRegression(points: FitPoint[]): [number, number] | null {
  if (points.length < 2) return null;
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  let span = 0;
  for (const [x] of points) span = Math.max(span, Math.abs(x - meanX));
  if (!(span > 0)) return null;
  let sumU = 0, sumY = 0, sumUU = 0, sumUY = 0;
  for (const [x, y] of points) {
    const u = (x - meanX) / span;
    sumU += u; sumY += y; sumUU += u * u; sumUY += u * y;
  }
  const denominator = points.length * sumUU - sumU * sumU;
  if (!(Math.abs(denominator) > 1e-12)) return null;
  const slopeU = (points.length * sumUY - sumU * sumY) / denominator;
  const interceptU = (sumY - slopeU * sumU) / points.length;
  const slope = slopeU / span;
  const intercept = interceptU - slope * meanX;
  return Number.isFinite(intercept) && Number.isFinite(slope) ? [intercept, slope] : null;
}

function polynomialBody(coefficients: number[]): string {
  const terms: string[] = [];
  coefficients.forEach((coefficient, power) => {
    if (coefficient === 0) return;
    const magnitude = formatNumber(Math.abs(coefficient));
    const term = power === 0 ? magnitude : power === 1 ? `${magnitude} * x` : `${magnitude} * x^${power}`;
    if (!terms.length) terms.push(`${coefficient < 0 ? "-" : ""}${term}`);
    else terms.push(`${coefficient < 0 ? "-" : "+"} ${term}`);
  });
  return terms.length ? terms.join(" ") : "0";
}

function linearBody(intercept: number, slope: number, term: string): string {
  if (slope === 0) return formatNumber(intercept);
  const piece = `${formatNumber(Math.abs(slope))} * ${term}`;
  return `${formatNumber(intercept)} ${slope < 0 ? "-" : "+"} ${piece}`;
}

function makeResult(kind: FitKind, label: string, coefficients: number[], predict: (x: number) => number, points: FitPoint[], body: string, code: string): FitResult | null {
  const predicted = points.map(([x]) => predict(x));
  if (predicted.some((value) => !Number.isFinite(value))) return null;
  const values = points.map(([, y]) => y);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const total = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const residual = points.reduce((sum, [, y], index) => sum + (y - predicted[index]) ** 2, 0);
  const r2 = total === 0 ? (residual === 0 ? 1 : 0) : 1 - residual / total;
  return { kind, label, formula: `y = ${body}`, code, coefficients, r2, points: points.length, predict };
}

function fitPolynomial(points: FitPoint[], degree: number, kind: FitKind, label: string): FitResult | null {
  if (points.length < degree + 1 || new Set(points.map(([x]) => x)).size < degree + 1) return null;
  const mean = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  let scale = 0;
  for (const [x] of points) scale = Math.max(scale, Math.abs(x - mean));
  if (!(scale > 0)) return null;
  const size = degree + 1;
  const matrix = Array.from({ length: size }, () => Array(size).fill(0) as number[]);
  const vector = Array(size).fill(0) as number[];
  for (const [x, y] of points) {
    const u = (x - mean) / scale;
    const powers = [1];
    for (let power = 1; power <= 2 * degree; power++) powers.push(powers[power - 1] * u);
    for (let row = 0; row < size; row++) {
      vector[row] += y * powers[row];
      for (let column = 0; column < size; column++) matrix[row][column] += powers[row + column];
    }
  }
  const solved = solve(matrix, vector);
  if (!solved) return null;
  const coefficients = Array(size).fill(0) as number[];
  for (let power = 0; power < size; power++) {
    const factor = solved[power] / scale ** power;
    for (let index = 0; index <= power; index++) coefficients[index] += factor * binomial(power, index) * (-mean) ** (power - index);
  }
  const predict = (x: number) => coefficients.reduce((sum, coefficient, power) => sum + coefficient * x ** power, 0);
  const body = polynomialBody(coefficients);
  return makeResult(kind, label, coefficients, predict, points, body, `const y = (x) => ${body.replace(/\^(\d+)/g, " ** $1")};`);
}

function fitExponential(points: FitPoint[]): FitResult | null {
  if (points.length < 2 || points.some(([, y]) => !(y > 0))) return null;
  const regression = linearRegression(points.map(([x, y]) => [x, Math.log(y)] as FitPoint));
  if (!regression) return null;
  const [intercept, slope] = regression;
  const amplitude = Math.exp(intercept);
  if (!Number.isFinite(amplitude)) return null;
  const predict = (x: number) => amplitude * Math.exp(slope * x);
  const body = `${formatNumber(amplitude)} * exp(${formatNumber(slope)} * x)`;
  return makeResult("exponential", "Exponential", [amplitude, slope], predict, points, body, `const y = (x) => ${formatNumber(amplitude)} * Math.exp(${formatNumber(slope)} * x);`);
}

function fitPower(points: FitPoint[]): FitResult | null {
  if (points.length < 2 || points.some(([x, y]) => !(x > 0 && y > 0))) return null;
  const regression = linearRegression(points.map(([x, y]) => [Math.log(x), Math.log(y)] as FitPoint));
  if (!regression) return null;
  const [intercept, slope] = regression;
  const amplitude = Math.exp(intercept);
  if (!Number.isFinite(amplitude)) return null;
  const predict = (x: number) => amplitude * x ** slope;
  const exponent = formatNumber(slope);
  const body = `${formatNumber(amplitude)} * x^${exponent.startsWith("-") ? `(${exponent})` : exponent}`;
  return makeResult("power", "Power", [amplitude, slope], predict, points, body, `const y = (x) => ${formatNumber(amplitude)} * Math.pow(x, ${exponent});`);
}

function fitLogarithmic(points: FitPoint[]): FitResult | null {
  if (points.length < 2 || points.some(([x]) => !(x > 0))) return null;
  const regression = linearRegression(points.map(([x, y]) => [Math.log(x), y] as FitPoint));
  if (!regression) return null;
  const [intercept, slope] = regression;
  const predict = (x: number) => intercept + slope * Math.log(x);
  const body = linearBody(intercept, slope, "log(x)");
  return makeResult("logarithmic", "Logarithmic", [intercept, slope], predict, points, body, `const y = (x) => ${formatNumber(intercept)} ${slope < 0 ? "-" : "+"} ${formatNumber(Math.abs(slope))} * Math.log(x);`);
}

export function fitCurve(points: FitPoint[], kind: CurveFitKind): FitResult | null {
  if (kind === "none") return null;
  const clean = points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (kind === "linear") return fitPolynomial(clean, 1, kind, "Linear");
  if (kind === "quadratic") return fitPolynomial(clean, 2, kind, "Quadratic");
  if (kind === "cubic") return fitPolynomial(clean, 3, kind, "Cubic");
  if (kind === "exponential") return fitExponential(clean);
  if (kind === "power") return fitPower(clean);
  if (kind === "logarithmic") return fitLogarithmic(clean);
  return null;
}
