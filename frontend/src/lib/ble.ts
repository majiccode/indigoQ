export interface BleReading {
  name: string;
  value: string;
  unit?: string;
  numeric?: number;
  detail?: string;
}

export const BLE_OPTIONAL_SERVICES = [
  "generic_access",
  "generic_attribute",
  "device_information",
  "heart_rate",
  "health_thermometer",
  "battery_service",
  "environmental_sensing",
  "cycling_speed_and_cadence",
  "running_speed_and_cadence",
  "cycling_power",
  "pulse_oximeter",
  "blood_pressure",
  "glucose",
  "weight_scale",
  "fitness_machine",
  "user_data",
  "current_time",
  "tx_power",
  "link_loss",
  "immediate_alert",
];

const SERVICE_NAMES: Record<string, string> = {
  "1800": "Generic Access",
  "1801": "Generic Attribute",
  "180a": "Device Information",
  "180d": "Heart Rate",
  "1809": "Health Thermometer",
  "180f": "Battery",
  "181a": "Environmental Sensing",
  "1816": "Cycling Speed & Cadence",
  "1814": "Running Speed & Cadence",
  "1818": "Cycling Power",
  "1822": "Pulse Oximeter",
  "1810": "Blood Pressure",
  "1808": "Glucose",
  "181d": "Weight Scale",
  "1826": "Fitness Machine",
  "181c": "User Data",
  "1805": "Current Time",
  "1804": "Tx Power",
  "1803": "Link Loss",
  "1802": "Immediate Alert",
};

const CHARACTERISTIC_NAMES: Record<string, string> = {
  "2a00": "Device Name",
  "2a01": "Appearance",
  "2a04": "Peripheral Preferred Connection Parameters",
  "2a05": "Service Changed",
  "2a19": "Battery Level",
  "2a1c": "Temperature Measurement",
  "2a1d": "Temperature Type",
  "2a1e": "Intermediate Temperature",
  "2a23": "System ID",
  "2a24": "Model Number String",
  "2a25": "Serial Number String",
  "2a26": "Firmware Revision String",
  "2a27": "Hardware Revision String",
  "2a28": "Software Revision String",
  "2a29": "Manufacturer Name String",
  "2a2a": "IEEE 11073-20601 Regulatory Certification Data List",
  "2a37": "Heart Rate Measurement",
  "2a38": "Body Sensor Location",
  "2a39": "Heart Rate Control Point",
  "2a50": "PnP ID",
  "2a5b": "Cycling Speed & Cadence Measurement",
  "2a5c": "Cycling Speed & Cadence Feature",
  "2a63": "Cycling Power Measurement",
  "2a67": "Location and Speed",
  "2a6d": "Pressure",
  "2a6e": "Temperature",
  "2a6f": "Humidity",
};

const STRING_CHARACTERISTICS = new Set(["2a00", "2a24", "2a25", "2a26", "2a27", "2a28", "2a29"]);

const BODY_SENSOR_LOCATIONS: Record<number, string> = {
  0: "Other",
  1: "Chest",
  2: "Wrist",
  3: "Finger",
  4: "Hand",
  5: "Ear Lobe",
  6: "Foot",
};

const TEMPERATURE_TYPES: Record<number, string> = {
  0: "Reserved",
  1: "Armpit",
  2: "Body",
  3: "Ear",
  4: "Finger",
  5: "Gastro-intestinal tract",
  6: "Mouth",
  7: "Rectum",
  8: "Toe",
  9: "Tympanum",
};

export function normalizeBleUuid(uuid: string): string {
  const lower = uuid.trim().toLowerCase().replace(/^0x/, "");
  if (/^[0-9a-f]{4}$/.test(lower)) return `0000${lower}-0000-1000-8000-00805f9b34fb`;
  if (/^[0-9a-f]{8}$/.test(lower)) return `${lower}-0000-1000-8000-00805f9b34fb`;
  return lower;
}

export function shortBleUuid(uuid: string): string {
  const normalized = normalizeBleUuid(uuid);
  const match = normalized.match(/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/);
  return match ? `0x${match[1].toUpperCase()}` : normalized;
}

export function bleServiceName(uuid: string): string {
  const short = shortBleUuid(uuid).slice(2).toLowerCase();
  return SERVICE_NAMES[short] ?? `Service ${shortBleUuid(uuid)}`;
}

export function bleCharacteristicName(uuid: string): string {
  const short = shortBleUuid(uuid).slice(2).toLowerCase();
  return CHARACTERISTIC_NAMES[short] ?? `Characteristic ${shortBleUuid(uuid)}`;
}

function bytesToHex(view: DataView): string {
  let out = "";
  for (let i = 0; i < view.byteLength; i++) {
    if (i) out += " ";
    out += view.getUint8(i).toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

function bytesToAscii(view: DataView): string {
  let out = "";
  for (let i = 0; i < view.byteLength; i++) {
    const byte = view.getUint8(i);
    out += byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".";
  }
  return out;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

function decodeString(view: DataView): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/\0+$/g, "").trim();
}

function parseHeartRate(view: DataView): BleReading | null {
  if (view.byteLength < 2) return null;
  const flags = view.getUint8(0);
  const wide = (flags & 0x01) !== 0;
  const minLength = 1 + (wide ? 2 : 1);
  if (view.byteLength < minLength) return null;
  const value = wide ? view.getUint16(1, true) : view.getUint8(1);
  let offset = minLength;
  const details: string[] = [];
  if (flags & 0x02) details.push((flags & 0x04) ? "sensor contact detected" : "sensor contact not detected");
  if (flags & 0x08 && view.byteLength >= offset + 2) {
    details.push(`energy ${view.getUint16(offset, true)} kJ`);
    offset += 2;
  }
  const rr: number[] = [];
  if (flags & 0x10) {
    while (offset + 2 <= view.byteLength) {
      rr.push((view.getUint16(offset, true) / 1024) * 1000);
      offset += 2;
    }
  }
  if (rr.length) details.push(`RR ${rr.map((interval) => interval.toFixed(0)).join(", ")} ms`);
  return {
    name: "Heart Rate Measurement",
    value: formatNumber(value),
    unit: "bpm",
    numeric: value,
    detail: details.join(" · "),
  };
}

function parseTemperatureMeasurement(view: DataView): BleReading | null {
  if (view.byteLength < 5) return null;
  const flags = view.getUint8(0);
  const fahrenheit = (flags & 0x01) !== 0;
  const raw = view.getFloat32(1, true);
  const celsius = fahrenheit ? ((raw - 32) * 5) / 9 : raw;
  const details: string[] = [];
  let typeOffset = 5;
  if (fahrenheit) details.push(`${raw.toFixed(1)} °F`);
  if ((flags & 0x02) && view.byteLength >= 12) {
    const year = view.getUint16(5, true);
    const month = view.getUint8(7);
    const day = view.getUint8(8);
    const hours = view.getUint8(9);
    const minutes = view.getUint8(10);
    const seconds = view.getUint8(11);
    if (year >= 2000 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      details.push(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")} ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`);
    }
    typeOffset = 12;
  }
  if ((flags & 0x04) && view.byteLength > typeOffset) {
    const type = view.getUint8(typeOffset);
    details.push(TEMPERATURE_TYPES[type] ?? `type ${type}`);
  }
  return {
    name: "Temperature Measurement",
    value: celsius.toFixed(1),
    unit: "°C",
    numeric: celsius,
    detail: details.join(" · "),
  };
}

function parseEnvironmentalTemperature(view: DataView): BleReading | null {
  if (view.byteLength < 2) return null;
  const value = view.getInt16(0, true) / 100;
  return { name: "Temperature", value: value.toFixed(2), unit: "°C", numeric: value };
}

function parseHumidity(view: DataView): BleReading | null {
  if (view.byteLength < 2) return null;
  const value = view.getUint16(0, true) / 100;
  return { name: "Humidity", value: value.toFixed(2), unit: "%", numeric: value };
}

function parsePressure(view: DataView): BleReading | null {
  if (view.byteLength < 4) return null;
  const pascals = view.getUint32(0, true) / 10;
  return {
    name: "Pressure",
    value: (pascals / 100).toFixed(2),
    unit: "hPa",
    numeric: pascals,
    detail: `${pascals.toFixed(1)} Pa`,
  };
}

function parseBodySensorLocation(view: DataView): BleReading | null {
  if (view.byteLength < 1) return null;
  const location = view.getUint8(0);
  return { name: "Body Sensor Location", value: BODY_SENSOR_LOCATIONS[location] ?? `Location ${location}` };
}

function parseTemperatureType(view: DataView): BleReading | null {
  if (view.byteLength < 1) return null;
  const type = view.getUint8(0);
  return { name: "Temperature Type", value: TEMPERATURE_TYPES[type] ?? `Type ${type}` };
}

function parseSystemId(view: DataView): BleReading | null {
  if (view.byteLength < 8) return null;
  return { name: "System ID", value: bytesToHex(view) };
}

function parsePnpId(view: DataView): BleReading | null {
  if (view.byteLength < 7) return null;
  const vendor = new DataView(view.buffer, view.byteOffset + 1, 2);
  const product = new DataView(view.buffer, view.byteOffset + 3, 2);
  const source = view.getUint8(0) === 1 ? "Bluetooth SIG" : "USB Implementer's Forum";
  return {
    name: "PnP ID",
    value: `${source} ${bytesToHex(vendor)}:${bytesToHex(product)}`,
    detail: `vendor ${bytesToHex(vendor)} · product ${bytesToHex(product)} · version ${view.getUint16(5, true)}`,
  };
}

export function parseBleCharacteristic(uuid: string, view: DataView, nameHint?: string): BleReading {
  const short = shortBleUuid(uuid).slice(2).toLowerCase();
  const name = nameHint ?? bleCharacteristicName(uuid);
  let parsed: BleReading | null = null;
  if (short === "2a37") parsed = parseHeartRate(view);
  else if (short === "2a1c") parsed = parseTemperatureMeasurement(view);
  else if (short === "2a1e" && view.byteLength >= 5) {
    const flags = view.getUint8(0);
    const fahrenheit = (flags & 0x01) !== 0;
    const raw = view.getFloat32(1, true);
    const celsius = fahrenheit ? ((raw - 32) * 5) / 9 : raw;
    parsed = { name: "Intermediate Temperature", value: celsius.toFixed(1), unit: "°C", numeric: celsius };
  } else if (short === "2a19" && view.byteLength >= 1) {
    const value = view.getUint8(0);
    parsed = { name: "Battery Level", value: String(value), unit: "%", numeric: value };
  } else if (short === "2a6e") parsed = parseEnvironmentalTemperature(view);
  else if (short === "2a6f") parsed = parseHumidity(view);
  else if (short === "2a6d") parsed = parsePressure(view);
  else if (short === "2a38") parsed = parseBodySensorLocation(view);
  else if (short === "2a1d") parsed = parseTemperatureType(view);
  else if (short === "2a23") parsed = parseSystemId(view);
  else if (short === "2a50") parsed = parsePnpId(view);
  else if (STRING_CHARACTERISTICS.has(short) && view.byteLength > 0) {
    parsed = { name, value: decodeString(view) };
  }
  if (parsed) return { ...parsed, name: parsed.name || name };
  const hex = bytesToHex(view);
  const ascii = bytesToAscii(view);
  return {
    name,
    value: hex || "—",
    detail: hex ? `ASCII ${ascii}` : undefined,
    numeric: undefined,
  };
}
