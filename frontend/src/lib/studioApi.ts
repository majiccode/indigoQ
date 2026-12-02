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

export async function studioRequest(path: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(`${API_BASE}/api/studio/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : JSON.stringify(result.detail));
  return result;
}
