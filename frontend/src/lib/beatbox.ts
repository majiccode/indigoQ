export const BEATBOX_TRACK_COUNT = 8;
export const BEATBOX_MIN_BPM = 50;
export const BEATBOX_MAX_BPM = 180;
export const BEATBOX_LOOP_BARS = [1, 2, 4, 8] as const;
export const BEATBOX_FREE_MAX_SECONDS = 30;

export type BeatBoxMode = "sync" | "free";

export interface BeatBoxTrack {
  id: string;
  name: string;
  fileId: string | null;
  enabled: boolean;
  mode: BeatBoxMode;
  level: number;
  pan: number;
  tone: number;
  space: number;
  pitch: number;
  muted: boolean;
  solo: boolean;
}

export interface BeatBoxConfig {
  version: 1;
  bpm: number;
  beatsPerBar: number;
  loopBars: number;
  click: boolean;
  master: number;
  inputOffsetMs: number;
  tracks: BeatBoxTrack[];
}

export interface TrackMix {
  level: number;
  pan: number;
  tone: number;
  space: number;
  pitch: number;
  muted: boolean;
  solo: boolean;
}

const clamp = (value: number, min: number, max: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
const asNumber = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : fallback;
const asBoolean = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;
const asId = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9._:-]+$/.test(value) ? value : null;

export function defaultBeatBoxTrack(index: number): BeatBoxTrack {
  return {
    id: `t${index + 1}`,
    name: `Track ${index + 1}`,
    fileId: null,
    enabled: true,
    mode: "sync",
    level: 1,
    pan: 0,
    tone: 1,
    space: 0.08,
    pitch: 1,
    muted: false,
    solo: false,
  };
}

export function defaultBeatBoxConfig(): BeatBoxConfig {
  return {
    version: 1,
    bpm: 90,
    beatsPerBar: 4,
    loopBars: 2,
    click: true,
    master: 1,
    inputOffsetMs: 0,
    tracks: Array.from({ length: BEATBOX_TRACK_COUNT }, (_, index) => defaultBeatBoxTrack(index)),
  };
}

export function parseBeatBoxConfig(text: string): BeatBoxConfig {
  const fallback = defaultBeatBoxConfig();
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { raw = null; }
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const rawTracks = Array.isArray(source.tracks) ? source.tracks : [];
  const loopBars = BEATBOX_LOOP_BARS.find((bars) => bars === asNumber(source.loopBars, fallback.loopBars)) ?? fallback.loopBars;
  const tracks = Array.from({ length: BEATBOX_TRACK_COUNT }, (_, index) => {
    const template = fallback.tracks[index];
    const item = rawTracks[index];
    const track = item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : {};
    return {
      id: template.id,
      name: typeof track.name === "string" && track.name.trim() ? track.name.trim().slice(0, 40) : template.name,
      fileId: asId(track.fileId),
      enabled: asBoolean(track.enabled, template.enabled),
      mode: track.mode === "free" ? "free" : "sync",
      level: clamp(asNumber(track.level, template.level), 0, 5),
      pan: clamp(asNumber(track.pan, template.pan), -1, 1),
      tone: clamp(asNumber(track.tone, template.tone), 0, 1),
      space: clamp(asNumber(track.space, template.space), 0, 1),
      pitch: clamp(asNumber(track.pitch, template.pitch), 0.5, 2),
      muted: asBoolean(track.muted, template.muted),
      solo: asBoolean(track.solo, template.solo),
    } satisfies BeatBoxTrack;
  });
  return {
    version: 1,
    bpm: clamp(asNumber(source.bpm, fallback.bpm), BEATBOX_MIN_BPM, BEATBOX_MAX_BPM),
    beatsPerBar: Math.round(clamp(asNumber(source.beatsPerBar, fallback.beatsPerBar), 2, 12)),
    loopBars,
    click: asBoolean(source.click, fallback.click),
      master: clamp(asNumber(source.master, fallback.master), 0, 3),
    inputOffsetMs: Math.round(clamp(asNumber(source.inputOffsetMs, fallback.inputOffsetMs), -200, 200)),
    tracks,
  };
}

export function serializeBeatBoxConfig(config: BeatBoxConfig): string {
  return JSON.stringify(config, null, 2);
}

export function defaultBeatBoxText(): string {
  return serializeBeatBoxConfig(defaultBeatBoxConfig());
}

export function beatDuration(bpm: number): number {
  return 60 / clamp(bpm, BEATBOX_MIN_BPM, BEATBOX_MAX_BPM);
}

export function loopDurationSeconds(config: Pick<BeatBoxConfig, "bpm" | "beatsPerBar" | "loopBars">): number {
  return config.loopBars * config.beatsPerBar * beatDuration(config.bpm);
}

export function nextLoopBoundary(now: number, origin: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return now;
  if (!Number.isFinite(origin) || now <= origin + 1e-3) return origin;
  return origin + Math.ceil((now - origin) / duration - 1e-6) * duration;
}

export function syncPlaybackRate(bufferDuration: number, loopLength: number): number {
  if (!Number.isFinite(bufferDuration) || bufferDuration <= 0 || !Number.isFinite(loopLength) || loopLength <= 0) return 1;
  return bufferDuration / loopLength;
}

export function toneToHz(value: number): number {
  return 200 * Math.pow(90, clamp(value, 0, 1));
}

export function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : String(Math.round(hz));
}

export function effectiveTrackGain(track: TrackMix, anySolo: boolean): number {
  return track.muted || (anySolo && !track.solo) ? 0 : clamp(track.level, 0, 5);
}

export function fitAudioChannels(channels: Float32Array[], length: number, offsetFrames = 0, fadeFrames = 0): Float32Array[] {
  const frames = Math.max(1, Math.round(length));
  const fade = Math.max(0, Math.min(Math.round(fadeFrames), Math.floor(frames / 2)));
  const offset = Math.round(offsetFrames);
  return channels.map((channel) => {
    const output = new Float32Array(frames);
    const available = Math.max(0, Math.min(frames, channel.length - offset));
    for (let index = 0; index < available; index++) {
      const source = index + offset;
      if (source >= 0 && source < channel.length) output[index] = channel[source];
    }
    for (let index = 0; index < fade; index++) {
      output[index] *= index / fade;
      output[frames - 1 - index] *= index / fade;
    }
    return output;
  });
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
}

export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  if (!channels.length) throw new Error("WAV needs at least one channel");
  const frameCount = channels[0].length;
  const channelCount = channels.length;
  const bytesPerSample = 2;
  const dataBytes = frameCount * channelCount * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
  view.setUint16(32, channelCount * bytesPerSample, true);
  view.setUint16(34, 8 * bytesPerSample, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const value = clamp(channels[channel][frame] ?? 0, -1, 1);
      view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return new Uint8Array(buffer);
}
