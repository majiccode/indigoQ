"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { clearLive, liveOutput, publishLive } from "@/lib/studioRuntime";
import { workspaceControls } from "@/lib/studio";
import { workspaceTable, workspaceText } from "@/lib/workspaceData";
import { autoUpdateEnabled } from "@/lib/autoUpdate";
import { registerWorkspaceFlush } from "@/lib/workspaceFlush";
import { DEFAULT_MAPPING, mapSignal, numericSignals, parseMappings, type SignalMapping, type SignalMemory } from "@/lib/signalLoom";
import { SourceSelect, StudioShell, useStudio } from "./StudioKit";
import NumberField from "./NumberField";

export default function SignalLoomWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "signal-loom");
  const { onOperation } = props;
  const appRef = useRef(app);
  const operationRef = useRef(onOperation);
  const [draft, setDraft] = useState(app.state.text || "[]");
  const [preview, setPreview] = useState<Record<string, SignalMemory>>({});
  const memory = useRef<Record<string, SignalMemory>>({});
  const signature = useRef("");
  const persisted = useRef(0);
  const source = app.state.settings.sourceId ? app.sources.find((item) => item.id === app.state.settings.sourceId) : app.sources[0];
  const enabled = autoUpdateEnabled(props.workspace);
  const live = source && enabled ? liveOutput(source.id) : undefined;
  const signals = numericSignals(source ? live?.table ?? workspaceTable(source, props.graph) : null, source ? live?.text ?? workspaceText(source) : "", source ? live?.controls ?? workspaceControls(source) : {});
  const inputJSON = JSON.stringify(signals);
  const mappingJSON = app.state.text || "[]";
  const parsed = useMemo(() => {
    try { return { mappings: parseMappings(mappingJSON), error: "" }; }
    catch (error) { return { mappings: [], error: (error as Error).message }; }
  }, [mappingJSON]);
  useEffect(() => { appRef.current = app; operationRef.current = onOperation; }, [app, onOperation]);
  useEffect(() => registerWorkspaceFlush(async () => {
    await onOperation({ kind: "tool", state: { ...appRef.current.state, output: signature.current || appRef.current.state.output } });
  }), [onOperation]);

  const sample = useCallback(() => {
    const inputs: Record<string, number> = JSON.parse(inputJSON);
    const next: Record<string, SignalMemory> = {};
    for (const mapping of parsed.mappings) {
      const input = inputs[mapping.input || Object.keys(inputs)[0]];
      if (input !== undefined) next[mapping.name] = mapSignal(mapping, input, memory.current[mapping.name]);
    }
    memory.current = next;
    const values = Object.fromEntries(Object.entries(next).map(([name, item]) => [name, item.value]));
    const output = JSON.stringify(values);
    if (signature.current !== output) {
      signature.current = output;
      setPreview(next);
      publishLive(props.workspace.id, { controls: values, text: output });
    }
    if (Date.now() - persisted.current >= 1000 && appRef.current.state.output !== output) {
      persisted.current = Date.now();
      appRef.current.patch({ output });
    }
  }, [inputJSON, parsed.mappings, props.workspace.id]);
  const sampleRef = useRef(sample);
  useEffect(() => { sampleRef.current = sample; }, [sample]);

  useEffect(() => {
    memory.current = {}; signature.current = "";
  }, [mappingJSON, source?.id]);
  useEffect(() => {
    if (!enabled || parsed.error) return;
    const timer = setInterval(() => sampleRef.current(), 50);
    return () => clearInterval(timer);
  }, [enabled, parsed.error]);
  useEffect(() => () => {
    clearLive(props.workspace.id);
    if (signature.current && signature.current !== appRef.current.state.output) void operationRef.current({ kind: "tool", state: { ...appRef.current.state, output: signature.current } }).catch(() => {});
  }, [props.workspace.id]);

  const edit = (index: number, change: Partial<SignalMapping>) => {
    const next = parsed.mappings.map((mapping, i) => i === index ? { ...mapping, ...change } : mapping);
    const text = JSON.stringify(next, null, 2);
    try { parseMappings(text); app.setError(""); app.patch({ text }); setDraft(text); }
    catch (error) { app.setError((error as Error).message); }
  };
  const add = () => {
    let name = "frequency", count = 2;
    while (parsed.mappings.some((mapping) => mapping.name === name)) name = `signal${count++}`;
    const text = JSON.stringify([...parsed.mappings, { ...DEFAULT_MAPPING, name, input: Object.keys(signals)[0] ?? "" }], null, 2);
    app.patch({ text }); setDraft(text);
  };
  return <StudioShell kind="signal-loom" status={`${app.status} · ${Object.keys(signals).length} signals · ${enabled ? "Live · 20 Hz" : "Manual"}`} error={app.error || parsed.error} actions={<button disabled={parsed.mappings.length >= 32} onClick={add}>Add mapping</button>}>
    <SourceSelect sources={app.sources} value={String(app.state.settings.sourceId ?? "")} onChange={(id) => app.setting("sourceId", id)} />
    <div className="tool-toolbar"><button disabled={!!parsed.error} onClick={() => { sample(); app.patch({ output: signature.current }); }}>Map now</button><small className="tool-hint">{Object.entries(signals).map(([key, value]) => `${key}: ${value}`).join(" · ") || "Connect a table, numeric text/JSON, or controls."}</small></div>
    {parsed.mappings.map((mapping, index) => <details className="tool-details" open key={index}>
      <summary>{mapping.input || "First signal"} → {mapping.name} · {String(preview[mapping.name]?.value ?? "Waiting")}</summary>
      <div className="loom-fields">
        <label className="tool-field">Input<select aria-label={`Input ${index + 1}`} value={mapping.input} onChange={(e) => edit(index, { input: e.target.value })}><option value="">First numeric signal</option>{[...new Set([...Object.keys(signals), ...(mapping.input ? [mapping.input] : [])])].map((name) => <option key={name}>{name}</option>)}</select></label>
        <label className="tool-field">Output name<input aria-label={`Output name ${index + 1}`} key={mapping.name} defaultValue={mapping.name} onBlur={(e) => edit(index, { name: e.target.value })} /></label>
        <label className="tool-field">Mode<select value={mapping.mode} onChange={(e) => edit(index, { mode: e.target.value as SignalMapping["mode"] })}><option value="number">Number</option><option value="toggle">Threshold toggle</option><option value="color">Color gradient</option></select></label>
        {(["inputMin", "inputMax", ...(mapping.mode === "number" ? ["outputMin", "outputMax"] : []), "smoothing", ...(mapping.mode === "toggle" ? ["threshold", "hysteresis"] : [])] as const).map((key) => <label className="tool-field" key={key}>{key}<NumberField ariaLabel={`${key} ${index + 1}`} value={Number(mapping[key as keyof SignalMapping])} onChange={(value) => edit(index, { [key]: value })} /></label>)}
        {mapping.mode === "color" && <><label className="tool-field">Low color<input type="color" value={mapping.lowColor} onChange={(e) => edit(index, { lowColor: e.target.value })} /></label><label className="tool-field">High color<input type="color" value={mapping.highColor} onChange={(e) => edit(index, { highColor: e.target.value })} /></label></>}
      </div>
      <label><input type="checkbox" checked={mapping.invert} onChange={(e) => edit(index, { invert: e.target.checked })} /> Invert input</label>
      <svg className="loom-curve" viewBox="0 0 300 100" role="img" aria-label={`Response curve for ${mapping.name}`}>
        <path d="M0 100L300 0" stroke="#ffffff22" fill="none" />
        <polyline points={mapping.curve.map(([x, y]) => `${x * 300},${100 - y * 100}`).join(" ")} stroke="#c8a4ff" fill="none" strokeWidth="2" />
        {mapping.curve.map(([x, y], point) => <circle key={point} cx={x * 300} cy={100 - y * 100} r="5" fill="#9cdbbd" />)}
      </svg>
      <small className="tool-hint">Response points (0–1). Add a bend, then edit its coordinates.</small>
      <div className="loom-fields">{mapping.curve.map(([x, y], point) => <div className="tool-toolbar" key={point}>
        <NumberField ariaLabel={`Curve x ${index + 1}.${point + 1}`} value={x} min={0} max={1} disabled={point === 0 || point === mapping.curve.length - 1} onChange={(value) => edit(index, { curve: mapping.curve.map((p, i) => i === point ? [value, p[1]] : p) })} />
        <NumberField ariaLabel={`Curve y ${index + 1}.${point + 1}`} value={y} min={0} max={1} onChange={(value) => edit(index, { curve: mapping.curve.map((p, i) => i === point ? [p[0], value] : p) })} />
        {point > 0 && point < mapping.curve.length - 1 && <button aria-label={`Remove curve point ${point + 1}`} onClick={() => edit(index, { curve: mapping.curve.filter((_, i) => i !== point) })}>×</button>}
      </div>)}</div>
      <div className="tool-toolbar"><button disabled={mapping.curve.length >= 32} onClick={() => {
        const gaps = mapping.curve.slice(1).map((p, i) => p[0] - mapping.curve[i][0]);
        const i = gaps.indexOf(Math.max(...gaps));
        const a = mapping.curve[i], b = mapping.curve[i + 1];
        edit(index, { curve: [...mapping.curve.slice(0, i + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...mapping.curve.slice(i + 1)] });
      }}>Add curve point</button><button onClick={() => { const text = JSON.stringify(parsed.mappings.filter((_, i) => i !== index), null, 2); app.patch({ text }); setDraft(text); }}>Remove mapping</button></div>
    </details>)}
    <details className="tool-details"><summary>Mapping JSON</summary><textarea aria-label="Signal mappings JSON" value={draft} onChange={(e) => setDraft(e.target.value)} /><button onClick={() => void app.run(() => { const text = JSON.stringify(parseMappings(draft), null, 2); app.patch({ text }); setDraft(text); })}>Apply mappings</button></details>
    <small className="tool-hint">Uses the latest table row. Blank/missing values release that output. Inputs are clamped; smoothing is applied at 20 Hz (0 = immediate). Toggle hysteresis prevents chatter around the threshold. Output names must match downstream parameters, e.g. frequency, amplitude, rx, or color. Header Auto-update controls live mapping.</small>
  </StudioShell>;
}
