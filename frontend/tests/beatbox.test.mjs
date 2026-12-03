import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

function load(name) {
  const source = fs.readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", compiled)(exports, (name) => load(name.replace("./", "")));
  return exports;
}

const {
  BEATBOX_TRACK_COUNT,
  defaultBeatBoxConfig,
  defaultBeatBoxText,
  parseBeatBoxConfig,
  serializeBeatBoxConfig,
  loopDurationSeconds,
  nextLoopBoundary,
  syncPlaybackRate,
  toneToHz,
  formatHz,
  effectiveTrackGain,
  fitAudioChannels,
  encodeWav,
} = load("beatbox");

test("BeatBox defaults give eight empty sync tracks and a two-bar loop", () => {
  const config = defaultBeatBoxConfig();
  assert.equal(config.tracks.length, BEATBOX_TRACK_COUNT);
  assert.deepEqual(config.tracks.map((track) => track.id), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
  assert.ok(config.tracks.every((track) => track.mode === "sync" && track.fileId === null && track.enabled === true));
  assert.equal(config.bpm, 90);
  assert.equal(config.loopBars, 2);
  assert.ok(Math.abs(loopDurationSeconds(config) - (2 * 4 * 60 / 90)) < 1e-9);
  assert.deepEqual(parseBeatBoxConfig(defaultBeatBoxText()), config);
});

test("BeatBox config parsing clamps bad values and fills missing tracks", () => {
  const config = parseBeatBoxConfig(JSON.stringify({
    bpm: 5,
    beatsPerBar: 99,
    loopBars: 3,
    master: 9,
    inputOffsetMs: -900,
    tracks: [{ name: "  Voice  ", mode: "free", level: 9, pan: -9, tone: 9, space: -1, muted: true, enabled: false, fileId: "bad id!" }],
  }));
  assert.equal(config.bpm, 50);
  assert.equal(config.beatsPerBar, 12);
  assert.equal(config.loopBars, 2);
  assert.equal(config.master, 3);
  assert.equal(config.inputOffsetMs, -200);
  assert.equal(config.tracks.length, 8);
  assert.equal(config.tracks[0].name, "Voice");
  assert.equal(config.tracks[0].mode, "free");
  assert.equal(config.tracks[0].level, 5);
  assert.equal(config.tracks[0].pan, -1);
  assert.equal(config.tracks[0].tone, 1);
  assert.equal(config.tracks[0].space, 0);
  assert.equal(config.tracks[0].muted, true);
  assert.equal(config.tracks[0].fileId, null);
  assert.equal(config.tracks[0].enabled, false);
  assert.ok(config.tracks.slice(1).every((track) => track.enabled === true));
  assert.equal(parseBeatBoxConfig("not json").bpm, 90);
  assert.equal(parseBeatBoxConfig(JSON.stringify({ loopBars: 8 })).loopBars, 8);
});

test("BeatBox loop boundaries stay aligned to the shared transport", () => {
  assert.equal(nextLoopBoundary(10, 10, 4), 10);
  assert.equal(nextLoopBoundary(10.1, 10, 4), 14);
  assert.equal(nextLoopBoundary(14, 10, 4), 14);
  assert.equal(nextLoopBoundary(17.9, 10, 4), 18);
  assert.equal(nextLoopBoundary(5, 10, 4), 10);
  assert.equal(nextLoopBoundary(10.0005, 10, 4), 10);
  assert.equal(nextLoopBoundary(5, 10, 0), 5);
});

test("BeatBox sync playback stretches saved loops to the current tempo", () => {
  assert.equal(syncPlaybackRate(4, 4), 1);
  assert.equal(syncPlaybackRate(4, 2), 2);
  assert.equal(syncPlaybackRate(2, 4), 0.5);
  assert.equal(syncPlaybackRate(0, 4), 1);
  assert.equal(syncPlaybackRate(4, 0), 1);
});

test("BeatBox tone, gain, solo, and channel fitting helpers behave", () => {
  assert.equal(toneToHz(0), 200);
  assert.equal(toneToHz(1), 18000);
  assert.equal(formatHz(500), "500");
  assert.equal(formatHz(18000), "18.0k");
  const track = { level: 0.8, pan: 0, tone: 0.5, space: 0, muted: false, solo: false };
  assert.equal(effectiveTrackGain(track, false), 0.8);
  assert.equal(effectiveTrackGain(track, true), 0);
  assert.equal(effectiveTrackGain({ ...track, solo: true }, true), 0.8);
  assert.equal(effectiveTrackGain({ ...track, muted: true }, false), 0);
  assert.deepEqual(Array.from(fitAudioChannels([new Float32Array([1, 2, 3, 4])], 4, 1)[0]), [2, 3, 4, 0]);
  assert.deepEqual(Array.from(fitAudioChannels([new Float32Array([1, 2, 3, 4])], 4, -1)[0]), [0, 1, 2, 3]);
  assert.deepEqual(Array.from(fitAudioChannels([new Float32Array([1, 1, 1, 1])], 4, 0, 2)[0]), [0, 0.5, 0.5, 0]);
});

test("BeatBox WAV encoder writes a 16-bit PCM header and samples", () => {
  const bytes = encodeWav([new Float32Array([0, 1, -1])], 8000);
  const view = new DataView(bytes.buffer);
  const ascii = (offset, length) => Array.from({ length }, (_, index) => String.fromCharCode(view.getUint8(offset + index))).join("");
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(ascii(12, 4), "fmt ");
  assert.equal(ascii(36, 4), "data");
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 6);
  assert.equal(bytes.length, 50);
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
});

test("BeatBox config serializes cleanly for tool state", () => {
  const config = defaultBeatBoxConfig();
  config.tracks[0] = { ...config.tracks[0], fileId: "t1", level: 0.5, pan: 0.25, enabled: false };
  const parsed = parseBeatBoxConfig(serializeBeatBoxConfig(config));
  assert.equal(parsed.tracks[0].fileId, "t1");
  assert.equal(parsed.tracks[0].level, 0.5);
  assert.equal(parsed.tracks[0].pan, 0.25);
  assert.equal(parsed.tracks[0].enabled, false);
  assert.ok(parsed.tracks.slice(1).every((track) => track.enabled === true));
});
