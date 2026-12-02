"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { TableState } from "@/lib/types";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { clearLive, publishLive } from "@/lib/studioRuntime";
import { scanBleDevices, type BackendBleDevice } from "@/lib/studioApi";
import { tableCSV, downloadText } from "@/lib/workspaceData";
import {
  BLE_OPTIONAL_SERVICES,
  bleCharacteristicName,
  bleServiceName,
  parseBleCharacteristic,
  shortBleUuid,
  type BleReading,
} from "@/lib/ble";
import { StudioShell, useStudio } from "./StudioKit";

declare global {
  interface Navigator {
    bluetooth?: {
      requestDevice(options: BluetoothRequestDeviceOptionsLike): Promise<BluetoothDeviceLike>;
      getDevices?(): Promise<BluetoothDeviceLike[]>;
      requestLEScan?(options: BluetoothLEScanOptionsLike): Promise<BluetoothLEScanLike>;
      addEventListener(type: "advertisementreceived", listener: (event: BluetoothAdvertisingEventLike) => void): void;
      removeEventListener(type: "advertisementreceived", listener: (event: BluetoothAdvertisingEventLike) => void): void;
    };
  }
}

interface BluetoothRequestDeviceOptionsLike {
  acceptAllDevices?: boolean;
  optionalServices?: string[];
  filters?: { name?: string; namePrefix?: string; services?: string[] }[];
}

interface BluetoothDeviceLike {
  readonly id: string;
  readonly name: string | null;
  readonly gatt?: BluetoothRemoteGATTServerLike;
  addEventListener(type: "gattserverdisconnected", listener: () => void): void;
  removeEventListener(type: "gattserverdisconnected", listener: () => void): void;
}

interface BluetoothLEScanOptionsLike {
  acceptAllAdvertisements?: boolean;
  keepRepeatedDevices?: boolean;
  filters?: { name?: string; namePrefix?: string; services?: string[] }[];
}

interface BluetoothLEScanLike {
  readonly active: boolean;
  stop(): void;
}

interface BluetoothAdvertisingEventLike {
  readonly device: BluetoothDeviceLike;
  readonly name?: string;
  readonly rssi?: number;
  readonly txPower?: number;
  readonly uuids?: string[];
}

interface BluetoothRemoteGATTServerLike {
  readonly connected: boolean;
  connect(): Promise<BluetoothRemoteGATTServerLike>;
  disconnect(): void;
  getPrimaryServices(): Promise<BluetoothRemoteGATTServiceLike[]>;
}

interface BluetoothRemoteGATTServiceLike {
  readonly uuid: string;
  readonly isPrimary: boolean;
  getCharacteristics(): Promise<BluetoothRemoteGATTCharacteristicLike[]>;
}

interface BluetoothRemoteGATTCharacteristicLike {
  readonly uuid: string;
  readonly value?: DataView | null;
  readonly properties: {
    read: boolean;
    write: boolean;
    writeWithoutResponse: boolean;
    notify: boolean;
    indicate: boolean;
  };
  readValue(): Promise<DataView>;
  startNotifications(): Promise<BluetoothRemoteGATTCharacteristicLike>;
  stopNotifications(): Promise<BluetoothRemoteGATTCharacteristicLike>;
  addEventListener(type: "characteristicvaluechanged", listener: () => void): void;
  removeEventListener(type: "characteristicvaluechanged", listener: () => void): void;
}

interface CharacteristicView {
  key: string;
  uuid: string;
  name: string;
  read: boolean;
  write: boolean;
  notify: boolean;
  indicate: boolean;
  subscribed: boolean;
  busy: boolean;
  last?: string;
}

interface ServiceView {
  uuid: string;
  name: string;
  characteristics: CharacteristicView[];
}

interface Metric {
  key: string;
  name: string;
  unit: string;
  numeric: number;
  display: string;
  at: number;
}

interface TableRow {
  t: number;
  values: Record<string, string>;
}

interface NearbyDevice {
  id: string;
  device: BluetoothDeviceLike;
  name: string;
  rssi: number | null;
  uuids: string[];
  last: number;
  authorized: boolean;
}

function sortNearby(a: NearbyDevice, b: NearbyDevice): number {
  return (b.rssi ?? -999) - (a.rssi ?? -999) || a.name.localeCompare(b.name);
}

const MAX_LOG = 200;
const MAX_ROWS = 240;
const PERSIST_MS = 1000;
const subscribeSupport = () => () => {};
const bleSupported = () => !!navigator.bluetooth;
const bleScanSupported = () => !!navigator.bluetooth?.requestLEScan;
const bleGrantedSupported = () => !!navigator.bluetooth?.getDevices;

function formatValue(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

function metricRank(key: string): number {
  const short = shortBleUuid(key.split(":").pop() ?? "").slice(2).toLowerCase();
  if (short === "2a37") return 0;
  if (short === "2a1c" || short === "2a1e" || short === "2a6e") return 1;
  if (short === "2a19") return 2;
  if (short === "2a6f") return 3;
  if (short === "2a6d") return 4;
  return 9;
}

function readingText(reading: BleReading): string {
  return `${reading.value}${reading.unit ? ` ${reading.unit}` : ""}${reading.detail ? ` (${reading.detail})` : ""}`;
}

export default function BleExplorerWorkspace(props: TypedWorkspaceProps) {
  const workspaceId = props.workspace.id;
  const app = useStudio(props, "ble-explorer");
  const supported = useSyncExternalStore(subscribeSupport, bleSupported, () => false);
  const scanSupported = useSyncExternalStore(subscribeSupport, bleScanSupported, () => false);
  const grantedSupported = useSyncExternalStore(subscribeSupport, bleGrantedSupported, () => false);
  const [device, setDevice] = useState<BluetoothDeviceLike | null>(null);
  const [services, setServices] = useState<ServiceView[]>([]);
  const [nearby, setNearby] = useState<NearbyDevice[]>([]);
  const [backendDevices, setBackendDevices] = useState<BackendBleDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [backendScanning, setBackendScanning] = useState(false);
  const [log, setLog] = useState<string[]>(() => app.state.output ? app.state.output.split("\n").slice(-MAX_LOG) : []);
  const [latest, setLatest] = useState<{ key: string; name: string; display: string }[]>([]);
  const [table, setTable] = useState<TableState | null>(() => app.state.table ?? null);
  const [output, setOutput] = useState(app.state.output);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const deviceRef = useRef<BluetoothDeviceLike | null>(null);
  const serverRef = useRef<BluetoothRemoteGATTServerLike | null>(null);
  const scanRef = useRef<BluetoothLEScanLike | null>(null);
  const backendScanRef = useRef<AbortController | null>(null);
  const characteristicsRef = useRef(new Map<string, BluetoothRemoteGATTCharacteristicLike>());
  const subscriptionsRef = useRef(new Map<string, { characteristic: BluetoothRemoteGATTCharacteristicLike; handler: () => void }>());
  const logRef = useRef<string[]>(log);
  const metricsRef = useRef(new Map<string, Metric>());
  const rowsRef = useRef<TableRow[]>([]);
  const startRef = useRef(0);
  const sessionRef = useRef(0);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPersist = useRef<{ table: TableState | null; output: string } | null>(null);
  const patchRef = useRef(app.patch);

  useEffect(() => { patchRef.current = app.patch; }, [app.patch]);

  const addLog = useCallback((text: string) => {
    logRef.current = [...logRef.current, `[${new Date().toLocaleTimeString()}] ${text}`].slice(-MAX_LOG);
    setLog(logRef.current);
  }, []);

  const upsertNearby = useCallback((nextDevice: BluetoothDeviceLike, details: { name?: string; rssi?: number; uuids?: string[]; authorized?: boolean }) => {
    setNearby((current) => {
      const item: NearbyDevice = {
        id: nextDevice.id,
        device: nextDevice,
        name: nextDevice.name ?? details.name ?? "Unnamed device",
        rssi: details.rssi ?? null,
        uuids: details.uuids ?? [],
        last: Date.now(),
        authorized: details.authorized ?? false,
      };
      const existing = current.find((entry) => entry.id === nextDevice.id);
      if (!existing) return [...current, item].sort(sortNearby).slice(0, 60);
      return current.map((entry) => entry.id === nextDevice.id
        ? { ...entry, ...item, rssi: item.rssi ?? entry.rssi, uuids: item.uuids.length ? item.uuids : entry.uuids, authorized: entry.authorized || item.authorized }
        : entry).sort(sortNearby);
    });
  }, []);

  const handleAdvertisement = useCallback((event: BluetoothAdvertisingEventLike) => {
    if (!event.device) return;
    upsertNearby(event.device, { name: event.name, rssi: event.rssi, uuids: event.uuids });
  }, [upsertNearby]);

  const loadGranted = useCallback(async () => {
    const bluetooth = navigator.bluetooth;
    if (!bluetooth?.getDevices) return;
    try {
      const devices = await bluetooth.getDevices();
      for (const authorized of devices) upsertNearby(authorized, { authorized: true });
      addLog(devices.length ? `Loaded ${devices.length} authorized device(s)` : "No authorized BLE devices yet");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to list authorized devices");
    }
  }, [addLog, upsertNearby]);

  const startScan = useCallback(async () => {
    const bluetooth = navigator.bluetooth;
    if (!bluetooth?.requestLEScan) return;
    if (scanRef.current?.active) return;
    setError("");
    try {
      bluetooth.addEventListener("advertisementreceived", handleAdvertisement);
      const scan = await bluetooth.requestLEScan({ acceptAllAdvertisements: true, keepRepeatedDevices: true });
      scanRef.current = scan;
      setScanning(true);
      addLog("Scanning for BLE advertisements");
    } catch (reason) {
      bluetooth.removeEventListener("advertisementreceived", handleAdvertisement);
      setError(reason instanceof Error ? reason.message : "Unable to scan for BLE devices");
    }
  }, [addLog, handleAdvertisement]);

  const stopScan = useCallback(() => {
    const scan = scanRef.current;
    scanRef.current = null;
    try { scan?.stop(); } catch {}
    if (scan) navigator.bluetooth?.removeEventListener("advertisementreceived", handleAdvertisement);
    setScanning(false);
  }, [handleAdvertisement]);

  const scanBackend = useCallback(async () => {
    backendScanRef.current?.abort();
    const controller = new AbortController();
    backendScanRef.current = controller;
    setBackendScanning(true);
    setError("");
    try {
      const devices = await scanBleDevices(controller.signal);
      if (controller.signal.aborted) return;
      setBackendDevices(devices);
      addLog(`Server scan found ${devices.length} device(s)`);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : "Backend Bluetooth scan failed");
    } finally {
      if (backendScanRef.current === controller) {
        backendScanRef.current = null;
        setBackendScanning(false);
      }
    }
  }, [addLog]);

  const findDevices = useCallback(() => {
    if (scanSupported) void startScan();
    if (grantedSupported) void loadGranted();
    if (!scanSupported) void scanBackend();
  }, [grantedSupported, loadGranted, scanSupported, scanBackend, startScan]);

  const updateCharacteristic = useCallback((key: string, change: Partial<CharacteristicView>) => {
    setServices((current) => current.map((service) => ({
      ...service,
      characteristics: service.characteristics.map((characteristic) => characteristic.key === key ? { ...characteristic, ...change } : characteristic),
    })));
  }, []);

  const schedulePersist = useCallback((nextTable: TableState | null, nextOutput: string) => {
    pendingPersist.current = { table: nextTable, output: nextOutput };
    if (persistTimer.current) return;
    persistTimer.current = setTimeout(() => {
      persistTimer.current = null;
      const pending = pendingPersist.current;
      pendingPersist.current = null;
      if (pending) patchRef.current({ table: pending.table, output: pending.output });
    }, PERSIST_MS);
  }, []);

  const recordReading = useCallback((key: string, reading: BleReading) => {
    const now = Date.now();
    if (!startRef.current) startRef.current = now;
    const text = readingText(reading);
    logRef.current = [...logRef.current, `[${new Date(now).toLocaleTimeString()}] ${reading.name}: ${text}`].slice(-MAX_LOG);
    setLog(logRef.current);

    if (reading.numeric !== undefined && Number.isFinite(reading.numeric)) {
      metricsRef.current.set(key, {
        key,
        name: reading.name,
        unit: reading.unit ?? "",
        numeric: reading.numeric,
        display: `${formatValue(reading.numeric)}${reading.unit ? ` ${reading.unit}` : ""}`,
        at: now,
      });
      const values: Record<string, string> = {};
      for (const [metricKey, metric] of metricsRef.current) values[metricKey] = formatValue(metric.numeric);
      rowsRef.current = [...rowsRef.current, { t: (now - startRef.current) / 1000, values }].slice(-MAX_ROWS);
    }

    const metrics = [...metricsRef.current.values()].sort((a, b) => metricRank(a.key) - metricRank(b.key) || a.name.localeCompare(b.name));
    const used = new Set<string>(["time"]);
    const columns = metrics.map((metric) => {
      let column = metric.name;
      let suffix = 2;
      while (used.has(column)) column = `${metric.name} ${suffix++}`;
      used.add(column);
      return column;
    });
    const nextTable: TableState | null = metrics.length ? {
      kind: "data-table",
      columns: ["time", ...columns],
      rows: rowsRef.current.map((row) => [row.t.toFixed(2), ...metrics.map((metric) => row.values[metric.key] ?? "")]),
    } : null;
    const summary = metrics.map((metric, index) => `${columns[index]}: ${metric.display}`).join("\n");
    const nextOutput = [summary, ...logRef.current.slice(-100)].filter(Boolean).join("\n");

    setLatest(metrics.map((metric) => ({ key: metric.key, name: metric.name, display: metric.display })));
    setTable(nextTable);
    setOutput(nextOutput);
    publishLive(workspaceId, { table: nextTable ?? undefined, text: nextOutput });
    schedulePersist(nextTable, nextOutput);
    updateCharacteristic(key, { last: text });
  }, [workspaceId, schedulePersist, updateCharacteristic]);

  const readCharacteristic = useCallback(async (key: string) => {
    const characteristic = characteristicsRef.current.get(key);
    if (!characteristic?.properties.read) return;
    const session = sessionRef.current;
    updateCharacteristic(key, { busy: true });
    setError("");
    try {
      const value = await characteristic.readValue();
      if (session !== sessionRef.current) return;
      recordReading(key, parseBleCharacteristic(characteristic.uuid, value, bleCharacteristicName(characteristic.uuid)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to read characteristic");
    } finally {
      updateCharacteristic(key, { busy: false });
    }
  }, [recordReading, updateCharacteristic]);

  const subscribeCharacteristic = useCallback(async (key: string) => {
    const characteristic = characteristicsRef.current.get(key);
    if (!characteristic || (!characteristic.properties.notify && !characteristic.properties.indicate)) return;
    if (subscriptionsRef.current.has(key)) return;
    const session = sessionRef.current;
    updateCharacteristic(key, { busy: true });
    setError("");
    const handler = () => {
      const value = characteristic.value;
      if (!value || session !== sessionRef.current) return;
      recordReading(key, parseBleCharacteristic(characteristic.uuid, value, bleCharacteristicName(characteristic.uuid)));
    };
    characteristic.addEventListener("characteristicvaluechanged", handler);
    try {
      await characteristic.startNotifications();
      if (session !== sessionRef.current) {
        characteristic.removeEventListener("characteristicvaluechanged", handler);
        try { await characteristic.stopNotifications(); } catch {}
        return;
      }
      subscriptionsRef.current.set(key, { characteristic, handler });
      updateCharacteristic(key, { subscribed: true });
      addLog(`Subscribed: ${bleCharacteristicName(characteristic.uuid)}`);
    } catch (reason) {
      characteristic.removeEventListener("characteristicvaluechanged", handler);
      setError(reason instanceof Error ? reason.message : "Unable to start notifications");
    } finally {
      updateCharacteristic(key, { busy: false });
    }
  }, [addLog, recordReading, updateCharacteristic]);

  const unsubscribeCharacteristic = useCallback(async (key: string) => {
    const subscription = subscriptionsRef.current.get(key);
    if (!subscription) return;
    subscriptionsRef.current.delete(key);
    subscription.characteristic.removeEventListener("characteristicvaluechanged", subscription.handler);
    updateCharacteristic(key, { subscribed: false });
    addLog(`Unsubscribed: ${bleCharacteristicName(subscription.characteristic.uuid)}`);
    try {
      await subscription.characteristic.stopNotifications();
    } catch {}
  }, [addLog, updateCharacteristic]);

  const discover = useCallback(async (server: BluetoothRemoteGATTServerLike) => {
    const session = sessionRef.current;
    const primary = await server.getPrimaryServices();
    const nextServices: ServiceView[] = [];
    const nextCharacteristics = new Map<string, BluetoothRemoteGATTCharacteristicLike>();
    for (const service of primary) {
      let characteristics: BluetoothRemoteGATTCharacteristicLike[] = [];
      try {
        characteristics = await service.getCharacteristics();
      } catch {}
      const views = characteristics.map((characteristic) => {
        const key = `${service.uuid}:${characteristic.uuid}`;
        nextCharacteristics.set(key, characteristic);
        return {
          key,
          uuid: characteristic.uuid,
          name: bleCharacteristicName(characteristic.uuid),
          read: characteristic.properties.read,
          write: characteristic.properties.write || characteristic.properties.writeWithoutResponse,
          notify: characteristic.properties.notify,
          indicate: characteristic.properties.indicate,
          subscribed: false,
          busy: false,
        };
      });
      nextServices.push({ uuid: service.uuid, name: bleServiceName(service.uuid), characteristics: views });
    }
    if (session !== sessionRef.current) return;
    nextServices.sort((a, b) => a.name.localeCompare(b.name));
    characteristicsRef.current = nextCharacteristics;
    setServices(nextServices);
    addLog(`Found ${nextServices.length} service(s) and ${nextCharacteristics.size} characteristic(s)`);
    for (const service of nextServices) {
      if (service.name !== "Device Information" && service.name !== "Battery") continue;
      for (const characteristic of service.characteristics) {
        if (characteristic.read) void readCharacteristic(characteristic.key);
      }
    }
  }, [addLog, readCharacteristic]);

  const openServer = useCallback(async (nextDevice: BluetoothDeviceLike) => {
    if (!nextDevice.gatt) throw new Error("Device does not expose a GATT server");
    stopScan();
    deviceRef.current = nextDevice;
    setDevice(nextDevice);
    const server = await nextDevice.gatt.connect();
    serverRef.current = server;
    startRef.current = Date.now();
    sessionRef.current++;
    addLog(`Connected: ${nextDevice.name ?? "Unnamed device"} (${nextDevice.id})`);
    await discover(server);
  }, [addLog, discover, stopScan]);

  const resetFailedConnection = useCallback(() => {
    try { serverRef.current?.disconnect(); } catch {}
    serverRef.current = null;
    deviceRef.current = null;
    setDevice(null);
  }, []);

  const connect = useCallback(async () => {
    if (!navigator?.bluetooth) return;
    setError("");
    setBusy(true);
    try {
      const nextDevice = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: BLE_OPTIONAL_SERVICES,
      });
      await openServer(nextDevice);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to connect");
      resetFailedConnection();
    } finally {
      setBusy(false);
    }
  }, [openServer, resetFailedConnection]);

  const connectNearby = useCallback(async (item: NearbyDevice) => {
    setError("");
    setBusy(true);
    try {
      await openServer(item.device);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Failed to connect";
      setError(`${message}${item.authorized ? "" : ". Chrome may require browser approval for new devices; use Browser Chooser if direct access is blocked"}`);
      resetFailedConnection();
    } finally {
      setBusy(false);
    }
  }, [openServer, resetFailedConnection]);

  const connectBackend = useCallback(async (item: BackendBleDevice) => {
    if (!navigator?.bluetooth) return;
    const filters = item.name && item.name !== "Unnamed device" ? [{ name: item.name }] : item.uuids.length ? [{ services: item.uuids }] : undefined;
    setError("");
    setBusy(true);
    try {
      const nextDevice = await navigator.bluetooth.requestDevice({
        ...(filters ? { filters } : { acceptAllDevices: true }),
        optionalServices: BLE_OPTIONAL_SERVICES,
      });
      await openServer(nextDevice);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to connect");
      resetFailedConnection();
    } finally {
      setBusy(false);
    }
  }, [openServer, resetFailedConnection]);

  const teardown = useCallback(async (message: string, disconnect: boolean) => {
    sessionRef.current++;
    stopScan();
    const subscriptions = [...subscriptionsRef.current.values()];
    subscriptionsRef.current.clear();
    for (const { characteristic, handler } of subscriptions) {
      characteristic.removeEventListener("characteristicvaluechanged", handler);
      try { await characteristic.stopNotifications(); } catch {}
    }
    setServices((current) => current.map((service) => ({
      ...service,
      characteristics: service.characteristics.map((characteristic) => ({ ...characteristic, subscribed: false, busy: false })),
    })));
    if (disconnect) {
      try {
        if (serverRef.current?.connected) serverRef.current.disconnect();
      } catch {}
    }
    serverRef.current = null;
    deviceRef.current = null;
    characteristicsRef.current.clear();
    setDevice(null);
    addLog(message);
  }, [addLog, stopScan]);

  const handleGattDisconnected = useCallback(() => { void teardown("Device disconnected", false); }, [teardown]);

  useEffect(() => {
    if (!device) return;
    const handler = () => handleGattDisconnected();
    device.addEventListener("gattserverdisconnected", handler);
    return () => device.removeEventListener("gattserverdisconnected", handler);
  }, [device, handleGattDisconnected]);

  useEffect(() => () => {
    sessionRef.current++;
    const scan = scanRef.current;
    scanRef.current = null;
    try { scan?.stop(); } catch {}
    backendScanRef.current?.abort();
    backendScanRef.current = null;
    navigator.bluetooth?.removeEventListener("advertisementreceived", handleAdvertisement);
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    for (const { characteristic, handler } of subscriptionsRef.current.values()) {
      characteristic.removeEventListener("characteristicvaluechanged", handler);
      void Promise.resolve(characteristic.stopNotifications()).catch(() => {});
    }
    subscriptionsRef.current.clear();
    try {
      if (serverRef.current?.connected) serverRef.current.disconnect();
    } catch {}
    serverRef.current = null;
    deviceRef.current = null;
    characteristicsRef.current.clear();
    const pending = pendingPersist.current;
    pendingPersist.current = null;
    if (pending) {
      try { patchRef.current({ table: pending.table, output: pending.output }); } catch {}
    }
    clearLive(workspaceId);
  }, [handleAdvertisement, workspaceId]);

  const subscribeAll = useCallback(async () => {
    setBusy(true);
    try {
      for (const service of services) {
        for (const characteristic of service.characteristics) {
          if ((characteristic.notify || characteristic.indicate) && !characteristic.subscribed) {
            await subscribeCharacteristic(characteristic.key);
          }
        }
      }
    } finally {
      setBusy(false);
    }
  }, [services, subscribeCharacteristic]);

  const stopAll = useCallback(async () => {
    for (const key of [...subscriptionsRef.current.keys()]) await unsubscribeCharacteristic(key);
  }, [unsubscribeCharacteristic]);

  const refresh = useCallback(async () => {
    if (!serverRef.current) return;
    setBusy(true);
    setError("");
    try {
      for (const key of [...subscriptionsRef.current.keys()]) await unsubscribeCharacteristic(key);
      characteristicsRef.current.clear();
      setServices([]);
      await discover(serverRef.current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to refresh services");
    } finally {
      setBusy(false);
    }
  }, [discover, unsubscribeCharacteristic]);

  const clearReadings = useCallback(() => {
    metricsRef.current.clear();
    rowsRef.current = [];
    logRef.current = [];
    startRef.current = Date.now();
    pendingPersist.current = null;
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    setLog([]);
    setLatest([]);
    setTable(null);
    setOutput("");
    publishLive(workspaceId, { text: "" });
    patchRef.current({ table: null, output: "" });
  }, [workspaceId]);

  const subscribedCount = services.reduce((count, service) => count + service.characteristics.filter((characteristic) => characteristic.subscribed).length, 0);
  const status = `${app.status} · ${device ? (subscribedCount ? `${subscribedCount} subscribed` : "connected") : "disconnected"}`;

  return <StudioShell kind="ble-explorer" status={status} error={error || app.error}>
    <div className="tool-toolbar">
      {!supported && <span style={{ color: "#ed829d", fontSize: 11 }}>Web Bluetooth not supported</span>}
      {supported && !device && <button disabled={busy} onClick={findDevices}>Find Devices</button>}
      {supported && !device && <button disabled={busy || backendScanning} onClick={() => void scanBackend()}>{backendScanning ? "Server scanning…" : "Server Scan"}</button>}
      {supported && !device && <button disabled={busy} onClick={() => void connect()}>{busy ? "Connecting…" : "Browser Chooser"}</button>}
      {scanning && <button onClick={stopScan}>Stop Scan</button>}
      {supported && device && <button onClick={() => void teardown("Disconnected", true)}>Disconnect</button>}
      {device && <button disabled={busy} onClick={() => void refresh()}>Refresh Services</button>}
      {device && <button disabled={busy} onClick={() => void subscribeAll()}>Subscribe All</button>}
      {device && <button disabled={!subscribedCount} onClick={() => void stopAll()}>Stop Subscriptions</button>}
      <button disabled={!log.length && !table} onClick={clearReadings}>Clear Readings</button>
      {table && <button onClick={() => downloadText("ble-readings.csv", tableCSV(table), "text/csv")}>CSV ↓</button>}
    </div>

    {!supported && (
      <small className="tool-hint">Web Bluetooth requires Chrome or Edge on desktop/Android, served over HTTPS or localhost. Firefox and Safari do not support it.</small>
    )}

    {supported && !device && (
      <div className="ble-nearby" aria-label="Nearby BLE devices">
        <div className="ble-nearby-header">
          <strong>Nearby devices</strong>
          <small>{scanSupported ? "Live scan (experimental API)" : "Browser scanner unavailable — server fallback"}</small>
          {scanning && <span className="ble-badge">scanning</span>}
          {backendScanning && <span className="ble-badge">server scanning</span>}
        </div>
        {nearby.length > 0 || backendDevices.length > 0 ? (
          <div className="ble-nearby-list">
            {nearby.map((item) => (
              <div className="ble-nearby-item" key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <small>{item.id}{item.authorized ? " · authorized" : ""}{item.uuids.length ? ` · ${item.uuids.slice(0, 3).map(shortBleUuid).join(", ")}` : ""}</small>
                </div>
                <span className="ble-signal">{item.rssi === null ? "—" : `${item.rssi} dBm`}</span>
                <button disabled={busy} onClick={() => void connectNearby(item)}>Connect</button>
              </div>
            ))}
            {backendDevices.map((item) => (
              <div className="ble-nearby-item" key={`server-${item.id}`}>
                <div>
                  <strong>{item.name}</strong>
                  <small>server scan · {item.address}{item.uuids.length ? ` · ${item.uuids.slice(0, 3).map(shortBleUuid).join(", ")}` : ""}</small>
                </div>
                <span className="ble-signal">{item.rssi === null ? "—" : `${item.rssi} dBm`}</span>
                <button disabled={busy} title="Opens the browser chooser so Chrome can grant GATT access" onClick={() => void connectBackend(item)}>Connect…</button>
              </div>
            ))}
          </div>
        ) : (
          <small className="tool-hint">
            {scanning ? "Listening for advertisements…" : backendScanning
              ? "Scanning from the Python backend…"
              : "Click Find Devices to scan nearby devices. Server Scan uses the Python backend's Bluetooth adapter; Chrome still asks for approval before GATT access."}
          </small>
        )}
      </div>
    )}

    {device && (
      <div className="ble-device">
        <strong>{device.name ?? "Unnamed device"}</strong>
        <small>{device.id}</small>
      </div>
    )}

    {latest.length > 0 && (
      <div className="ble-metrics">
        {latest.map((metric) => <div className="ble-metric" key={metric.key}><small>{metric.name}</small><strong>{metric.display}</strong></div>)}
      </div>
    )}

    {services.length > 0 && (
      <div className="ble-services" aria-label="GATT services">
        {services.map((service) => (
          <details className="ble-service" key={service.uuid}>
            <summary>
              <strong>{service.name}</strong>
              <code>{shortBleUuid(service.uuid)}</code>
              <small>{service.characteristics.length} characteristic(s)</small>
            </summary>
            {service.characteristics.map((characteristic) => (
              <div className="ble-characteristic" key={characteristic.key}>
                <strong>{characteristic.name}</strong>
                <code>{shortBleUuid(characteristic.uuid)}</code>
                {characteristic.read && <span className="ble-badge">read</span>}
                {characteristic.notify && <span className="ble-badge">notify</span>}
                {characteristic.indicate && <span className="ble-badge">indicate</span>}
                {characteristic.write && <span className="ble-badge">write</span>}
                {characteristic.last && <span className="ble-value">{characteristic.last}</span>}
                <span className="ble-actions">
                  {characteristic.read && <button disabled={busy || characteristic.busy} onClick={() => void readCharacteristic(characteristic.key)}>Read</button>}
                  {(characteristic.notify || characteristic.indicate) && <button disabled={busy || characteristic.busy} onClick={() => void (characteristic.subscribed ? unsubscribeCharacteristic(characteristic.key) : subscribeCharacteristic(characteristic.key))}>{characteristic.subscribed ? "Unsubscribe" : "Subscribe"}</button>}
                </span>
              </div>
            ))}
          </details>
        ))}
      </div>
    )}

    {device && services.length === 0 && !busy && <small className="tool-hint">No GATT services discovered yet. Refresh services or reconnect the device.</small>}

    <div className="usb-log ble-log" aria-label="BLE readings log">
      {log.map((line, index) => (
        <div key={"log-" + index} style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11, padding: 2, borderBottom: "1px solid #ffffff0b" }}>
          {line}
        </div>
      ))}
      {log.length === 0 && <span style={{ fontSize: 11, color: "#6e7a8d", fontStyle: "italic" }}>No readings yet. Connect, subscribe to a notify characteristic, or read a value.</span>}
    </div>

    <small className="tool-hint">
      Requires Web Bluetooth in Chrome or Edge on localhost or HTTPS, with device approval. Live scanning and authorized-device lists use experimental Chrome APIs; when unavailable, the browser chooser is the only way to grant access. Battery and Device Information values read automatically after connecting. Numeric readings publish a live table (time vs. heart rate, temperature, battery) and text log to connected Dashboard, Chart Studio, Data Table, or Text to Speech workspaces. {output ? `${table?.rows.length ?? 0} sample(s) published.` : ""}
    </small>
  </StudioShell>;
}
