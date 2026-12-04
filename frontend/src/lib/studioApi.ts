import type { MockEvent, MockerServerConfig } from "./mocker";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

export interface BackendBleDevice {
  id: string;
  address: string;
  name: string;
  rssi: number | null;
  uuids: string[];
}

export async function scanBleDevices(signal?: AbortSignal): Promise<BackendBleDevice[]> {
  const response = await fetch(`${API_BASE}/api/studio/bluetooth/scan`, { cache: "no-store", signal });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = result && typeof result.detail === "string" ? result.detail : `Bluetooth scan failed (${response.status})`;
    throw new Error(detail);
  }
  return Array.isArray(result?.devices) ? result.devices as BackendBleDevice[] : [];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function studioRequest<T = any>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE}/api/studio/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  let result: unknown;
  try { result = await response.json(); } catch { result = { detail: `Backend error (${response.status})` }; }
  if (!response.ok) {
    const obj = result as { detail?: unknown } | null;
    const detail = obj && typeof obj.detail === "string" ? obj.detail : `Backend error (${response.status})`;
    throw new Error(detail);
  }
  return result as T;
}

export interface MockEventsResponse {
  online: boolean;
  events: MockEvent[];
  seq: number;
  url: string;
}

export interface MockReplayResponse {
  target: string;
  count: number;
  results: { eventId: number; status: number; durationMs: number; error?: string }[];
}

async function mockRequest<T>(workspaceId: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}/api/studio/mock/${encodeURIComponent(workspaceId)}${path}`, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  let result: unknown;
  try { result = await response.json(); } catch { result = { detail: `Backend error (${response.status})` }; }
  if (!response.ok) {
    const obj = result as { detail?: unknown } | null;
    const detail = obj && typeof obj.detail === "string" ? obj.detail : `Backend error (${response.status})`;
    throw new Error(detail);
  }
  return result as T;
}

export function configureMock(workspaceId: string, config: MockerServerConfig) {
  return mockRequest<{ online: boolean; url: string; seq: number; routes: number }>(workspaceId, "", {
    method: "POST",
    body: JSON.stringify(config),
  });
}

export function takeMockOffline(workspaceId: string) {
  return mockRequest<{ online: boolean; seq: number }>(workspaceId, "", { method: "DELETE" });
}

export function fetchMockEvents(workspaceId: string, after: number, signal?: AbortSignal) {
  return mockRequest<MockEventsResponse>(workspaceId, `/events?after=${Math.max(0, Math.floor(after))}`, { signal });
}

export function clearMockEvents(workspaceId: string) {
  return mockRequest<{ online: boolean; seq: number }>(workspaceId, "/clear", { method: "POST" });
}

export function replayMockEvents(workspaceId: string, body: { target: string; speed: number; eventIds: number[] }) {
  return mockRequest<MockReplayResponse>(workspaceId, "/replay", { method: "POST", body: JSON.stringify(body) });
}
