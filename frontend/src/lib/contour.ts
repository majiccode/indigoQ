type Field = (scope: Record<string, number>) => number;

export type Contour = { segments: [number, number, number, number][]; fills: [number, number][][] };

const frac = (a: number, b: number) => {
  const t = a / (a - b);
  return Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0.5;
};

// Marching squares over f(x, y): boundary segments at f = 0 and filled polygons where f < 0.
export function contourField(evaluate: Field, scope: Record<string, number>, xmin: number, xmax: number, ymin: number, ymax: number, columns = 200, rows = 100, fillsWanted = true): Contour {
  const width = columns + 1;
  const values = new Float64Array(width * (rows + 1));
  for (let row = 0; row <= rows; row++) {
    const y = ymin + (ymax - ymin) * row / rows;
    for (let column = 0; column <= columns; column++) {
      const value = evaluate({ ...scope, x: xmin + (xmax - xmin) * column / columns, y });
      values[row * width + column] = Number.isFinite(value) ? value : 1;
    }
  }
  const segments: [number, number, number, number][] = [];
  const fills: [number, number][][] = [];
  const dx = (xmax - xmin) / columns, dy = (ymax - ymin) / rows;
  for (let row = 0; row < rows; row++) {
    const y0 = ymin + row * dy, y1 = y0 + dy;
    for (let column = 0; column < columns; column++) {
      const x0 = xmin + column * dx, x1 = x0 + dx;
      const a = values[row * width + column], b = values[row * width + column + 1];
      const c = values[(row + 1) * width + column + 1], d = values[(row + 1) * width + column];
      const inside = [a < 0, b < 0, c < 0, d < 0];
      const total = Number(inside[0]) + Number(inside[1]) + Number(inside[2]) + Number(inside[3]);
      if (!total) continue;
      const eb = inside[0] !== inside[1] ? [x0 + dx * frac(a, b), y0] : [];
      const er = inside[1] !== inside[2] ? [x1, y0 + dy * frac(b, c)] : [];
      const et = inside[3] !== inside[2] ? [x0 + dx * frac(d, c), y1] : [];
      const el = inside[0] !== inside[3] ? [x0, y0 + dy * frac(a, d)] : [];
      const A = [x0, y0], B = [x1, y0], C = [x1, y1], D = [x0, y1];
      const seg = (p: number[], q: number[]) => { if (p.length && q.length) segments.push([p[0], p[1], q[0], q[1]]); };
      const fill = (...polygons: number[][][]) => { if (fillsWanted) polygons.forEach((polygon) => fills.push(polygon as [number, number][])); };
      if (total === 4) { fill([A, B, C, D]); continue; }
      if (total === 1) {
        if (inside[0]) { fill([A, eb, el]); seg(eb, el); }
        else if (inside[1]) { fill([B, er, eb]); seg(eb, er); }
        else if (inside[2]) { fill([C, et, er]); seg(er, et); }
        else { fill([D, el, et]); seg(et, el); }
      } else if (total === 2) {
        if (inside[0] && inside[1]) { fill([A, B, er, el]); seg(el, er); }
        else if (inside[1] && inside[2]) { fill([B, C, et, eb]); seg(eb, et); }
        else if (inside[2] && inside[3]) { fill([C, D, el, er]); seg(el, er); }
        else if (inside[3] && inside[0]) { fill([D, A, eb, et]); seg(et, eb); }
        else if (inside[0]) { fill([A, eb, el], [C, et, er]); seg(eb, el); seg(et, er); }
        else { fill([B, er, eb], [D, el, et]); seg(eb, er); seg(et, el); }
      } else {
        if (!inside[0]) { fill([B, C, D, el, eb]); seg(eb, el); }
        else if (!inside[1]) { fill([A, eb, er, C, D]); seg(eb, er); }
        else if (!inside[2]) { fill([A, B, er, et, D]); seg(er, et); }
        else { fill([A, B, C, et, el]); seg(et, el); }
      }
    }
  }
  return { segments, fills };
}
