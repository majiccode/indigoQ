import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

function load(name) {
  const source = fs.readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", compiled)(exports, (dep) => load(dep.replace("./", "")));
  return exports;
}

const {
  base64ToBytes,
  bytesToBase64,
  dataUrlBytes,
  encodeRotoscope,
  decodeRotoscope,
  sampleTrackAt,
  sampleRotoscope,
  buildStandalonePlayer,
  buildAnimationFromAnalysis,
  analysisTrackPolygonsAt,
  rotoscopeDataUrl,
  sanitizeFileBase,
  ROTOSCOPE_PLAYER_CORE,
  ROTOSCOPE_MIME,
} = load("rotoscope");

function playerCore() {
  return new Function(`${ROTOSCOPE_PLAYER_CORE}\nreturn { rotoDecode, rotoBase64ToBytes, rotoSampleTrack, rotoRender };`)();
}

function sampleAnimation() {
  const frames = Array.from({ length: 6 }, () => null);
  frames[0] = [[[10, 10], [40, 10], [40, 40], [10, 40]]];
  frames[1] = [[[14, 10], [44, 10], [44, 40], [14, 40]]];
  frames[2] = [[[14, 10], [44, 10], [44, 40], [14, 40]]];
  frames[3] = [[[20, 12], [50, 12], [50, 42], [20, 42]]];
  frames[4] = [[[20, 12], [50, 12], [50, 42], [20, 42]], [[2, 2], [12, 2], [12, 12], [2, 12]]];
  frames[5] = null;
  const secondFrames = Array.from({ length: 6 }, () => null);
  secondFrames[1] = [[[0, 0], [8, 0], [8, 8], [0, 8]], [[2, 2], [6, 2], [6, 6], [2, 6]]];
  return {
    version: 1,
    width: 80,
    height: 60,
    fps: 12,
    duration: 0.5,
    frameCount: 6,
    background: "#101820",
    tracks: [
      { id: 1, color: "#c8a4ff", frames },
      { id: 2, color: "#9cdbbd", frames: secondFrames },
    ],
  };
}

test("rotoscope encode/decode round-trips keyframes, deltas, holes, splits and missing frames", () => {
  const animation = sampleAnimation();
  const bytes = encodeRotoscope(animation);
  const decoded = decodeRotoscope(bytes);
  assert.equal(decoded.width, 80);
  assert.equal(decoded.frameCount, 6);
  assert.equal(decoded.tracks.length, 2);
  assert.deepEqual(decoded.tracks[0].frames[0], animation.tracks[0].frames[0]);
  assert.deepEqual(decoded.tracks[0].frames[3], animation.tracks[0].frames[3]);
  assert.deepEqual(decoded.tracks[0].frames[4], animation.tracks[0].frames[4]);
  assert.equal(decoded.tracks[0].frames[5], null);
  assert.equal(decoded.tracks[1].frames[0], null);
  assert.deepEqual(decoded.tracks[1].frames[1], animation.tracks[1].frames[1]);
});

test("rotoscope delta stream encodes only changed vertices and stays compact", () => {
  const ring = [[10, 10], [20, 10], [30, 10], [30, 20], [30, 30], [20, 30], [10, 30], [10, 20]];
  const frames = Array.from({ length: 60 }, (_, index) => {
    const current = ring.map((point) => [point[0], point[1]]);
    current[0] = [10 + index * 0.25, 10 + index * 0.125];
    return [current];
  });
  const animation = {
    version: 1, width: 80, height: 60, fps: 12, duration: 5, frameCount: 60, background: "#101820",
    tracks: [{ id: 1, color: "#c8a4ff", frames }],
  };
  const bytes = encodeRotoscope(animation);
  const decoded = decodeRotoscope(bytes);
  assert.deepEqual(decoded.tracks[0].frames[59], frames[59]);
  assert.ok(bytes.length < 500, `expected compact delta stream, got ${bytes.length} bytes`);
});

test("rotoscope sampling interpolates matching topologies and holds mismatched ones", () => {
  const animation = sampleAnimation();
  const track = animation.tracks[0];
  const middle = sampleTrackAt(track, animation.fps, 0.5 / animation.fps);
  assert.deepEqual(middle, [[[12, 10], [42, 10], [42, 40], [12, 40]]]);
  const sampled = sampleRotoscope(animation, 0.5 / animation.fps);
  assert.deepEqual(sampled.map((entry) => entry.track.id), [1, 2]);
  const end = sampleTrackAt(track, animation.fps, animation.duration);
  assert.equal(end, null);
});

test("base64 and data URLs round-trip arbitrary bytes", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  const encoded = bytesToBase64(bytes);
  assert.deepEqual(Array.from(base64ToBytes(encoded)), Array.from(bytes));
  const url = rotoscopeDataUrl(bytes);
  assert.ok(url.startsWith(`data:${ROTOSCOPE_MIME};base64,`));
  assert.deepEqual(Array.from(dataUrlBytes(url)), Array.from(bytes));
});

test("standalone player embeds data and player core decodes identically without external resources", () => {
  const animation = sampleAnimation();
  const bytes = encodeRotoscope(animation);
  const core = playerCore();
  const fromCore = core.rotoDecode(core.rotoBase64ToBytes(bytesToBase64(bytes)));
  assert.deepEqual(fromCore.tracks[0].frames, decodeRotoscope(bytes).tracks[0].frames);
  assert.deepEqual(core.rotoSampleTrack(fromCore.tracks[0], fromCore.fps, 0.5 / fromCore.fps), [[[12, 10], [42, 10], [42, 40], [12, 40]]]);

  const html = buildStandalonePlayer(bytes, { title: "Moving <Box>" });
  assert.ok(html.includes("Moving &lt;Box&gt;"));
  assert.ok(html.includes("rotoDecode"));
  assert.ok(!/<script[^>]+src=/i.test(html));
  assert.ok(!/https?:\/\//i.test(html));
  assert.ok(html.includes(bytesToBase64(bytes)));
});

test("malformed rotoscope data is rejected", () => {
  const bytes = encodeRotoscope(sampleAnimation());
  assert.throws(() => decodeRotoscope(Uint8Array.from([1, 2, 3, 4, 5])), /not a rotoscope/i);
  assert.throws(() => decodeRotoscope(bytes.slice(0, bytes.length - 3)), /unexpected end/i);
  assert.throws(() => decodeRotoscope(Uint8Array.from([...bytes, 0])), /trailing data/i);
});

test("analysis conversion filters selected objects and finds nearest frame polygons", () => {
  const analysis = {
    width: 80, height: 60, sampleFps: 10, frameCount: 4, duration: 0.4, clipStart: 1, clipEnd: 1.4,
    tracks: [
      { id: 1, colorIndex: 0, firstFrame: 0, lastFrame: 2, frames: [
        { frame: 0, polygons: [[[0, 0], [10, 0], [10, 10]]] },
        { frame: 2, polygons: [[[2, 2], [12, 2], [12, 12]]] },
      ] },
      { id: 2, colorIndex: 1, firstFrame: 1, lastFrame: 1, frames: [
        { frame: 1, polygons: [[[20, 20], [30, 20], [30, 30]]] },
      ] },
    ],
  };
  const animation = buildAnimationFromAnalysis(analysis, [1]);
  assert.equal(animation.tracks.length, 1);
  assert.equal(animation.tracks[0].color, "#c8a4ff");
  assert.equal(animation.tracks[0].frames[3], null);
  assert.equal(animation.frameCount, 4);
  assert.equal(animation.clipStart, 1);
  assert.equal(animation.clipEnd, 1.4);
  const decoded = decodeRotoscope(encodeRotoscope(animation));
  assert.equal(decoded.clipStart, 1);
  assert.equal(decoded.clipEnd, 1.4);
  assert.deepEqual(analysisTrackPolygonsAt(analysis.tracks[0], 1), [[[0, 0], [10, 0], [10, 10]]]);
  assert.deepEqual(analysisTrackPolygonsAt(analysis.tracks[0], 3), [[[2, 2], [12, 2], [12, 12]]]);
  assert.equal(sanitizeFileBase("My Clip (final).mp4"), "My-Clip-final");
});
