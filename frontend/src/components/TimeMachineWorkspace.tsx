"use client";

import { useEffect, useRef, useState } from "react";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { clearLive, liveOutput, publishLive } from "@/lib/studioRuntime";
import { workspaceControls } from "@/lib/studio";
import { downloadText, tableCSV, workspaceTable, workspaceText } from "@/lib/workspaceData";
import { autoUpdateEnabled } from "@/lib/autoUpdate";
import { appendFrame, emptyRecording, frameAt, parseRecording, recordingIndex, type RecordedOutput } from "@/lib/timeMachine";
import { registerWorkspaceFlush } from "@/lib/workspaceFlush";
import { SourceSelect, StudioShell, useStudio } from "./StudioKit";

export default function TimeMachineWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "time-machine");
  const { onOperation } = props;
  const [initial] = useState(() => {
    try { return { recording: app.state.text ? parseRecording(app.state.text) : emptyRecording(), error: "" }; }
    catch (error) { return { recording: emptyRecording(), error: (error as Error).message }; }
  });
  const [recording, setRecording] = useState(initial.recording);
  const [mode, setMode] = useState<"idle" | "recording" | "playing">("idle");
  const [time, setTime] = useState(Number(app.state.settings.time ?? 0));
  const [error, setError] = useState(initial.error);
  const [bookmarkName, setBookmarkName] = useState("");
  const [draft, setDraft] = useState("");
  const recordingRef = useRef(recording);
  const appRef = useRef(app);
  const operationRef = useRef(onOperation);
  const cursor = useRef(time);
  const active = useRef(app.state.settings.engaged === true);
  const modeRef = useRef(mode);
  const lastPersist = useRef(0);
  const source = app.state.settings.sourceId ? app.sources.find((item) => item.id === app.state.settings.sourceId) : app.sources[0];
  const live = source && autoUpdateEnabled(props.workspace) ? liveOutput(source.id) : undefined;
  const input: RecordedOutput = {
    text: source ? live?.text ?? workspaceText(source) : "",
    table: source ? live?.table ?? workspaceTable(source, props.graph) : null,
    controls: source ? live?.controls ?? workspaceControls(source) : {},
  };
  const inputRef = useRef(input);
  const speed = Number(app.state.settings.speed ?? 1);
  const interval = Number(app.state.settings.interval ?? 100);
  const loop = app.state.settings.loop === true;
  const duration = recording.frames.at(-1)?.time ?? 0;
  const frame = frameAt(recording, time);
  useEffect(() => { appRef.current = app; inputRef.current = input; operationRef.current = onOperation; });

  const snapshot = () => {
    const current = appRef.current.state;
    const selected = active.current ? frameAt(recordingRef.current, cursor.current) : null;
    return { ...current, text: JSON.stringify(recordingRef.current), output: selected?.text ?? "", table: selected?.table ?? null, settings: { ...current.settings, time: cursor.current, engaged: active.current, controls: JSON.stringify(selected?.controls ?? {}) } };
  };
  const snapshotRef = useRef(snapshot);
  useEffect(() => { snapshotRef.current = snapshot; });
  useEffect(() => registerWorkspaceFlush(async () => {
    await onOperation({ kind: "tool", state: snapshotRef.current() });
  }), [onOperation]);
  useEffect(() => () => {
    clearLive(props.workspace.id);
    if (modeRef.current !== "idle") void operationRef.current({ kind: "tool", state: snapshotRef.current() }).catch(() => {});
  }, [props.workspace.id]);

  const persist = () => appRef.current.patch(snapshotRef.current());
  const publish = (value: number) => {
    cursor.current = value; setTime(value); active.current = true;
    const selected = frameAt(recordingRef.current, value);
    publishLive(props.workspace.id, selected ? { text: selected.text, table: selected.table ?? { kind: "data-table", columns: [], rows: [] }, controls: selected.controls, clock: value } : { text: "", table: { kind: "data-table", columns: [], rows: [] }, controls: {}, clock: value });
  };
  const publishRef = useRef(publish);
  useEffect(() => { publishRef.current = publish; });

  useEffect(() => {
    if (mode === "idle") return;
    const start = performance.now(), offset = cursor.current;
    const timer = setInterval(() => {
      if (modeRef.current !== mode) return;
      const elapsed = (performance.now() - start) / 1000;
      if (mode === "recording") {
        try {
          const next = appendFrame(recordingRef.current, inputRef.current, elapsed);
          recordingRef.current = next; setRecording(next); publishRef.current(elapsed);
        } catch (reason) {
          setError((reason as Error).message); modeRef.current = "idle"; setMode("idle");
          appRef.current.patch(snapshotRef.current());
        }
      } else {
        const end = recordingRef.current.frames.at(-1)?.time ?? 0;
        const next = offset + elapsed * speed;
        publishRef.current(loop && end > 0 ? next % end : Math.min(end, next));
        if (next >= end && !loop) { modeRef.current = "idle"; setMode("idle"); appRef.current.patch(snapshotRef.current()); }
      }
      if (Date.now() - lastPersist.current >= 1000) { lastPersist.current = Date.now(); appRef.current.patch(snapshotRef.current()); }
    }, mode === "recording" ? interval : 40);
    return () => clearInterval(timer);
  }, [mode, speed, loop, interval]);

  const stop = () => { modeRef.current = "idle"; setMode("idle"); persist(); };
  const seek = (value: number) => { modeRef.current = "idle"; setMode("idle"); publish(value); persist(); };
  const startRecording = () => {
    if (!source) return;
    setError("");
    try {
      const next = appendFrame({ ...emptyRecording(), sourceName: source.name }, inputRef.current, 0);
      recordingRef.current = next; setRecording(next); publish(0);
      modeRef.current = "recording"; setMode("recording"); persist();
    } catch (reason) { setError((reason as Error).message); }
  };
  const importRecording = (text: string) => {
    const next = parseRecording(text);
    modeRef.current = "idle"; setMode("idle"); recordingRef.current = next; setRecording(next);
    setError(""); publish(0); persist();
  };
  const exportRecording = () => {
    const text = JSON.stringify(recordingRef.current, null, 2);
    downloadText("time-machine.json", text, "application/json");
    const file = { id: `recording-${Date.now()}`, name: "time-machine.json", mimeType: "application/json", size: new Blob([text]).size, dataUrl: `data:application/json;charset=utf-8,${encodeURIComponent(text)}` };
    app.patch({ ...snapshot(), files: [file] });
  };

  return <StudioShell kind="time-machine" status={`${app.status} · ${mode} · ${recording.frames.length} frames · ${time.toFixed(2)} / ${duration.toFixed(2)} s`} error={app.error || error}>
    <fieldset className="time-machine-source" disabled={mode === "recording"}><SourceSelect sources={app.sources} value={String(app.state.settings.sourceId ?? "")} onChange={(id) => app.setting("sourceId", id)} /></fieldset>
    <div className="tool-toolbar">
      <button disabled={mode === "recording" || !source} onClick={startRecording}>New recording</button>
      <button disabled={mode === "recording" || !recording.frames.length} onClick={() => {
        if (mode === "playing") stop();
        else { if (cursor.current >= duration) publish(0); modeRef.current = "playing"; setMode("playing"); active.current = true; }
      }}>{mode === "playing" ? "Pause" : "Play"}</button>
      <button disabled={mode === "idle"} onClick={stop}>Stop</button>
      <button disabled={mode === "recording"} onClick={() => { stop(); active.current = false; publishLive(props.workspace.id, { text: "", table: { kind: "data-table", columns: [], rows: [] }, controls: {} }); persist(); }}>Release outputs</button>
    </div>
    <div className="loom-fields">
      <label className="tool-field">Sample interval<select value={interval} disabled={mode === "recording"} onChange={(e) => app.setting("interval", Number(e.target.value))}>{[100, 250, 500, 1000].map((ms) => <option key={ms} value={ms}>{ms} ms</option>)}</select></label>
      <label className="tool-field">Replay speed<select value={speed} disabled={mode === "recording"} onChange={(e) => app.setting("speed", Number(e.target.value))}>{[0.25, 0.5, 1, 2, 4].map((value) => <option key={value} value={value}>{value}×</option>)}</select></label>
      <label><input type="checkbox" checked={loop} disabled={mode === "recording"} onChange={(e) => app.setting("loop", e.target.checked)} /> Loop replay</label>
    </div>
    <input className="time-machine-scrubber" aria-label="Recording time" type="range" min={0} max={duration || 0.01} step="0.01" disabled={mode === "recording" || !recording.frames.length} value={Math.min(time, duration)} onChange={(e) => seek(Number(e.target.value))} />
    <div className="tool-toolbar"><input aria-label="Bookmark name" placeholder="Name this moment" maxLength={80} value={bookmarkName} onChange={(e) => setBookmarkName(e.target.value)} /><button disabled={!frame || mode === "recording" || recording.bookmarks.length >= 100} onClick={() => {
      const next = { ...recordingRef.current, bookmarks: [...recordingRef.current.bookmarks, { name: bookmarkName.trim() || `Moment ${time.toFixed(2)}s`, time }] };
      recordingRef.current = next; setRecording(next); setBookmarkName(""); persist();
    }}>Bookmark</button></div>
    <div className="tool-toolbar">{recording.bookmarks.map((bookmark, i) => <span key={i}><button disabled={mode === "recording"} onClick={() => seek(bookmark.time)}>{bookmark.name} · {bookmark.time.toFixed(2)}s</button><button aria-label={`Delete bookmark ${bookmark.name}`} onClick={() => { const next = { ...recordingRef.current, bookmarks: recordingRef.current.bookmarks.filter((_, index) => index !== i) }; recordingRef.current = next; setRecording(next); persist(); }}>×</button></span>)}</div>
    <div className="tool-toolbar"><button onClick={exportRecording} disabled={!recording.frames.length}>Export recording</button><button disabled={!recording.frames.length} onClick={() => downloadText("recording-index.csv", tableCSV(recordingIndex(recording)), "text/csv")}>Export frame index CSV</button></div>
    {frame && <details className="tool-details" open><summary>{recording.sourceName} · frame {frame.time.toFixed(2)}s · {frame.table?.rows.length ?? 0} rows</summary><pre className="time-machine-preview">{frame.text.slice(0, 4000) || "No text in this frame"}</pre><pre className="time-machine-preview">{JSON.stringify(frame.controls, null, 2)}</pre></details>}
    <details className="tool-details"><summary>Import recording</summary><input aria-label="Import recording file" type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) void app.run(async () => { if (file.size > 4_000_000) throw new Error("Recording limit: 4 MB"); importRecording(await file.text()); }); e.target.value = ""; }} /><textarea aria-label="Recording JSON" value={draft} onChange={(e) => setDraft(e.target.value)} /><button onClick={() => void app.run(() => importRecording(draft))}>Import JSON</button></details>
    <small className="tool-hint">New recording replaces the current capture and bookmarks. Records one connected source&apos;s text, full table snapshots, and controls (up to 2,000 frames / 4 million characters). Replay holds the latest historical frame without interpolating. Scrubbing publishes that moment to downstream tools; Release clears outputs. Record/play sessions never auto-start on load. Export publishes a JSON file for connected FileWorkspaces.</small>
  </StudioShell>;
}
