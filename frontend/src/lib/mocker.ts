import type { ControlValue } from "./studio";
import type { TableState } from "./types";

export const MOCK_METHODS = ["ANY", "GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] as const;
export type MockMethod = (typeof MOCK_METHODS)[number];

export const MOCK_RESPONSE_MODES = ["auto", "static", "template", "ollama", "python"] as const;
export type MockResponseMode = (typeof MOCK_RESPONSE_MODES)[number];

export interface MockRoute {
  id: string;
  method: MockMethod;
  path: string;
  status: number;
  body: string;
  contentType: string;
  headers: Record<string, string>;
  delayMs: number;
}

export interface MockerConfig {
  version: 1;
  routes: MockRoute[];
  latencyMs: number;
  jitterMs: number;
  failureRate: number;
  failureStatus: 429 | 500;
  dropRate: number;
  responseMode: MockResponseMode;
  sourceId: string;
}

export interface MockEvent {
  id: number;
  at: number;
  time: string;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
  status: number;
  latencyMs: number;
  routeId: string | null;
  matched: boolean;
  responseBody: string;
  dropped: boolean;
}

export interface ResolvedDynamic {
  mode: "static" | "template" | "ollama" | "python";
  text: string;
  model: string;
  system: string;
  temperature: number;
  pythonTimeout: number;
}

export interface MockerServerConfig extends MockerConfig {
  dynamicText: string;
  ollamaModel: string;
  ollamaSystem: string;
  ollamaTemperature: number;
  pythonTimeout: number;
}

export const DEFAULT_MOCK_ROUTES: MockRoute[] = [
  {
    id: "route-health",
    method: "GET",
    path: "/health",
    status: 200,
    body: '{"status":"ok","service":"contract-mocker","time":"{{timestamp}}"}',
    contentType: "application/json",
    headers: {},
    delayMs: 0,
  },
  {
    id: "route-user",
    method: "GET",
    path: "/users/:id",
    status: 200,
    body: '{"id":"{{id}}","name":"Ada Lovelace","role":"engineer","request":{"method":"{{method}}","path":"{{path}}"}}',
    contentType: "application/json",
    headers: {},
    delayMs: 0,
  },
  {
    id: "route-webhook",
    method: "POST",
    path: "/webhook",
    status: 201,
    body: '{"received":true,"event":"{{body.type}}","uuid":"{{uuid}}"}',
    contentType: "application/json",
    headers: {},
    delayMs: 0,
  },
];

export function defaultMockerConfig(): MockerConfig {
  return {
    version: 1,
    routes: DEFAULT_MOCK_ROUTES.map((route) => ({ ...route, headers: { ...route.headers } })),
    latencyMs: 0,
    jitterMs: 0,
    failureRate: 0,
    failureStatus: 500,
    dropRate: 0,
    responseMode: "auto",
    sourceId: "",
  };
}

function asNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function parseRoute(value: unknown, index: number): MockRoute {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Route ${index + 1} must be an object`);
  const raw = value as Record<string, unknown>;
  const method = typeof raw.method === "string" && (MOCK_METHODS as readonly string[]).includes(raw.method.toUpperCase())
    ? (raw.method.toUpperCase() as MockMethod)
    : "ANY";
  let path = asString(raw.path, "/").trim() || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 500) throw new Error(`Route ${index + 1} path is too long`);
  const headers = raw.headers && typeof raw.headers === "object" && !Array.isArray(raw.headers)
    ? Object.fromEntries(Object.entries(raw.headers as Record<string, unknown>).filter(([, item]) => typeof item === "string").slice(0, 50).map(([key, item]) => [key, String(item)]))
    : {};
  return {
    id: asString(raw.id, `route-${index + 1}`).slice(0, 64) || `route-${index + 1}`,
    method,
    path,
    status: Math.round(asNumber(raw.status, 200, 100, 599)),
    body: asString(raw.body).slice(0, 2_000_000),
    contentType: asString(raw.contentType, "application/json").slice(0, 120) || "application/json",
    headers,
    delayMs: Math.round(asNumber(raw.delayMs, 0, 0, 5000)),
  };
}

export function parseMockerConfig(text: string): MockerConfig {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Mock configuration must be valid JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Mock configuration must be a JSON object");
  const raw = data as Record<string, unknown>;
  if (raw.routes !== undefined && !Array.isArray(raw.routes)) throw new Error("routes must be an array");
  const routes = Array.isArray(raw.routes) ? raw.routes.map(parseRoute) : defaultMockerConfig().routes;
  if (routes.length > 50) throw new Error("Limit: 50 routes");
  const failureStatus = raw.failureStatus === 429 ? 429 : 500;
  const responseMode = typeof raw.responseMode === "string" && (MOCK_RESPONSE_MODES as readonly string[]).includes(raw.responseMode)
    ? (raw.responseMode as MockResponseMode)
    : "auto";
  return {
    version: 1,
    routes,
    latencyMs: Math.round(asNumber(raw.latencyMs, 0, 0, 5000)),
    jitterMs: Math.round(asNumber(raw.jitterMs, 0, 0, 5000)),
    failureRate: asNumber(raw.failureRate, 0, 0, 100),
    failureStatus,
    dropRate: asNumber(raw.dropRate, 0, 0, 100),
    responseMode,
    sourceId: asString(raw.sourceId).slice(0, 64),
  };
}

export function buildServerConfig(config: MockerConfig, dynamic: ResolvedDynamic): MockerServerConfig {
  return {
    ...config,
    responseMode: dynamic.mode,
    dynamicText: dynamic.text.slice(0, 2_000_000),
    ollamaModel: dynamic.model.slice(0, 255),
    ollamaSystem: dynamic.system.slice(0, 100_000),
    ollamaTemperature: asNumber(dynamic.temperature, 0.7, 0, 2),
    pythonTimeout: asNumber(dynamic.pythonTimeout, 8, 1, 20),
  };
}

const BASE_COLUMNS = ["time", "method", "path", "status", "latencyMs", "query", "headers", "body"];
const FIXED_NAMES = new Set(BASE_COLUMNS);

function flattenBody(body: string): Record<string, string> | null {
  try {
    const data: unknown = JSON.parse(body);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return Object.fromEntries(Object.entries(data as Record<string, unknown>).map(([key, value]) => [
      key,
      value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value),
    ]));
  } catch {
    return null;
  }
}

function safeColumn(name: string, used: Set<string>): string {
  const clean = name.replace(/[^\w\- ]+/g, "_").trim().slice(0, 60) || "field";
  let column = FIXED_NAMES.has(clean) ? `json_${clean}` : clean;
  let suffix = 2;
  while (used.has(column)) column = `${clean}_${suffix++}`;
  used.add(column);
  return column;
}

export function eventTable(events: MockEvent[]): TableState {
  const used = new Set<string>(BASE_COLUMNS);
  const bodyColumns = new Map<string, string>();
  const flattened = new Map<number, Record<string, string>>();
  for (const event of events) {
    const values = flattenBody(event.body);
    if (!values) continue;
    flattened.set(event.id, values);
    for (const key of Object.keys(values)) {
      if (bodyColumns.has(key) || bodyColumns.size >= 92) continue;
      bodyColumns.set(key, safeColumn(key, used));
    }
  }
  const columns = [...BASE_COLUMNS, ...bodyColumns.values()];
  const rows = events.map((event) => {
    const values = flattened.get(event.id);
    return [
      event.time,
      event.method,
      event.path,
      String(event.status),
      String(event.latencyMs),
      JSON.stringify(event.query),
      JSON.stringify(event.headers),
      event.body,
      ...[...bodyColumns.keys()].map((key) => values?.[key] ?? ""),
    ];
  });
  return { kind: "data-table", columns, rows };
}

export function requestText(event: MockEvent): string {
  let body: unknown = event.body;
  try { body = event.body ? JSON.parse(event.body) : null; } catch { body = event.body; }
  let responseBody: unknown = event.responseBody;
  try { responseBody = event.responseBody ? JSON.parse(event.responseBody) : null; } catch { responseBody = event.responseBody; }
  return JSON.stringify({
    method: event.method,
    path: event.path,
    query: event.query,
    headers: event.headers,
    body,
    response: { status: event.dropped ? "dropped" : event.status, body: responseBody },
    latencyMs: event.latencyMs,
  }, null, 2);
}

export function samplePath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return normalized.replace(/:([A-Za-z_]\w*)/g, "1").replace(/\*[A-Za-z_]\w*/g, "rest").replace(/\*/g, "rest");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function curlSnippet(url: string, method: string, body = "{}"): string {
  const verb = method === "ANY" ? "GET" : method;
  const lines = [`curl -X ${verb} ${shellQuote(url)}`, "  -H 'Content-Type: application/json'"];
  if (!["GET", "HEAD", "DELETE", "OPTIONS"].includes(verb) && body) lines.push(`  -d ${shellQuote(body)}`);
  return lines.join(" \\\n");
}

export function fetchSnippet(url: string, method: string, body = "{}"): string {
  const verb = method === "ANY" ? "GET" : method;
  const options: Record<string, unknown> = { method: verb, headers: { "Content-Type": "application/json" } };
  if (!["GET", "HEAD", "DELETE", "OPTIONS"].includes(verb) && body) options.body = body;
  return `await fetch(${JSON.stringify(url)}, ${JSON.stringify(options, null, 2)});`;
}

export interface ChaosOverrideResult {
  config: MockerConfig;
  overrides: string[];
}

export function applyControlOverrides(config: MockerConfig, controls: Record<string, ControlValue>): ChaosOverrideResult {
  const next = { ...config, routes: config.routes };
  const overrides: string[] = [];
  for (const [rawName, value] of Object.entries(controls)) {
    const name = rawName.toLowerCase().replace(/[^a-z]/g, "");
    const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
    if (name === "latency" || name === "latencyms") {
      if (!Number.isFinite(numeric)) continue;
      next.latencyMs = Math.round(Math.min(5000, Math.max(0, numeric)));
      overrides.push(`latency ${next.latencyMs} ms`);
    } else if (name === "jitter" || name === "jitterms") {
      if (!Number.isFinite(numeric)) continue;
      next.jitterMs = Math.round(Math.min(5000, Math.max(0, numeric)));
      overrides.push(`jitter ${next.jitterMs} ms`);
    } else if (name === "failure" || name === "failurerate" || name === "errorrate") {
      if (!Number.isFinite(numeric)) continue;
      next.failureRate = Math.min(100, Math.max(0, numeric));
      overrides.push(`failure ${next.failureRate}%`);
    } else if (name === "drop" || name === "droprate") {
      if (!Number.isFinite(numeric)) continue;
      next.dropRate = Math.min(100, Math.max(0, numeric));
      overrides.push(`drop ${next.dropRate}%`);
    } else if (name === "failurestatus" || name === "errorstatus") {
      if (numeric === 429 || numeric === 500) {
        next.failureStatus = numeric;
        overrides.push(`failure status ${numeric}`);
      }
    }
  }
  return { config: next, overrides };
}
