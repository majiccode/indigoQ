"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContentEntry } from "@/lib/types";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { connectedWorkspaces } from "@/lib/workspaceRegistry";
import { connectedControls } from "@/lib/studioRuntime";
import {
  BEATBOX_FREE_MAX_SECONDS,
  BEATBOX_LOOP_BARS,
  encodeWav,
  formatHz,
  loopDurationSeconds,
  parseBeatBoxConfig,
  serializeBeatBoxConfig,
  syncPlaybackRate,
  toneToHz,
  type BeatBoxConfig,
  type BeatBoxTrack,
} from "@/lib/beatbox";
import { BeatBoxEngine, type MixerTrack, type MixTrack } from "@/lib/beatboxAudio";
import { StudioShell, useStudio } from "./StudioKit";
import Knob from "./Knob";

type ControlValues = Record<string, string | number | boolean>;

const EQ_BANDS = 12;
const EQ_SEGMENTS = 8;

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : "Something went wrong";
}

function numberControl(controls: ControlValues, name: string, fallback: number, min: number, max: number) {
  const raw = controls[name];
  const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
  return Math.max(min, Math.min(max, value));
}

function booleanControl(controls: ControlValues, name: string, fallback: boolean) {
  const raw = controls[name];
  return typeof raw === "boolean" ? raw : fallback;
}

function resolveTrack(track: BeatBoxTrack, index: number, controls: ControlValues): MixerTrack {
  const n = index + 1;
  return {
    id: track.id,
    level: numberControl(controls, `level${n}`, track.level, 0, 5),
    pan: numberControl(controls, `pan${n}`, track.pan, -1, 1),
    tone: numberControl(controls, `tone${n}`, track.tone, 0, 1),
    space: numberControl(controls, `space${n}`, track.space, 0, 1),
    pitch: numberControl(controls, `pitch${n}`, track.pitch, 0.5, 2),
    muted: booleanControl(controls, `mute${n}`, track.muted),
    solo: booleanControl(controls, `solo${n}`, track.solo),
  };
}

function isOverridden(controls: ControlValues, name: string) {
  return controls[name] !== undefined;
}

function bandLevel(data: Uint8Array, band: number) {
  const from = Math.max(1, Math.floor(Math.pow(data.length, band / EQ_BANDS)));
  const to = Math.max(from + 1, Math.floor(Math.pow(data.length, (band + 1) / EQ_BANDS)));
  let sum = 0;
  let count = 0;
  for (let index = from; index < Math.min(to, data.length); index++) { sum += data[index]; count++; }
  return count ? Math.min(1, (sum / count) / 255 * 1.6) : 0;
}

function drawLedEq(canvas: HTMLCanvasElement | null, analyser: AnalyserNode | null, active: boolean) {
  if (!canvas) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  const gap = 2;
  const bandWidth = (width - (EQ_BANDS - 1) * gap) / EQ_BANDS;
  const segmentHeight = (height - (EQ_SEGMENTS - 1) * 2) / EQ_SEGMENTS;
  const data = active && analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
  if (data && analyser) analyser.getByteFrequencyData(data);
  for (let band = 0; band < EQ_BANDS; band++) {
    const lit = data ? Math.round(bandLevel(data, band) * EQ_SEGMENTS) : 0;
    for (let segment = 0; segment < EQ_SEGMENTS; segment++) {
      const on = segment < lit;
      context.fillStyle = on ? segment >= EQ_SEGMENTS - 1 ? "#e06a6a" : segment >= EQ_SEGMENTS - 3 ? "#e2bd5a" : "#76d186" : "#2b3a2e";
      context.fillRect(band * (bandWidth + gap), height - (segment + 1) * (segmentHeight + 2), bandWidth, segmentHeight);
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the recording"));
    reader.readAsDataURL(blob);
  });
}

function extensionFor(mimeType: string) {
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("mp4")) return "m4a";
  if (mimeType.includes("wav")) return "wav";
  return "webm";
}

export default function BeatBoxWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "beatbox");
  const config = useMemo(() => parseBeatBoxConfig(app.state.text), [app.state.text]);
  const files = app.state.files ?? [];
  const controls = connectedControls(props.graph, props.workspace.id);
  const resolved = config.tracks.map((track, index) => resolveTrack(track, index, controls));
  const activeResolved = resolved.filter((_, index) => config.tracks[index]?.enabled);
  const mixKey = JSON.stringify(activeResolved);
  const loopLength = loopDurationSeconds(config);
  const masterLevel = numberControl(controls, "master", config.master, 0, 3);
  const [playing, setPlaying] = useState<Record<string, boolean>>({});
  const [recording, setRecording] = useState<string | null>(null);
  const [phase, setPhase] = useState<"count-in" | "recording" | null>(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [masterTone, setMasterToneState] = useState(0.5);
  const [masterReverb, setMasterReverbState] = useState(0);
  const [exportSeconds, setExportSeconds] = useState(20);
  const [loaded, setLoaded] = useState(0);
  const [bufferIds, setBufferIds] = useState<Record<string, boolean>>({});
  const [durations, setDurations] = useState<Record<string, number>>({});
  const engineRef = useRef<BeatBoxEngine | null>(null);
  const buffers = useRef(new Map<string, AudioBuffer>());
  const eqRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const mounted = useRef(true);
  const filesRef = useRef<ContentEntry[]>(files);
  const configRef = useRef(config);
  const playingRef = useRef(playing);
  const recordingRef = useRef(recording);
  const resolvedRef = useRef<MixerTrack[]>(activeResolved);

  const getEngine = useCallback(() => {
    if (!engineRef.current) engineRef.current = new BeatBoxEngine();
    return engineRef.current;
  }, []);

  useEffect(() => {
    filesRef.current = files;
    configRef.current = config;
    playingRef.current = playing;
    recordingRef.current = recording;
    resolvedRef.current = activeResolved;
  });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; engineRef.current?.dispose(); engineRef.current = null; };
  }, []);

  useEffect(() => {
    getEngine().setMixer(resolvedRef.current, resolvedRef.current.some((track) => track.solo));
  }, [mixKey, getEngine]);

  useEffect(() => { getEngine().setMaster(masterLevel); }, [masterLevel, getEngine]);
  useEffect(() => { getEngine().setMasterTone(masterTone); }, [masterTone, getEngine]);
  useEffect(() => { getEngine().setMasterReverb(masterReverb); }, [masterReverb, getEngine]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setLoopLength(loopLength);
    engine.resetTransport();
    let syncStart: number | null = null;
    configRef.current.tracks.forEach((track) => {
      if (!track.enabled || track.mode !== "sync" || !playingRef.current[track.id]) return;
      const buffer = buffers.current.get(track.id);
      if (!buffer) return;
      if (syncStart === null) syncStart = engine.nextSyncStart();
      const rate = syncPlaybackRate(buffer.duration, loopLength) * track.pitch;
      engine.stop(track.id);
      engine.start(track.id, buffer, syncStart, rate);
    });
  }, [loopLength]);

  useEffect(() => {
    let frame = 0;
    const render = () => {
      const engine = engineRef.current;
      configRef.current.tracks.forEach((track, index) => {
        const isRecordingTrack = recordingRef.current === track.id;
        const analyser = isRecordingTrack ? engine?.micAnalyser() ?? null : engine?.analyser(track.id) ?? null;
        const active = isRecordingTrack || Boolean(playingRef.current[track.id]);
        drawLedEq(eqRefs.current[index], analyser, active);
      });
      if (recordingRef.current !== null || Object.values(playingRef.current).some(Boolean)) frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, [playing, recording, phase, loaded]);

  const loadLoops = useCallback(async () => {
    const engine = getEngine();
    const context = await engine.ensure();
    const loadedIds: Record<string, boolean> = {};
    const loadedDurations: Record<string, number> = {};
    for (const track of configRef.current.tracks) {
      if (!track.fileId || buffers.current.has(track.id)) continue;
      const file = filesRef.current.find((item) => item.id === track.fileId);
      if (!file) continue;
      try {
        const response = await fetch(file.dataUrl);
        if (!response.ok) continue;
        const data = await response.arrayBuffer();
        const buffer = await context.decodeAudioData(data);
        const trimmedBuffer = engine.trimTrailingSilence(buffer);
        const loopBuffer = track.mode === "sync" ? engine.padToLength(trimmedBuffer, loopLength) : trimmedBuffer;
        buffers.current.set(track.id, loopBuffer);
        loadedIds[track.id] = true;
        loadedDurations[track.id] = loopBuffer.duration;
      } catch { /* leave the track empty if the saved file cannot be decoded */ }
    }
    if (mounted.current && Object.keys(loadedIds).length) {
      setBufferIds((current) => ({ ...current, ...loadedIds }));
      setDurations((current) => ({ ...current, ...loadedDurations }));
      setLoaded((value) => value + 1);
    }
  }, [getEngine, loopLength]);

  const updateTrack = (id: string, change: Partial<BeatBoxTrack>) => {
    const next = { ...configRef.current, tracks: configRef.current.tracks.map((track) => track.id === id ? { ...track, ...change } : track) };
    app.patch({ text: serializeBeatBoxConfig(parseBeatBoxConfig(JSON.stringify(next))) });
  };

  const updateTransport = (change: Partial<Pick<BeatBoxConfig, "bpm" | "beatsPerBar" | "loopBars" | "click" | "master" | "inputOffsetMs">>) => {
    app.patch({ text: serializeBeatBoxConfig(parseBeatBoxConfig(JSON.stringify({ ...configRef.current, ...change }))) });
  };

  const hasAudio = (track: BeatBoxTrack) => Boolean(bufferIds[track.id] || (track.fileId && files.some((file) => file.id === track.fileId)));

  const toggleLoop = async (track: BeatBoxTrack) => {
    if (recordingRef.current) return;
    setError("");
    try {
      const engine = getEngine();
      if (playingRef.current[track.id]) {
        engine.stop(track.id);
        setPlaying((current) => ({ ...current, [track.id]: false }));
        return;
      }
      await engine.ensure();
      engine.setLoopLength(loopLength);
      await loadLoops();
      const buffer = buffers.current.get(track.id);
      if (!buffer) throw new Error("Record a loop for this track first.");
      engine.setMixer(resolvedRef.current, resolvedRef.current.some((item) => item.solo));
      const baseRate = track.mode === "sync" ? syncPlaybackRate(buffer.duration, loopLength) : 1;
      const rate = baseRate * track.pitch;
      engine.start(track.id, buffer, track.mode === "sync" ? engine.nextSyncStart() : 0, rate);
      setPlaying((current) => ({ ...current, [track.id]: true }));
    } catch (reason) {
      setError(message(reason));
    }
  };

  const playAll = async () => {
    if (recordingRef.current) return;
    setError("");
    try {
      const engine = getEngine();
      await engine.ensure();
      engine.setLoopLength(loopLength);
      await loadLoops();
      const playable = configRef.current.tracks.filter((track) => track.enabled && buffers.current.has(track.id));
      if (!playable.length) throw new Error("Record at least one loop first.");
      engine.setMixer(resolvedRef.current, resolvedRef.current.some((item) => item.solo));
      const syncStart = engine.nextSyncStart();
      const nextPlaying: Record<string, boolean> = {};
      for (const track of playable) {
        const buffer = buffers.current.get(track.id)!;
        const baseRate = track.mode === "sync" ? syncPlaybackRate(buffer.duration, loopLength) : 1;
        const rate = baseRate * track.pitch;
        engine.start(track.id, buffer, track.mode === "sync" ? syncStart : 0, rate);
        nextPlaying[track.id] = true;
      }
      setPlaying(nextPlaying);
    } catch (reason) {
      setError(message(reason));
    }
  };

  const stopAll = () => {
    const engine = engineRef.current;
    if (recordingRef.current) {
      if (engine?.isRecording) engine.stopRecording();
      else engine?.cancelCountIn();
    }
    engine?.stopAll();
    engine?.resetTransport();
    setPlaying({});
  };

  const toggleRecord = async (track: BeatBoxTrack) => {
    if (recordingRef.current === track.id) {
      const engine = engineRef.current;
      if (!engine) return;
      if (engine.isRecording) engine.stopRecording();
      else {
        engine.cancelCountIn();
        if (!Object.values(playingRef.current).some(Boolean)) engine.resetTransport();
      }
      return;
    }
    if (recordingRef.current || !track.enabled) return;
    setError("");
    setRecording(track.id);
    setPhase(track.mode === "sync" ? "count-in" : "recording");
    try {
      const engine = getEngine();
      await engine.ensure();
      engine.setLoopLength(loopLength);
      await loadLoops();
      engine.setMixer(resolvedRef.current, resolvedRef.current.some((item) => item.solo));
      const result = await engine.record({
        duration: track.mode === "sync" ? loopLength : null,
        bpm: configRef.current.bpm,
        beatsPerBar: configRef.current.beatsPerBar,
        countInBeats: track.mode === "sync" && configRef.current.click ? configRef.current.beatsPerBar : 0,
        inputOffsetMs: configRef.current.inputOffsetMs,
        click: configRef.current.click,
        onPhase: (next) => {
          if (!mounted.current) return;
          setPhase(next);
          if (next === "recording") {
            engine.stop(track.id);
            setPlaying((current) => ({ ...current, [track.id]: false }));
          }
        },
      });
      if (!mounted.current) return;
      const fileId = track.id;
      const file: ContentEntry = {
        id: fileId,
        name: `${track.name}.${extensionFor(result.mimeType)}`,
        mimeType: result.mimeType,
        size: result.blob.size,
        dataUrl: await blobToDataUrl(result.blob),
      };
      const trimmedBuffer = engine.trimTrailingSilence(result.buffer);
      const loopBuffer = track.mode === "sync" ? engine.padToLength(trimmedBuffer, loopLength) : trimmedBuffer;
      buffers.current.set(track.id, loopBuffer);
      setBufferIds((current) => ({ ...current, [track.id]: true }));
      setDurations((current) => ({ ...current, [track.id]: trimmedBuffer.duration }));
      const nextFiles = [...filesRef.current.filter((item) => item.id !== fileId), file];
      const nextTracks = configRef.current.tracks.map((item) => item.id === track.id ? { ...item, fileId } : item);
      app.patch({ text: serializeBeatBoxConfig({ ...configRef.current, tracks: nextTracks }), files: nextFiles });
      const baseRate = track.mode === "sync" ? syncPlaybackRate(loopBuffer.duration, loopLength) : 1;
      const rate = baseRate * track.pitch;
      engine.start(track.id, loopBuffer, 0, rate);
      engine.resetTransport();
      setPlaying((current) => ({ ...current, [track.id]: true }));
    } catch (reason) {
      if (mounted.current && message(reason) !== "Recording cancelled") setError(message(reason));
    } finally {
      if (mounted.current) { setRecording(null); setPhase(null); }
    }
  };

  const clearTrack = (track: BeatBoxTrack) => {
    if (recordingRef.current === track.id) return;
    engineRef.current?.stop(track.id);
    buffers.current.delete(track.id);
    setBufferIds((current) => { const next = { ...current }; delete next[track.id]; return next; });
    setDurations((current) => { const next = { ...current }; delete next[track.id]; return next; });
    setPlaying((current) => ({ ...current, [track.id]: false }));
    const nextTracks = configRef.current.tracks.map((item) => item.id === track.id ? { ...item, fileId: null } : item);
    app.patch({
      text: serializeBeatBoxConfig({ ...configRef.current, tracks: nextTracks }),
      files: filesRef.current.filter((item) => item.id !== track.fileId),
    });
  };

  const turnOffTrack = (track: BeatBoxTrack) => {
    if (recordingRef.current === track.id) return;
    engineRef.current?.stop(track.id);
    engineRef.current?.resetTransport();
    setPlaying((current) => ({ ...current, [track.id]: false }));
    updateTrack(track.id, { enabled: false });
  };

  const turnOnTrack = (track: BeatBoxTrack) => {
    updateTrack(track.id, { enabled: true });
    void toggleLoop(track);
  };

  const exportMix = async () => {
    setError("");
    setExporting(true);
    try {
      const engine = getEngine();
      await engine.ensure();
      engine.setLoopLength(loopLength);
      await loadLoops();
      const configNow = configRef.current;
      const mixTracks: MixTrack[] = configNow.tracks.flatMap((track, index) => {
        const buffer = buffers.current.get(track.id);
        if (!buffer) return [];
        const baseRate = track.mode === "sync" ? syncPlaybackRate(buffer.duration, exportSeconds) : 1;
        return [{ ...resolveTrack(track, index, connectedControls(props.graph, props.workspace.id)), buffer, rate: baseRate * track.pitch }];
      });
      if (!mixTracks.length) throw new Error("Record at least one loop first.");
      const mixed = await engine.renderMix(mixTracks, exportSeconds);
      const channels = Array.from({ length: mixed.numberOfChannels }, (_, channel) => mixed.getChannelData(channel).slice());
      const bytes = encodeWav(channels, mixed.sampleRate);
      const blob = new Blob([new Uint8Array(bytes).buffer], { type: "audio/wav" });
      const file: ContentEntry = { id: "beatbox-mix", name: "Beatbox mix.wav", mimeType: "audio/wav", size: blob.size, dataUrl: await blobToDataUrl(blob) };
      const nextFiles = [...filesRef.current.filter((item) => item.id !== "beatbox-mix"), file];
      app.patch({ files: nextFiles });
      const targets = connectedWorkspaces(props.graph, props.workspace.id, "outgoing", "files").filter((target) => target.type === "content-source");
      for (const target of targets) {
        await props.onOperation({ kind: "saveFile", workspaceId: target.id, name: file.name, mimeType: file.mimeType, dataUrl: file.dataUrl });
      }
      if (mounted.current) setLoaded((value) => value + 1);
    } catch (reason) {
      if (mounted.current) setError(message(reason));
    } finally {
      if (mounted.current) setExporting(false);
    }
  };

  const anyPlaying = Object.values(playing).some(Boolean);
  const hasEnabledAudio = config.tracks.some((track) => hasAudio(track));
  const status = recording ? phase === "count-in" ? "Count-in…" : "Recording…" : anyPlaying ? "Playing loops" : app.status;
  const mixFile = files.find((file) => file.id === "beatbox-mix");

  return <StudioShell kind="beatbox" status={exporting ? "Rendering mix…" : status} error={app.error || error}>
    <div className="beatbox-transport">
      <button type="button" className="tool-primary" onClick={() => void playAll()} disabled={recording !== null || exporting}>▶ Play all</button>
      <button type="button" onClick={stopAll} disabled={!anyPlaying && recording === null}>■ Stop</button>
      <label>BPM<input aria-label="Beats per minute" type="number" min={50} max={180} step={1} value={Math.round(config.bpm)} disabled={recording !== null} onChange={(event) => updateTransport({ bpm: Number(event.target.value) })} /></label>
      <label>Loop<select aria-label="Loop length" value={config.loopBars} disabled={recording !== null} onChange={(event) => updateTransport({ loopBars: Number(event.target.value) })}>{BEATBOX_LOOP_BARS.map((bars) => <option key={bars} value={bars}>{bars} bar{bars === 1 ? "" : "s"}</option>)}</select></label>
      <label className="beatbox-check"><input type="checkbox" checked={config.click} disabled={recording !== null} onChange={(event) => updateTransport({ click: event.target.checked })} /> Click</label>
      <Knob className="beatbox-knob" label="Master" value={masterLevel} min={0} max={3} step={0.01} display={`${Math.round(masterLevel * 100)}%`} disabled={isOverridden(controls, "master")} onChange={(value) => updateTransport({ master: value })} />
      <Knob className="beatbox-knob" label="Tone" value={masterTone} min={0} max={1} step={0.01} display={formatHz(toneToHz(masterTone))} unit=" Hz" onChange={(value) => setMasterToneState(value)} />
      <Knob className="beatbox-knob" label="Reverb" value={masterReverb} min={0} max={1} step={0.01} display={`${Math.round(masterReverb * 100)}%`} onChange={(value) => setMasterReverbState(value)} />
      <label>Export length<label className="beatbox-check"><input type="number" min={1} max={300} step={1} value={exportSeconds} disabled={recording !== null || exporting} onChange={(event) => setExportSeconds(Number(event.target.value))} />s</label></label>
      <button type="button" onClick={() => void exportMix()} disabled={exporting || !hasEnabledAudio}>{exporting ? "Rendering…" : "Export mix"}</button>
      {mixFile && <a className="beatbox-download" href={mixFile.dataUrl} download={mixFile.name}>Download mix</a>}
    </div>

    <div className="beatbox-tracks">
      {config.tracks.map((track, index) => {
        const n = index + 1;
        const mix = resolved[index];
        const active = Boolean(playing[track.id]) && track.enabled;
        const isRecording = recording === track.id;
        const isOff = !track.enabled;
        const duration = durations[track.id];
        const durationLabel = track.mode === "sync"
          ? `${config.loopBars} bar${config.loopBars === 1 ? "" : "s"} · ${Math.round(loopLength)}s`
          : duration ? `${duration.toFixed(1)}s loop` : "free length";
        return <section className={`beatbox-track${isRecording ? " is-recording" : ""}${active ? " is-playing" : ""}${isOff ? " is-off" : ""}`} key={track.id}>
          <div className="beatbox-track-main">
            <span className="beatbox-track-index" aria-hidden="true">{n}</span>
            <div className="beatbox-track-name"><strong>{track.name}</strong><small>{track.mode === "sync" ? "Sync" : "Free"} · {durationLabel}</small></div>
            <canvas className="beatbox-eq" ref={(node) => { eqRefs.current[index] = node; }} width={168} height={44} aria-label={`${track.name} equalizer`} />
            <div className="beatbox-track-actions">
              <button type="button" className={isRecording ? "beatbox-record is-live" : "beatbox-record"} aria-label={`${phase === "count-in" ? "Cancel count-in" : isRecording ? "Stop recording" : "Record"} ${track.name}`} title={phase === "count-in" ? "Cancel count-in" : isRecording ? "Stop recording" : "Record a loop"} disabled={recording !== null && !isRecording || isOff} onClick={() => void toggleRecord(track)}>{isRecording ? (phase === "count-in" ? "✕" : "■") : "●"} Rec</button>
              <button type="button" aria-label={`Mute ${track.name}`} aria-pressed={mix.muted} onClick={() => updateTrack(track.id, { muted: !mix.muted })}>M</button>
              <button type="button" aria-label={`Solo ${track.name}`} aria-pressed={mix.solo} onClick={() => updateTrack(track.id, { solo: !mix.solo })}>S</button>
              <button type="button" aria-label={`Clear ${track.name} sample`} title="Clear recorded sample (the track stays)" disabled={!hasAudio(track) || isRecording} onClick={() => clearTrack(track)}>×</button>
              <button type="button" aria-label={isOff ? `Turn on ${track.name}` : `Turn off ${track.name}`} title={isOff ? "Turn on track (plays again)" : "Turn off track (stops playing)"} disabled={isRecording} onClick={isOff ? () => turnOnTrack(track) : () => turnOffTrack(track)}>{isOff ? "On" : "Off"}</button>
            </div>
          </div>
          <div className="beatbox-track-mix">
            <Knob className="beatbox-knob" label="Level" value={mix.level} min={0} max={5} step={0.01} display={`${Math.round(mix.level * 100)}%`} disabled={isOverridden(controls, `level${n}`)} onChange={(value) => updateTrack(track.id, { level: value })} />
            <Knob className="beatbox-knob" label="Pan" value={mix.pan} min={-1} max={1} step={0.01} display={mix.pan === 0 ? "C" : `${Math.round(Math.abs(mix.pan) * 100)}${mix.pan < 0 ? "L" : "R"}`} disabled={isOverridden(controls, `pan${n}`)} onChange={(value) => updateTrack(track.id, { pan: value })} />
            <Knob className="beatbox-knob" label="Tone" value={mix.tone} min={0} max={1} step={0.01} display={formatHz(toneToHz(mix.tone))} unit=" Hz" disabled={isOverridden(controls, `tone${n}`)} onChange={(value) => updateTrack(track.id, { tone: value })} />
            <Knob className="beatbox-knob" label="Reverb" value={mix.space} min={0} max={1} step={0.01} display={`${Math.round(mix.space * 100)}%`} disabled={isOverridden(controls, `space${n}`)} onChange={(value) => updateTrack(track.id, { space: value })} />
            <Knob className="beatbox-knob" label="Pitch" value={mix.pitch} min={0.5} max={2} step={0.01} display={`${Math.round(mix.pitch * 100)}%`} disabled={isOverridden(controls, `pitch${n}`)} onChange={(value) => updateTrack(track.id, { pitch: value })} />
          </div>
        </section>;
      })}
    </div>

    <details className="tool-details">
      <summary>Advanced</summary>
      <label className="tool-field">Input trim (ms)<input type="number" min={-200} max={200} step={1} value={config.inputOffsetMs} disabled={recording !== null} onChange={(event) => updateTransport({ inputOffsetMs: Number(event.target.value) })} /></label>
      <small className="tool-hint">Positive values trim the start of sync recordings; negative values pad silence. Use headphones while overdubbing to avoid capturing the other loops.</small>
    </details>

    <small className="tool-hint">Click <strong>Rec</strong> to capture a loop. Sync loops use the BPM and bar length above and stay aligned; Free loops use whatever length you record (up to {BEATBOX_FREE_MAX_SECONDS}s). Mix knobs are per track; connected controls named <code>level1…8</code>, <code>pan1…8</code>, <code>tone1…8</code>, <code>space1…8</code>, <code>mute1…8</code>, <code>solo1…8</code>, and <code>master</code> override them. Microphone access requires Chrome/Edge on localhost or HTTPS.</small>
  </StudioShell>;
}
