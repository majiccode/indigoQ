export interface Complex {
  re: number;
  im: number;
}

export type Vec2 = [number, number];
export type Mat2 = [number, number, number, number];
export type LinearVector = number[];
export type LinearMatrix = number[][];
export type LinearValue = number | LinearVector | LinearMatrix;
export type ComplexScope = Record<string, Complex>;
export type ComplexExpression = (scope: ComplexScope) => Complex;

export interface LinearVariable {
  name: string;
  value: LinearValue;
}

export interface LinearResult {
  label: string;
  value: LinearValue;
  name?: string;
}

export interface LinearAlgebraResult {
  variables: LinearVariable[];
  results: LinearResult[];
  errors: string[];
}

export interface FieldBounds {
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
}

export interface FieldSample {
  x: number;
  y: number;
  u: number;
  v: number;
  magnitude: number;
}

export const IDENTITY_MATRIX: Mat2 = [1, 0, 0, 1];

export function complex(re: number, im = 0): Complex {
  return { re, im };
}

export function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

export function cDiv(a: Complex, b: Complex): Complex {
  const denominator = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / denominator, im: (a.im * b.re - a.re * b.im) / denominator };
}

export function cScale(value: Complex, factor: number): Complex {
  return { re: value.re * factor, im: value.im * factor };
}

export function cAbs(value: Complex): number {
  return Math.hypot(value.re, value.im);
}

export function cArg(value: Complex): number {
  return Math.atan2(value.im, value.re);
}

export function cConj(value: Complex): Complex {
  return { re: value.re, im: -value.im };
}

export function cExp(value: Complex): Complex {
  const magnitude = Math.exp(value.re);
  return { re: magnitude * Math.cos(value.im), im: magnitude * Math.sin(value.im) };
}

export function cLog(value: Complex): Complex {
  return { re: Math.log(cAbs(value)), im: cArg(value) };
}

export function cSin(value: Complex): Complex {
  return { re: Math.sin(value.re) * Math.cosh(value.im), im: Math.cos(value.re) * Math.sinh(value.im) };
}

export function cCos(value: Complex): Complex {
  return { re: Math.cos(value.re) * Math.cosh(value.im), im: -Math.sin(value.re) * Math.sinh(value.im) };
}

export function cPow(base: Complex, exponent: Complex): Complex {
  if (cAbs(base) === 0) {
    if (exponent.re === 0 && exponent.im === 0) return complex(1);
    if (exponent.re > 0) return complex(0);
    return complex(Number.NaN, Number.NaN);
  }
  return cExp(cMul(exponent, cLog(base)));
}

export function cSqrt(value: Complex): Complex {
  return cPow(value, complex(0.5));
}

function formatReal(value: number, precision: number): string {
  if (!Number.isFinite(value)) return "NaN";
  if (Object.is(value, -0)) value = 0;
  const absolute = Math.abs(value);
  if (absolute !== 0 && (absolute < 10 ** -precision || absolute >= 1e6)) {
    const [mantissa, exponent] = value.toExponential(Math.min(6, precision)).split("e");
    return `${Number(mantissa)}e${exponent.replace("+", "")}`;
  }
  return Number(value.toPrecision(precision)).toString();
}

export function formatComplex(value: Complex, precision = 5): string {
  const re = formatReal(value.re, precision);
  if (value.im === 0) return re;
  const magnitude = formatReal(Math.abs(value.im), precision);
  const imaginary = magnitude === "1" ? "i" : `${magnitude}i`;
  if (value.re === 0) return `${value.im < 0 ? "-" : ""}${imaginary}`;
  return `${re} ${value.im < 0 ? "-" : "+"} ${imaginary}`;
}

const complexFunctions: Record<string, (...values: Complex[]) => Complex> = {
  sin: cSin,
  cos: cCos,
  tan: (value) => cDiv(cSin(value), cCos(value)),
  exp: cExp,
  log: cLog,
  ln: cLog,
  sqrt: cSqrt,
  abs: (value) => complex(cAbs(value)),
  arg: (value) => complex(cArg(value)),
  conj: cConj,
  re: (value) => complex(value.re),
  im: (value) => complex(value.im),
  pow: cPow,
};

export function compileComplexExpression(source: string): ComplexExpression {
  const tokens = source.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[A-Za-z_]\w*|\*\*|[^\s]/gi) ?? [];
  if (tokens.length > 500) throw new Error("Expression is too long");
  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++];
  const expect = (token: string) => { if (take() !== token) throw new Error(`Expected ${token}`); };
  function expression(minimum = 0): ComplexExpression {
    const token = take();
    let left: ComplexExpression;
    if (token === "+" || token === "-") {
      const operand = expression(3);
      left = (scope) => (token === "-" ? cScale(operand(scope), -1) : operand(scope));
    } else if (token === "(") {
      left = expression(); expect(")");
    } else if (token && /^(?:\d|\.\d)/.test(token)) {
      left = () => complex(Number(token));
    } else if (token && /^[A-Za-z_]\w*$/.test(token)) {
      if (peek() === "(") {
        if (!Object.hasOwn(complexFunctions, token)) throw new Error(`Unknown function: ${token}`);
        const fn = complexFunctions[token];
        take();
        const args: ComplexExpression[] = [];
        if (peek() !== ")") { args.push(expression()); while (peek() === ",") { take(); args.push(expression()); } }
        expect(")");
        left = (scope) => fn(...args.map((arg) => arg(scope)));
      } else {
        left = (scope) => {
          if (token === "pi") return complex(Math.PI);
          if (token === "e") return complex(Math.E);
          if (token === "i") return complex(0, 1);
          if (!Object.hasOwn(scope, token)) throw new Error(`Unknown variable: ${token}`);
          return scope[token];
        };
      }
    } else throw new Error(`Expected a number, variable, or function; found ${token ?? "end of expression"}`);
    while (true) {
      const operator = peek();
      const precedence = operator === "+" || operator === "-" ? 1 : operator === "*" || operator === "/" ? 2 : operator === "^" || operator === "**" ? 4 : -1;
      if (precedence < minimum) break;
      take();
      const right = expression(precedence + (precedence === 4 ? 0 : 1));
      const previous = left;
      left = (scope) => {
        const a = previous(scope), b = right(scope);
        return operator === "+" ? cAdd(a, b) : operator === "-" ? cSub(a, b) : operator === "*" ? cMul(a, b) : operator === "/" ? cDiv(a, b) : cPow(a, b);
      };
    }
    return left;
  }
  const result = expression();
  if (position !== tokens.length) throw new Error(`Unexpected token: ${peek()}. Use * for multiplication.`);
  return result;
}

export function matVec(matrix: Mat2, vector: Vec2): Vec2 {
  return [
    matrix[0] * vector[0] + matrix[1] * vector[1],
    matrix[2] * vector[0] + matrix[3] * vector[1],
  ];
}

export function matMul(left: Mat2, right: Mat2): Mat2 {
  return [
    left[0] * right[0] + left[1] * right[2],
    left[0] * right[1] + left[1] * right[3],
    left[2] * right[0] + left[3] * right[2],
    left[2] * right[1] + left[3] * right[3],
  ];
}

export function matDet(matrix: Mat2): number {
  return matrix[0] * matrix[3] - matrix[1] * matrix[2];
}

export function matInverse(matrix: Mat2): Mat2 | null {
  const determinant = matDet(matrix);
  if (!Number.isFinite(determinant) || determinant === 0) return null;
  return [matrix[3] / determinant, -matrix[1] / determinant, -matrix[2] / determinant, matrix[0] / determinant];
}

export function unitSquare(matrix: Mat2): Vec2[] {
  return ([[0, 0], [1, 0], [1, 1], [0, 1]] as Vec2[]).map((vector) => matVec(matrix, vector));
}

export function sampleVectorField(evaluate: (x: number, y: number) => Vec2 | null, bounds: FieldBounds, columns: number, rows: number): FieldSample[] {
  const columnsCount = Math.max(2, Math.min(60, Math.floor(columns)));
  const rowsCount = Math.max(2, Math.min(60, Math.floor(rows)));
  const samples: FieldSample[] = [];
  for (let column = 0; column < columnsCount; column++) {
    const x = bounds.xmin + (bounds.xmax - bounds.xmin) * (column + 0.5) / columnsCount;
    for (let row = 0; row < rowsCount; row++) {
      const y = bounds.ymin + (bounds.ymax - bounds.ymin) * (row + 0.5) / rowsCount;
      let value: Vec2 | null;
      try { value = evaluate(x, y); } catch { continue; }
      if (!value) continue;
      const [u, v] = value;
      if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
      samples.push({ x, y, u, v, magnitude: Math.hypot(u, v) });
    }
  }
  return samples;
}

export function isVectorValue(value: LinearValue): value is LinearVector {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "number");
}

export function isMatrixValue(value: LinearValue): value is LinearMatrix {
  return Array.isArray(value) && value.length > 0 && value.every((row) => Array.isArray(row) && row.length > 0 && row.every((item) => typeof item === "number"));
}

export function linearShape(value: LinearValue): string {
  if (typeof value === "number") return "scalar";
  if (isVectorValue(value)) return `${value.length}D vector`;
  if (isMatrixValue(value)) return `${value.length}×${value[0].length} matrix`;
  return "value";
}

export function formatLinearValue(value: LinearValue, precision = 6): string {
  if (typeof value === "number") return formatReal(value, precision);
  if (isVectorValue(value)) return `[${value.map((item) => formatReal(item, precision)).join(", ")}]`;
  return `[${value.map((row) => `[${row.map((item) => formatReal(item, precision)).join(", ")}]`).join(", ")}]`;
}

export function serializeLinearValue(value: LinearValue): string {
  if (typeof value === "number") return String(value);
  if (isVectorValue(value)) return `[${value.map((item) => String(item)).join(", ")}]`;
  return `[${value.map((row) => `[${row.map((item) => String(item)).join(", ")}]`).join(", ")}]`;
}

function scaleValue(value: LinearValue, factor: number): LinearValue {
  if (typeof value === "number") return value * factor;
  if (isVectorValue(value)) return value.map((item) => item * factor);
  if (isMatrixValue(value)) return value.map((row) => row.map((item) => item * factor));
  throw new Error("Unsupported value");
}

function addValues(left: LinearValue, right: LinearValue): LinearValue {
  if (typeof left === "number" && typeof right === "number") return left + right;
  if (isVectorValue(left) && isVectorValue(right)) {
    if (left.length !== right.length) throw new Error("Vector sizes must match");
    return left.map((value, index) => value + right[index]);
  }
  if (isMatrixValue(left) && isMatrixValue(right)) {
    if (left.length !== right.length || left.some((row, index) => row.length !== right[index].length)) throw new Error("Matrix sizes must match");
    return left.map((row, index) => row.map((value, column) => value + right[index][column]));
  }
  throw new Error(`Cannot add ${linearShape(left)} and ${linearShape(right)}`);
}

function subtractValues(left: LinearValue, right: LinearValue): LinearValue {
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (isVectorValue(left) && isVectorValue(right)) {
    if (left.length !== right.length) throw new Error("Vector sizes must match");
    return left.map((value, index) => value - right[index]);
  }
  if (isMatrixValue(left) && isMatrixValue(right)) {
    if (left.length !== right.length || left.some((row, index) => row.length !== right[index].length)) throw new Error("Matrix sizes must match");
    return left.map((row, index) => row.map((value, column) => value - right[index][column]));
  }
  throw new Error(`Cannot subtract ${linearShape(left)} and ${linearShape(right)}`);
}

function multiplyMatrices(left: LinearMatrix, right: LinearMatrix): LinearMatrix {
  if (left[0].length !== right.length) throw new Error("Matrix dimensions do not align for multiplication");
  return left.map((row) => right[0].map((_, column) => row.reduce((sum, value, index) => sum + value * right[index][column], 0)));
}

function multiplyMatrixVector(matrix: LinearMatrix, vector: LinearVector): LinearVector {
  if (matrix[0].length !== vector.length) throw new Error("Matrix columns must match vector length");
  return matrix.map((row) => row.reduce((sum, value, index) => sum + value * vector[index], 0));
}

function multiplyVectorMatrix(vector: LinearVector, matrix: LinearMatrix): LinearVector {
  if (vector.length !== matrix.length) throw new Error("Vector length must match matrix rows");
  return matrix[0].map((_, column) => vector.reduce((sum, value, index) => sum + value * matrix[index][column], 0));
}

function multiplyValues(left: LinearValue, right: LinearValue): LinearValue {
  if (typeof left === "number") return scaleValue(right, left);
  if (typeof right === "number") return scaleValue(left, right);
  if (isMatrixValue(left) && isMatrixValue(right)) return multiplyMatrices(left, right);
  if (isMatrixValue(left) && isVectorValue(right)) return multiplyMatrixVector(left, right);
  if (isVectorValue(left) && isMatrixValue(right)) return multiplyVectorMatrix(left, right);
  if (isVectorValue(left) && isVectorValue(right)) {
    if (left.length !== right.length) throw new Error("Vector sizes must match");
    return left.map((value, index) => value * right[index]);
  }
  throw new Error(`Cannot multiply ${linearShape(left)} and ${linearShape(right)}`);
}

function divideValues(left: LinearValue, right: LinearValue): LinearValue {
  if (typeof right === "number") {
    if (right === 0) throw new Error("Cannot divide by zero");
    return scaleValue(left, 1 / right);
  }
  if (typeof left === "number") throw new Error("Cannot divide a scalar by a vector or matrix");
  if (isVectorValue(left) && isVectorValue(right)) {
    if (left.length !== right.length) throw new Error("Vector sizes must match");
    return left.map((value, index) => value / right[index]);
  }
  if (isMatrixValue(left) && isMatrixValue(right)) {
    if (left.length !== right.length || left.some((row, index) => row.length !== right[index].length)) throw new Error("Matrix sizes must match");
    return left.map((row, index) => row.map((value, column) => value / right[index][column]));
  }
  throw new Error(`Cannot divide ${linearShape(left)} by ${linearShape(right)}`);
}

function dotValues(left: LinearValue, right: LinearValue): number {
  if (!isVectorValue(left) || !isVectorValue(right)) throw new Error("dot requires two vectors");
  if (left.length !== right.length) throw new Error("Vector sizes must match");
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
}

function crossValues(left: LinearValue, right: LinearValue): LinearValue {
  if (!isVectorValue(left) || !isVectorValue(right)) throw new Error("cross requires two vectors");
  if (left.length === 3 && right.length === 3) return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
  if (left.length === 2 && right.length === 2) return left[0] * right[1] - left[1] * right[0];
  throw new Error("cross requires two 2D or 3D vectors");
}

function determinantValue(value: LinearValue): number {
  if (!isMatrixValue(value)) throw new Error("det requires a matrix");
  const size = value.length;
  if (value.some((row) => row.length !== size)) throw new Error("det requires a square matrix");
  const matrix = value.map((row) => [...row]);
  let determinant = 1;
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) pivot = row;
    if (Math.abs(matrix[pivot][column]) < 1e-12) return 0;
    if (pivot !== column) {
      [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
      determinant *= -1;
    }
    determinant *= matrix[column][column];
    for (let row = column + 1; row < size; row++) {
      const factor = matrix[row][column] / matrix[column][column];
      for (let index = column; index < size; index++) matrix[row][index] -= factor * matrix[column][index];
    }
  }
  return determinant;
}

function inverseValue(value: LinearValue): LinearMatrix {
  if (!isMatrixValue(value)) throw new Error("inv requires a matrix");
  const size = value.length;
  if (value.some((row) => row.length !== size)) throw new Error("inv requires a square matrix");
  const augmented = value.map((row, index) => [...row, ...Array.from({ length: size }, (_, column) => column === index ? 1 : 0)]);
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    if (Math.abs(augmented[pivot][column]) < 1e-12) throw new Error("Matrix is singular");
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const divisor = augmented[column][column];
    for (let index = 0; index < 2 * size; index++) augmented[column][index] /= divisor;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const factor = augmented[row][column];
      if (factor === 0) continue;
      for (let index = 0; index < 2 * size; index++) augmented[row][index] -= factor * augmented[column][index];
    }
  }
  return augmented.map((row) => row.slice(size));
}

function transposeValue(value: LinearValue): LinearValue {
  if (!isMatrixValue(value)) return value;
  return value[0].map((_, column) => value.map((row) => row[column]));
}

function normValue(value: LinearValue): number {
  if (typeof value === "number") return Math.abs(value);
  if (isVectorValue(value)) return Math.hypot(...value);
  if (isMatrixValue(value)) return Math.sqrt(value.reduce((sum, row) => sum + row.reduce((rowSum, item) => rowSum + item * item, 0), 0));
  throw new Error("Unsupported value");
}

function unitValue(value: LinearValue): LinearVector {
  if (!isVectorValue(value)) throw new Error("unit requires a vector");
  const length = normValue(value);
  if (length === 0) throw new Error("Cannot normalize a zero vector");
  return value.map((item) => item / length);
}

const linearFunctions: Record<string, (...args: LinearValue[]) => LinearValue> = {
  add: (left, right) => addValues(left, right),
  sub: (left, right) => subtractValues(left, right),
  mul: (left, right) => multiplyValues(left, right),
  scale: (value, factor) => {
    if (typeof factor !== "number") throw new Error("scale requires a numeric factor");
    return scaleValue(value, factor);
  },
  dot: (left, right) => dotValues(left, right),
  cross: (left, right) => crossValues(left, right),
  det: (value) => determinantValue(value),
  inv: (value) => inverseValue(value),
  transpose: (value) => transposeValue(value),
  norm: (value) => normValue(value),
  unit: (value) => unitValue(value),
};

function applyLinearBinary(operator: string, left: LinearValue, right: LinearValue): LinearValue {
  if (operator === "+") return addValues(left, right);
  if (operator === "-") return subtractValues(left, right);
  if (operator === "*") return multiplyValues(left, right);
  if (operator === "/") return divideValues(left, right);
  if (operator === "^" || operator === "**") {
    if (typeof left !== "number" || typeof right !== "number") throw new Error("Power requires scalar operands");
    return left ** right;
  }
  throw new Error(`Unsupported operator: ${operator}`);
}

function evaluateLinearExpression(source: string, scope: Map<string, LinearValue>): LinearValue {
  const pattern = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[A-Za-z_]\w*|\*\*|[^\s]/gi;
  const tokens = [...source.matchAll(pattern)].map((match) => ({ text: match[0], space: match.index !== undefined && match.index > 0 && /\s/.test(source[match.index - 1]) }));
  if (!tokens.length) throw new Error("Empty expression");
  let position = 0;
  const peek = () => tokens[position]?.text;
  const peekSpace = () => tokens[position]?.space ?? false;
  const take = () => tokens[position++]?.text;
  const expect = (token: string) => { if (take() !== token) throw new Error(`Expected ${token}`); };
  function parseLiteral(): LinearValue {
    const rows: LinearValue[][] = [];
    let row: LinearValue[] = [];
    let usedSemicolon = false;
    if (peek() === "]") {
      take();
      throw new Error("Empty vector or matrix");
    }
    while (true) {
      row.push(expression());
      const separator = peek();
      if (separator === ",") {
        take();
        if (peek() === "]") { take(); rows.push(row); break; }
        continue;
      }
      if (separator === ";") {
        take();
        if (peek() === "]") { take(); rows.push(row); break; }
        usedSemicolon = true; rows.push(row); row = []; continue;
      }
      if (separator === "]") { take(); rows.push(row); break; }
      if (separator && peekSpace() && /^(?:\d|\.\d|[A-Za-z_]|\(|\[)/.test(separator)) continue;
      throw new Error(`Expected , ; or ] in vector or matrix; found ${separator ?? "end of expression"}`);
    }
    if (usedSemicolon) {
      return rows.map((items) => {
        if (items.length === 1 && isVectorValue(items[0])) return items[0];
        if (items.every((item) => typeof item === "number")) return items as number[];
        throw new Error("Matrix rows must contain numbers or one vector");
      });
    }
    const items = rows[0];
    if (items.length === 1 && isMatrixValue(items[0])) return items[0];
    if (items.every((item) => typeof item === "number")) return items as number[];
    if (items.every((item) => isVectorValue(item))) {
      const vectors = items as LinearVector[];
      const width = vectors[0].length;
      if (vectors.some((vector) => vector.length !== width)) throw new Error("Matrix rows must have equal length");
      return vectors;
    }
    throw new Error("Vector or matrix entries must be numbers or rows of numbers. Try [1, 2] or [[1, 2], [3, 4]].");
  }
  function expression(minimum = 0): LinearValue {
    const token = take();
    let left: LinearValue;
    if (token === "+" || token === "-") {
      const operand = expression(3);
      left = token === "-" ? scaleValue(operand, -1) : operand;
    } else if (token === "(") {
      left = expression(); expect(")");
    } else if (token && /^(?:\d|\.\d)/.test(token)) {
      left = Number(token);
    } else if (token && /^[A-Za-z_]\w*$/.test(token)) {
      if (peek() === "(") {
        if (!Object.hasOwn(linearFunctions, token)) throw new Error(`Unknown function: ${token}`);
        const fn = linearFunctions[token];
        take();
        const args: LinearValue[] = [];
        if (peek() !== ")") { args.push(expression()); while (peek() === ",") { take(); args.push(expression()); } }
        expect(")");
        left = fn(...args);
      } else {
        if (token === "pi") left = Math.PI;
        else if (token === "e") left = Math.E;
        else {
          const value = scope.get(token);
          if (value === undefined) throw new Error(`Unknown variable: ${token}`);
          left = value;
        }
      }
    } else if (token === "[") {
      left = parseLiteral();
    } else throw new Error(`Expected a number, variable, function, or bracket; found ${token ?? "end of expression"}`);
    while (true) {
      const operator = peek();
      const precedence = operator === "+" || operator === "-" ? 1 : operator === "*" || operator === "/" ? 2 : operator === "^" || operator === "**" ? 4 : -1;
      if (precedence < minimum) break;
      take();
      const right = expression(precedence + (precedence === 4 ? 0 : 1));
      left = applyLinearBinary(operator, left, right);
    }
    return left;
  }
  const result = expression();
  if (position !== tokens.length) throw new Error(`Unexpected token: ${peek()}. Use * for multiplication.`);
  return result;
}

export function evaluateLinearAlgebra(source: string): LinearAlgebraResult {
  const scope = new Map<string, LinearValue>();
  const results: LinearResult[] = [];
  const errors: string[] = [];
  source.split("\n").forEach((raw, index) => {
    const line = raw.replace(/\/\/.*|#.*/g, "").trim();
    if (!line || line.startsWith("```")) return;
    try {
      const assignment = line.match(/^(?:const\s+|let\s+)?([A-Za-z_]\w*)\s*=\s*(.+)$/);
      if (assignment) {
        const name = assignment[1];
        if (name === "pi" || name === "e") throw new Error(`Reserved name: ${name}`);
        const value = evaluateLinearExpression(assignment[2], scope);
        scope.set(name, value);
        results.push({ label: `${name} =`, value, name });
      } else {
        results.push({ label: line, value: evaluateLinearExpression(line, scope) });
      }
    } catch (error) { errors.push(`Line ${index + 1}: ${(error as Error).message}`); }
  });
  const variables = [...scope].map(([name, value]) => ({ name, value }));
  return { variables, results, errors };
}

export function updateLinearAssignment(source: string, name: string, value: LinearValue): string {
  const replacement = `${name} = ${serializeLinearValue(value)}`;
  const lines = source.split("\n");
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^\\s*(?:const\\s+|let\\s+)?${escaped}\\s*=`);
  const index = lines.findIndex((line) => pattern.test(line));
  if (index >= 0) lines[index] = replacement;
  else lines.push(replacement);
  return lines.join("\n");
}
