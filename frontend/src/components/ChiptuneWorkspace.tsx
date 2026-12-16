"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentEntry } from "@/lib/types";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { connectedWorkspaces } from "@/lib/workspaceRegistry";
import { connectedControls } from "@/lib/studioRuntime";
import { clearAnalyser, setAnalyser } from "@/lib/audioRuntime";
import { encodeWav } from "@/lib/beatbox";
import {
  CHIPTUNE_AI_SYSTEM,
  CHIPTUNE_EXAMPLE_NAMES,
  addInstrument,
  addPattern,
  appendOrderStep,
  duplicateInstrument,
  duplicatePattern,
  emptySong,
  exampleSong,
  moveOrderStep,
  parseGeneratedSong,
  parseSongText,
  removeInstrument,
  removeOrderStep,
  removePattern,
  renderAudition,
  renderSong,
  rowSample,
  serializeSong,
  setCell,
  songDurationSeconds,
  updateInstrument,
  updateSong,
  validateSong,
  type ChiptuneCell,
  type ChiptuneInstrument,
  type ChiptuneSong,
} from "@/lib/chiptune";
import ChiptuneInstrumentEditor from "./ChiptuneInstrumentEditor";
import ChiptuneTracker from "./ChiptuneTracker";
import { StudioShell, useStudio } from "./StudioKit";
import { fetchModels, generateText } from "@/lib/ollamaApi";

interface Engine {
  context: AudioContext;
  source: AudioBufferSourceNode;
  analyser: AnalyserNode;
  gain: GainNode;
  startedAt: number;
}

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : "Something went wrong";
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the rendered WAV"));
    reader.readAsDataURL(blob);
  });
}

function safeName(title: string) {
  const name = title.replace(/[^A-Za-z0-9._ -]+/g, "").trim();
  return `${name || "chiptune"}.wav`;
}

const DEFAULT_AI_PROMPT = "Compose a cheerful 16-row chiptune in C major with a lead melody, a walking bass line, and a fast arpeggio. Use two patterns and four instruments.";

function TitleField({ value, onCommit }: { value: string; onCommit: (title: string) => boolean }) {
  const commit = (input: HTMLInputElement) => {
    const next = (input.value.trim() || value).slice(0, 80);
    if (next === value) { input.value = next; return; }
    input.value = onCommit(next) ? next : value;
  };
  return <label>Title<input key={value} className="chiptune-title" aria-label="Song title" defaultValue={value} maxLength={80} onBlur={(event) => commit(event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}

function BpmField({ value, onCommit }: { value: number; onCommit: (bpm: number) => boolean }) {
  const commit = (input: HTMLInputElement) => {
    const parsed = Number(input.value);
    const next = Number.isFinite(parsed) ? clamp(parsed, 40, 300) : value;
    if (next === value) { input.value = String(value); return; }
    input.value = String(onCommit(next) ? next : value);
  };
  return <label>BPM<input key={value} aria-label="Tempo" type="number" min={40} max={300} step={1} defaultValue={String(value)} onBlur={(event) => commit(event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}

export default function ChiptuneWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "chiptune");
  const controls = connectedControls(props.graph, props.workspace.id);
  const parsed = useMemo(() => {
    try {
      return { song: parseSongText(app.state.text), error: "" };
    } catch (reason) {
      return { song: null, error: message(reason) };
    }
  }, [app.state.text]);
  const song = parsed.song;
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [panel, setPanel] = useState<"tracker" | "instruments" | "json" | "ai">("tracker");
  const [pattern, setPattern] = useState(0);
  const [instrument, setInstrument] = useState(0);
  const [playhead, setPlayhead] = useState<{ pattern: number; row: number } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPhase, setAiPhase] = useState("");
  const [aiSourceId, setAiSourceId] = useState("");
  const engine = useRef<Engine | null>(null);
  const auditionContext = useRef<AudioContext | null>(null);
  const aiAbort = useRef<AbortController | null>(null);
  const visual = useRef<HTMLCanvasElement>(null);
  const lastPlayPattern = useRef(-1);

  const patternIndex = song ? Math.min(pattern, song.patterns.length - 1) : 0;
  const instrumentIndex = song ? Math.min(instrument, song.instruments.length - 1) : 0;
  const ollamaSources = app.sources.filter((source) => source.tool?.kind === "ollama");
  const aiSource = ollamaSources.find((source) => source.id === aiSourceId) ?? ollamaSources[0];
  const aiModel = aiSource?.tool?.kind === "ollama" ? aiSource.tool.model : "";
  const aiPrompt = typeof app.state.settings.aiPrompt === "string" ? app.state.settings.aiPrompt : DEFAULT_AI_PROMPT;
  const loop = app.state.settings.loop !== false;
  const sampleRate = Number(app.state.settings.sampleRate) === 44100 ? 44100 : 22050;
  const master = clamp(Number(controls.master ?? app.state.settings.master ?? 0.8), 0, 2);
  const muted = [0, 1, 2, 3].filter((channel) => app.state.settings[`mute${channel}`] === true);

  const stopEngine = useCallback(() => {
    const current = engine.current;
    if (current) {
      engine.current = null;
      current.source.onended = null;
      try { current.source.stop(); } catch { /* already stopped */ }
      clearAnalyser(props.workspace.id, current.analyser);
      void current.context.close().catch(() => {});
    }
    setPlaying(false);
  }, [props.workspace.id]);

  const mutate = (operation: (current: ChiptuneSong) => ChiptuneSong): boolean => {
    if (!song) return false;
    try {
      const next = operation(song);
      validateSong(next);
      if (playing) stopEngine();
      setError("");
      setNotice("");
      app.patch({ text: serializeSong(next) });
      return true;
    } catch (reason) {
      setError(message(reason));
      return false;
    }
  };

  const handleCell = (patternNumber: number, rowIndex: number, channel: number, cell: ChiptuneCell | null) => mutate((current) => setCell(current, patternNumber, rowIndex, channel, cell));
  const handleInstrument = (index: number, next: ChiptuneInstrument) => mutate((current) => updateInstrument(current, index, next));
  const handleAddInstrument = () => { if (!song) return; const count = song.instruments.length; if (mutate((current) => addInstrument(current))) setInstrument(count); };
  const handleDuplicateInstrument = () => { if (!song) return; if (mutate((current) => duplicateInstrument(current, instrumentIndex))) setInstrument(song.instruments.length); };
  const handleRemoveInstrument = () => { if (!song) return; if (mutate((current) => removeInstrument(current, instrumentIndex))) setInstrument(Math.max(0, Math.min(instrumentIndex, song.instruments.length - 2))); };
  const handleAddPattern = () => { if (!song) return; const count = song.patterns.length; if (mutate((current) => addPattern(current))) setPattern(count); };
  const handleDuplicatePattern = () => { if (!song) return; if (mutate((current) => duplicatePattern(current, patternIndex))) setPattern(song.patterns.length); };
  const handleRemovePattern = () => { if (!song) return; if (mutate((current) => removePattern(current, patternIndex))) setPattern(Math.max(0, Math.min(patternIndex, song.patterns.length - 2))); };
  const handleAppendOrder = () => song ? mutate((current) => appendOrderStep(current, patternIndex)) : false;
  const handleRemoveOrder = (position: number) => song ? mutate((current) => removeOrderStep(current, position)) : false;
  const handleMoveOrder = (position: number, delta: number) => song ? mutate((current) => moveOrderStep(current, position, delta)) : false;
  const handleTitle = (title: string) => song ? mutate((current) => updateSong(current, { title })) : false;
  const handleBpm = (bpm: number) => song ? mutate((current) => updateSong(current, { bpm })) : false;
  const handleRows = (rows: 16 | 32 | 64) => { if (!song || rows === song.rows) return; mutate((current) => updateSong(current, { rows })); };
  const newSong = () => {
    stopEngine();
    setPattern(0);
    setInstrument(0);
    setPanel("tracker");
    setError("");
    setNotice("New song");
    app.patch({ text: serializeSong(emptySong()) });
  };
  const loadExample = (index: number) => {
    stopEngine();
    setPattern(0);
    setInstrument(0);
    setError("");
    setNotice(`Loaded ${CHIPTUNE_EXAMPLE_NAMES[index]}`);
    app.patch({ text: serializeSong(exampleSong(index)) });
  };
  const generate = async () => {
    if (!aiSource) {
      setError("Wire an Ollama workspace into this Chiptune workspace first.");
      return;
    }
    if (aiSource.tool?.kind !== "ollama") return;
    const tool = aiSource.tool;
    const description = aiPrompt.trim();
    if (!description) {
      setError("Describe the chiptune you want the model to compose.");
      return;
    }
    const abort = new AbortController();
    aiAbort.current = abort;
    stopEngine();
    setAiBusy(true);
    setAiPhase("");
    setError("");
    setNotice("");
    let output = "";
    try {
      let model = tool.model;
      if (!model) {
        const installed = await fetchModels(abort.signal);
        model = installed[0] ?? "";
      }
      if (!model) throw new Error("No Ollama model is available. Pull a model in Ollama, then Refresh models.");
      output = await generateText({
        model,
        system: CHIPTUNE_AI_SYSTEM,
        prompt: `${description}\n\nReturn only the song JSON.`,
        temperature: tool.temperature,
        jsonOutput: true,
      }, abort.signal, () => {}, (phase) => {
        setAiPhase(phase === "thinking" ? "Model is thinking" : "Generating answer");
      });
      const next = parseGeneratedSong(output);
      if (abort.signal.aborted) return;
      setPattern(0);
      setInstrument(0);
      setPanel("tracker");
      setNotice(`Composed “${next.title}” with ${model}`);
      app.patch({ text: serializeSong(next) });
    } catch (reason) {
      const detail = abort.signal.aborted ? "Stopped waiting for the model." : message(reason);
      setError(output ? `${detail}\n\nModel returned: ${output.slice(0, 300)}` : detail);
    } finally {
      setAiBusy(false);
      if (aiAbort.current === abort) aiAbort.current = null;
    }
  };

  useEffect(() => () => {
    stopEngine();
    aiAbort.current?.abort();
    const context = auditionContext.current;
    auditionContext.current = null;
    if (context) void context.close().catch(() => {});
  }, [stopEngine]);

  useEffect(() => {
    const current = engine.current;
    if (current) current.gain.gain.setTargetAtTime(master, current.context.currentTime, 0.02);
  }, [master]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const draw = () => {
      const current = engine.current;
      const canvas = visual.current;
      const context = canvas?.getContext("2d");
      if (current && canvas && context) {
        const wave = new Uint8Array(current.analyser.frequencyBinCount);
        const spectrum = new Uint8Array(current.analyser.frequencyBinCount);
        current.analyser.getByteTimeDomainData(wave);
        current.analyser.getByteFrequencyData(spectrum);
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.strokeStyle = "#7be0c0";
        context.lineWidth = 1.5;
        context.beginPath();
        for (let index = 0; index < wave.length; index++) {
          const x = (index / wave.length) * canvas.width;
          const y = (wave[index] / 255) * 54;
          if (index === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.stroke();
        for (let index = 0; index < spectrum.length; index++) {
          const height = (spectrum[index] / 255) * 70;
          const hue = 160 + (index / spectrum.length) * 140;
          context.fillStyle = `hsl(${hue} 78% 62%)`;
          context.fillRect((index / spectrum.length) * canvas.width, canvas.height - height, 2, height);
        }
        context.fillStyle = "#4f7b6b";
        context.font = "11px ui-monospace, monospace";
        context.fillText(loop ? "looping" : "one pass", 8, canvas.height - 8);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [playing, loop]);

  useEffect(() => {
    if (!playing || !song || panel !== "tracker") return;
    let frame = 0;
    const tick = () => {
      const current = engine.current;
      if (current) {
        const totalRows = song.rows * song.order.length;
        const rowSeconds = 15 / song.bpm;
        const bodySeconds = totalRows * rowSeconds;
        const elapsed = Math.max(0, current.context.currentTime - current.startedAt);
        const position = loop ? elapsed % bodySeconds : Math.min(elapsed, bodySeconds - 1e-6);
        const songRow = Math.min(totalRows - 1, Math.floor(position / rowSeconds));
        const orderIndex = Math.floor(songRow / song.rows);
        const patternNumber = song.order[orderIndex] ?? song.order[0];
        const row = songRow % song.rows;
        if (lastPlayPattern.current !== patternNumber) {
          lastPlayPattern.current = patternNumber;
          setPattern(patternNumber);
        }
        setPlayhead((previous) => previous && previous.pattern === patternNumber && previous.row === row ? previous : { pattern: patternNumber, row });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, song, loop, panel]);

  const play = async () => {
    if (!song) {
      setError(parsed.error || "Fix the song JSON before playing.");
      return;
    }
    stopEngine();
    setError("");
    setNotice("");
    setBusy(true);
    await new Promise((resolve) => setTimeout(resolve, 16));
    try {
      const pcm = renderSong(song, sampleRate, muted, loop);
      const context = new AudioContext({ sampleRate });
      const buffer = context.createBuffer(1, pcm.length, sampleRate);
      buffer.copyToChannel(pcm, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      if (loop) {
        const body = rowSample(song.rows * song.order.length, song.bpm, sampleRate);
        source.loop = true;
        source.loopStart = Math.min(body, pcm.length) / sampleRate;
        source.loopEnd = buffer.duration;
      }
      const gain = context.createGain();
      gain.gain.value = master;
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(gain);
      gain.connect(analyser);
      analyser.connect(context.destination);
      source.onended = () => { if (engine.current?.source === source) stopEngine(); };
      setAnalyser(props.workspace.id, analyser, sampleRate);
      lastPlayPattern.current = -1;
      await context.resume();
      engine.current = { context, source, analyser, gain, startedAt: context.currentTime };
      source.start();
      setPlaying(true);
    } catch (reason) {
      stopEngine();
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  };

  const audition = async (instrument: ChiptuneInstrument) => {
    setError("");
    try {
      const previous = auditionContext.current;
      auditionContext.current = null;
      if (previous) void previous.close().catch(() => {});
      const context = new AudioContext({ sampleRate });
      const pcm = renderAudition(instrument, 60, sampleRate);
      const buffer = context.createBuffer(1, pcm.length, sampleRate);
      buffer.copyToChannel(pcm, 0);
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = master;
      source.connect(gain);
      gain.connect(context.destination);
      source.onended = () => {
        if (auditionContext.current === context) auditionContext.current = null;
        void context.close().catch(() => {});
      };
      auditionContext.current = context;
      await context.resume();
      source.start();
    } catch (reason) {
      setError(message(reason));
    }
  };

  const exportWav = async () => {
    if (!song) {
      setError(parsed.error || "Fix the song JSON before exporting.");
      return;
    }
    setError("");
    setNotice("");
    setBusy(true);
    await new Promise((resolve) => setTimeout(resolve, 16));
    try {
      const pcm = renderSong(song, sampleRate, [], false);
      const bytes = encodeWav([pcm], sampleRate);
      const blob = new Blob([new Uint8Array(bytes).buffer], { type: "audio/wav" });
      const name = safeName(song.title);
      const file: ContentEntry = { id: "chiptune-wav", name, mimeType: "audio/wav", size: blob.size, dataUrl: await blobToDataUrl(blob) };
      app.patch({ files: [...(app.state.files ?? []).filter((item) => item.id !== "chiptune-wav"), file] });
      for (const target of connectedWorkspaces(props.graph, props.workspace.id, "outgoing", "files").filter((item) => item.type === "content-source")) {
        await props.onOperation({ kind: "saveFile", workspaceId: target.id, name, mimeType: file.mimeType, dataUrl: file.dataUrl });
      }
      setNotice(`Exported ${name}`);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  };

  const status = aiBusy
    ? `${aiPhase || "Loading model / waiting for first token…"}`
    : busy
    ? "Rendering audio…"
    : playing
      ? `Playing ${song?.title ?? ""}${loop ? " (loop)" : ""}`
      : song
        ? `${song.title} · ${song.bpm} BPM · ${songDurationSeconds(song).toFixed(1)}s · ${muted.length ? `${muted.length} muted` : "4 channels"}`
        : "Invalid song JSON";

  return <StudioShell kind="chiptune" status={notice || status} error={app.error || error || (!song ? parsed.error : "")}>
    <div className="tool-toolbar">
      <button type="button" className="tool-primary" disabled={busy || !song} onClick={() => { if (playing) stopEngine(); else void play(); }}>{playing ? "■ Stop" : "▶ Play"}</button>
      <label className="beatbox-check"><input type="checkbox" checked={loop} onChange={(event) => app.setting("loop", event.target.checked)} /> Loop</label>
      <label>Rate<select aria-label="Sample rate" value={sampleRate} onChange={(event) => app.setting("sampleRate", Number(event.target.value))}><option value={22050}>22.05 kHz</option><option value={44100}>44.1 kHz</option></select></label>
      <label>Master<input aria-label="Master volume" type="range" min={0} max={2} step={0.01} value={master} disabled={controls.master !== undefined} onChange={(event) => app.setting("master", Number(event.target.value))} /></label>
      <button type="button" disabled={busy || !song} onClick={() => void exportWav()}>Export WAV</button>
      {app.state.files?.map((file) => <a key={file.id} href={file.dataUrl} download={file.name}>Download {file.name}</a>)}
    </div>
    <div className="tool-toolbar">
      {[0, 1, 2, 3].map((channel) => <label className="beatbox-check" key={channel}><input type="checkbox" checked={muted.includes(channel)} onChange={(event) => app.setting(`mute${channel}`, event.target.checked)} /> Channel {channel + 1}</label>)}
      <small className="tool-hint">Mute changes apply to the next Play (playback uses the rendered snapshot).</small>
    </div>
    <canvas className="studio-visual" ref={visual} width={640} height={160} aria-label="Chiptune waveform and spectrum" />
    <div className="tool-toolbar">
      {song && <>
        <TitleField value={song.title} onCommit={handleTitle} />
        <BpmField value={song.bpm} onCommit={handleBpm} />
        <label>Rows<select aria-label="Pattern rows" value={song.rows} onChange={(event) => handleRows(Number(event.target.value) as 16 | 32 | 64)}><option value={16}>16</option><option value={32}>32</option><option value={64}>64</option></select></label>
      </>}
      <button type="button" onClick={newSong}>New song</button>
      {CHIPTUNE_EXAMPLE_NAMES.map((name, index) => <button type="button" key={name} disabled={busy} onClick={() => loadExample(index)}>Load {name}</button>)}
    </div>
    <div className="chiptune-tabs" role="tablist" aria-label="Chiptune editor">
      <button type="button" role="tab" aria-selected={panel === "tracker"} className={panel === "tracker" ? "is-active" : ""} disabled={!song} onClick={() => setPanel("tracker")}>Tracker</button>
      <button type="button" role="tab" aria-selected={panel === "instruments"} className={panel === "instruments" ? "is-active" : ""} disabled={!song} onClick={() => setPanel("instruments")}>Instruments</button>
      <button type="button" role="tab" aria-selected={panel === "ai"} className={panel === "ai" ? "is-active" : ""} onClick={() => setPanel("ai")}>Compose with AI</button>
      <button type="button" role="tab" aria-selected={panel === "json"} className={panel === "json" ? "is-active" : ""} onClick={() => setPanel("json")}>Song JSON</button>
    </div>
    {panel === "tracker" && (song
      ? <ChiptuneTracker song={song} pattern={patternIndex} instrument={instrumentIndex} playhead={playing ? playhead : null} onPattern={setPattern} onInstrument={setInstrument} onCell={handleCell} onAddPattern={handleAddPattern} onDuplicatePattern={handleDuplicatePattern} onRemovePattern={handleRemovePattern} onAppendOrder={handleAppendOrder} onRemoveOrder={handleRemoveOrder} onMoveOrder={handleMoveOrder} />
      : <p className="tool-hint">Fix the song JSON before using the tracker.</p>)}
    {panel === "instruments" && (song
      ? <ChiptuneInstrumentEditor song={song} selected={instrumentIndex} onSelect={setInstrument} onInstrument={handleInstrument} onAdd={handleAddInstrument} onDuplicate={handleDuplicateInstrument} onRemove={handleRemoveInstrument} onAudition={(next) => { void audition(next); }} />
      : <p className="tool-hint">Fix the song JSON before editing instruments.</p>)}
    {panel === "ai" && <div className="tool-field">
      {ollamaSources.length > 1 && <label>Model source<select aria-label="Ollama source" value={aiSource?.id ?? ""} onChange={(event) => setAiSourceId(event.target.value)}>{ollamaSources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>}
      <label>Describe the song<textarea aria-label="Chiptune AI prompt" placeholder={DEFAULT_AI_PROMPT} value={aiPrompt} onChange={(event) => app.setting("aiPrompt", event.target.value)} /></label>
      <div className="tool-toolbar">
        <button type="button" className="tool-primary" disabled={aiBusy || !ollamaSources.length || !aiPrompt.trim()} onClick={() => void generate()}>{aiBusy ? "Composing…" : "Generate song"}</button>
        {aiBusy && <button type="button" onClick={() => aiAbort.current?.abort()}>Stop</button>}
        <span role="status">{aiSource ? `${aiModel || "First installed model"} · replaces the current song` : "No Ollama workspace wired in"}</span>
      </div>
      <small className="tool-hint">{ollamaSources.length ? "Wire Ollama → Chiptune, choose a model in the Ollama workspace, then describe a song here. The model returns song JSON, which is validated before it replaces the tracker." : "Wire an Ollama workspace into this Chiptune workspace to compose songs with the selected local model."}</small>
    </div>}
    {panel === "json" && <label className="tool-field">Song JSON
      <textarea className="studio-code" aria-label="Chiptune song JSON" spellCheck={false} value={app.state.text} onChange={(event) => app.patch({ text: event.target.value })} />
    </label>}
    <small className="tool-hint">Four-channel tracker: 16th-note rows, MIDI notes (69 = A4), rests sustain, OFF releases, and a new note steals the old voice with a short fade. Edit notes in the Tracker tab, build voices in the Instruments tab, and keep the saved Song JSON readable for chiptune.py-style files: <code>version</code>, <code>title</code>, <code>bpm</code>, <code>rows</code> (16/32/64), <code>patterns</code>, <code>order</code>, and <code>instruments</code> with per-target ADSR envelopes. Play and export require explicit clicks; wire the <code>audio</code> output to an FFT Analyzer for a live spectrum.</small>
  </StudioShell>;
}
