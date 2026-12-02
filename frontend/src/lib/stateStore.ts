import type { ControlValue } from "./studio";
import type { TableState } from "./types";

export interface StoreNode { name: string; color: string; outputs: Record<string, ControlValue> }
export interface StoreCondition { input: string; op: "==" | "!=" | ">" | ">=" | "<" | "<="; value: ControlValue }
export interface StoreTransition { from: string; to: string; after: number; hold: number; conditions: StoreCondition[] }
export interface StoreMachine { initial: string; states: StoreNode[]; transitions: StoreTransition[] }
export interface StoreSnapshot { current: string; entered: number; time: number; count: number; pending: Record<string, number>; history: string[][] }
export const STORE_DEFAULT: StoreMachine = {
  initial: "normal",
  states: [
    { name: "normal", color: "#65c9a5", outputs: { alarm: false, fan: 0.2 } },
    { name: "warning", color: "#facc15", outputs: { alarm: false, fan: 0.7 } },
    { name: "alarm", color: "#fb7185", outputs: { alarm: true, fan: 1 } },
  ],
  transitions: [
    { from: "normal", to: "warning", after: 0, hold: 1, conditions: [{ input: "temperature", op: ">=", value: 50 }] },
    { from: "warning", to: "alarm", after: 0, hold: 1, conditions: [{ input: "temperature", op: ">=", value: 70 }] },
    { from: "warning", to: "normal", after: 0, hold: 1, conditions: [{ input: "temperature", op: "<", value: 45 }] },
    { from: "alarm", to: "normal", after: 0, hold: 2, conditions: [{ input: "temperature", op: "<", value: 45 }] },
  ],
};
const identifier = (value: unknown) => typeof value === "string" && /^[a-zA-Z_]\w*$/.test(value) && value.length <= 64;
const scalar = (value: unknown): value is ControlValue => typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
const reserved = new Set(["state", "stateIndex", "elapsed", "transitionCount", "color"]);

export function parseStateMachine(text: string): StoreMachine {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.states) || !data.states.length || data.states.length > 32 || !Array.isArray(data.transitions) || data.transitions.length > 100) throw new Error("Use 1–32 states and up to 100 transitions");
  const names = new Set<string>();
  for (const state of data.states) {
    if (!state || !identifier(state.name) || names.has(state.name)) throw new Error("State names must be unique identifiers (up to 64 characters)");
    names.add(state.name);
    if (typeof state.color !== "string" || !/^#[\da-f]{6}$/i.test(state.color)) throw new Error("Each state needs a six-digit hex color");
    if (!state.outputs || typeof state.outputs !== "object" || Array.isArray(state.outputs) || Object.keys(state.outputs).length > 64 || Object.entries(state.outputs).some(([key, value]) => !identifier(key) || reserved.has(key) || !scalar(value))) throw new Error("State outputs need up to 64 scalar controls; state, stateIndex, elapsed, transitionCount, and color are reserved");
  }
  if (!names.has(data.initial)) throw new Error("Initial state must exist");
  for (const rule of data.transitions) {
    if (!rule || !names.has(rule.from) || !names.has(rule.to) || rule.from === rule.to) throw new Error("Transitions need distinct existing from/to states");
    if (![rule.after, rule.hold].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 86400)) throw new Error("Transition after/hold durations must be 0–86,400 seconds");
    if (!Array.isArray(rule.conditions) || rule.conditions.length > 16 || rule.conditions.some((c: StoreCondition) => !c || typeof c.input !== "string" || !c.input.trim() || !["==", "!=", ">", ">=", "<", "<="].includes(c.op) || !scalar(c.value) || (!["==", "!="].includes(c.op) && typeof c.value !== "number"))) throw new Error("Use up to 16 conditions with input, op, and scalar value; ordered comparisons require numbers");
  }
  return data;
}

export function storeInputs(table: TableState | null, text: string, controls: Record<string, ControlValue>): Record<string, ControlValue> {
  let result: Record<string, ControlValue> = {};
  try {
    const data: unknown = JSON.parse(text);
    if (data && typeof data === "object" && !Array.isArray(data)) result = Object.fromEntries(Object.entries(data).filter(([, value]) => scalar(value)));
    else if (scalar(data)) result = { value: data };
  } catch { if (text.trim()) result.value = text.trim(); }
  Object.assign(result, controls);
  const row = table?.rows.at(-1);
  if (row) table!.columns.forEach((name, i) => {
    delete result[name];
    const value = row[i]?.trim();
    if (value) result[name] = value === "true" ? true : value === "false" ? false : Number.isFinite(Number(value)) ? Number(value) : value;
  });
  return result;
}

export function conditionMatches(condition: StoreCondition, inputs: Record<string, ControlValue>): boolean {
  if (!Object.hasOwn(inputs, condition.input)) return false;
  const value = inputs[condition.input], expected = condition.value;
  if (condition.op === "==") return value === expected;
  if (condition.op === "!=") return value !== expected;
  if (typeof value !== "number" || typeof expected !== "number") return false;
  return condition.op === ">" ? value > expected : condition.op === ">=" ? value >= expected : condition.op === "<" ? value < expected : value <= expected;
}

export function startStore(machine: StoreMachine, time = 0): StoreSnapshot {
  return { current: machine.initial, entered: time, time, count: 0, pending: {}, history: [] };
}
export function enterStore(snapshot: StoreSnapshot, name: string, reason: string): StoreSnapshot {
  return { ...snapshot, current: name, entered: snapshot.time, count: snapshot.count + 1, pending: {}, history: [...snapshot.history, [snapshot.time.toFixed(3), snapshot.current, name, reason]].slice(-200) };
}
export function stepStore(machine: StoreMachine, snapshot: StoreSnapshot, inputs: Record<string, ControlValue>, time: number): StoreSnapshot {
  if (!Number.isFinite(time)) return snapshot;
  if (time < snapshot.time || !machine.states.some((s) => s.name === snapshot.current)) snapshot = startStore(machine, time);
  const next = { ...snapshot, time, pending: { ...snapshot.pending } };
  for (const [i, rule] of machine.transitions.entries()) {
    const key = String(i);
    if (rule.from !== next.current || !rule.conditions.every((condition) => conditionMatches(condition, inputs))) { delete next.pending[key]; continue; }
    next.pending[key] ??= time;
    if (time - next.entered >= rule.after && time - next.pending[key] >= rule.hold) return enterStore(next, rule.to, `Rule ${i + 1}`);
  }
  return next;
}
export function storeOutput(machine: StoreMachine, snapshot: StoreSnapshot): Record<string, ControlValue> {
  const index = Math.max(0, machine.states.findIndex((state) => state.name === snapshot.current));
  const state = machine.states[index];
  return { ...state.outputs, state: state.name, stateIndex: index, color: state.color, elapsed: Number(Math.max(0, snapshot.time - snapshot.entered).toFixed(2)), transitionCount: snapshot.count };
}
export function storeHistory(snapshot: StoreSnapshot): TableState {
  return { kind: "data-table", columns: ["time", "from", "to", "reason"], rows: snapshot.history };
}
