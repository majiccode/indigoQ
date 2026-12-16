export const ROTOSCOPE_MIME = "application/vnd.indigoq.rotoscope";

export const ROTOSCOPE_PALETTE = [
  "#c8a4ff", "#9cdbbd", "#ffb86b", "#7cc4ff", "#ff8fa3", "#e6e46b",
  "#8ef0e8", "#f29cff", "#b6f28c", "#ff9f6e", "#9ab8ff", "#ffd166",
];

export type RotoscopePoint = [number, number];
export type RotoscopeRing = RotoscopePoint[];
export type RotoscopePolygons = RotoscopeRing[];

export interface RotoscopeTrack {
  id: number;
  color: string;
  frames: (RotoscopePolygons | null)[];
}

export interface RotoscopeAnimation {
  version: 1;
  width: number;
  height: number;
  fps: number;
  duration: number;
  frameCount: number;
  background: string;
  clipStart?: number;
  clipEnd?: number;
  tracks: RotoscopeTrack[];
}

export interface AnalysisTrackFrame {
  frame: number;
  polygons: number[][][];
}

export interface AnalysisTrack {
  id: number;
  colorIndex: number;
  firstFrame: number;
  lastFrame: number;
  frames: AnalysisTrackFrame[];
}

export interface RotoscopeAnalysis {
  width: number;
  height: number;
  sourceWidth?: number;
  sourceHeight?: number;
  sampleFps: number;
  frameCount: number;
  duration: number;
  clipStart: number;
  clipEnd: number;
  tracks: AnalysisTrack[];
}

const SCALE = 8;
const MIN_DECODE_FRAME_LIMIT = 10_000;
const MAX_TRACKS = 100;
const MAX_RINGS = 200;
const MAX_RING_POINTS = 20_000;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP: Record<string, number> = Object.fromEntries(
  Array.from(BASE64_ALPHABET).map((character, index) => [character, index]),
);

export function bytesToBase64(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    output += BASE64_ALPHABET[(triple >> 18) & 63];
    output += BASE64_ALPHABET[(triple >> 12) & 63];
    output += index + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 63] : "=";
    output += index + 2 < bytes.length ? BASE64_ALPHABET[triple & 63] : "=";
  }
  return output;
}

export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const body = padding ? clean.slice(0, -padding) : clean;
  const output = new Uint8Array(Math.floor((body.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (const character of body) {
    const value = BASE64_LOOKUP[character];
    if (value === undefined) throw new Error("Invalid base64 data");
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[offset++] = (buffer >> bits) & 255;
    }
  }
  return output;
}

export function rotoscopeDataUrl(bytes: Uint8Array, mime = ROTOSCOPE_MIME): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) throw new Error("Not a data URL");
  if (!dataUrl.slice(0, comma).includes(";base64")) throw new Error("Data URL is not base64 encoded");
  return base64ToBytes(dataUrl.slice(comma + 1));
}

export function sanitizeFileBase(name: string): string {
  const base = name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return base.slice(0, 60) || "rotoscope";
}

export function buildAnimationFromAnalysis(
  analysis: RotoscopeAnalysis,
  selectedIds: Iterable<number>,
  background = "#101820",
): RotoscopeAnimation {
  const selected = new Set(selectedIds);
  const frameCount = Math.max(1, Math.floor(analysis.frameCount));
  const tracks: RotoscopeTrack[] = [];
  for (const sourceTrack of analysis.tracks) {
    if (!selected.has(sourceTrack.id)) continue;
    const frames: (RotoscopePolygons | null)[] = Array.from({ length: frameCount }, () => null);
    for (const frame of sourceTrack.frames) {
      if (frame.frame < 0 || frame.frame >= frameCount) continue;
      const polygons = frame.polygons
        .map((ring) => ring.map(([x, y]) => [x, y] as RotoscopePoint))
        .filter((ring) => ring.length >= 3);
      frames[frame.frame] = polygons.length ? polygons : null;
    }
    tracks.push({
      id: sourceTrack.id,
      color: ROTOSCOPE_PALETTE[sourceTrack.colorIndex % ROTOSCOPE_PALETTE.length] ?? ROTOSCOPE_PALETTE[0],
      frames,
    });
  }
  return {
    version: 1,
    width: analysis.width,
    height: analysis.height,
    fps: analysis.sampleFps,
    duration: frameCount / analysis.sampleFps,
    frameCount,
    background,
    clipStart: Math.max(0, analysis.clipStart || 0),
    clipEnd: Math.max(0, analysis.clipStart || 0) + frameCount / analysis.sampleFps,
    tracks,
  };
}

export function analysisTrackPolygonsAt(track: AnalysisTrack, frameIndex: number): RotoscopePolygons | null {
  if (!track.frames.length) return null;
  let closest = track.frames[0];
  let bestDistance = Math.abs(closest.frame - frameIndex);
  for (const frame of track.frames) {
    const distance = Math.abs(frame.frame - frameIndex);
    if (distance < bestDistance) {
      closest = frame;
      bestDistance = distance;
    }
  }
  const polygons = closest.polygons
    .map((ring) => ring.map(([x, y]) => [x, y] as RotoscopePoint))
    .filter((ring) => ring.length >= 3);
  return polygons.length ? polygons : null;
}

class ByteWriter {
  private readonly bytes: number[] = [];

  byte(value: number) {
    this.bytes.push(value & 255);
  }

  uint32(value: number) {
    this.byte(value);
    this.byte(value >>> 8);
    this.byte(value >>> 16);
    this.byte(value >>> 24);
  }

  varint(value: number) {
    if (!Number.isInteger(value) || value < 0) throw new Error("Rotoscope encoder received an invalid integer");
    let remaining = value;
    while (remaining >= 128) {
      this.bytes.push((remaining % 128) | 128);
      remaining = Math.floor(remaining / 128);
    }
    this.bytes.push(remaining);
  }

  svarint(value: number) {
    if (!Number.isInteger(value)) throw new Error("Rotoscope encoder received a non-integer coordinate");
    this.varint(value >= 0 ? value * 2 : -value * 2 - 1);
  }

  raw(bytes: Uint8Array) {
    for (const value of bytes) this.bytes.push(value);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

class ByteReader {
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get remaining() {
    return this.bytes.length - this.offset;
  }

  u8(): number {
    if (this.offset >= this.bytes.length) throw new Error("Unexpected end of rotoscope file");
    return this.bytes[this.offset++];
  }

  uint32(): number {
    return this.u8() | (this.u8() << 8) | (this.u8() << 16) | (this.u8() << 24);
  }

  slice(length: number): Uint8Array {
    if (length < 0 || length > this.remaining) throw new Error("Unexpected end of rotoscope file");
    const result = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return result;
  }

  varint(): number {
    let result = 0;
    let multiplier = 1;
    for (let index = 0; index < 8; index++) {
      const byte = this.u8();
      result += (byte & 127) * multiplier;
      if (!(byte & 128)) return result;
      multiplier *= 128;
    }
    throw new Error("Invalid rotoscope varint");
  }

  svarint(): number {
    const value = this.varint();
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  }
}

function quantizePolygons(polygons: RotoscopePolygons): number[][][] {
  return polygons.map((ring) => ring.map(([x, y]) => [Math.round(x * SCALE), Math.round(y * SCALE)]));
}

function polygonsToFloat(rings: number[][][]): RotoscopePolygons {
  return rings.map((ring) => ring.map(([x, y]) => [x / SCALE, y / SCALE] as RotoscopePoint));
}

function sameShape(first: number[][][], second: number[][][]): boolean {
  if (first.length !== second.length) return false;
  return first.every((ring, index) => ring.length === second[index].length);
}

function equalPolygons(first: number[][][], second: number[][][]): boolean {
  if (!sameShape(first, second)) return false;
  return first.every((ring, ringIndex) =>
    ring.every((point, pointIndex) => {
      const other = second[ringIndex][pointIndex];
      return point[0] === other[0] && point[1] === other[1];
    }),
  );
}

export function encodeRotoscope(animation: RotoscopeAnimation): Uint8Array {
  validateAnimation(animation);
  const header = {
    version: 1,
    width: animation.width,
    height: animation.height,
    fps: animation.fps,
    frameCount: animation.frameCount,
    background: animation.background,
    clipStart: animation.clipStart ?? 0,
    clipEnd: animation.clipEnd,
    tracks: animation.tracks.map((track) => ({ id: track.id, color: track.color })),
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const writer = new ByteWriter();
  writer.byte(82);
  writer.byte(79);
  writer.byte(84);
  writer.byte(79);
  writer.byte(1);
  writer.uint32(headerBytes.length);
  writer.raw(headerBytes);

  for (const track of animation.tracks) {
    let previous: number[][][] | null = null;
    for (let frameIndex = 0; frameIndex < animation.frameCount; frameIndex++) {
      const polygons = track.frames[frameIndex] ?? null;
      if (!polygons || !polygons.length) {
        writer.varint(0);
        previous = null;
        continue;
      }
      const quantized = quantizePolygons(polygons);
      if (previous && equalPolygons(previous, quantized)) {
        writer.varint(1);
        continue;
      }
      if (previous && sameShape(previous, quantized)) {
        writer.varint(3);
        for (let ringIndex = 0; ringIndex < quantized.length; ringIndex++) {
          const ring = quantized[ringIndex];
          const previousRing = previous[ringIndex];
          const changes: [number, number, number][] = [];
          for (let pointIndex = 0; pointIndex < ring.length; pointIndex++) {
            const dx = ring[pointIndex][0] - previousRing[pointIndex][0];
            const dy = ring[pointIndex][1] - previousRing[pointIndex][1];
            if (dx !== 0 || dy !== 0) changes.push([pointIndex, dx, dy]);
          }
          writer.varint(changes.length);
          if (changes.length === ring.length) {
            for (const [, dx, dy] of changes) {
              writer.svarint(dx);
              writer.svarint(dy);
            }
            continue;
          }
          let lastIndex = -1;
          for (const [index, dx, dy] of changes) {
            writer.varint(index - lastIndex - 1);
            writer.svarint(dx);
            writer.svarint(dy);
            lastIndex = index;
          }
        }
        previous = quantized;
        continue;
      }
      writer.varint(2);
      writer.varint(quantized.length);
      for (const ring of quantized) {
        writer.varint(ring.length);
        writer.svarint(ring[0][0]);
        writer.svarint(ring[0][1]);
        let previousX = ring[0][0];
        let previousY = ring[0][1];
        for (let pointIndex = 1; pointIndex < ring.length; pointIndex++) {
          writer.svarint(ring[pointIndex][0] - previousX);
          writer.svarint(ring[pointIndex][1] - previousY);
          previousX = ring[pointIndex][0];
          previousY = ring[pointIndex][1];
        }
      }
      previous = quantized;
    }
  }
  return writer.finish();
}

function validateAnimation(animation: RotoscopeAnimation) {
  if (!Number.isFinite(animation.width) || animation.width <= 0 || animation.width > 20_000) {
    throw new Error("Rotoscope width is invalid");
  }
  if (!Number.isFinite(animation.height) || animation.height <= 0 || animation.height > 20_000) {
    throw new Error("Rotoscope height is invalid");
  }
  if (!Number.isFinite(animation.fps) || animation.fps <= 0 || animation.fps > 240) {
    throw new Error("Rotoscope frame rate is invalid");
  }
  if (!Number.isInteger(animation.frameCount) || animation.frameCount < 1) {
    throw new Error("Rotoscope frame count is invalid");
  }
  if (animation.clipStart !== undefined && (!Number.isFinite(animation.clipStart) || animation.clipStart < 0)) {
    throw new Error("Rotoscope clip start is invalid");
  }
  if (animation.clipEnd !== undefined && (!Number.isFinite(animation.clipEnd) || animation.clipEnd < (animation.clipStart ?? 0))) {
    throw new Error("Rotoscope clip end is invalid");
  }
  if (!Array.isArray(animation.tracks) || animation.tracks.length > MAX_TRACKS) {
    throw new Error("Rotoscope has too many tracks");
  }
}

export function decodeRotoscope(bytes: Uint8Array): RotoscopeAnimation {
  const reader = new ByteReader(bytes);
  if (reader.u8() !== 82 || reader.u8() !== 79 || reader.u8() !== 84 || reader.u8() !== 79) {
    throw new Error("Not a rotoscope file");
  }
  const version = reader.u8();
  if (version !== 1) throw new Error(`Unsupported rotoscope version ${version}`);
  const headerLength = reader.uint32();
  if (headerLength <= 0 || headerLength > 1_000_000) throw new Error("Invalid rotoscope header");
  const headerBytes = reader.slice(headerLength);
  let header: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(headerBytes)) as Record<string, unknown>;
  } catch {
    throw new Error("Rotoscope header is not valid JSON");
  }
  if (!header || typeof header !== "object") throw new Error("Rotoscope header is missing");
  const width = Number(header.width);
  const height = Number(header.height);
  const fps = Number(header.fps);
  const frameCount = Number(header.frameCount);
  const background = typeof header.background === "string" ? header.background : "#101820";
  const clipStart = header.clipStart === undefined ? 0 : Number(header.clipStart);
  const clipEnd = header.clipEnd === undefined ? undefined : Number(header.clipEnd);
  const frameLimit = Math.max(MIN_DECODE_FRAME_LIMIT, bytes.length);
  if (!Number.isFinite(width) || width <= 0 || width > 20_000 || !Number.isFinite(height) || height <= 0 || height > 20_000) {
    throw new Error("Rotoscope dimensions are invalid");
  }
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) throw new Error("Rotoscope frame rate is invalid");
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > frameLimit) {
    throw new Error("Rotoscope frame count is invalid");
  }
  if (!Number.isFinite(clipStart) || clipStart < 0) {
    throw new Error("Rotoscope clip start is invalid");
  }
  if (clipEnd !== undefined && (!Number.isFinite(clipEnd) || clipEnd < clipStart)) {
    throw new Error("Rotoscope clip end is invalid");
  }
  if (!Array.isArray(header.tracks) || header.tracks.length > MAX_TRACKS) {
    throw new Error("Rotoscope track list is invalid");
  }
  const trackMeta = header.tracks.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Rotoscope track metadata is invalid");
    const record = item as Record<string, unknown>;
    if (!Number.isFinite(Number(record.id))) throw new Error("Rotoscope track id is invalid");
    if (typeof record.color !== "string" || record.color.length > 64) throw new Error("Rotoscope track color is invalid");
    return { id: Number(record.id), color: record.color };
  });
  const tracks: RotoscopeTrack[] = trackMeta.map((meta) => ({
    id: meta.id,
    color: meta.color,
    frames: Array.from({ length: frameCount }, () => null),
  }));
  for (const track of tracks) {
    let previous: number[][][] | null = null;
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      const state = reader.varint();
      if (state === 0) {
        track.frames[frameIndex] = null;
        previous = null;
      } else if (state === 1) {
        if (!previous) throw new Error("Rotoscope delta references a missing frame");
        track.frames[frameIndex] = polygonsToFloat(previous);
      } else if (state === 2) {
        const ringCount = reader.varint();
        if (ringCount < 1 || ringCount > MAX_RINGS) throw new Error("Rotoscope ring count is invalid");
        const rings: number[][][] = [];
        for (let ringIndex = 0; ringIndex < ringCount; ringIndex++) {
          const pointCount = reader.varint();
          if (pointCount < 3 || pointCount > MAX_RING_POINTS) throw new Error("Rotoscope point count is invalid");
          let x = reader.svarint();
          let y = reader.svarint();
          const ring: number[][] = [[x, y]];
          for (let pointIndex = 1; pointIndex < pointCount; pointIndex++) {
            x += reader.svarint();
            y += reader.svarint();
            ring.push([x, y]);
          }
          rings.push(ring);
        }
        previous = rings;
        track.frames[frameIndex] = polygonsToFloat(rings);
      } else if (state === 3) {
        if (!previous) throw new Error("Rotoscope delta references a missing frame");
        const rings: number[][][] = previous.map((ring) => ring.map((point) => [point[0], point[1]]));
        for (const ring of rings) {
          const changed = reader.varint();
          if (changed > ring.length) throw new Error("Rotoscope delta has too many changes");
          if (changed === ring.length) {
            for (let changeIndex = 0; changeIndex < changed; changeIndex++) {
              ring[changeIndex][0] += reader.svarint();
              ring[changeIndex][1] += reader.svarint();
            }
            continue;
          }
          let lastIndex = -1;
          for (let changeIndex = 0; changeIndex < changed; changeIndex++) {
            const index = lastIndex + 1 + reader.varint();
            if (index >= ring.length || index <= lastIndex) throw new Error("Rotoscope delta index is invalid");
            const dx = reader.svarint();
            const dy = reader.svarint();
            ring[index][0] += dx;
            ring[index][1] += dy;
            lastIndex = index;
          }
        }
        previous = rings;
        track.frames[frameIndex] = polygonsToFloat(rings);
      } else {
        throw new Error("Unknown rotoscope frame state");
      }
    }
  }
  if (reader.remaining !== 0) throw new Error("Rotoscope file has trailing data");
  return {
    version: 1,
    width,
    height,
    fps,
    duration: frameCount / fps,
    frameCount,
    background,
    clipStart,
    ...(clipEnd === undefined ? {} : { clipEnd }),
    tracks,
  };
}

function interpolatePolygons(
  first: RotoscopePolygons,
  second: RotoscopePolygons,
  alpha: number,
): RotoscopePolygons {
  return first.map((ring, ringIndex) =>
    ring.map(([x, y], pointIndex) => {
      const [x2, y2] = second[ringIndex][pointIndex];
      return [x + (x2 - x) * alpha, y + (y2 - y) * alpha] as RotoscopePoint;
    }),
  );
}

export function sampleTrackAt(track: RotoscopeTrack, fps: number, time: number): RotoscopePolygons | null {
  const frameCount = track.frames.length;
  if (!frameCount) return null;
  const position = Math.max(0, Math.min(frameCount - 1, time * fps));
  const firstIndex = Math.floor(position);
  const secondIndex = Math.min(frameCount - 1, firstIndex + 1);
  const alpha = position - firstIndex;
  const first = track.frames[firstIndex];
  const second = track.frames[secondIndex];
  if (!first && !second) return null;
  if (!first) return second;
  if (!second || firstIndex === secondIndex) return first;
  if (sameShapeQuantized(first, second)) return interpolatePolygons(first, second, alpha);
  return alpha < 0.5 ? first : second;
}

function sameShapeQuantized(first: RotoscopePolygons, second: RotoscopePolygons): boolean {
  if (first.length !== second.length) return false;
  return first.every((ring, index) => ring.length === second[index].length);
}

export function sampleRotoscope(animation: RotoscopeAnimation, time: number) {
  return animation.tracks
    .map((track) => ({ track, polygons: sampleTrackAt(track, animation.fps, time) }))
    .filter((entry): entry is { track: RotoscopeTrack; polygons: RotoscopePolygons } => entry.polygons !== null);
}

function colorWithAlpha(color: string, alpha: number): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) {
    const value = Number.parseInt(color.slice(1), 16);
    return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(color)) {
    const r = Number.parseInt(color[1] + color[1], 16);
    const g = Number.parseInt(color[2] + color[2], 16);
    const b = Number.parseInt(color[3] + color[3], 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return color;
}

export function drawRotoscope(
  context: CanvasRenderingContext2D,
  animation: RotoscopeAnimation,
  time: number,
  options: { clear?: boolean; transparent?: boolean } = {},
) {
  context.save();
  if (options.clear !== false) {
    context.clearRect(0, 0, animation.width, animation.height);
    if (!options.transparent) {
      context.fillStyle = animation.background || "#101820";
      context.fillRect(0, 0, animation.width, animation.height);
    }
  }
  const sampled = sampleRotoscope(animation, time);
  const lineWidth = Math.max(1, Math.min(animation.width, animation.height) / 220);
  for (const { track, polygons } of sampled) {
    context.beginPath();
    for (const ring of polygons) {
      if (!ring.length) continue;
      context.moveTo(ring[0][0], ring[0][1]);
      for (let index = 1; index < ring.length; index++) {
        context.lineTo(ring[index][0], ring[index][1]);
      }
      context.closePath();
    }
    context.fillStyle = colorWithAlpha(track.color, 0.32);
    context.fill("evenodd");
    context.strokeStyle = track.color;
    context.lineWidth = lineWidth;
    context.lineJoin = "round";
    context.stroke();
  }
  context.restore();
}

export const ROTOSCOPE_PLAYER_CORE = String.raw`
var ROTO_SCALE = 8;
function rotoBase64ToBytes(text) {
  var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var lookup = {};
  for (var i = 0; i < alphabet.length; i++) lookup[alphabet[i]] = i;
  var clean = String(text).replace(/[^A-Za-z0-9+/=]/g, "");
  var padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  if (padding) clean = clean.slice(0, -padding);
  var output = new Uint8Array(Math.floor(clean.length * 6 / 8));
  var buffer = 0;
  var bits = 0;
  var offset = 0;
  for (var j = 0; j < clean.length; j++) {
    var value = lookup[clean.charAt(j)];
    if (value === undefined) throw new Error("Invalid base64 data");
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[offset++] = (buffer >> bits) & 255;
    }
  }
  return output;
}
function rotoReader(bytes) {
  return {
    bytes: bytes,
    offset: 0,
    u8: function () {
      if (this.offset >= this.bytes.length) throw new Error("Unexpected end of rotoscope file");
      return this.bytes[this.offset++];
    },
    varint: function () {
      var result = 0;
      var multiplier = 1;
      for (var index = 0; index < 8; index++) {
        var byte = this.u8();
        result += (byte & 127) * multiplier;
        if (!(byte & 128)) return result;
        multiplier *= 128;
      }
      throw new Error("Invalid rotoscope varint");
    },
    svarint: function () {
      var value = this.varint();
      return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
    }
  };
}
function rotoPolygonsToFloat(rings) {
  return rings.map(function (ring) {
    return ring.map(function (point) { return [point[0] / ROTO_SCALE, point[1] / ROTO_SCALE]; });
  });
}
function rotoDecode(bytes) {
  var reader = rotoReader(bytes);
  if (reader.u8() !== 82 || reader.u8() !== 79 || reader.u8() !== 84 || reader.u8() !== 79) {
    throw new Error("Not a rotoscope file");
  }
  var version = reader.u8();
  if (version !== 1) throw new Error("Unsupported rotoscope version " + version);
  var headerLength = reader.u8() | (reader.u8() << 8) | (reader.u8() << 16) | (reader.u8() << 24);
  if (headerLength <= 0 || headerLength > 1000000) throw new Error("Invalid rotoscope header");
  if (headerLength > bytes.length - reader.offset) throw new Error("Unexpected end of rotoscope file");
  var headerBytes = bytes.slice(reader.offset, reader.offset + headerLength);
  reader.offset += headerLength;
  var header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(headerBytes));
  var width = Number(header.width);
  var height = Number(header.height);
  var fps = Number(header.fps);
  var frameCount = Number(header.frameCount);
  var clipStart = header.clipStart === undefined ? 0 : Number(header.clipStart);
  if (!isFinite(width) || width <= 0 || width > 20000 || !isFinite(height) || height <= 0 || height > 20000) {
    throw new Error("Rotoscope dimensions are invalid");
  }
  if (!isFinite(fps) || fps <= 0 || fps > 240) throw new Error("Rotoscope frame rate is invalid");
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > Math.max(10000, bytes.length)) {
    throw new Error("Rotoscope frame count is invalid");
  }
  if (!isFinite(clipStart) || clipStart < 0) throw new Error("Rotoscope clip start is invalid");
  if (!Array.isArray(header.tracks) || header.tracks.length > 100) throw new Error("Rotoscope tracks are invalid");
  var tracks = header.tracks.map(function (meta) {
    if (!meta || typeof meta !== "object" || !isFinite(Number(meta.id)) || typeof meta.color !== "string") {
      throw new Error("Rotoscope track metadata is invalid");
    }
    var frames = new Array(frameCount).fill(null);
    return { id: Number(meta.id), color: meta.color, frames: frames };
  });
  for (var t = 0; t < tracks.length; t++) {
    var track = tracks[t];
    var previous = null;
    for (var frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      var state = reader.varint();
      if (state === 0) {
        track.frames[frameIndex] = null;
        previous = null;
      } else if (state === 1) {
        if (!previous) throw new Error("Rotoscope delta references a missing frame");
        track.frames[frameIndex] = rotoPolygonsToFloat(previous);
      } else if (state === 2) {
        var ringCount = reader.varint();
        if (ringCount < 1 || ringCount > 200) throw new Error("Rotoscope ring count is invalid");
        var rings = [];
        for (var ringIndex = 0; ringIndex < ringCount; ringIndex++) {
          var pointCount = reader.varint();
          if (pointCount < 3 || pointCount > 20000) throw new Error("Rotoscope point count is invalid");
          var x = reader.svarint();
          var y = reader.svarint();
          var ring = [[x, y]];
          for (var pointIndex = 1; pointIndex < pointCount; pointIndex++) {
            x += reader.svarint();
            y += reader.svarint();
            ring.push([x, y]);
          }
          rings.push(ring);
        }
        previous = rings;
        track.frames[frameIndex] = rotoPolygonsToFloat(rings);
      } else if (state === 3) {
        if (!previous) throw new Error("Rotoscope delta references a missing frame");
        var nextRings = previous.map(function (ring) {
          return ring.map(function (point) { return [point[0], point[1]]; });
        });
        for (var r = 0; r < nextRings.length; r++) {
          var changed = reader.varint();
          if (changed > nextRings[r].length) throw new Error("Rotoscope delta has too many changes");
          if (changed === nextRings[r].length) {
            for (var fullIndex = 0; fullIndex < changed; fullIndex++) {
              nextRings[r][fullIndex][0] += reader.svarint();
              nextRings[r][fullIndex][1] += reader.svarint();
            }
            continue;
          }
          var lastIndex = -1;
          for (var changeIndex = 0; changeIndex < changed; changeIndex++) {
            var index = lastIndex + 1 + reader.varint();
            if (index >= nextRings[r].length || index <= lastIndex) throw new Error("Rotoscope delta index is invalid");
            var dx = reader.svarint();
            var dy = reader.svarint();
            nextRings[r][index][0] += dx;
            nextRings[r][index][1] += dy;
            lastIndex = index;
          }
        }
        previous = nextRings;
        track.frames[frameIndex] = rotoPolygonsToFloat(nextRings);
      } else {
        throw new Error("Unknown rotoscope frame state");
      }
    }
  }
  if (reader.offset !== bytes.length) throw new Error("Rotoscope file has trailing data");
  return {
    version: 1,
    width: width,
    height: height,
    fps: fps,
    duration: frameCount / fps,
    frameCount: frameCount,
    background: typeof header.background === "string" ? header.background : "#101820",
    clipStart: clipStart,
    tracks: tracks
  };
}
function rotoSameShape(first, second) {
  if (!first || !second || first.length !== second.length) return false;
  for (var i = 0; i < first.length; i++) if (first[i].length !== second[i].length) return false;
  return true;
}
function rotoSampleTrack(track, fps, time) {
  var count = track.frames.length;
  if (!count) return null;
  var position = Math.max(0, Math.min(count - 1, time * fps));
  var firstIndex = Math.floor(position);
  var secondIndex = Math.min(count - 1, firstIndex + 1);
  var alpha = position - firstIndex;
  var first = track.frames[firstIndex];
  var second = track.frames[secondIndex];
  if (!first && !second) return null;
  if (!first) return second;
  if (!second || firstIndex === secondIndex) return first;
  if (!rotoSameShape(first, second)) return alpha < 0.5 ? first : second;
  return first.map(function (ring, ringIndex) {
    return ring.map(function (point, pointIndex) {
      var other = second[ringIndex][pointIndex];
      return [point[0] + (other[0] - point[0]) * alpha, point[1] + (other[1] - point[1]) * alpha];
    });
  });
}
function rotoColorWithAlpha(color, alpha) {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) {
    var value = parseInt(color.slice(1), 16);
    return "rgba(" + ((value >> 16) & 255) + "," + ((value >> 8) & 255) + "," + (value & 255) + "," + alpha + ")";
  }
  return color;
}
function rotoRender(ctx, anim, time) {
  ctx.save();
  ctx.fillStyle = anim.background || "#101820";
  ctx.fillRect(0, 0, anim.width, anim.height);
  var lineWidth = Math.max(1, Math.min(anim.width, anim.height) / 220);
  for (var t = 0; t < anim.tracks.length; t++) {
    var track = anim.tracks[t];
    var polygons = rotoSampleTrack(track, anim.fps, time);
    if (!polygons || !polygons.length) continue;
    ctx.beginPath();
    for (var r = 0; r < polygons.length; r++) {
      var ring = polygons[r];
      if (!ring.length) continue;
      ctx.moveTo(ring[0][0], ring[0][1]);
      for (var p = 1; p < ring.length; p++) ctx.lineTo(ring[p][0], ring[p][1]);
      ctx.closePath();
    }
    ctx.fillStyle = rotoColorWithAlpha(track.color, 0.32);
    ctx.fill("evenodd");
    ctx.strokeStyle = track.color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.restore();
}
`;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function buildStandalonePlayer(bytes: Uint8Array, options: { title?: string } = {}): string {
  const title = escapeHtml(options.title || "RotoScope player");
  const data = bytesToBase64(bytes);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: #0c1219; color: #dbe6ef; font: 14px system-ui, sans-serif; }
body { display: flex; flex-direction: column; }
header { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid #253342; }
header strong { margin-right: auto; font-weight: 600; }
main { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 16px; }
#roto-canvas { display: block; max-width: 100%; max-height: 100%; width: auto; height: auto; background: #101820; border: 1px solid #253342; border-radius: 8px; }
footer { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px 16px; border-top: 1px solid #253342; }
footer button { padding: 6px 12px; border: 1px solid #40546a; border-radius: 5px; background: #172331; color: inherit; cursor: pointer; }
footer input[type=range] { flex: 1; min-width: 120px; }
#roto-status { color: #9fb2c4; font-size: 12px; }
</style>
</head>
<body>
<header><strong>${title}</strong><span id="roto-status">Loading…</span></header>
<main><canvas id="roto-canvas"></canvas></main>
<footer>
<button id="roto-play" type="button">Pause</button>
<input id="roto-seek" type="range" min="0" max="1" step="0.01" value="0" aria-label="Timeline">
<span id="roto-time">0.00 / 0.00 s</span>
<label><input id="roto-loop" type="checkbox" checked> Loop</label>
</footer>
<script id="roto-data" type="application/octet-stream">${data}</script>
<script>
${ROTOSCOPE_PLAYER_CORE}
(function () {
  var dataNode = document.getElementById("roto-data");
  var status = document.getElementById("roto-status");
  var canvas = document.getElementById("roto-canvas");
  var context = canvas.getContext("2d");
  var animation;
  try {
    animation = rotoDecode(rotoBase64ToBytes(dataNode.textContent || ""));
  } catch (error) {
    status.textContent = "Unable to load rotoscope: " + error.message;
    return;
  }
  status.textContent = animation.width + " × " + animation.height + " · " + animation.tracks.length + " object" + (animation.tracks.length === 1 ? "" : "s");
  canvas.width = animation.width;
  canvas.height = animation.height;
  var playButton = document.getElementById("roto-play");
  var seek = document.getElementById("roto-seek");
  var timeLabel = document.getElementById("roto-time");
  var loopBox = document.getElementById("roto-loop");
  var time = 0;
  var playing = true;
  var last = performance.now();
  seek.max = String(animation.duration);
  function refresh() {
    seek.value = String(Math.min(animation.duration, Math.max(0, time)));
    timeLabel.textContent = time.toFixed(2) + " / " + animation.duration.toFixed(2) + " s";
  }
  function frame(now) {
    var delta = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing) {
      time += delta;
      if (time >= animation.duration) {
        if (loopBox.checked) time = animation.duration > 0 ? time % animation.duration : 0;
        else {
          time = animation.duration;
          playing = false;
          playButton.textContent = "Play";
        }
      }
      refresh();
    }
    rotoRender(context, animation, time);
    requestAnimationFrame(frame);
  }
  playButton.onclick = function () {
    if (time >= animation.duration) time = 0;
    playing = !playing;
    playButton.textContent = playing ? "Pause" : "Play";
    refresh();
  };
  seek.oninput = function () {
    time = Number(seek.value) || 0;
    playing = false;
    playButton.textContent = "Play";
    refresh();
  };
  refresh();
  requestAnimationFrame(frame);
})();
</script>
</body>
</html>
`;
}
