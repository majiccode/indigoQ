"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import type { Workspace } from "@/lib/types";
import { connectedControls, clearLive, publishLive } from "@/lib/studioRuntime";
import { workspaceText } from "@/lib/workspaceData";
import {
  MOCK_METHODS,
  applyControlOverrides,
  buildServerConfig,
  curlSnippet,
  eventTable,
  fetchSnippet,
  parseMockerConfig,
  requestText,
  samplePath,
  type MockEvent,
  type MockRoute,
  type MockerConfig,
  type ResolvedDynamic,
} from "@/lib/mocker";
import {
  clearMockEvents,
  configureMock,
  fetchMockEvents,
  replayMockEvents,
  takeMockOffline,
  type MockReplayResponse,
} from "@/lib/studioApi";
import { StudioShell, useStudio } from "./StudioKit";
import NumberField from "./NumberField";

const MAX_EVENTS = 300;
const subscribeNoop = () => () => {};

function usableResponseSource(source: Workspace | undefined): boolean {
  if (!source) return false;
  if (source.type === "text-editor") return true;
  const kind = source.tool?.kind;
  return kind !== "controls" && kind !== "timeline" && kind !== "signal-loom" && kind !== "ambient-mood";
}

function resolveDynamic(config: MockerConfig, source: Workspace | undefined): ResolvedDynamic {
  let mode: ResolvedDynamic["mode"];
  if (config.responseMode === "auto") {
    mode = source?.tool?.kind === "ollama" ? "ollama" : source?.tool?.kind === "python-sandbox" ? "python" : "template";
  } else {
    mode = config.responseMode;
  }
  let text = "";
  if (mode === "ollama") {
    if (source?.tool?.kind === "ollama") text = source.tool.prompt;
    else if (source) text = workspaceText(source);
  } else if (mode === "python") {
    if (source?.tool?.kind === "python-sandbox") text = source.tool.text;
    else if (source?.type === "text-editor") text = source.editor?.text ?? "";
    else if (source) text = workspaceText(source);
  } else if (mode === "template") {
    if (source?.type === "text-editor") text = source.editor?.text ?? "";
    else if (source) text = workspaceText(source);
  }
  const tool = source?.tool;
  return {
    mode,
    text,
    model: tool?.kind === "ollama" ? tool.model : "",
    system: tool?.kind === "ollama" ? tool.system : "",
    temperature: tool?.kind === "ollama" ? tool.temperature : 0.7,
    pythonTimeout: 8,
  };
}

function statusLabel(event: MockEvent): string {
  return event.dropped ? "drop" : String(event.status);
}

function methodTone(method: string): string {
  return `mocker-method mocker-method-${method.toLowerCase()}`;
}

export default function ContractMockerWorkspace(props: TypedWorkspaceProps) {
  const workspaceId = props.workspace.id;
  const app = useStudio(props, "contract-mocker");
  const online = app.state.settings.online === true;
  const controls = connectedControls(props.graph, workspaceId);
  const controlKey = useMemo(() => JSON.stringify(controls), [controls]);

  const parsed = useMemo(() => {
    try {
      return { config: parseMockerConfig(app.state.text), error: "" };
    } catch (reason) {
      return { config: null, error: (reason as Error).message };
    }
  }, [app.state.text]);
  const config = parsed.config;

  const responseSources = useMemo(() => app.sources.filter(usableResponseSource), [app.sources]);
  const selectedSource = useMemo(() => {
    if (!config) return responseSources[0];
    return config.sourceId ? app.sources.find((source) => source.id === config.sourceId) ?? responseSources[0] : responseSources[0];
  }, [app.sources, config, responseSources]);
  const dynamic = useMemo(() => (config ? resolveDynamic(config, selectedSource) : null), [config, selectedSource]);
  const chaos = useMemo(() => {
    if (!config) return null;
    try {
      return applyControlOverrides(config, JSON.parse(controlKey) as Record<string, string | number | boolean>);
    } catch {
      return applyControlOverrides(config, {});
    }
  }, [config, controlKey]);
  const fallbackModel = String(app.state.settings.ollamaModel ?? "");
  const payloadKey = useMemo(() => {
    if (!chaos || !dynamic) return "";
    return JSON.stringify(buildServerConfig(chaos.config, {
      ...dynamic,
      model: dynamic.model || fallbackModel,
    }));
  }, [chaos, dynamic, fallbackModel]);

  const [events, setEvents] = useState<MockEvent[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const origin = useSyncExternalStore(subscribeNoop, () => window.location.origin, () => "");
  const [snippetRouteId, setSnippetRouteId] = useState("");
  const [replayTarget, setReplayTarget] = useState("http://127.0.0.1:3000");
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [replayResult, setReplayResult] = useState<MockReplayResponse | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState("");

  const seqRef = useRef(0);
  const wasOnline = useRef(false);
  const lastConfig = useRef("");
  const patchRef = useRef(app.patch);
  const outputRef = useRef("");
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPersist = useRef<{ table: ReturnType<typeof eventTable> } | null>(null);

  useEffect(() => { patchRef.current = app.patch; }, [app.patch]);

  const table = useMemo(() => eventTable(events), [events]);
  const effectiveSelectedId = selectedId ?? events[events.length - 1]?.id ?? null;
  const selected = effectiveSelectedId === null ? null : events.find((event) => event.id === effectiveSelectedId) ?? null;
  const selectedOutput = selected ? requestText(selected) : "";
  useEffect(() => { outputRef.current = selectedOutput; }, [selectedOutput]);

  useEffect(() => {
    if (online && !wasOnline.current) {
      seqRef.current = 0;
      setEvents([]);
      setSelectedId(null);
      lastConfig.current = "";
    }
    wasOnline.current = online;
  }, [online]);

  useEffect(() => {
    if (!online || !payloadKey) return;
    if (payloadKey === lastConfig.current) return;
    const timer = setTimeout(() => {
      try {
        const payload = JSON.parse(payloadKey);
        void configureMock(workspaceId, payload)
          .then(() => { lastConfig.current = payloadKey; setError(""); })
          .catch((reason: unknown) => setError((reason as Error).message));
      } catch (reason) {
        setError((reason as Error).message);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [online, payloadKey, workspaceId]);

  useEffect(() => {
    if (online) return;
    lastConfig.current = "";
    void takeMockOffline(workspaceId).catch(() => {});
  }, [online, workspaceId]);

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      try {
        const result = await fetchMockEvents(workspaceId, seqRef.current);
        if (cancelled) return;
        if (result.events.length) {
          seqRef.current = result.seq;
          setEvents((current) => {
            const known = new Set(current.map((event) => event.id));
            const next = [...current, ...result.events.filter((event) => !known.has(event.id))];
            return next.slice(-MAX_EVENTS);
          });
        }
      } catch (reason) {
        if (!cancelled) setError((reason as Error).message);
      }
      if (!cancelled) timer = setTimeout(() => void tick(), 700);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [online, workspaceId]);

  const schedulePersist = useCallback((nextTable: ReturnType<typeof eventTable>) => {
    pendingPersist.current = { table: nextTable };
    if (persistTimer.current) return;
    persistTimer.current = setTimeout(() => {
      persistTimer.current = null;
      const pending = pendingPersist.current;
      pendingPersist.current = null;
      if (pending) patchRef.current({ table: pending.table, output: outputRef.current });
    }, 1200);
  }, []);

  useEffect(() => {
    if (!online && !events.length) return;
    publishLive(workspaceId, { table, text: selectedOutput });
    schedulePersist(table);
  }, [events.length, online, schedulePersist, selectedOutput, table, workspaceId]);

  useEffect(() => () => {
    clearLive(workspaceId);
    if (persistTimer.current) {
      clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    const pending = pendingPersist.current;
    pendingPersist.current = null;
    if (pending) {
      try { patchRef.current({ table: pending.table, output: outputRef.current }); } catch {}
    }
    lastConfig.current = "";
    void takeMockOffline(workspaceId).catch(() => {});
  }, [workspaceId]);

  const saveConfig = (next: MockerConfig) => app.patch({ text: JSON.stringify(next, null, 2) });

  const updateRoute = (id: string, change: Partial<MockRoute>) => {
    if (!config) return;
    saveConfig({ ...config, routes: config.routes.map((route) => route.id === id ? { ...route, ...change } : route) });
  };

  const addRoute = () => {
    if (!config) return;
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `route-${Date.now()}`;
    saveConfig({ ...config, routes: [...config.routes, { id, method: "GET", path: "/new-route", status: 200, body: '{"ok":true}', contentType: "application/json", headers: {}, delayMs: 0 }] });
  };

  const removeRoute = (id: string) => {
    if (!config) return;
    saveConfig({ ...config, routes: config.routes.filter((route) => route.id !== id) });
  };

  const toggleOnline = () => {
    if (!config) {
      setError(parsed.error);
      return;
    }
    app.setting("online", !online);
  };

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(label);
      setTimeout(() => setCopied(""), 1600);
    }).catch((reason: unknown) => setError((reason as Error).message));
  };

  const clearRequests = async () => {
    try {
      await clearMockEvents(workspaceId);
      seqRef.current = 0;
      setEvents([]);
      setSelectedId(null);
      setReplayResult(null);
      publishLive(workspaceId, { table: { kind: "data-table", columns: [], rows: [] }, text: "" });
      app.patch({ table: null, output: "" });
    } catch (reason) {
      setError((reason as Error).message);
    }
  };

  const replay = async (onlySelected: boolean) => {
    if (!events.length) return;
    setReplaying(true);
    setReplayResult(null);
    setError("");
    try {
      const result = await replayMockEvents(workspaceId, {
        target: replayTarget,
        speed: replaySpeed,
        eventIds: onlySelected && selected ? [selected.id] : [],
      });
      setReplayResult(result);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setReplaying(false);
    }
  };

  const applyJson = () => {
    if (jsonDraft === null) return;
    try {
      const next = parseMockerConfig(jsonDraft);
      saveConfig(next);
      setJsonDraft(null);
      setError("");
    } catch (reason) {
      setError((reason as Error).message);
    }
  };

  const baseUrl = `${origin || ""}/mock/${encodeURIComponent(workspaceId)}`;
  const snippetRoute = config?.routes.find((route) => route.id === snippetRouteId) ?? config?.routes[0];
  const snippetUrl = `${baseUrl}${samplePath(snippetRoute?.path ?? "/")}`;
  const snippetMethod = snippetRoute?.method ?? "GET";
  const status = `${online ? "Online" : "Offline"} · ${events.length} request${events.length === 1 ? "" : "s"} · ${baseUrl}`;

  return <StudioShell
    kind="contract-mocker"
    status={`${app.status} · ${status}`}
    error={app.error || error}
    actions={<>
      <button className={online ? "tool-primary" : ""} onClick={toggleOnline}>{online ? "Go offline" : "Go online"}</button>
      <button disabled={!events.length} onClick={() => void clearRequests()}>Clear stream</button>
    </>}
  >
    <div className="mocker-endpoint">
      <code>{baseUrl}/</code>
      <button onClick={() => copy(`${baseUrl}/`, "endpoint")}>{copied === "endpoint" ? "Copied" : "Copy base URL"}</button>
      <span className={online ? "mocker-dot mocker-dot-on" : "mocker-dot"} aria-hidden="true" />
      <small>{online ? "Serving local routes" : "Toggle Online to start"}</small>
    </div>

    {!config && <div className="mocker-config-error">
      <div role="alert" className="tool-error">Mock configuration is invalid: {parsed.error}</div>
      <textarea aria-label="Raw mock configuration JSON" value={jsonDraft ?? app.state.text} onChange={(event) => setJsonDraft(event.target.value)} />
      <button onClick={applyJson}>Apply JSON</button>
    </div>}

    {config && chaos && <>
      <details className="tool-details mocker-section" open>
        <summary>Routes &amp; status builder <small>{config.routes.length} route{config.routes.length === 1 ? "" : "s"}</small></summary>
        <div className="mocker-routes">
          {config.routes.map((route) => <div className="mocker-route" key={route.id}>
            <div className="mocker-route-line">
              <select aria-label="Route method" value={route.method} onChange={(event) => updateRoute(route.id, { method: event.target.value as MockRoute["method"] })}>
                {MOCK_METHODS.map((method) => <option key={method}>{method}</option>)}
              </select>
              <input aria-label="Route path" value={route.path} onChange={(event) => updateRoute(route.id, { path: event.target.value })} />
              <label className="mocker-inline">Status <NumberField ariaLabel="Route status" min={100} max={599} value={route.status} onChange={(value) => updateRoute(route.id, { status: value })} /></label>
              <label className="mocker-inline">Delay <NumberField ariaLabel="Route delay" min={0} max={5000} value={route.delayMs} onChange={(value) => updateRoute(route.id, { delayMs: value })} /> ms</label>
              <button aria-label={`Delete route ${route.path}`} onClick={() => removeRoute(route.id)}>×</button>
            </div>
            <div className="mocker-route-line">
              <input aria-label="Route content type" value={route.contentType} onChange={(event) => updateRoute(route.id, { contentType: event.target.value })} />
              <button onClick={() => setSnippetRouteId(route.id)}>Use in snippet</button>
            </div>
            <textarea aria-label={`Response body for ${route.path}`} value={route.body} onChange={(event) => updateRoute(route.id, { body: event.target.value })} />
          </div>)}
        </div>
        <button disabled={config.routes.length >= 50} onClick={addRoute}>+ Add route</button>
        <small className="tool-hint">Paths support exact segments, <code>:params</code>, and trailing <code>*wildcards</code>. First matching route wins. Special bodies support <code>{"{{method}}"}</code>, <code>{"{{path}}"}</code>, <code>{"{{body.field}}"}</code>, <code>{"{{query.name}}"}</code>, <code>{"{{header.name}}"}</code>, <code>{"{{uuid}}"}</code>, and <code>{"{{timestamp}}"}</code>.</small>
      </details>

      <details className="tool-details mocker-section" open>
        <summary>Chaos controls {chaos.overrides.length > 0 && <small>wired: {chaos.overrides.join(" · ")}</small>}</summary>
        <div className="mocker-sliders">
          <label>Latency <strong>{chaos.config.latencyMs} ms</strong>
            <input type="range" min={0} max={5000} step={25} value={chaos.config.latencyMs} onChange={(event) => saveConfig({ ...config, latencyMs: Number(event.target.value) })} />
          </label>
          <label>Jitter <strong>{chaos.config.jitterMs} ms</strong>
            <input type="range" min={0} max={5000} step={25} value={chaos.config.jitterMs} onChange={(event) => saveConfig({ ...config, jitterMs: Number(event.target.value) })} />
          </label>
          <label>Failure rate <strong>{chaos.config.failureRate}%</strong>
            <input type="range" min={0} max={100} step={1} value={chaos.config.failureRate} onChange={(event) => saveConfig({ ...config, failureRate: Number(event.target.value) })} />
          </label>
          <label>Dropped connections <strong>{chaos.config.dropRate}%</strong>
            <input type="range" min={0} max={100} step={1} value={chaos.config.dropRate} onChange={(event) => saveConfig({ ...config, dropRate: Number(event.target.value) })} />
          </label>
          <label className="mocker-inline">Failure status
            <select value={chaos.config.failureStatus} onChange={(event) => saveConfig({ ...config, failureStatus: Number(event.target.value) === 429 ? 429 : 500 })}>
              <option value={500}>500</option>
              <option value={429}>429</option>
            </select>
          </label>
        </div>
        <small className="tool-hint">Wire Shared Controls to override latency, failure, drop, jitter, or failure status. Use control names such as <code>latency</code>, <code>failureRate</code>, <code>dropRate</code>, <code>jitter</code>, or <code>failureStatus</code>.</small>
      </details>

      <details className="tool-details mocker-section" open>
        <summary>Dynamic response source <small>{dynamic?.mode} {selectedSource ? `· ${selectedSource.name}` : "· built-in bodies"}</small></summary>
        <div className="tool-toolbar">
          <label className="mocker-inline">Mode
            <select value={config.responseMode} onChange={(event) => saveConfig({ ...config, responseMode: event.target.value as MockerConfig["responseMode"] })}>
              <option value="auto">Auto from wired source</option>
              <option value="static">Static route bodies</option>
              <option value="template">Template placeholders</option>
              <option value="ollama">Ollama generation</option>
              <option value="python">Python sandbox</option>
            </select>
          </label>
          <label className="mocker-inline">Source
            <select value={config.sourceId} onChange={(event) => saveConfig({ ...config, sourceId: event.target.value })}>
              <option value="">First compatible connected source</option>
              {responseSources.map((source) => <option key={source.id} value={source.id}>{source.name} · {source.type ?? "untyped"}</option>)}
            </select>
          </label>
        </div>
        {dynamic?.mode === "ollama" && !dynamic.model && <label className="tool-field">Ollama model<input aria-label="Ollama model" placeholder="llama3.2" value={fallbackModel} onChange={(event) => app.setting("ollamaModel", event.target.value)} /></label>}
        <small className="tool-hint">{dynamic?.mode === "ollama"
          ? "Each request is sent to the local Ollama server with the wired prompt plus the incoming request JSON. The generated text becomes the response body."
          : dynamic?.mode === "python"
            ? "The wired code runs in the Python Sandbox for every request. It can read the request JSON through request = json.loads(get_text(0)); print the response body."
            : dynamic?.mode === "template"
              ? "The wired text becomes the response template and can use the same placeholders as static bodies."
              : "Route bodies are returned unchanged. Connect a TextEditor, Python Sandbox, or Ollama workspace for dynamic responses."}</small>
      </details>

      <details className="tool-details mocker-section" open>
        <summary>cURL &amp; fetch snippet</summary>
        <div className="tool-toolbar">
          <select aria-label="Snippet route" value={snippetRoute?.id ?? ""} onChange={(event) => setSnippetRouteId(event.target.value)}>
            {config.routes.map((route) => <option key={route.id} value={route.id}>{route.method} {route.path}</option>)}
          </select>
          <button onClick={() => copy(curlSnippet(snippetUrl, snippetMethod), "curl")}>{copied === "curl" ? "Copied" : "Copy cURL"}</button>
          <button onClick={() => copy(fetchSnippet(snippetUrl, snippetMethod), "fetch")}>{copied === "fetch" ? "Copied" : "Copy fetch"}</button>
        </div>
        <pre className="studio-output">{curlSnippet(snippetUrl, snippetMethod)}</pre>
      </details>

      <details className="tool-details mocker-section">
        <summary>Time machine replay</summary>
        <div className="tool-toolbar">
          <input aria-label="Replay target URL" placeholder="http://127.0.0.1:3000" value={replayTarget} onChange={(event) => setReplayTarget(event.target.value)} />
          <select aria-label="Replay speed" value={replaySpeed} onChange={(event) => setReplaySpeed(Number(event.target.value))}>
            {[1, 2, 4].map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
          </select>
          <button disabled={replaying || !events.length} onClick={() => void replay(false)}>{replaying ? "Replaying…" : "Replay all"}</button>
          <button disabled={replaying || !selected} onClick={() => void replay(true)}>Replay selected</button>
        </div>
        <small className="tool-hint">Replay captured requests against your local app, preserving method, path, query, body, and headers. The target is the app under test; the mock path is appended.</small>
        {replayResult && <div className="tool-summary" role="status">Replayed {replayResult.count} request{replayResult.count === 1 ? "" : "s"} to {replayResult.target}: {replayResult.results.filter((result) => result.status >= 200 && result.status < 400).length} succeeded, {replayResult.results.filter((result) => result.status === 0 || result.status >= 400).length} failed.</div>}
      </details>

      <div className="mocker-stream">
        <div className="tool-toolbar"><strong>Live request stream</strong><small>{online ? "polling every 0.7 s" : "offline — showing captured requests"}</small></div>
        {events.length === 0 ? <small className="tool-hint">No requests yet. Copy the cURL snippet or point a webhook at the endpoint; captured traffic appears here.</small> :
          <div className="data-table-container mocker-stream-table">
            <table className="data-table">
              <thead><tr><th>#</th><th>time</th><th>method</th><th>path</th><th>status</th><th>latency</th><th>body</th></tr></thead>
              <tbody>
                {events.slice().reverse().map((event) => <tr key={event.id} className={effectiveSelectedId === event.id ? "mocker-row-selected" : ""} onClick={() => setSelectedId(event.id)}>
                  <td>{event.id}</td>
                  <td>{event.time.slice(11, 23)}</td>
                  <td><span className={methodTone(event.method)}>{event.method}</span></td>
                  <td>{event.path}</td>
                  <td className={event.dropped ? "mocker-status-drop" : event.status >= 400 ? "mocker-status-error" : "mocker-status-ok"}>{statusLabel(event)}</td>
                  <td>{event.latencyMs} ms</td>
                  <td>{event.body.slice(0, 120) || "—"}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
      </div>

      <details className="tool-details mocker-section" open>
        <summary>Payload inspector {selected && <small>#{selected.id} {selected.method} {selected.path}</small>}</summary>
        {selected ? <>
          <div className="tool-toolbar">
            <button onClick={() => { app.patch({ output: requestText(selected) }); }}>Publish request downstream</button>
            <button onClick={() => copy(requestText(selected), "payload")}>{copied === "payload" ? "Copied" : "Copy full request"}</button>
            {selected.query && Object.keys(selected.query).length > 0 && <span className="mocker-chip">query: {JSON.stringify(selected.query)}</span>}
          </div>
          <div className="mocker-inspector">
            <section><strong>Headers</strong><pre>{JSON.stringify(selected.headers, null, 2)}</pre></section>
            <section><strong>Body</strong><pre>{selected.body || "—"}</pre></section>
            <section><strong>Mock response · {statusLabel(selected)}</strong><pre>{selected.responseBody || "—"}</pre></section>
          </div>
        </> : <small className="tool-hint">Click a row in the live request stream to inspect headers, query parameters, JSON body, and the mock response.</small>}
      </details>

      <details className="tool-details">
        <summary>Advanced JSON</summary>
        <textarea aria-label="Advanced mock configuration JSON" value={jsonDraft ?? app.state.text} onChange={(event) => setJsonDraft(event.target.value)} />
        <div className="tool-toolbar"><button onClick={applyJson}>Apply JSON</button><button onClick={() => setJsonDraft(null)}>Reset draft</button></div>
      </details>
    </>}

    <small className="tool-hint">Online registers this workspace&apos;s routes on the local FastAPI backend. The backend must be running. Requests publish a live table (including flattened JSON fields), selected request text, and route details for the inspector. Use <strong>Copy cURL</strong> to test from a terminal immediately.</small>
  </StudioShell>;
}
