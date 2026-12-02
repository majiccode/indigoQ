import type { ControlValue } from "./studio";
import type { TableState } from "./types";

export interface SignalMapping {
  name: string;
  input: string;
  mode: "number" | "toggle" | "color";
  inputMin: number;
  inputMax: number;
  outputMin: number;
  outputMax: number;
  invert: boolean;
  smoothing: number;
  threshold: number;
  hysteresis: number;
  lowColor: string;
  highColor: string;
  curve: [number, number][];
}
export interface SignalMemory { normalized: number; value: ControlValue }
export const DEFAULT_MAPPING: SignalMapping = {
  name: "frequency", input: "", mode: "number", inputMin: 0, inputMax: 100,
  outputMin: 100, outputMax: 1000, invert: false, smoothing: 0,
  threshold: 0.5, hysteresis: 0.05, lowColor: "#3b82f6", highColor: "#ef4444",
  curve: [[0, 0], [1, 1]],
};

export function parseMappings(text: string): SignalMapping[] {
  const items: unknown = JSON.parse(text);
  if (!Array.isArray(items) || items.length > 32) throw new Error("Use an array of up to 32 mappings");
  const names = new Set<string>();
  return items.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid mapping");
    const mapping = { ...DEFAULT_MAPPING, ...item } as SignalMapping;
    if (!/^[a-zA-Z_]\w*$/.test(mapping.name) || names.has(mapping.name)) throw new Error("Output names must be unique control identifiers");
    names.add(mapping.name);
    if (typeof mapping.input !== "string" || !["number", "toggle", "color"].includes(mapping.mode) || typeof mapping.invert !== "boolean") throw new Error("Invalid input or mapping mode");
    if (![mapping.inputMin, mapping.inputMax, mapping.outputMin, mapping.outputMax, mapping.smoothing, mapping.threshold, mapping.hysteresis].every(Number.isFinite) || mapping.inputMin >= mapping.inputMax) throw new Error("Use finite ranges with input min < max");
    if (mapping.smoothing < 0 || mapping.smoothing > 0.99 || mapping.threshold < 0 || mapping.threshold > 1 || mapping.hysteresis < 0 || mapping.hysteresis > 1) throw new Error("Smoothing: 0–0.99; threshold and hysteresis: 0–1");
    if (![mapping.lowColor, mapping.highColor].every((color) => typeof color === "string" && /^#[\da-f]{6}$/i.test(color))) throw new Error("Colors must be six-digit hex values");
    if (!Array.isArray(mapping.curve) || mapping.curve.length < 2 || mapping.curve.length > 32 || mapping.curve.some((point, i) => !Array.isArray(point) || point.length !== 2 || point.some((v) => !Number.isFinite(v) || v < 0 || v > 1) || (i > 0 && point[0] <= mapping.curve[i - 1][0])) || mapping.curve[0][0] !== 0 || mapping.curve.at(-1)![0] !== 1) throw new Error("Curve needs ordered [x,y] points in 0–1, starting at x=0 and ending at x=1");
    return mapping;
  });
}

export function numericSignals(table: TableState | null, text: string, controls: Record<string, ControlValue>): Record<string, number> {
  const result: Record<string, number> = {};
  const add = (key: string, value: unknown) => {
    if ((typeof value !== "number" && typeof value !== "string" && typeof value !== "boolean") || (typeof value === "string" && !value.trim())) return;
    const number = Number(value);
    if (Number.isFinite(number)) result[key] = number;
  };
  if (text.trim()) {
    try {
      const data: unknown = JSON.parse(text);
      if (data && typeof data === "object" && !Array.isArray(data)) Object.entries(data).forEach(([key, value]) => add(key, value));
      else add("value", data);
    } catch { add("value", text); }
  }
  Object.entries(controls).forEach(([key, value]) => add(key, value));
  const row = table?.rows.at(-1);
  if (row) table!.columns.forEach((column, i) => { delete result[column]; add(column, row[i]); });
  return result;
}

export function curveValue(curve: [number, number][], x: number): number {
  const value = Math.max(0, Math.min(1, x));
  const i = Math.max(1, curve.findIndex((point) => point[0] >= value));
  const a = curve[i - 1], b = curve[i];
  return a[1] + (b[1] - a[1]) * (value - a[0]) / (b[0] - a[0]);
}

export function mapSignal(mapping: SignalMapping, input: number, previous?: SignalMemory): SignalMemory {
  let normalized = Math.max(0, Math.min(1, (input - mapping.inputMin) / (mapping.inputMax - mapping.inputMin)));
  if (mapping.invert) normalized = 1 - normalized;
  normalized = curveValue(mapping.curve, normalized);
  if (previous) normalized = previous.normalized * mapping.smoothing + normalized * (1 - mapping.smoothing);
  let value: ControlValue;
  if (mapping.mode === "toggle") {
    const wasOn = previous?.value === true;
    value = wasOn ? normalized >= mapping.threshold - mapping.hysteresis / 2 : normalized >= mapping.threshold + (previous ? mapping.hysteresis / 2 : 0);
  } else if (mapping.mode === "color") {
    const color = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    value = "#" + [0, 1, 2].map((i) => Math.round(color(mapping.lowColor, i) + (color(mapping.highColor, i) - color(mapping.lowColor, i)) * normalized).toString(16).padStart(2, "0")).join("");
  } else value = Number((mapping.outputMin + normalized * (mapping.outputMax - mapping.outputMin)).toFixed(6));
  return { normalized, value };
}
