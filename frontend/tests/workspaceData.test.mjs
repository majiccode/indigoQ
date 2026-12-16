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
const { compileExpression, parseMath } = load("mathEngine");
const { contourField } = load("contour");
const { parseTable, tableCSV, workspaceTable, workspaceText, workspaceFiles, workspaceInputText, parseSlides } = load("workspaceData");
const { documentSource, isPdf, pdfPageText } = load("documentData");
const { parseGraphFile, serializeGraph } = load("graphFile");
const { registerWorkspaceFlush, flushWorkspaces } = load("workspaceFlush");
const { parseControls, savedControls, selectPath, searchPassages, studioDefault } = load("studio");
const { parseCircuit, circuitNets, checkCircuit, pinPosition } = load("circuit");
const { parseMeshes, parseWorld, projectVertex, transformVertex, drawScene, IDENTITY } = load("scene3d");
const { parseHexBytes, transferBytes } = load("usb");
const { parseBleCharacteristic, bleServiceName, bleCharacteristicName, shortBleUuid } = load("ble");
const { isVideo } = load("media");
const { SpeechQueue, speechChunks, appendedText } = load("readAloud");
const { inputState, inputFingerprint, hasPublishedOutput } = load("dataflow");
const { simulate } = load("simulation");
const { diffLines } = load("textDiff");
const { workspaceResizeAt, resizeCursor } = load("geometry");
const { detectSelectionTokens, parseColour, formatColour, replaceTokenValues } = load("selectionEditors");
const { chartPoints, chartBounds, selectedChartRows } = load("chart");
const { fitCurve } = load("curveFit");
const { cExp, cMul, compileComplexExpression, complex, evaluateLinearAlgebra, formatComplex, matDet, matInverse, matMul, matVec, sampleVectorField, updateLinearAssignment } = load("linearAlgebra");
const { speechResults, appendSpeech } = load("speech");
const { transformInput } = load("transform");
const { autoUpdateEnabled, incomingSnapshot } = load("autoUpdate");
const { STORE_DEFAULT, parseStateMachine, storeInputs, conditionMatches, startStore, stepStore, enterStore, storeOutput, storeHistory } = load("stateStore");
const { SLIDE_LAYOUTS, slideBlocks, slideRegions, slideBinding, resolveSlideContent } = load("slideshow");
const { CHIPTUNE_AI_SYSTEM, addInstrument, addPattern, appendOrderStep, cloneSong, defaultInstrument, duplicateInstrument, duplicatePattern, emptySong, exampleSong, moveOrderStep, parseGeneratedSong, parseSongText, removeInstrument, removeOrderStep, removePattern, renderAudition, renderSong, rowSample, serializeSong, setCell, songDurationSeconds, trackerKeyOffset, updateInstrument, updateSong, validateSong } = load("chiptune");
const { fftMagnitude, nextPowerOfTwo, numbersFromTable, numbersFromText } = load("fft");

test("slide source tags preserve their position, ignore code fences and survive section reorder", () => {
  const text = "Intro\n{{source:plot}}\n---\n```md\n{{source:example}}\n---\n```\n{{source:table}}";
  assert.deepEqual(slideBlocks(text).filter((b) => b.kind === "source").map((b) => b.text), ["plot", "table"]);
  assert.equal(slideRegions(text).length, 2);
  const settings = { "binding:plot": JSON.stringify({ workspaceId: "math", view: "line" }) };
  assert.equal(slideBinding(settings, "plot").workspaceId, "math");
  assert.equal(slideBinding(settings, "table"), null);
  assert.deepEqual(parseSlides("# %% One\n```md\n# %% not a slide\n```\n# %% Two\nDone").map((s) => s.title), ["One", "Two"]);
});

test("slideshow showcase has real plots, published images and valid bindings for every tag", () => {
  const { graph } = JSON.parse(fs.readFileSync(new URL("../public/examples/slide-show.json", import.meta.url), "utf8"));
  const show = graph.workspaces.find((w) => w.id === "slides");
  const sources = graph.workspaces.filter((w) => graph.wires.some((wire) => wire.source === w.id && wire.target === show.id));
  const slides = parseSlides(workspaceText(sources.find((w) => w.id === show.tool.settings.deckSource)));
  assert.equal(slides.length, 13);
  assert.deepEqual(new Set(slides.map((s) => show.tool.settings[`tpl:${s.index}`])), new Set(SLIDE_LAYOUTS.map((l) => l.id)));
  for (const slide of slides) for (const block of slideBlocks(slide.body).filter((b) => b.kind === "source")) {
    const binding = slideBinding(show.tool.settings, block.text);
    const content = resolveSlideContent(binding, sources, graph);
    assert.notEqual(content.kind, "missing", `${slide.title}: ${block.text}`);
    if (content.kind === "image") {
      const png = Buffer.from(content.url.split(",")[1], "base64");
      assert.ok(png.readUInt32BE(16) >= 800, "real-sized PNG, not a placeholder pixel");
    }
    if (binding.workspaceId === "slides-math") {
      assert.equal(content.kind, "line");
      assert.equal(content.table.rows.length, 201);
      assert.ok(content.table.rows.some((row) => Math.abs(Number(row[1])) > 0.5));
    }
  }
  assert.equal(resolveSlideContent({ workspaceId: "gone", view: "image" }, sources, graph).kind, "missing");
});

test("State Store holds conditions continuously, prioritizes rules, and releases state controls", () => {
  const machine = parseStateMachine(studioDefault("state-store").text);
  let state = startStore(machine);
  state = stepStore(machine, state, { temperature: 55 }, 0);
  state = stepStore(machine, state, { temperature: 40 }, 0.8);
  state = stepStore(machine, state, { temperature: 55 }, 1);
  state = stepStore(machine, state, { temperature: 55 }, 1.9);
  assert.equal(state.current, "normal");
  state = stepStore(machine, state, { temperature: 55 }, 2);
  assert.equal(state.current, "warning");
  state = stepStore(machine, state, { temperature: 75 }, 3);
  state = stepStore(machine, state, { temperature: 75 }, 4);
  assert.equal(state.current, "alarm");
  assert.equal(storeOutput(machine, state).alarm, true);
  state = stepStore(machine, state, { temperature: 40 }, 5);
  state = stepStore(machine, state, { temperature: 40 }, 7);
  assert.equal(state.current, "normal");
  assert.equal(state.count, 3);
  assert.deepEqual(storeHistory(state).rows[2], ["7.000", "alarm", "normal", "Rule 4"]);
  assert.equal(stepStore(machine, state, {}, 1).current, "normal");
  assert.equal(stepStore(machine, state, {}, 1).count, 0);
  const source = { id: "store", tool: { kind: "state-store", output: JSON.stringify(storeOutput(machine, state)) } };
  assert.equal(savedControls({ workspaces: [source], wires: [{ source: "store", target: "consumer" }] }, "consumer").alarm, false);
  const exclusive = { ...machine, states: machine.states.map((s, i) => ({ ...s, outputs: i === 0 ? { onlyHere: true } : {} })) };
  assert.equal(storeOutput(exclusive, enterStore(state, "warning", "Manual")).onlyHere, undefined);
});

test("State Store combines typed inputs and runs bounded timer transitions", () => {
  const machine = { initial: "idle", states: [{ name: "idle", color: "#123456", outputs: {} }, { name: "done", color: "#abcdef", outputs: {} }], transitions: [{ from: "idle", to: "done", after: 2, hold: 0, conditions: [] }] };
  assert.equal(stepStore(machine, startStore(machine), {}, 1.9).current, "idle");
  assert.equal(stepStore(machine, startStore(machine), {}, 2).current, "done");
  assert.equal(stepStore(machine, startStore(machine), {}, 2).count, 1);
  assert.deepEqual(storeInputs({ columns: ["temperature", "ready", "blank"], rows: [["25", "false", " "]] }, '{"mode":"warm","blank":5}', { enabled: true }), { mode: "warm", enabled: true, temperature: 25, ready: false });
  assert.equal(conditionMatches({ input: "missing", op: "!=", value: 0 }, {}), false);
  assert.equal(conditionMatches({ input: "ready", op: "==", value: false }, { ready: false }), true);
  assert.equal(conditionMatches({ input: "value", op: ">", value: 2 }, { value: "3" }), false);
  for (const change of [{ initial: "missing" }, { states: [machine.states[0], machine.states[0]] }, { transitions: [{ ...machine.transitions[0], hold: -1 }] }, { states: [{ ...machine.states[0], outputs: { state: "bad" } }] }]) assert.throws(() => parseStateMachine(JSON.stringify({ ...machine, ...change })));
  const priority = { ...STORE_DEFAULT, transitions: [{ from: "normal", to: "alarm", after: 0, hold: 0, conditions: [] }, { from: "normal", to: "warning", after: 0, hold: 0, conditions: [] }] };
  assert.equal(stepStore(priority, startStore(priority), {}, 0).current, "alarm");
});

test("State Store starter roundtrips definitions, output controls, and downstream history", () => {
  const graph = parseGraphFile(fs.readFileSync(new URL("../public/examples/state-store.json", import.meta.url), "utf8"));
  const workspace = graph.workspaces.find((w) => w.id === "store-machine");
  const machine = parseStateMachine(workspace.tool.text);
  assert.deepEqual(JSON.parse(workspace.tool.output), storeOutput(machine, startStore(machine)));
  assert.equal(savedControls(graph, "store-dashboard").state, "normal");
  assert.deepEqual(workspaceTable(workspace, graph).columns, ["time", "from", "to", "reason"]);
  assert.equal(autoUpdateEnabled(workspace), true);
});
const { VoiceTurns } = load("voiceTurns");
const { StreamingSpeech } = load("readAloud");

test("voice turns follow interim corrections, send only fresh finalized speech, and reset sessions", () => {
  const turns = new VoiceTurns();
  turns.baseline("mic", { session: "one", text: "Old transcript." });
  assert.equal(turns.observe("mic", { session: "one", text: "Old transcript.", interim: "Good" }), "Good");
  assert.equal(turns.ready, false);
  assert.equal(turns.observe("mic", { session: "one", text: "Old transcript. Good morning." }), "Good morning.");
  assert.equal(turns.ready, true);
  assert.equal(turns.consume(), "Good morning.");
  assert.equal(turns.ready, false);
  turns.observe("mic", { session: "one", text: "Old transcript. Good morning. Where is the station?" });
  assert.equal(turns.consume(), "Where is the station?");
  turns.observe("mic", { session: "two", text: "New session." });
  assert.equal(turns.consume(), "New session.");
});

test("streamed speech buffers tokens, flushes the final tail, and reads identical new answers", () => {
  const speech = new StreamingSpeech();
  assert.equal(speech.take("Bon", true), "");
  assert.equal(speech.take("Bonjour", true), "");
  assert.equal(speech.take("Bonjour. Comment", true), "Bonjour.");
  assert.equal(speech.take("Bonjour. Comment allez-vous", true), "");
  assert.equal(speech.take("Bonjour. Comment allez-vous", false), " Comment allez-vous");
  assert.equal(speech.take("Bonjour. Comment allez-vous", false), "");
  speech.reset();
  assert.equal(speech.take("Bonjour. Comment allez-vous", false), "Bonjour. Comment allez-vous");
  speech.baseline("Existing answer");
  assert.equal(speech.take("Existing answer", false), "");
});
const { DEFAULT_MAPPING, parseMappings, numericSignals, mapSignal, curveValue } = load("signalLoom");
const { emptyRecording, parseRecording, appendFrame, frameAt, recordingIndex, MAX_RECORDING_FRAMES } = load("timeMachine");

test("Signal Loom clamps, bends, inverts, smooths, and maps numeric data", () => {
  const mapping = { ...DEFAULT_MAPPING, input: "heartRate", inputMin: 60, inputMax: 160, outputMin: 100, outputMax: 1000 };
  assert.equal(mapSignal(mapping, 110).value, 550);
  assert.equal(mapSignal(mapping, 0).value, 100);
  assert.equal(mapSignal(mapping, 200).value, 1000);
  assert.equal(mapSignal({ ...mapping, invert: true }, 85).value, 775);
  assert.ok(Math.abs(curveValue([[0, 0], [0.5, 0.2], [1, 1]], 0.75) - 0.6) < 1e-12);
  assert.equal(mapSignal({ ...mapping, smoothing: 0.5 }, 160, mapSignal(mapping, 60)).value, 550);
  assert.deepEqual(numericSignals({ columns: ["heartRate", "missing"], rows: [["90", "4"], ["110", " "]] }, '{"temperature":23,"bad":"no"}', { enabled: true }), { temperature: 23, enabled: 1, heartRate: 110 });
  assert.deepEqual(numericSignals(null, "12.5", {}), { value: 12.5 });
  assert.deepEqual(numericSignals(null, "", {}), {});
});

test("Signal Loom hysteresis prevents threshold chatter and colors interpolate", () => {
  const mapping = { ...DEFAULT_MAPPING, mode: "toggle", threshold: 0.5, hysteresis: 0.2 };
  const off = mapSignal(mapping, 40);
  assert.equal(mapSignal(mapping, 55, off).value, false);
  const on = mapSignal(mapping, 65, off);
  assert.equal(on.value, true);
  assert.equal(mapSignal(mapping, 45, on).value, true);
  assert.equal(mapSignal(mapping, 35, on).value, false);
  assert.equal(mapSignal({ ...DEFAULT_MAPPING, mode: "color", lowColor: "#000000", highColor: "#ffffff" }, 50).value, "#808080");
  assert.equal(parseMappings(JSON.stringify([DEFAULT_MAPPING]))[0].name, "frequency");
  for (const change of [{ inputMax: 0 }, { smoothing: 1 }, { threshold: -1 }, { curve: [[0, 0], [0, 1]] }, { lowColor: "red" }, { name: "bad name" }]) assert.throws(() => parseMappings(JSON.stringify([{ ...DEFAULT_MAPPING, ...change }])));
  assert.throws(() => parseMappings(JSON.stringify([DEFAULT_MAPPING, DEFAULT_MAPPING])), /unique/);
});

test("Time Machine captures immutable snapshots and replays the latest historical frame", () => {
  const input = { text: "first", table: { kind: "data-table", columns: ["value"], rows: [["10"]] }, controls: { frequency: 100, color: "#ffffff", enabled: true } };
  let recording = appendFrame({ ...emptyRecording(), sourceName: "Sensor" }, input, 0);
  input.table.rows[0][0] = "20";
  recording = appendFrame(recording, { ...input, text: "second", controls: { frequency: 200 } }, 1);
  recording = { ...recording, bookmarks: [{ name: "Peak", time: 1 }] };
  assert.equal(recording.frames[0].table.rows[0][0], "10");
  assert.equal(frameAt(recording, 0.9).text, "first");
  assert.equal(frameAt(recording, 1).text, "second");
  assert.equal(frameAt(recording, 20).controls.frequency, 200);
  assert.equal(frameAt(emptyRecording(), 0), null);
  assert.deepEqual(parseRecording(JSON.stringify(recording)), recording);
  assert.equal(recordingIndex(recording).rows[1][0], "1");
  const source = { id: "replay", contents: [], tool: { kind: "time-machine", output: "second", table: recording.frames[1].table, settings: { controls: JSON.stringify(recording.frames[1].controls) } } };
  const graph = { workspaces: [source], wires: [{ source: "replay", target: "consumer" }] };
  assert.deepEqual(savedControls(graph, "consumer"), { frequency: 200 });
  assert.equal(workspaceText(source), "second");
  assert.deepEqual(workspaceTable(source, graph), recording.frames[1].table);
  assert.deepEqual(savedControls({ workspaces: [{ ...source, tool: { kind: "signal-loom", output: '{"rx":30}', settings: {} } }], wires: graph.wires }, "consumer"), { rx: 30 });
});

test("Time Machine rejects corrupt, oversized, and out-of-order captures", () => {
  const frame = { time: 0, text: "", table: null, controls: {} };
  const recording = { ...emptyRecording(), frames: [frame] };
  for (const frames of [[{ ...frame, time: -1 }], [frame, { ...frame, time: -1 }], [{ ...frame, controls: { x: null } }], [{ ...frame, table: { kind: "data-table", columns: ["x"], rows: [[]] } }]]) assert.throws(() => parseRecording(JSON.stringify({ ...recording, frames })));
  assert.throws(() => parseRecording(JSON.stringify({ ...recording, bookmarks: [{ name: "Future", time: 10 }] })), /bookmark/);
  assert.throws(() => appendFrame({ ...recording, frames: Array(MAX_RECORDING_FRAMES).fill(frame) }, frame, 1), /full/);
  assert.throws(() => appendFrame(recording, { ...frame, text: "x".repeat(4_000_000) }, 1), /size limit/);
  assert.throws(() => appendFrame(recording, frame, -1), /time/);
});

test("live control snapshots release removed mappings without reviving saved values", () => {
  const source = fs.readFileSync(new URL("../src/lib/studioRuntime.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const runtime = {};
  new Function("exports", "require", compiled)(runtime, (name) => name === "react" ? { useSyncExternalStore() {} } : load(name.replace("./", "")));
  const graph = { workspaces: [{ id: "loom", tool: { kind: "signal-loom", output: '{"frequency":400,"rx":20}' } }, { id: "consumer" }], wires: [{ source: "loom", target: "consumer" }] };
  assert.deepEqual(runtime.connectedControls(graph, "consumer"), { frequency: 400, rx: 20 });
  runtime.publishLive("loom", { controls: { frequency: 500 } });
  assert.deepEqual(runtime.connectedControls(graph, "consumer"), { frequency: 500 });
  runtime.publishLive("loom", { controls: {} });
  assert.deepEqual(runtime.connectedControls(graph, "consumer"), {});
  graph.workspaces[1].autoUpdate = false;
  assert.deepEqual(runtime.connectedControls(graph, "consumer"), { frequency: 400, rx: 20 });
  runtime.clearLive("loom");
});

test("Signal Loom examples have consistent saved frames and playable mapping pipelines", () => {
  for (const [file, prefix] of [["aurora-instrument", "aurora"], ["thermal-detective", "thermal"]]) {
    const graph = parseGraphFile(fs.readFileSync(new URL(`../public/examples/${file}.json`, import.meta.url), "utf8"));
    const tape = graph.workspaces.find((w) => w.id === `${prefix}-tape`);
    const loom = graph.workspaces.find((w) => w.id === `${prefix}-loom`);
    const recording = parseRecording(tape.tool.text);
    const first = frameAt(recording, tape.tool.settings.time);
    assert.equal(first.text, tape.tool.output);
    assert.deepEqual(first.table, tape.tool.table);
    assert.deepEqual(first.controls, JSON.parse(tape.tool.settings.controls));
    assert.equal(loom.tool.settings.sourceId, tape.id);
    assert.ok(graph.wires.some((wire) => wire.source === tape.id && wire.target === loom.id));
    const mappings = parseMappings(loom.tool.text);
    const memory = {};
    const valuesAt = new Map();
    for (const frame of recording.frames) {
      const inputs = numericSignals(frame.table, frame.text, frame.controls);
      for (const mapping of mappings) {
        assert.ok(Number.isFinite(inputs[mapping.input]), `${file}: missing ${mapping.input}`);
        memory[mapping.name] = mapSignal(mapping, inputs[mapping.input], memory[mapping.name]);
      }
      valuesAt.set(frame.time, Object.fromEntries(Object.entries(memory).map(([name, value]) => [name, value.value])));
    }
    assert.deepEqual(JSON.parse(loom.tool.output), valuesAt.get(0));
    assert.equal(recording.frames.at(-1).time, 12);
    assert.ok(recording.bookmarks.length >= 3);
    const controls = graph.workspaces.find((w) => w.id === tape.tool.settings.sourceId);
    const gestures = Object.fromEntries(parseControls(controls.tool.text).map((control) => [control.name, control.value]));
    const newInputs = numericSignals(null, "", gestures);
    assert.ok(mappings.every((mapping) => Number.isFinite(newInputs[mapping.input])));
    if (prefix === "aurora") {
      assert.ok(valuesAt.get(6).frequency > valuesAt.get(0).frequency);
      assert.ok(valuesAt.get(6).brightness > valuesAt.get(0).brightness);
      assert.ok([...valuesAt.values()].every((value) => value.gain <= 0.08 && value.frequency >= 110 && value.frequency <= 440));
    } else {
      assert.equal(valuesAt.get(5).overheat, false);
      assert.equal(valuesAt.get(6).overheat, true);
      assert.equal(valuesAt.get(9).overheat, true);
      assert.equal(valuesAt.get(10).overheat, false);
      const noHysteresis = { ...mappings.find((mapping) => mapping.name === "overheat"), hysteresis: 0 };
      assert.equal(mapSignal(noHysteresis, 61).value, true);
      assert.equal(mapSignal(noHysteresis, 59, mapSignal(noHysteresis, 78)).value, false);
    }
  }
});

test("document previews select different shared files and publish text for comparison", () => {
  const first = { id: "first", name: "original.pdf", mimeType: "application/octet-stream", dataUrl: "data:application/pdf;base64,one" };
  const second = { id: "second", name: "revision.PDF", mimeType: "application/pdf", dataUrl: "data:application/pdf;base64,two" };
  const source = { id: "files", type: "FileWorkspace", contents: [first, second] };
  assert.equal(documentSource([source], "file|files|first", "").file, first);
  assert.equal(documentSource([source], "file|files|second", "").file, second);
  assert.equal(documentSource([source], "", "").file, first);
  assert.equal(documentSource([source], "file|files|removed", "").missing, true);
  assert.equal(documentSource([], "file|files|first", "").missing, true);
  assert.equal(documentSource([source], "local", "Local document").text, "Local document");
  assert.ok(isPdf(first));
  assert.ok(isPdf(second));
  assert.equal(isPdf({ name: "note.md", mimeType: "text/markdown" }), false);
  const original = pdfPageText([{ type: "beginMarkedContent" }, { str: "Invoice", hasEOL: true }, { str: "Amount:" }, { str: "10", hasEOL: true }]);
  const revision = pdfPageText([{ str: "Invoice", hasEOL: true }, { str: "Amount:" }, { str: "20", hasEOL: true }]);
  assert.equal(original, "Invoice\nAmount: 10");
  const previews = [original, revision].map((output, i) => ({ id: `preview-${i}`, contents: [], tool: { kind: "document-preview", output } }));
  const left = documentSource(previews, "text|preview-0", "").text;
  const right = documentSource(previews, "text|preview-1", "").text;
  assert.equal(left, workspaceText(previews[0]));
  assert.deepEqual(diffLines(left, right).filter((line) => line.kind !== "same"), [{ kind: "add", text: "Amount: 20" }, { kind: "remove", text: "Amount: 10" }]);
});

test("video sources support MIME and filename detection without misclassifying audio recordings", () => {
  for (const [name, mimeType] of [["clip.mp4", "video/mp4"], ["clip", "VIDEO/WEBM; codecs=vp9"], ["clip.MOV", "application/octet-stream"], ["clip.webm", ""], ["clip.mkv", "application/octet-stream"]]) {
    assert.equal(isVideo({ name, mimeType }), true, name);
  }
  for (const [name, mimeType] of [["synth-recording.webm", "audio/webm"], ["sound.ogg", "audio/ogg"], ["note.mp4", "text/plain"], ["report.pdf", "application/pdf"], ["notes.txt", "application/octet-stream"]]) {
    assert.equal(isVideo({ name, mimeType }), false, name);
  }
  const video = { id: "clip", name: "demo.mp4", mimeType: "application/octet-stream", dataUrl: "/api/files/demo" };
  const fileSource = { id: "files", contents: [video] };
  const generatedSource = { id: "generated", contents: [], tool: { kind: "playground", output: "old text", files: [video] } };
  assert.equal(documentSource([fileSource], "", "").file, video);
  assert.equal(documentSource([generatedSource], "file|generated|clip", "").file, video);
  assert.equal(documentSource([generatedSource], "file|generated|clip", "").text, "");
  assert.equal(documentSource([generatedSource], "text|generated", "").text, "old text");
  assert.equal(documentSource([fileSource], "file|files|removed", "").missing, true);
});

test("speech queue reads long documents sequentially, preserves appended updates, and ignores canceled callbacks", () => {
  const spoken = [], states = [], errors = [];
  const synth = { speak(u) { spoken.push(u); }, cancel() {}, pause() {}, resume() {} };
  const queue = new SpeechQueue(synth, (text) => ({ text, onend: null, onerror: null }), (busy) => states.push(busy), (e) => errors.push(e));
  const long = "A sentence about a document. ".repeat(60);
  const chunks = speechChunks(long);
  assert.ok(chunks.length > 1 && chunks.every((s) => s.length <= 350));
  assert.equal(chunks.join(" "), long.trim());
  queue.enqueue(long);
  queue.enqueue("First appended phrase.");
  queue.enqueue("Second appended phrase.");
  let index = 0;
  while (index < spoken.length) spoken[index++].onend();
  assert.deepEqual(spoken.map((u) => u.text), [...chunks, "First appended phrase.", "Second appended phrase."]);
  assert.equal(states.at(-1), false);
  queue.enqueue("Cancel me");
  const canceled = spoken.at(-1);
  queue.stop(); queue.enqueue("New session");
  canceled.onend();
  assert.equal(spoken.at(-1).text, "New session");
  spoken.at(-1).onerror({ error: "network" });
  assert.match(errors[0], /network/);
  assert.equal(appendedText("Hello", "Hello world"), " world");
  assert.equal(appendedText("Old document", "New document"), "");
});

test("speech pause resumes pending chunks and disposal cannot restart playback", () => {
  const spoken = [], synth = { speak(u) { spoken.push(u); }, cancel() {}, pause() {}, resume() {} };
  const queue = new SpeechQueue(synth, (text) => ({ text, onend: null, onerror: null }), () => {}, () => {});
  queue.enqueue("One"); queue.enqueue("Two"); queue.pause();
  spoken[0].onend(); assert.equal(spoken.length, 1);
  queue.resume(); assert.equal(spoken[1].text, "Two");
  queue.dispose(); spoken[1].onend(); assert.equal(spoken.length, 2);
});

test("structured data starter turns sample model output into editable records", async () => {
  const graph = parseGraphFile(fs.readFileSync(new URL("../public/examples/structured-data.json", import.meta.url), "utf8"));
  const ai = graph.workspaces.find((w) => w.id === "records-ai");
  const transform = graph.workspaces.find((w) => w.id === "records-transform");
  const result = await transformInput(ai.tool.output, transform.tool);
  assert.deepEqual(result.table.columns, ["item", "amount"]);
  assert.deepEqual(result.table.rows, [["Notebook", "6.5"], ["Pens", "3"], ["Coffee", "4.25"]]);
  await assert.rejects(transformInput("not valid JSON", transform.tool));
  assert.equal(transform.autoUpdate, false);
});

test("legacy circuit defaults normalize pins, wire indices, and power components", () => {
  const defaults = JSON.parse(studioDefault("electronic-workspace").text);
  defaults.components[0].type = "vsource";
  const circuit = parseCircuit(JSON.stringify(defaults));
  assert.equal(circuit.components[0].type, "power");
  assert.equal(circuit.components[0].pins.length, 2);
  assert.equal(circuit.wires[0].from.pin, "p0");
  assert.deepEqual(checkCircuit(circuit), []);
  assert.equal(circuitNets(circuit).length, 3);
  const part = circuit.components[0];
  assert.notDeepEqual(pinPosition(part, 0), pinPosition({ ...part, rotation: 90 }, 0));
  assert.throws(() => parseCircuit(JSON.stringify({ ...defaults, components: [{ ...defaults.components[0], type: "unknown" }] })), /Unsupported/);
  assert.throws(() => parseCircuit(JSON.stringify({ ...defaults, wires: [{ id: "bad", from: { comp: "missing", pin: 0 }, to: { comp: "c1", pin: 0 } }] })), /missing component/);
  const short = { ...circuit, wires: [...circuit.wires, { id: "short", from: { comp: "c1", pin: "p0" }, to: { comp: "c1", pin: "p1" } }] };
  assert.match(checkCircuit(short)[0], /shorted/);
});

test("models accept legacy defaults and scenes retain geometry on export roundtrip", () => {
  const model = parseMeshes(studioDefault("model-workspace").text);
  assert.equal(model.meshes.length, 1);
  assert.ok(model.meshes[0].vertices.every((p) => Number.isFinite(p.x)));
  assert.deepEqual(parseMeshes(JSON.stringify(model)), model);
  assert.throws(() => parseMeshes('{"meshes":[{"vertices":[[0,0,0]],"faces":[[0,1,2]]}]}'), /indices/);
  const scene = { name: "Test", meshes: model.meshes, instances: [{ id: "one", modelName: model.meshes[0].name, ...IDENTITY, visible: true }] };
  assert.deepEqual(parseWorld(JSON.stringify(scene)), scene);
  assert.deepEqual(projectVertex({ x: 0, y: 0, z: 0 }, 600, 420, 8), { x: 300, y: 210, z: 8 });
  assert.equal(projectVertex({ x: 0, y: 0, z: 8 }, 600, 420, 8), null);
  assert.ok(projectVertex({ x: 1, y: 0, z: 4 }, 600, 420, 8).x > projectVertex({ x: 1, y: 0, z: 0 }, 600, 420, 8).x);
  const transformed = transformVertex({ x: 1, y: 0, z: 0 }, { ...IDENTITY, rz: 90, tx: 2 });
  assert.ok(Math.abs(transformed.x - 2) < 1e-9 && Math.abs(transformed.y - 1) < 1e-9);
});

test("ambient snapshots reach saved control consumers and math tables", () => {
  const graph = { workspaces: [{ id: "mood", tool: { kind: "ambient-mood", output: '{"amplitude":4,"active":true}' } }, { id: "math", tool: { kind: "math-lab", expressions: "amplitude=1\ny=amplitude*x", parameters: {}, bounds: [0, 1, -5, 5] } }], wires: [{ source: "mood", target: "math" }] };
  assert.equal(savedControls(graph, "math").amplitude, 4);
  assert.deepEqual(workspaceTable(graph.workspaces[1], graph).rows[200], ["1", "4"]);
});

test("USB sends strict byte pairs and logs only a transfer view's actual bytes", () => {
  assert.deepEqual([...parseHexBytes("DE ad\nBE EF")], [222, 173, 190, 239]);
  for (const input of ["", "F", "XYZ", "DE A", "0xFF", "GG"]) assert.throws(() => parseHexBytes(input), /byte pairs/);
  const buffer = new Uint8Array([99, 1, 2, 88]).buffer;
  assert.deepEqual([...transferBytes(new DataView(buffer, 1, 2))], [1, 2]);
});

test("BLE standard characteristics decode heart rate, temperature, battery, and generic bytes", () => {
  assert.equal(bleServiceName("180d"), "Heart Rate");
  assert.equal(bleCharacteristicName("00002a37-0000-1000-8000-00805f9b34fb"), "Heart Rate Measurement");
  assert.equal(shortBleUuid("2a19"), "0x2A19");
  const view = (bytes) => new DataView(Uint8Array.from(bytes).buffer);

  const heartRate = parseBleCharacteristic("2a37", view([0x00, 72]));
  assert.equal(heartRate.name, "Heart Rate Measurement");
  assert.equal(heartRate.numeric, 72);
  assert.equal(heartRate.unit, "bpm");

  const wideHeartRate = parseBleCharacteristic("00002a37-0000-1000-8000-00805f9b34fb", view([0x11, 0x2c, 0x01, 0x00, 0x04]));
  assert.equal(wideHeartRate.numeric, 300);
  assert.match(wideHeartRate.detail, /RR 1000 ms/);

  const temperature = new DataView(new ArrayBuffer(5));
  temperature.setUint8(0, 0);
  temperature.setFloat32(1, 36.5, true);
  const thermometer = parseBleCharacteristic("2a1c", temperature);
  assert.equal(thermometer.name, "Temperature Measurement");
  assert.equal(thermometer.unit, "°C");
  assert.ok(Math.abs(thermometer.numeric - 36.5) < 0.001);

  const battery = parseBleCharacteristic("2a19", view([87]));
  assert.equal(battery.numeric, 87);
  assert.equal(battery.unit, "%");

  const ambient = parseBleCharacteristic("2a6e", view([0x34, 0x12]));
  assert.ok(Math.abs(ambient.numeric - 46.6) < 0.001);
  assert.ok(Math.abs(parseBleCharacteristic("2a6f", view([0x10, 0x27])).numeric - 100) < 0.001);

  const manufacturer = parseBleCharacteristic("2a29", new DataView(new TextEncoder().encode("Acme").buffer));
  assert.equal(manufacturer.value, "Acme");

  const unknown = parseBleCharacteristic("1234", view([0xde, 0xad]));
  assert.equal(unknown.value, "DE AD");
  assert.match(unknown.detail, /ASCII/);
  assert.equal(parseBleCharacteristic("2a37", new DataView(new ArrayBuffer(0))).value, "—");
});

test("3D rendering centers projected faces and honors solid mode and culling", () => {
  const previousWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 2 };
  try {
    const calls = [];
    const ctx = { scale() {}, fillRect() {}, beginPath() {}, moveTo(x, y) { calls.push(["move", x, y]); }, lineTo() {}, closePath() {}, stroke() { calls.push(["stroke"]); }, fill() { calls.push(["fill"]); } };
    const canvas = { clientWidth: 600, clientHeight: 420, getContext: () => ctx };
    const mesh = { name: "Triangle", vertices: [{ x: -1, y: -1, z: 0 }, { x: 1, y: -1, z: 0 }, { x: 0, y: 1, z: 0 }], faces: [[0, 1, 2]], color: "#3b82f6" };
    drawScene(canvas, [{ mesh, transform: IDENTITY }], { wireframe: false, culling: true });
    assert.equal(canvas.width, 1200);
    assert.equal(calls.filter(([kind]) => kind === "fill").length, 1);
    assert.ok(calls.some(([kind, x, y]) => kind === "move" && x < 300 && y > 210));
    calls.length = 0;
    drawScene(canvas, [{ mesh: { ...mesh, faces: [[2, 1, 0]] }, transform: IDENTITY }], { wireframe: false, culling: true });
    assert.equal(calls.filter(([kind]) => kind === "fill").length, 0);
    calls.length = 0;
    drawScene(canvas, [{ mesh, transform: IDENTITY }], { wireframe: true });
    assert.equal(calls.filter(([kind]) => kind === "fill").length, 0);
    assert.equal(calls.filter(([kind]) => kind === "stroke").length, 2);
  } finally { globalThis.window = previousWindow; }
});

test("auto-update policy preserves explicit flags and legacy preview defaults", () => {
  assert.equal(autoUpdateEnabled({ type: "sql" }), false);
  assert.equal(autoUpdateEnabled({ type: "chart-studio" }), true);
  assert.equal(autoUpdateEnabled({ type: "transform", autoUpdate: true }), true);
  assert.equal(autoUpdateEnabled({ type: "chart-studio", autoUpdate: false }), false);
  const source = { id: "source", type: "ollama", tool: { output: "one" } };
  const graph = { workspaces: [source, { id: "target" }], wires: [{ source: "source", target: "target" }] };
  assert.equal(incomingSnapshot(graph, "target"), incomingSnapshot({ ...graph, workspaces: [{ ...source, x: 999 }, { id: "target", tool: { output: "other" } }] }, "target"));
});

test("dataflow status distinguishes snapshots, changed inputs, and published output", () => {
  const graph = { workspaces: [{ id: "source", tool: { output: "one" } }, { id: "target" }], wires: [{ source: "source", target: "target" }] };
  assert.equal(inputState(graph, graph, "target", true), "Live inputs");
  assert.equal(inputState(graph, graph, "target", false), "Input snapshot");
  const changed = { ...graph, workspaces: [{ id: "source", tool: { output: "two" } }, { id: "target" }] };
  assert.equal(inputState(changed, graph, "target", false), "New input available");
  assert.equal(inputState({ ...graph, wires: [] }, graph, "target", false), "No connected inputs");
  assert.notEqual(inputFingerprint("one"), inputFingerprint("two"));
  assert.equal(hasPublishedOutput({ tool: { output: "", table: null, files: [] } }), false);
  assert.equal(hasPublishedOutput({ tool: { output: "answer" } }), true);
});

test("transform accepts fenced Ollama JSON and clears tables for empty extraction", async () => {
  const state = { kind: "transform", settings: { mode: "path", path: "$.expenses" }, text: "", table: { kind: "data-table", columns: ["item", "amount"], rows: [] } };
  const result = await transformInput('```json\n{"expenses":[{"item":"coffee","amount":5}]}\n```', state);
  assert.deepEqual(result.table.rows, [["coffee", "5"]]);
  assert.deepEqual((await transformInput('{"expenses":[]}', state)).table.rows, []);
  await assert.rejects(transformInput('{"wrong":[]}', state), /Missing path/);
});

test("speech output separates interim hypotheses and appends only new final phrases", () => {
  const result = (text, isFinal) => ({ 0: { transcript: text }, length: 1, isFinal });
  const event = { resultIndex: 1, results: { length: 4, 0: result("already sent", true), 1: result("hello world", true), 2: result("next phrase", true), 3: result("still thinking", false) } };
  assert.deepEqual(speechResults(event), { final: "hello world next phrase", interim: "still thinking" });
  assert.equal(appendSpeech("Existing note", "hello world"), "Existing note hello world");
  assert.equal(appendSpeech("Line\n", "hello"), "Line\nhello");
  assert.equal(appendSpeech("", "  hello  "), "hello");
  assert.equal(appendSpeech("Keep me", ""), "Keep me");
});

test("charts omit invalid cells, preserve series, brush original rows and bin endpoints", () => {
  const table = { kind: "data-table", columns: ["x", "y", "group"], rows: [["1", "2", "A"], ["2", "4", "B"], ["", "5", "A"], ["3", "", "B"], ["4", "-2", "B"]] };
  const options = { kind: "scatter", x: "x", y: "y", series: "group", bins: 2, logX: false, logY: false };
  const points = chartPoints(table, options);
  assert.deepEqual(points.map((point) => point.rows[0]), [0, 1, 4]);
  assert.deepEqual(selectedChartRows(points, [2.5, 0, 5, 0]), [0, 1]);
  assert.deepEqual(selectedChartRows(points, [10, 20, 10, 20]), []);
  assert.equal(chartPoints(table, { ...options, logY: true }).length, 2);
  const bins = chartPoints(table, { ...options, kind: "histogram" });
  assert.equal(bins.reduce((sum, bin) => sum + bin.y, 0), 4);
  assert.deepEqual(bins.flatMap((bin) => bin.rows).sort(), [0, 1, 3, 4]);
  assert.deepEqual(selectedChartRows(bins, [-100, 100, -100, 100]), [0, 1, 3, 4]);
  assert.ok(chartBounds(points, "scatter").every(Number.isFinite));
  const categorical = { ...table, rows: [["Jan", "2", "A"], ["Feb", "3", "A"]] };
  assert.deepEqual(chartPoints(categorical, { ...options, kind: "bar" }).map((point) => point.label), ["Jan", "Feb"]);
});

test("selection editors detect whole structured literals without nested number knobs", () => {
  const text = 'const colour = "rgba(200, 164, 255, 0.8)"; const enabled = true; const angle = "45deg"; const size = "24px"; const xy = { x: 10, y: -20 }; const points = [0.2, 0.8, 0.4];';
  const tokens = detectSelectionTokens(text, 0, 0, text.length);
  assert.deepEqual(tokens.map((token) => token.kind), ["colour", "boolean", "angle", "unit", "xy", "array"]);
  assert.equal(tokens[0].label, "colour");
  assert.equal(replaceTokenValues(tokens[2], [90]), "90deg");
  assert.equal(replaceTokenValues(tokens[4], [30, 40]), "{ x: 30, y: 40 }");
  assert.deepEqual(detectSelectionTokens("[1, 2]", 0, 1, 2).map((token) => token.kind), ["xy"]);
  assert.deepEqual(detectSelectionTokens(text, 0, 0, 0), []);
});

test("colour notation roundtrips hex, alpha, percentages and hue units", () => {
  for (const raw of ["#abc", "#abcd", "#AABBCC", "#aabbcc80", "rgba(200, 164, 255, 0.8)", "rgb(100% 0% 0% / 50%)", "hsl(240 100% 50%)", "hsla(120, 50%, 40%, 0.7)", "hsv(120, 50%, 80%)", "hsv(120, 0.5, 0.8)", "hsb(120, 50%, 80%)", "hsl(0.5turn 100% 50%)"]) {
    const colour = parseColour(raw);
    assert.ok(colour, raw);
    const again = parseColour(formatColour(raw, colour));
    for (const key of ["h", "s", "v", "a"]) assert.ok(Math.abs(colour[key] - again[key]) < 0.02, `${raw}: ${key}`);
  }
  assert.equal(parseColour("#nope"), null);
  assert.equal(parseColour("rgb(1, 2)"), null);
  assert.equal(formatColour("#ff0000", { h: 0, s: 1, v: 1, a: 0.5 }), "#ff000080");
});

test("resize corners remain reachable outside borders and across zoom levels", () => {
  const workspace = { id: "back", x: 100, y: 100, width: 300, height: 200 };
  for (const scale of [0.25, 1, 4]) {
    assert.equal(workspaceResizeAt([workspace], { x: 100 - 5 / scale, y: 100 }, scale)?.corner, "top-left");
    assert.equal(workspaceResizeAt([workspace], { x: 400 + 5 / scale, y: 300 }, scale)?.corner, "bottom-right");
    assert.equal(workspaceResizeAt([workspace], { x: 250, y: 100 }, scale), null);
  }
  const front = { id: "front", x: 50, y: 50, width: 400, height: 300 };
  assert.equal(workspaceResizeAt([workspace, front], { x: 100, y: 100 }, 1), null);
  assert.equal(resizeCursor("top-left"), "nwse-resize");
  assert.equal(resizeCursor("bottom-right"), "nwse-resize");
  assert.equal(resizeCursor("top-right"), "nesw-resize");
  assert.equal(resizeCursor("bottom-left"), "nesw-resize");
});

test("math precedence, powers, functions, and named parameters", () => {
  assert.equal(compileExpression("-2^2 + 2^3^2")({}), 508);
  assert.equal(compileExpression("max(1, sqrt(9)) + cos(0)")({}), 4);
  const parsed = parseMath("amplitude = 2\nfrequency = 1.5\ny = amplitude * sin(frequency * x)");
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.curves[0].evaluate({ ...parsed.parameters, x: Math.PI / 3 }), 2);
  assert.equal(parsed.curves[0].evaluate({ ...parsed.parameters, amplitude: 4, x: Math.PI / 3 }), 4);
});

test("invalid expressions cannot invoke JavaScript and errors stay on their line", () => {
  for (const expression of ["globalThis.alert(1)", "constructor(1)", "x = 2", "2x", "sin("]) {
    assert.throws(() => compileExpression(expression)({ x: 1 }));
  }
  const result = parseMath("a = 1\ny = unknown(x)\ny = a * x");
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /Line 2/);
  assert.equal(result.curves.length, 1);
});

test("math plots parse inverse, parametric, polar, implicit, and inequality lines", () => {
  const parsed = parseMath("a = 2\nx = a * sin(y)\nx = cos(t), y = sin(t)\nr = 1 + cos(theta)\nr = 5\nx^2 + y^2 = 4\ny < sin(x)");
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.curves.length, 0);
  assert.equal(parsed.inverse.length, 1);
  assert.equal(parsed.inverse[0].evaluate({ ...parsed.parameters, y: Math.PI / 2 }), 2);
  assert.equal(parsed.parametric.length, 1);
  assert.equal(parsed.parametric[0].xEvaluate({ t: 0 }), 1);
  assert.equal(parsed.parametric[0].yEvaluate({ t: Math.PI / 2 }), 1);
  const swapped = parseMath("y = cos(t), x = sin(t)");
  assert.equal(swapped.parametric[0].xEvaluate({ t: 0 }), 0);
  assert.equal(swapped.parametric[0].yEvaluate({ t: 0 }), 1);
  assert.equal(parsed.polar.length, 1);
  assert.equal(parsed.polar[0].evaluate({ theta: 0 }), 2);
  assert.equal(parsed.parameters.r, 5);
  assert.equal(parsed.implicit.length, 1);
  assert.equal(parsed.implicit[0].evaluate({ x: 2, y: 0 }), 0);
  assert.equal(parsed.regions.length, 1);
  assert.ok(parsed.regions[0].evaluate({ x: 0, y: -1 }) < 0);
  assert.ok(parsed.regions[0].evaluate({ x: 0, y: 1 }) > 0);
  const flipped = parseMath("y >= x + 1");
  assert.ok(flipped.regions[0].evaluate({ x: 0, y: 2 }) < 0);
  assert.ok(flipped.regions[0].evaluate({ x: 0, y: 0 }) > 0);
});

test("contour field traces implicit curves and fills inequality regions", () => {
  const field = (scope) => scope.x * scope.x + scope.y * scope.y - 4;
  const circle = contourField(field, {}, -3, 3, -3, 3, 60, 60, false);
  assert.equal(circle.fills.length, 0);
  assert.ok(circle.segments.length > 50);
  for (const [x1, y1] of circle.segments) assert.ok(Math.abs(Math.hypot(x1, y1) - 2) < 0.15);
  const disk = contourField(field, {}, -1, 1, -1, 1, 20, 20);
  assert.ok(disk.fills.length > 0);
  const shoelace = (polygon) => {
    let area = 0;
    for (let i = 0; i < polygon.length; i++) {
      const [x1, y1] = polygon[i], [x2, y2] = polygon[(i + 1) % polygon.length];
      area += x1 * y2 - x2 * y1;
    }
    return Math.abs(area) / 2;
  };
  const region = contourField((scope) => scope.y - scope.x, {}, -2, 2, -2, 2, 40, 40);
  const area = region.fills.reduce((sum, polygon) => sum + shoelace(polygon), 0);
  assert.ok(area > 6 && area < 10);
});

test("CSV roundtrips quotes, Unicode, commas, multiline cells, and empty cells", () => {
  const table = { kind: "data-table", columns: ["name", "note"], rows: [["café", 'a,b "quoted"\nsecond line'], ["empty", ""]] };
  assert.deepEqual(parseTable(tableCSV(table)), table);
  assert.deepEqual(parseTable("\uFEFFx,y\r\n1,2\r\n3,4\r\n").rows, [["1", "2"], ["3", "4"]]);
  assert.throws(() => parseTable('x,y\n"oops,2'), /Unclosed/);
  assert.throws(() => parseTable("x\n1,2"), /more cells/);
});

test("table-producing workspaces supply JSON records to transforms and AI context", async () => {
  const table = { kind: "data-table", columns: ["name", "value"], rows: [["sample", "2"], ["other", "3"]] };
  const graph = { workspaces: [], wires: [] };
  for (const kind of ["data-table", "chart-studio", "http-client", "model-bench", "ocr", "playground", "python-sandbox", "simulation", "sql", "timeline", "transform", "ble-explorer"]) {
    const source = { type: kind, contents: [], tool: kind === "data-table" ? table : { kind, output: "", table } };
    assert.equal(workspaceText(source), tableCSV(table), kind);
    const input = workspaceInputText(source, graph);
    assert.deepEqual(JSON.parse(input), [{ name: "sample", value: "2" }, { name: "other", value: "3" }], kind);
    const result = await transformInput(input, { settings: { mode: "filter", path: "name", contains: "sample" } });
    assert.deepEqual(result.table.rows, [["sample", "2"]], kind);
  }
  assert.equal(workspaceInputText({ type: "ollama", tool: { kind: "ollama", output: "Answer" } }, graph), "Answer");
  const ocr = { type: "ocr", tool: { kind: "ocr", output: "Document transcript", table } };
  assert.equal(workspaceInputText(ocr, graph), "Document transcript");
  assert.deepEqual(JSON.parse(workspaceInputText(ocr, graph, true)), [{ name: "sample", value: "2" }, { name: "other", value: "3" }]);
});

test("every registered output can be resolved by compatible connected consumers", () => {
  const registry = load("workspaceRegistry");
  const source = fs.readFileSync(new URL("../src/components/workspaceTypes.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  new Function("exports", "require", compiled)({}, (name) => name === "@/lib/workspaceRegistry" ? registry : name === "@/lib/studio" ? load("studio") : { default: () => null });
  const table = { kind: "data-table", columns: ["x", "y"], rows: [["1", "2"]] };
  const file = { id: "file", name: "result.txt", mimeType: "text/plain", dataUrl: "data:text/plain;base64,eA==", size: 1 };
  const definitions = registry.getWorkspaceTypes();
  const workspaces = definitions.map(({ type }) => ({ id: type, type, contents: type === "content-source" ? [file] : [], editor: { text: "text" }, tool: type === "data-table" ? table : type === "math-lab" ? { kind: type, expressions: "y=x", parameters: {}, bounds: [0, 1, 0, 1] } : { kind: type, output: "text", text: '[{"name":"x","type":"number","value":2,"min":0,"max":5}]', table, files: [file] } }));
  const graph = { workspaces, wires: [] };
  for (const producer of definitions) {
    const workspace = workspaces.find((item) => item.id === producer.type);
    if (producer.outputs.includes("text")) assert.ok(workspaceText(workspace), producer.type);
    if (producer.outputs.includes("table")) assert.ok(workspaceTable(workspace, graph), producer.type);
    if (producer.outputs.includes("files")) assert.ok(workspaceFiles(workspace).length, producer.type);
    for (const consumer of definitions) {
      graph.wires = [{ source: producer.type, target: consumer.type }];
      for (const capability of consumer.inputs) {
        assert.equal(registry.connectedWorkspaces(graph, consumer.type, "incoming", capability).length, producer.outputs.includes(capability) ? 1 : 0, `${producer.type} → ${consumer.type}: ${capability}`);
      }
    }
  }
  assert.equal(registry.getWorkspaceType("FileWorkspace"), registry.getWorkspaceType("content-source"));
});

test("JSON records combine keys, preserve nested values, and accept model fences", () => {
  const result = parseTable('```json\n[{"x":1,"meta":{"unit":"s"}},{"x":2,"y":3}]\n```');
  assert.deepEqual(result.columns, ["x", "meta", "y"]);
  assert.deepEqual(result.rows, [["1", '{"unit":"s"}', ""], ["2", "", "3"]]);
  assert.throws(() => parseTable("{}"), /array/);
});

test("Math Lab publishes sampled tables using connected equations and knob overrides", () => {
  const math = { id: "math", type: "math-lab", tool: { kind: "math-lab", expressions: "y=x", sourceId: "editor", parameters: { a: { value: 3, min: 0, max: 5 } }, bounds: [0, 2, -5, 5] } };
  const editor = { id: "editor", type: "text-editor", editor: { text: "a=2\ny=a*x" } };
  const graph = { workspaces: [math, editor], wires: [{ source: "editor", target: "math" }] };
  const table = workspaceTable(math, graph);
  assert.deepEqual(table.columns, ["x", "y1"]);
  assert.equal(table.rows.length, 201);
  assert.deepEqual(table.rows[200], ["2", "6"]);
  assert.deepEqual(workspaceTable(math, { ...graph, wires: [] }).rows[200], ["2", "2"]);
});

test("curve fits recover line, polynomial, exponential, power, and logarithmic models", () => {
  const line = fitCurve(Array.from({ length: 20 }, (_, index) => [index, 2 * index + 1]), "linear");
  assert.ok(line);
  assert.ok(Math.abs(line.predict(5) - 11) < 1e-9);
  assert.ok(line.r2 > 0.999999);
  assert.match(line.formula, /y = 1 \+ 2 \* x/);
  assert.match(line.code, /const y = \(x\) => 1 \+ 2 \* x;/);
  const quadratic = fitCurve([[-2, 4], [-1, 1], [0, 0], [1, 1], [2, 4]], "quadratic");
  assert.ok(quadratic);
  assert.ok(Math.abs(quadratic.predict(3) - 9) < 1e-9);
  assert.match(quadratic.formula, /x\^2/);
  const exponential = fitCurve([[0, 2], [1, 2 * Math.E], [2, 2 * Math.E ** 2]], "exponential");
  assert.ok(exponential);
  assert.ok(Math.abs(exponential.predict(0.5) - 2 * Math.exp(0.5)) < 1e-6);
  assert.match(exponential.formula, /exp\(1 \* x\)/);
  const power = fitCurve([[1, 2], [4, 4], [9, 6]], "power");
  assert.ok(power);
  assert.ok(Math.abs(power.predict(16) - 8) < 1e-6);
  assert.match(power.formula, /x\^0\.5/);
  const logarithmic = fitCurve([[1, 1], [Math.E, 3], [Math.E ** 2, 5]], "logarithmic");
  assert.ok(logarithmic);
  assert.ok(Math.abs(logarithmic.predict(Math.E ** 3) - 7) < 1e-6);
  assert.match(logarithmic.formula, /log\(x\)/);
  assert.equal(fitCurve([[1, 1]], "linear"), null);
  assert.equal(fitCurve([[1, -1], [2, -2]], "exponential"), null);
});

test("matrix transforms, complex arithmetic, and vector fields share stable primitives", () => {
  const matrix = [2, 1, 0, 3];
  assert.deepEqual(matVec(matrix, [4, 5]), [13, 15]);
  assert.equal(matDet(matrix), 6);
  const inverse = matInverse(matrix);
  assert.ok(inverse);
  assert.deepEqual(matMul(matrix, inverse).map((value) => Math.round(value * 1e9) / 1e9), [1, 0, 0, 1]);
  const square = compileComplexExpression("z^2 + 1")({ z: complex(1, 1) });
  assert.ok(Math.abs(square.re - 1) < 1e-9 && Math.abs(square.im - 2) < 1e-9);
  const euler = compileComplexExpression("exp(i*pi)")({});
  assert.ok(Math.abs(euler.re + 1) < 1e-9 && Math.abs(euler.im) < 1e-9);
  assert.equal(formatComplex(complex(3, -4)), "3 - 4i");
  assert.deepEqual(cMul(complex(1, 2), complex(3, 4)), complex(-5, 10));
  assert.ok(Math.abs(cExp(complex(0, Math.PI)).re + 1) < 1e-9);
  const field = sampleVectorField((x, y) => [-y, x], { xmin: -1, xmax: 1, ymin: -1, ymax: 1 }, 4, 4);
  assert.equal(field.length, 16);
  assert.ok(field.every((sample) => Number.isFinite(sample.magnitude)));
  const complexField = compileComplexExpression("z^2");
  const sampled = sampleVectorField((x, y) => {
    const value = complexField({ z: complex(x, y) });
    return [value.re, value.im];
  }, { xmin: -1, xmax: 1, ymin: -1, ymax: 1 }, 3, 3);
  assert.equal(sampled.length, 9);
});

test("linear algebra statements support arbitrary vectors, matrices, and operations", () => {
  const evaluated = evaluateLinearAlgebra([
    "A = [[2, 1], [0, 3]]",
    "M = [1, 2; 3, 4]",
    "v = [4, 5]",
    "w = [1, -2]",
    "v3 = [1, 2, 3]",
    "wrapped = [[[1, 2], [3, 4]]]",
    "trailing = [1, 2,]",
    "spaced = [1 0.5; -0.5 1]",
    "A * v",
    "M * [[1, 0], [0, 1]]",
    "A - A",
    "dot(v, w)",
    "cross(v, w)",
    "cross(v3, [4, 5, 6])",
    "scale(v, 2)",
    "det(A)",
    "inv(A)",
    "transpose(A)",
    "norm([3, 4])",
    "unit([3, 4])",
    "s = 2",
    "s * v3",
  ].join("\n"));
  assert.deepEqual(evaluated.errors, []);
  const result = (label) => evaluated.results.find((item) => item.label === label).value;
  assert.deepEqual(result("A * v"), [13, 15]);
  assert.deepEqual(result("wrapped ="), [[1, 2], [3, 4]]);
  assert.deepEqual(result("trailing ="), [1, 2]);
  assert.deepEqual(result("spaced ="), [[1, 0.5], [-0.5, 1]]);
  assert.deepEqual(result("M * [[1, 0], [0, 1]]"), [[1, 2], [3, 4]]);
  assert.deepEqual(result("A - A"), [[0, 0], [0, 0]]);
  assert.equal(result("dot(v, w)"), -6);
  assert.equal(result("cross(v, w)"), -13);
  assert.deepEqual(result("cross(v3, [4, 5, 6])"), [-3, 6, -3]);
  assert.deepEqual(result("scale(v, 2)"), [8, 10]);
  assert.equal(result("det(A)"), 6);
  const inverse = result("inv(A)");
  assert.ok(Math.abs(inverse[0][0] - 0.5) < 1e-9);
  assert.ok(Math.abs(inverse[0][1] + 1 / 6) < 1e-9);
  assert.ok(Math.abs(inverse[1][0]) < 1e-9);
  assert.ok(Math.abs(inverse[1][1] - 1 / 3) < 1e-9);
  assert.deepEqual(result("transpose(A)"), [[2, 0], [1, 3]]);
  assert.equal(result("norm([3, 4])"), 5);
  assert.deepEqual(result("unit([3, 4])"), [0.6, 0.8]);
  assert.deepEqual(result("s * v3"), [2, 4, 6]);
});

test("linear algebra reports bad statements and updates variable assignments", () => {
  const source = "A = [[1, 2], [3, 4]]\nv = [1, 2]";
  assert.equal(updateLinearAssignment(source, "v", [5, 6]), "A = [[1, 2], [3, 4]]\nv = [5, 6]");
  assert.equal(updateLinearAssignment(source, "w", [7, 8]), `${source}\nw = [7, 8]`);
  const failed = evaluateLinearAlgebra("v = [1, 2]\nw = [3]\nv + w\nmissing + 1\nv $ w");
  assert.equal(failed.errors.length, 3);
  assert.match(failed.errors[0], /Vector sizes must match/);
  assert.match(failed.errors[1], /Unknown variable: missing/);
  assert.match(failed.errors[2], /Unexpected token/);
});

test("graph files roundtrip complete examples and accept raw API/store JSON", () => {
  const examples = new URL("../public/examples/", import.meta.url);
  for (const name of fs.readdirSync(examples).filter((name) => name.endsWith(".json"))) {
    const text = fs.readFileSync(new URL(name, examples), "utf8");
    const graph = parseGraphFile(text);
    assert.deepEqual(parseGraphFile(serializeGraph(graph)), graph);
    assert.deepEqual(parseGraphFile(JSON.stringify(graph)), graph);
    assert.deepEqual(parseGraphFile(JSON.stringify({ graph, updatedAt: "now" })), graph);
    for (const workspace of graph.workspaces.filter((item) => item.type === "math-lab")) {
      const source = graph.workspaces.find((item) => item.id === workspace.tool.sourceId);
      assert.deepEqual(parseMath(source?.editor?.text ?? workspace.tool.expressions).errors, []);
      assert.ok(workspaceTable(workspace, graph).rows.length > 0);
    }
  }
  assert.throws(() => parseGraphFile("{"), /valid JSON/);
  assert.throws(() => parseGraphFile('{"format":"indigoq","version":99}'), /Unsupported/);
  assert.throws(() => parseGraphFile('{"workspaces":[]}'), /workspaces and wires/);
});

test("practical examples expose valid wires, selected inputs, and matching saved extraction results", async () => {
  const registry = load("workspaceRegistry");
  const source = fs.readFileSync(new URL("../src/components/workspaceTypes.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  new Function("exports", "require", compiled)({}, (name) => name === "@/lib/workspaceRegistry" ? registry : name === "@/lib/studio" ? load("studio") : { default: () => null });
  const app = fs.readFileSync(new URL("../src/components/IndigoQApp.tsx", import.meta.url), "utf8");
  for (const name of ["csv-cleanup-report", "document-revisions", "meeting-action-items", "receipt-expense-report", "sensor-analysis", "api-response-report", "ocr-studio", "media-transcode"]) {
    assert.ok(app.includes(`file: "${name}"`), `${name} is discoverable`);
    const graph = parseGraphFile(fs.readFileSync(new URL(`../public/examples/${name}.json`, import.meta.url), "utf8"));
    for (const wire of graph.wires) {
      const source = graph.workspaces.find((item) => item.id === wire.source);
      const target = graph.workspaces.find((item) => item.id === wire.target);
      assert.ok(registry.getWorkspaceType(source.type).outputs.some((capability) => registry.getWorkspaceType(target.type).inputs.includes(capability)), `${name}: ${wire.id}`);
    }
    for (const workspace of graph.workspaces) {
      const settings = workspace.tool?.settings ?? {};
      for (const id of [settings.source, ...(workspace.tool?.sourceIds ?? [])].filter((id) => id && id !== "local" && !id.includes("|"))) {
        assert.ok(graph.wires.some((wire) => wire.source === id && wire.target === workspace.id), `${name}: connected selection ${id}`);
      }
      if (workspace.tool?.kind === "transform") {
        const input = graph.workspaces.find((item) => item.id === settings.source);
        const result = await transformInput(workspaceInputText(input, graph, true), workspace.tool);
        assert.deepEqual(result.table, workspace.tool.table, `${name}: ${workspace.id}`);
      }
    }
  }
});

test("shared control definitions, timeline overrides, and cyclic connections", () => {
  assert.throws(() => parseControls('[{"name":"x","type":"number","value":1,"min":2,"max":1}]'), /min/);
  assert.throws(() => parseControls('[{"name":"a","type":"text","value":"x"},{"name":"a","type":"text","value":"y"}]'), /unique/);
  const graph = { workspaces: [
    { id: "timeline", tool: { kind: "timeline", output: '{"amplitude":4}' } },
    { id: "controls", tool: { kind: "controls", text: '[{"name":"amplitude","type":"number","value":2,"min":0,"max":5}]' } },
    { id: "plot", type: "math-lab", tool: { kind: "math-lab", expressions: "amplitude=1\ny=amplitude*x", sourceId: "", parameters: {}, bounds: [0, 1, -5, 5] } },
  ], wires: [{ source: "timeline", target: "controls" }, { source: "controls", target: "plot" }, { source: "controls", target: "controls" }] };
  assert.equal(savedControls(graph, "plot").amplitude, 4);
  assert.deepEqual(workspaceTable(graph.workspaces[2], graph).rows[200], ["1", "4"]);
});

test("simulations remain finite and damping removes spring energy", () => {
  const rows = simulate("spring", 20, { amplitude: 2, frequency: 1.5, damping: 0.5 });
  assert.ok(Math.abs(rows.at(-1)[1]) < 0.1);
  for (const mode of ["pendulum", "orbit", "population", "epidemic"]) {
    const result = simulate(mode, 20, {});
    assert.ok(result.every((row) => row.every(Number.isFinite)));
    assert.equal(result[0][0], 0);
    assert.equal(result.at(-1)[0], 20);
  }
});

test("JSON paths, ranked source passages, and line diffs", () => {
  assert.equal(selectPath({ results: [{ value: 3 }] }, "$.results[0].value"), 3);
  assert.throws(() => selectPath({}, "constructor"), /Missing/);
  const passages = searchPassages([{ name: "physics", workspaceId: "one", text: "Damping affects resonance." }, { name: "other", workspaceId: "two", text: "A cooking recipe." }], "damping resonance");
  assert.equal(passages[0].workspaceId, "one");
  assert.equal(passages[0].score, 2);
  assert.deepEqual(diffLines("a\nb", "a\nc").filter((line) => line.kind !== "same").map((line) => [line.kind, line.text]), [["add", "c"], ["remove", "b"]]);
});

test("chiptune rows, examples, rendering, and validation match the tracker contract", () => {
  assert.equal(rowSample(1, 120, 22050), 2756);
  assert.equal(rowSample(8, 120, 22050), 22050);
  for (let index = 0; index < 3; index++) {
    const song = exampleSong(index);
    validateSong(song);
    assert.equal(song.title, ["Copper Comet", "Pocket Observatory", "Rain on the Arcade"][index]);
    assert.ok(songDurationSeconds(song) > 0 && songDurationSeconds(song) <= 120);
    assert.deepEqual(parseSongText(serializeSong(song)), song);
  }
  const instrument = defaultInstrument("Test voice");
  const song = {
    version: 1, title: "Tiny row", bpm: 120, rows: 16, order: [0], instruments: [instrument],
    patterns: [Array.from({ length: 16 }, () => [null, null, null, null])],
  };
  song.patterns[0][0][0] = { note: 60, instrument: 0 };
  song.patterns[0][8][0] = { note: "off", instrument: 0 };
  validateSong(song);
  const pcm = renderSong(song, 22050);
  assert.equal(pcm.length, rowSample(16, 120, 22050) + Math.ceil(instrument.envelopes.volume.release * 22050));
  assert.ok(pcm.some((value) => value !== 0));
  assert.ok(pcm.every((value) => Number.isFinite(value) && Math.abs(value) <= 1));
  const looped = renderSong(song, 22050, [], true);
  assert.equal(looped.length, 2 * rowSample(16, 120, 22050));
  const muted = renderSong(song, 22050, [0]);
  assert.ok(muted.every((value) => value === 0));
  assert.ok(renderAudition(instrument).some((value) => value !== 0));
  assert.throws(() => validateSong({ ...song, rows: 24 }), /rows/);
  assert.throws(() => validateSong({ ...song, patterns: [song.patterns[0].slice(1)] }), /patterns/);
});

test("chiptune AI responses accept fenced or prose-wrapped song JSON and reject invalid songs", () => {
  const song = exampleSong(0);
  const json = serializeSong(song);
  assert.deepEqual(parseGeneratedSong(json), song);
  assert.deepEqual(parseGeneratedSong(`Sure! Here is a song:\n\`\`\`json\n${json}\n\`\`\`\nEnjoy.`), song);
  assert.throws(() => parseGeneratedSong("no json here"), /song JSON/);
  assert.throws(() => parseGeneratedSong('{"version":1}'), /version|title|must contain/);
  for (const key of ["patterns", "order", "instruments", "envelopes", "depth", "120"]) assert.match(CHIPTUNE_AI_SYSTEM, new RegExp(key));
});

test("chiptune editor helpers track cells, instruments, patterns, order, and rows without mutating inputs", () => {
  const base = emptySong("Editor test");
  assert.equal(base.rows, 32);
  assert.equal(base.patterns.length, 1);
  assert.equal(base.instruments.length, 1);
  assert.equal(trackerKeyOffset("a"), 0);
  assert.equal(trackerKeyOffset("K"), 12);
  assert.equal(trackerKeyOffset("?"), null);
  const written = setCell(base, 0, 0, 0, { note: 60, instrument: 0 });
  assert.deepEqual(written.patterns[0][0][0], { note: 60, instrument: 0 });
  assert.equal(base.patterns[0][0][0], null);
  assert.equal(setCell(written, 0, 1, 0, { note: "off", instrument: 0 }).patterns[0][1][0].note, "off");
  assert.equal(setCell(written, 0, 1, 0, null).patterns[0][0][0].note, 60);
  assert.throws(() => setCell(base, 0, 0, 0, { note: 200, instrument: 0 }), /note/);
  assert.equal(cloneSong(written).patterns[0][0][0].note, 60);

  const added = addInstrument(written, defaultInstrument("Second"));
  assert.equal(added.instruments.length, 2);
  const duplicated = duplicateInstrument(added, 1);
  assert.equal(duplicated.instruments.length, 3);
  assert.match(duplicated.instruments[2].name, /copy/);
  const updated = updateInstrument(duplicated, 0, { ...duplicated.instruments[0], volume: 0.25 });
  assert.equal(updated.instruments[0].volume, 0.25);
  const referenced = setCell(updated, 0, 2, 1, { note: 64, instrument: 2 });
  const removed = removeInstrument(referenced, 1);
  assert.equal(removed.instruments.length, 2);
  assert.equal(removed.patterns[0][2][1].instrument, 1);
  assert.equal(removeInstrument(setCell(updated, 0, 3, 0, { note: 67, instrument: 0 }), 0).patterns[0][3][0].instrument, 0);
  assert.throws(() => removeInstrument(base, 0), /at least one/);

  const secondPattern = addPattern(updated);
  assert.equal(secondPattern.patterns.length, 2);
  assert.equal(secondPattern.patterns[1].length, 32);
  const copied = duplicatePattern(secondPattern, 0);
  assert.deepEqual(copied.patterns[2], copied.patterns[0]);
  const ordered = appendOrderStep(copied, 2);
  assert.deepEqual(ordered.order, [0, 2]);
  assert.deepEqual(moveOrderStep(ordered, 1, -1).order, [2, 0]);
  assert.deepEqual(removeOrderStep(moveOrderStep(ordered, 1, -1), 0).order, [0]);
  assert.deepEqual(removePattern(ordered, 0).order, [1]);
  assert.throws(() => removeOrderStep(removeOrderStep(ordered, 1), 0), /at least one/);
  assert.throws(() => removePattern(base, 0), /at least one/);

  const resized = updateSong(base, { title: "Shorter", bpm: 90, rows: 16 });
  assert.equal(resized.title, "Shorter");
  assert.equal(resized.bpm, 90);
  assert.equal(resized.rows, 16);
  assert.equal(resized.patterns[0].length, 16);
  assert.equal(base.title, "Editor test");
  assert.throws(() => updateSong(exampleSong(0), { bpm: 40 }), /120 seconds/);
});

test("fft finds sine bins and extracts numeric series from tables and text", () => {
  assert.equal(nextPowerOfTwo(1000), 1024);
  const size = 1024;
  const samples = Float64Array.from({ length: size }, (_, index) => Math.sin(2 * Math.PI * 64 * index / size));
  const magnitude = fftMagnitude(samples, size);
  assert.equal(magnitude.length, size / 2 + 1);
  let peak = 0;
  for (let index = 1; index < magnitude.length; index++) if (magnitude[index] > magnitude[peak]) peak = index;
  assert.ok(peak >= 63 && peak <= 65, `peak bin ${peak}`);
  assert.ok(magnitude[peak] > 0.2);
  assert.deepEqual(Array.from(numbersFromTable([["a", "1"], ["b", "2"], ["c", "4"]], ["label", "value"])), [1, 2, 4]);
  assert.deepEqual(Array.from(numbersFromText("time=1.5 value 2e1 end")), [1.5, 20]);
});

test("graph export flush waits for all registered pending drafts", async () => {
  const calls = [];
  const unregisterA = registerWorkspaceFlush(async () => { await Promise.resolve(); calls.push("editor"); });
  const unregisterB = registerWorkspaceFlush(async () => { calls.push("knob"); });
  await flushWorkspaces();
  assert.deepEqual(calls.sort(), ["editor", "knob"]);
  unregisterA(); unregisterB();
  await flushWorkspaces();
  assert.equal(calls.length, 2);
});

test("parseSlides splits on # %% section markers", () => {
  const slides = parseSlides("# %% Title\n\nBig title slide.\n\n# %% Bullets\n\n- one\n- two\n");
  assert.equal(slides.length, 2);
  assert.equal(slides[0].index, 0);
  assert.equal(slides[0].title, "Title");
  assert.equal(slides[0].body, "Big title slide.");
  assert.equal(slides[1].index, 1);
  assert.equal(slides[1].title, "Bullets");
  assert.equal(slides[1].body, "- one\n- two");
});

test("parseSlides uses %% trailing text as the slide title", () => {
  const slides = parseSlides("# %% My Custom Title\n\nbody here\n");
  assert.equal(slides.length, 1);
  assert.equal(slides[0].title, "My Custom Title");
  assert.equal(slides[0].body, "body here");
});

test("parseSlides falls back to ## headings", () => {
  const slides = parseSlides("## First\n\ncontent one\n\n## Second\n\ncontent two\n");
  assert.equal(slides.length, 2);
  assert.equal(slides[0].title, "First");
  assert.equal(slides[0].body, "content one");
  assert.equal(slides[1].title, "Second");
  assert.equal(slides[1].body, "content two");
});

test("parseSlides returns one untitled slide for plain text", () => {
  const slides = parseSlides("just some plain text\nwith no markers\n");
  assert.equal(slides.length, 1);
  assert.equal(slides[0].title, "Slide 1");
  assert.equal(slides[0].body, "just some plain text\nwith no markers");
});

test("parseSlides returns empty for empty input", () => {
  assert.deepEqual(parseSlides(""), []);
  assert.deepEqual(parseSlides("   \n\n"), []);
});

test("parseSlides derives title from first atx heading when no explicit title", () => {
  const slides = parseSlides("# %%\n\n## Derived Title\n\nbody after heading\n");
  assert.equal(slides.length, 1);
  assert.equal(slides[0].title, "Derived Title");
  assert.equal(slides[0].body, "body after heading");
});

test("parseSlides trims trailing whitespace and ignores leading content", () => {
  const slides = parseSlides("intro before any marker\n\n# %% Real One\n\nreal body\n");
  assert.equal(slides.length, 2);
  assert.equal(slides[0].title, "Slide 1");
  assert.equal(slides[0].body, "intro before any marker");
  assert.equal(slides[1].title, "Real One");
  assert.equal(slides[1].body, "real body");
});
