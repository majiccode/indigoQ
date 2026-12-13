export function nextPowerOfTwo(value: number): number {
  let size = 1;
  while (size < value) size <<= 1;
  return Math.max(2, size);
}

export function hannWindow(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let index = 0; index < size; index++) window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1));
  return window;
}

export function fftMagnitude(samples: ArrayLike<number>, size?: number): Float32Array<ArrayBuffer> {
  const count = size ?? nextPowerOfTwo(samples.length);
  if (count < 2 || (count & (count - 1)) !== 0) throw new Error("FFT size must be a power of two");
  const real = new Float64Array(count);
  const imaginary = new Float64Array(count);
  const window = hannWindow(count);
  const offset = Math.max(0, samples.length - count);
  for (let index = 0; index < count; index++) {
    const sample = index + offset < samples.length ? Number(samples[index + offset]) : 0;
    real[index] = Number.isFinite(sample) ? sample * window[index] : 0;
  }

  for (let index = 1, reversed = 0; index < count; index++) {
    let bit = count >> 1;
    for (; reversed & bit; bit >>= 1) reversed ^= bit;
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imaginary[index], imaginary[reversed]] = [imaginary[reversed], imaginary[index]];
    }
  }

  for (let length = 2; length <= count; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const stepReal = Math.cos(angle);
    const stepImaginary = Math.sin(angle);
    for (let start = 0; start < count; start += length) {
      let weightReal = 1;
      let weightImaginary = 0;
      for (let index = 0; index < length / 2; index++) {
        const evenReal = real[start + index];
        const evenImaginary = imaginary[start + index];
        const oddReal = real[start + index + length / 2];
        const oddImaginary = imaginary[start + index + length / 2];
        const rotatedReal = oddReal * weightReal - oddImaginary * weightImaginary;
        const rotatedImaginary = oddReal * weightImaginary + oddImaginary * weightReal;
        real[start + index] = evenReal + rotatedReal;
        imaginary[start + index] = evenImaginary + rotatedImaginary;
        real[start + index + length / 2] = evenReal - rotatedReal;
        imaginary[start + index + length / 2] = evenImaginary - rotatedImaginary;
        const nextReal = weightReal * stepReal - weightImaginary * stepImaginary;
        weightImaginary = weightReal * stepImaginary + weightImaginary * stepReal;
        weightReal = nextReal;
      }
    }
  }

  const magnitude = new Float32Array(count / 2 + 1);
  for (let index = 0; index <= count / 2; index++) magnitude[index] = Math.hypot(real[index], imaginary[index]) / count;
  return magnitude;
}

export function numbersFromTable(rows: string[][], columns: string[]): Float32Array<ArrayBuffer> {
  for (let column = 0; column < columns.length; column++) {
    const values: number[] = [];
    for (const row of rows) {
      const value = Number(row[column]);
      if (row[column] !== "" && Number.isFinite(value)) values.push(value);
    }
    if (values.length >= 2) return Float32Array.from(values);
  }
  const values: number[] = [];
  for (const row of rows) for (const cell of row) {
    const value = Number(cell);
    if (cell !== "" && Number.isFinite(value)) values.push(value);
  }
  return Float32Array.from(values);
}

export function numbersFromText(text: string, limit = 8192): Float32Array<ArrayBuffer> {
  const matches = text.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) ?? [];
  const values: number[] = [];
  for (const match of matches) {
    const value = Number(match);
    if (Number.isFinite(value)) values.push(value);
    if (values.length >= limit) break;
  }
  return Float32Array.from(values);
}
