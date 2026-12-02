"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { clearLive, liveOutput, publishLive } from "@/lib/studioRuntime";
import { workspaceControls } from "@/lib/studio";
import { workspaceTable, workspaceText, downloadText, tableCSV } from "@/lib/workspaceData";
import { registerWorkspaceFlush } from "@/lib/workspaceFlush";
import { enterStore, parseStateMachine, startStore, stepStore, storeHistory, storeInputs, storeOutput, type StoreMachine, type StoreSnapshot } from "@/lib/stateStore";
import { SourceSelect, StudioShell, useStudio } from "./StudioKit";

function restore(machine: StoreMachine, text: unknown): StoreSnapshot {
  try {
    const data = JSON.parse(String(text));
    if (machine.states.some((state) => state.name === data.current) && [data.entered, data.time, data.count].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0) && data.entered <= data.time) return { ...startStore(machine), current: data.current, entered: data.entered, time: data.time, count: data.count };
  } catch {}
  return startStore(machine);
}

export default function StateStoreWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "state-store");
  const { onOperation } = props;
  const parsed = useMemo(() => {
    try { return { machine: parseStateMachine(app.state.text), error: "" }; }
    catch (error) { return { machine: null, error: (error as Error).message }; }
  }, [app.state.text]);
  const [snapshot, setSnapshot] = useState(() => {
    const initial = parsed.machine ? restore(parsed.machine, app.state.settings.snapshot) : null;
    return initial && app.state.table ? { ...initial, history: app.state.table.rows.slice(-200) } : initial;
  });
  const [running, setRunning] = useState(false);
  const [draft, setDraft] = useState(app.state.text);
  const [runtimeError, setRuntimeError] = useState("");
  const current = useRef(snapshot);
  const appRef = useRef(app);
  const operationRef = useRef(onOperation);
  const persisted = useRef(0);
  const signature = useRef("");
  const source = app.state.settings.sourceId ? app.sources.find((s) => s.id === app.state.settings.sourceId) : app.sources[0];
  const live = source && props.workspace.autoUpdate !== false ? liveOutput(source.id) : undefined;
  const table = source ? live?.table ?? workspaceTable(source, props.graph) : null;
  const inputs = storeInputs(table, source ? live?.text ?? workspaceText(source) : "", source ? live?.controls ?? workspaceControls(source) : {});
  const sourceClock = app.state.settings.clock === "source";
  const clockValue = live?.clock ?? (source?.tool?.kind === "time-machine" ? Number(source.tool.settings.time ?? 0) : inputs[String(app.state.settings.timeColumn || "time")]);
  const context = useRef({ machine: parsed.machine, inputs, sourceClock, clockValue });
  useEffect(() => { appRef.current = app; operationRef.current = onOperation; context.current = { machine: parsed.machine, inputs, sourceClock, clockValue }; });
  const savedState = () => {
    const state = appRef.current.state, machine = context.current.machine, value = current.current;
    if (!machine || !value) return state;
    return { ...state, output: JSON.stringify(storeOutput(machine, value)), table: storeHistory(value), settings: { ...state.settings, snapshot: JSON.stringify({ ...value, pending: {}, history: [] }) } };
  };
  const savedRef = useRef(savedState);
  useEffect(() => { savedRef.current = savedState; });
  useEffect(() => registerWorkspaceFlush(async () => { await onOperation({ kind: "tool", state: savedRef.current() }); }), [onOperation]);
  useEffect(() => () => {
    clearLive(props.workspace.id);
    if (signature.current) void operationRef.current({ kind: "tool", state: savedRef.current() }).catch(() => {});
  }, [props.workspace.id]);

  const publish = (next: StoreSnapshot, persist = false) => {
    const machine = context.current.machine;
    if (!machine) return;
    current.current = next; setSnapshot(next);
    const controls = storeOutput(machine, next), output = JSON.stringify(controls);
    if (signature.current !== output) {
      signature.current = output;
      publishLive(props.workspace.id, { controls, text: output, table: storeHistory(next) });
    }
    if (persist || Date.now() - persisted.current >= 1000) { persisted.current = Date.now(); appRef.current.patch(savedRef.current()); }
  };
  const publishRef = useRef(publish);
  useEffect(() => { publishRef.current = publish; });
  useEffect(() => {
    if (!running || props.workspace.autoUpdate === false) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const { machine, inputs, sourceClock, clockValue } = context.current;
      if (!machine || !current.current) return;
      const now = performance.now(), delta = (now - last) / 1000; last = now;
      if (sourceClock && (typeof clockValue !== "number" || !Number.isFinite(clockValue) || clockValue < 0)) { setRuntimeError("Source clock needs a non-negative numeric time column or Time Machine source."); return; }
      setRuntimeError("");
      const time = sourceClock ? clockValue as number : current.current.time + delta;
      const next = stepStore(machine, current.current, inputs, time);
      publishRef.current(next, next.count !== current.current.count);
    }, 100);
    return () => clearInterval(timer);
  }, [running, props.workspace.autoUpdate]);

  const machine = parsed.machine;
  const reset = () => {
    setRunning(false); setRuntimeError("");
    if (machine) publish(startStore(machine, sourceClock && typeof clockValue === "number" && clockValue >= 0 ? clockValue : 0), true);
  };
  const apply = () => void app.run(() => {
    const next = parseStateMachine(draft), value = startStore(next);
    setRunning(false); current.current = value; setSnapshot(value); context.current = { ...context.current, machine: next };
    const controls = storeOutput(next, value), output = JSON.stringify(controls);
    signature.current = output;
    publishLive(props.workspace.id, { controls, text: output, table: storeHistory(value) });
    app.patch({ text: JSON.stringify(next, null, 2), output, table: storeHistory(value), settings: { ...app.state.settings, snapshot: JSON.stringify(value) } });
    setDraft(JSON.stringify(next, null, 2));
  });
  return <StudioShell kind="state-store" status={`${app.status} · ${running ? props.workspace.autoUpdate === false ? "Inputs frozen" : "Running" : "Paused"} · ${snapshot?.current ?? "No state"} · ${snapshot?.count ?? 0} transitions`} error={app.error || parsed.error || runtimeError}>
    <fieldset className="state-store-config" disabled={running}>
      <SourceSelect sources={app.sources} value={String(app.state.settings.sourceId ?? "")} onChange={(id) => app.setting("sourceId", id)} />
      <div className="loom-fields"><label className="tool-field">Clock<select aria-label="State clock" value={sourceClock ? "source" : "session"} onChange={(e) => app.setting("clock", e.target.value)}><option value="session">Session elapsed time</option><option value="source">Source / replay time</option></select></label>{sourceClock && <label className="tool-field">Time column<input value={String(app.state.settings.timeColumn || "time")} onChange={(e) => app.setting("timeColumn", e.target.value)} /></label>}</div>
    </fieldset>
    <div className="tool-toolbar"><button disabled={!machine || props.workspace.autoUpdate === false} onClick={() => {
      if (running) { setRunning(false); app.patch(savedState()); }
      else if (machine) { if (!current.current) current.current = startStore(machine); publish(current.current, true); setRunning(true); }
    }}>{running ? "Pause" : "Start"}</button><button disabled={!machine} onClick={reset}>Reset state</button><button disabled={!machine || !snapshot || running} onClick={() => {
      if (!machine || !current.current) return;
      if (sourceClock && (typeof clockValue !== "number" || !Number.isFinite(clockValue) || clockValue < 0)) { setRuntimeError("Source clock is missing or invalid"); return; }
      publish(stepStore(machine, current.current, inputs, sourceClock ? clockValue as number : current.current.time), true);
    }}>Evaluate once</button></div>
    <p className="tool-hint">{Object.entries(inputs).map(([name, value]) => `${name}: ${value}`).join(" · ") || "Connect controls, a table, JSON, or Time Machine. You can also build a timer-only machine."}</p>
    <div className="state-store-nodes" aria-label="State diagram">{machine?.states.map((node) => <button key={node.name} className={snapshot?.current === node.name ? "is-current" : ""} style={{ borderColor: node.color }} aria-pressed={snapshot?.current === node.name} onClick={() => {
      if (current.current) publish(enterStore(current.current, node.name, "Manual"), true);
    }}><span style={{ color: node.color }}>●</span> {node.name}<small>{Object.entries(node.outputs).map(([name, value]) => `${name}=${value}`).join(" · ")}</small></button>)}</div>
    <div className="state-store-rules">{machine?.transitions.map((rule, index) => <div key={index} className={snapshot?.current === rule.from ? "is-current" : ""}><strong>{index + 1}. {rule.from} → {rule.to}</strong><span>{rule.conditions.map((c) => `${c.input} ${c.op} ${JSON.stringify(c.value)}`).join(" AND ") || "Always"} · after {rule.after}s in state · held {rule.hold}s</span></div>)}</div>
    <p role="status">Current: <strong>{snapshot?.current ?? "—"}</strong> · elapsed {snapshot ? (snapshot.time - snapshot.entered).toFixed(1) : "0"}s</p>
    <details className="tool-details"><summary>Edit state machine</summary><p className="tool-hint">Edit named states and their output controls, then transitions in priority order. Applying resets the machine and pauses evaluation.</p><textarea aria-label="State machine JSON" value={draft} onChange={(e) => setDraft(e.target.value)} /><button onClick={apply}>Apply machine</button><button onClick={() => downloadText("state-machine.json", app.state.text, "application/json")}>Download definition</button></details>
    <details className="tool-details"><summary>Transition history · {snapshot?.history.length ?? 0}</summary><button onClick={() => snapshot && downloadText("state-history.csv", tableCSV(storeHistory(snapshot)), "text/csv")}>Export history CSV</button><div className="data-table-container"><table className="data-table"><thead><tr>{["Time", "From", "To", "Reason"].map((name) => <th key={name}>{name}</th>)}</tr></thead><tbody>{snapshot?.history.slice().reverse().map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div></details>
    <small className="tool-hint">First matching rule wins; at most one transition per evaluation. Conditions must all match; missing inputs never match. Hold requires continuous matching. Click a state to enter it manually. Outputs include state, stateIndex, color, elapsed, transitionCount, plus that state’s controls; leaving a state releases its other controls. Source time resets the machine on rewind. Start is explicit after loading; Pause preserves the current state.</small>
  </StudioShell>;
}
