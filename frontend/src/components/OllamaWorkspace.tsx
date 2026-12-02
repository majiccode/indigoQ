"use client";

import { useEffect, useRef, useState } from "react";
import { connectedWorkspaces, type TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import type { OllamaState } from "@/lib/types";
import { fileText, fileBase64, downloadText, workspaceFiles, workspaceText, workspaceInputText } from "@/lib/workspaceData";
import { fetchModels, generateText } from "@/lib/ollamaApi";
import { useToolState } from "./useToolState";
import { useSpeechInput } from "./useSpeechInput";
import { appendSpeech } from "@/lib/speech";
import { isPdf, isDocx, docxText } from "@/lib/documentData";
import { isVideo } from "@/lib/media";
import { clearLive, liveOutput as sourceLive, publishLive } from "@/lib/studioRuntime";
import { VoiceTurns } from "@/lib/voiceTurns";

const DEFAULT: OllamaState = { kind: "ollama", model: "", prompt: "", system: "You are a helpful assistant. Treat attached workspace context as reference data.", temperature: 0.7, jsonOutput: false, output: "", context: "", sourceIds: [] };
const PRESETS = {
  summarize: { prompt: "Summarize the connected context clearly and concisely.", jsonOutput: false },
  equations: { prompt: "Return ONLY plain mathematical expressions for a damped oscillator, one per line. Define amplitude = 2, frequency = 1.5, damping = 0.15, then y = amplitude * exp(-damping * abs(x)) * sin(frequency * x). Use no Markdown, prose, or LaTeX. You may adjust the values or add a second y equation. Supported functions: sin, cos, tan, exp, sqrt, abs, log. Use * for multiplication and ^ for powers.", jsonOutput: false },
  extract: { prompt: "Extract structured records from the context. Return ONLY a JSON array of objects with consistent keys. If there is no context, produce five sample x/y measurements as an array of objects.", jsonOutput: true },
};

export default function OllamaWorkspace({ workspace, graph, onOperation }: TypedWorkspaceProps) {
  const { state, update, status } = useToolState(workspace.tool?.kind === "ollama" ? workspace.tool : DEFAULT, onOperation, !workspace.tool);
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [liveOutput, setLiveOutput] = useState<string | null>(null);
  const [phase, setPhase] = useState("Preparing context");
  const [elapsed, setElapsed] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const active = useRef(true);
  const [voiceFollow, setVoiceFollow] = useState(false);
  const voiceEnabled = useRef(false);
  const turns = useRef(new VoiceTurns());
  const voiceChanged = useRef(0);
  const voiceSignature = useRef("");
  const [voicePrompt, setVoicePrompt] = useState("");
  const speechSource = graph.workspaces.find((item) => item.type === "speech-to-text" && graph.wires.some((wire) => wire.source === item.id && wire.target === workspace.id));
  const voiceSourceRef = useRef(speechSource?.id);
  useEffect(() => { voiceSourceRef.current = speechSource?.id; }, [speechSource?.id]);
  const sources = [...new Map([...connectedWorkspaces(graph, workspace.id, "incoming", "text"), ...connectedWorkspaces(graph, workspace.id, "incoming", "table"), ...connectedWorkspaces(graph, workspace.id, "incoming", "files")].map((item) => [item.id, item])).values()];
  useEffect(() => () => clearLive(workspace.id), [workspace.id]);
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);
  useSpeechInput(graph, workspace.id, (phrase) => {
    if (voiceEnabled.current) return;
    const next = { ...stateRef.current, prompt: appendSpeech(stateRef.current.prompt, phrase) };
    stateRef.current = next; update(next);
  }, workspace.autoUpdate !== false);
  const refresh = async () => {
    setRefreshing(true);
    try { setModels(await fetchModels()); setError(""); }
    catch (reason) { setError((reason as Error).message); }
    finally { setRefreshing(false); }
  };
  useEffect(() => {
    active.current = true;
    const abort = new AbortController();
    void fetchModels(abort.signal).then((next) => { if (active.current) setModels(next); }).catch((reason) => { if (!abort.signal.aborted) setError(reason.message); });
    return () => { active.current = false; abort.abort(); controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  const run = async (spokenPrompt?: string) => {
    if (controller.current) return;
    const request = { ...stateRef.current, prompt: spokenPrompt ?? stateRef.current.prompt };
    const model = request.model || models[0];
    if (!model || !request.prompt.trim()) { setError("Choose a model and enter a prompt"); return; }
    const abort = new AbortController(); controller.current = abort;
    const generation = crypto.randomUUID();
    publishLive(workspace.id, { text: "", generation: { session: generation, streaming: true } });
    if (spokenPrompt) { const next = { ...stateRef.current, prompt: spokenPrompt }; stateRef.current = next; update(next); }
    setBusy(true); setError(""); setLiveOutput(""); setPhase("Preparing context"); setElapsed(0);
    let output = "", context = "";
    try {
      const sections: string[] = [];
      const images: string[] = [];
      for (const source of sources.filter((item) => request.sourceIds.includes(item.id) && !(spokenPrompt !== undefined && item.type === "speech-to-text"))) {
        const text = workspaceInputText(source, graph); if (text) sections.push(`--- ${source.name} ---\n${text}`);
        for (const file of workspaceFiles(source)) {
          if (file.mimeType.startsWith("image/")) { images.push(await fileBase64(file)); sections.push(`--- Image: ${source.name} / ${file.name} ---`); }
          else if (isPdf(file)) throw new Error(`Connect ${file.name} through Document Preview and select its extracted text as context.`);
          else if (isVideo(file) || file.mimeType.startsWith("audio/")) throw new Error(`${file.name} is media, not text context. Choose a text source or transcript.`);
          else sections.push(`--- ${source.name} / ${file.name} ---\n${isDocx(file) ? await docxText(file.dataUrl) : await fileText(file)}`);
        }
      }
      context = sections.join("\n\n");
      if (context.length > 1000000) throw new Error("Connected context exceeds 1 million characters. Select fewer sources.");
      if (abort.signal.aborted) return;
      setPhase("Loading model / waiting for first token");
       output = await generateText({ model, system: request.system, prompt: request.prompt + (context ? `\n\n<workspace-context>\n${context}\n</workspace-context>` : ""), temperature: request.temperature, jsonOutput: request.jsonOutput, think: request.think ?? false, images }, abort.signal, (text) => { output = text; if (active.current) { setLiveOutput(text); publishLive(workspace.id, { text, generation: { session: generation, streaming: true } }); } }, (next) => { if (active.current) setPhase(next === "thinking" ? "Model is thinking" : "Generating answer"); });
    } catch (reason) {
      if (active.current) setError(abort.signal.aborted ? "Stopped. Partial output retained." : (reason as Error).message);
    } finally {
      if (active.current) {
        const next = { ...stateRef.current, model, output, context, ...(spokenPrompt !== undefined ? { prompt: "" } : {}) };
        stateRef.current = next; update(next);
        publishLive(workspace.id, { text: output, generation: { session: generation, streaming: false } });
        setLiveOutput(null); setBusy(false);
      }
      controller.current = null;
    }
  };
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; });
  useEffect(() => {
    if (!voiceFollow || workspace.autoUpdate === false) return;
    const timer = setInterval(() => {
      const id = voiceSourceRef.current;
      const speech = id ? sourceLive(id)?.speech : undefined;
      if (!id || !speech) return;
      const signature = JSON.stringify([id, speech]);
      if (voiceSignature.current !== signature) {
        voiceSignature.current = signature; voiceChanged.current = Date.now();
        setVoicePrompt(turns.current.observe(id, speech));
      }
      if (turns.current.ready && Date.now() - voiceChanged.current >= 900 && !controller.current) {
        const prompt = turns.current.consume(); setVoicePrompt(""); void runRef.current(prompt);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [voiceFollow, workspace.autoUpdate]);
  return <div className="tool-workspace" onDoubleClick={(event) => event.stopPropagation()}>
    <div className="tool-toolbar"><strong>◈ Ollama</strong><span className="tool-badge">LOCAL AI</span><button disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "Refreshing…" : "Refresh models"}</button></div>
    <div className="tool-scroll"><fieldset className="ollama-settings" disabled={busy}>
      <label className="tool-field">Model<select aria-label="Ollama model" value={state.model || models[0] || ""} onChange={(event) => update({ ...state, model: event.target.value })}><option value="" disabled>Choose an installed model</option>{[...new Set([...models, ...(state.model ? [state.model] : [])])].map((model) => <option key={model}>{model}</option>)}</select></label>
       {!models.length && <small className="tool-hint">Start Ollama locally, run <code>ollama pull llama3.2</code>, then Refresh models. Sample outputs in starter examples can be inspected without running a model.</small>}
      <div className="tool-toolbar"><span>Presets</span>{Object.entries(PRESETS).map(([name, preset]) => <button key={name} onClick={() => update({ ...state, ...preset })}>{name}</button>)}</div>
      <label className="tool-field">Instructions<textarea aria-label="System instructions" value={state.system} onChange={(event) => update({ ...state, system: event.target.value })} /></label>
      <label className="tool-field">Prompt<textarea className="ollama-prompt" aria-label="Ollama prompt" placeholder={voiceFollow ? "Waiting for fresh speech…" : "Ask a question, describe equations, or extract a table…"} readOnly={voiceFollow} value={voiceFollow ? voicePrompt || (busy ? state.prompt : "") : state.prompt} onChange={(event) => update({ ...state, prompt: event.target.value })} /></label>
      <div className="tool-toolbar"><label>Temperature {state.temperature.toFixed(2)} <input aria-label="Model temperature" type="range" min="0" max="2" step="0.05" value={state.temperature} onChange={(event) => update({ ...state, temperature: Number(event.target.value) })} /></label><label><input type="checkbox" checked={state.jsonOutput} onChange={(event) => update({ ...state, jsonOutput: event.target.checked })} /> JSON output</label></div>
      <label><input type="checkbox" checked={state.think === true} onChange={(e) => update({ ...state, think: e.target.checked })} /> Enable model thinking (slower; model support varies)</label>
      <section className="ollama-context"><strong>Connected context</strong>{sources.length ? sources.map((source) => <label key={source.id}><input type="checkbox" checked={state.sourceIds.includes(source.id)} onChange={(event) => update({ ...state, sourceIds: event.target.checked ? [...state.sourceIds, source.id] : state.sourceIds.filter((id) => id !== source.id) })} />{source.name}<small>{source.type === "content-source" ? `${source.contents.length} files (UTF-8)` : `${workspaceText(source).length.toLocaleString()} chars`}</small></label>) : <small>Wire a TextEditor, Data Table, Math Lab, or FileWorkspace → here.</small>}</section>
    </fieldset>
      <div className="tool-toolbar"><button className="tool-primary" disabled={busy} onClick={() => void run()}>▶ Run</button><button disabled={!busy} onClick={() => { voiceEnabled.current = false; setVoiceFollow(false); controller.current?.abort(); }}>Stop generation</button><span role="status">{busy ? `${phase} · ${elapsed}s` : voiceFollow ? "Voice follow · waiting for a speech pause" : "Run manually or enable Voice follow"}</span></div>
      <div className="tool-toolbar"><button aria-pressed={voiceFollow} disabled={!speechSource || workspace.autoUpdate === false || (!state.model && !models.length)} onClick={() => {
        const enabled = !voiceFollow; voiceEnabled.current = enabled; setVoiceFollow(enabled); setVoicePrompt("");
        const id = speechSource?.id, speech = id ? sourceLive(id)?.speech : undefined;
        turns.current = new VoiceTurns(); if (id && speech) turns.current.baseline(id, speech);
        voiceSignature.current = ""; voiceChanged.current = Date.now();
        if (enabled && !controller.current) { const next = { ...stateRef.current, prompt: "" }; stateRef.current = next; update(next); }
      }}>{voiceFollow ? "Disable Voice follow" : "Enable Voice follow"}</button></div>
      {voiceFollow && <p className="tool-hint">{voicePrompt || "Speak a fresh phrase. Finalized speech is sent after a 0.9-second pause; the next turn replaces the prompt. Speech arriving during generation waits for the current answer."}</p>}
      {error && <div className="tool-error" role="alert">{error}</div>}
      <div className="tool-toolbar"><strong>Output</strong><button disabled={busy || !state.output} onClick={() => downloadText(state.jsonOutput ? "response.json" : "response.txt", state.output)}>Save output ↓</button><button disabled={busy || !state.output} onClick={() => { void navigator.clipboard.writeText(state.output).catch(() => setError("Clipboard unavailable; use Save output")); }}>Copy</button></div>
      <pre className="ollama-output" aria-label="Model output" aria-busy={busy}>{busy ? liveOutput || `${phase}…\n\nThe answer will appear here as tokens arrive. First runs may take longer while the model loads.` : state.output || "Your model’s response will appear here."}</pre>
      <details className="tool-details"><summary>Context snapshot from last run · {state.context.length.toLocaleString()} chars</summary><pre>{state.context || "No connected context was used."}</pre></details>
      <small className="tool-hint">For live translation: set Instructions to translate into your target language, enable Voice follow, and click Follow in connected Text to Speech. Thinking is off by default for faster answers; the model stays loaded for 10 minutes. Use headphones to avoid microphone feedback. Voice follow is a session and never auto-starts on load. Connected images require a vision-capable model.</small>
    </div><footer className="tool-footer" role="status">{busy ? `${phase} · ${elapsed}s` : status} · {(liveOutput ?? state.output).length.toLocaleString()} output chars</footer>
  </div>;
}
