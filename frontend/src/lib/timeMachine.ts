import type { ControlValue } from "./studio";
import type { TableState } from "./types";

export interface RecordedOutput { text: string; table: TableState | null; controls: Record<string, ControlValue> }
export interface RecordedFrame extends RecordedOutput { time: number }
export interface Recording { version: 1; sourceName: string; frames: RecordedFrame[]; bookmarks: { name: string; time: number }[] }
export const MAX_RECORDING_FRAMES = 2000;
export const MAX_RECORDING_SIZE = 4_000_000;
export function emptyRecording(): Recording { return { version: 1, sourceName: "", frames: [], bookmarks: [] }; }

export function parseRecording(text: string): Recording {
  if (text.length > MAX_RECORDING_SIZE) throw new Error("Recording limit: 4 million characters");
  const data = JSON.parse(text);
  if (!data || data.version !== 1 || typeof data.sourceName !== "string" || !Array.isArray(data.frames) || data.frames.length > MAX_RECORDING_FRAMES || !Array.isArray(data.bookmarks) || data.bookmarks.length > 100) throw new Error("Expected a version 1 Time Machine recording (up to 2,000 frames and 100 bookmarks)");
  const duration = data.frames.at(-1)?.time ?? 0;
  for (let i = 0; i < data.frames.length; i++) {
    const frame = data.frames[i];
    if (!frame || !Number.isFinite(frame.time) || frame.time < 0 || (i > 0 && frame.time < data.frames[i - 1].time) || typeof frame.text !== "string") throw new Error("Frames need ordered, non-negative times and text");
    if (!frame.controls || typeof frame.controls !== "object" || Array.isArray(frame.controls) || Object.keys(frame.controls).length > 100 || Object.entries(frame.controls).some(([name, value]) => !/^[a-zA-Z_]\w*$/.test(name) || !["string", "number", "boolean"].includes(typeof value) || (typeof value === "number" && !Number.isFinite(value)))) throw new Error("Invalid recorded controls");
    const table = frame.table;
    if (table !== null && (!table || table.kind !== "data-table" || !Array.isArray(table.columns) || table.columns.length > 100 || !table.columns.every((v: unknown) => typeof v === "string") || !Array.isArray(table.rows) || table.rows.length > 10000 || table.rows.some((row: unknown) => !Array.isArray(row) || row.length !== table.columns.length || !row.every((v) => typeof v === "string")))) throw new Error("Invalid recorded table");
  }
  if (data.bookmarks.some((bookmark: { name: unknown; time: number }) => !bookmark || typeof bookmark.name !== "string" || bookmark.name.length > 80 || !Number.isFinite(bookmark.time) || bookmark.time < 0 || bookmark.time > duration)) throw new Error("Invalid bookmark");
  return data;
}

export function frameAt(recording: Recording, time: number): RecordedFrame | null {
  let low = 0, high = recording.frames.length - 1;
  if (high < 0) return null;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (recording.frames[middle].time <= time) low = middle;
    else high = middle - 1;
  }
  return recording.frames[low];
}

export function appendFrame(recording: Recording, output: RecordedOutput, time: number): Recording {
  if (recording.frames.length >= MAX_RECORDING_FRAMES) throw new Error("Recording full: 2,000 frames. Stop and export, or start a new recording.");
  const last = recording.frames.at(-1);
  if (!Number.isFinite(time) || time < 0 || (last && time < last.time)) throw new Error("Recording time must be non-negative and increasing");
  const frame = JSON.parse(JSON.stringify({ ...output, time })) as RecordedFrame;
  const next = { ...recording, frames: [...recording.frames, frame] };
  if (JSON.stringify(next).length > MAX_RECORDING_SIZE - 20_000) throw new Error("Recording full: size limit reached. Stop and export, or start a new recording.");
  return next;
}

export function recordingIndex(recording: Recording): TableState {
  return { kind: "data-table", columns: ["time", "text", "rows", "controls"], rows: recording.frames.map((frame) => [String(frame.time), frame.text, String(frame.table?.rows.length ?? 0), JSON.stringify(frame.controls)]) };
}
