"use client";

import Image from "next/image";
import { useMemo, useRef } from "react";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import type { ContentEntry, TableState } from "@/lib/types";
import { getWorkspaceType as workspaceDefinition } from "@/lib/workspaceRegistry";
import { studioRequest } from "@/lib/studioApi";
import { connectedControls } from "@/lib/studioRuntime";
import { autoUpdateEnabled } from "@/lib/autoUpdate";
import { fileBase64, stripFence, workspaceFiles, workspaceTable, workspaceText } from "@/lib/workspaceData";
import { PYTHON_SANDBOX_EXAMPLE } from "@/lib/studio";
import { StudioShell, useStudio } from "./StudioKit";
import { useAutoProcess } from "./useAutoProcess";
import SelectionTextarea from "./SelectionTextarea";

interface SandboxTable {
  columns: string[];
  rows: string[][];
}

interface SandboxImage {
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
}

interface SandboxSection {
  title: string;
  stdout: string;
  stderr: string;
  images: SandboxImage[];
  table: SandboxTable | null;
  error: boolean;
  durationMs: number;
}

interface SandboxResult {
  sections: SandboxSection[];
  table: SandboxTable | null;
  stdout: string;
  stderr: string;
  error: boolean;
}

interface StoredSection {
  title: string;
  stdout: string;
  stderr: string;
  imageIds: string[];
  error: boolean;
  durationMs: number;
}

const FILE_LIMIT = 8_000_000;
const TOTAL_FILE_LIMIT = 24_000_000;

export default function PythonSandboxWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "python-sandbox");
  const abort = useRef<AbortController | null>(null);
  const runId = useRef(0);
  const sourceId = String(app.state.settings.sourceId ?? "");
  const codeSources = app.sources.filter((source) => workspaceDefinition(source.type)?.outputs.includes("text"));
  const source = codeSources.find((item) => item.id === sourceId);
  const code = stripFence(source ? workspaceText(source) : app.state.text);
  const stored = useMemo(() => {
    try {
      const value: unknown = JSON.parse(String(app.state.settings.results ?? "[]"));
      return Array.isArray(value) ? value as StoredSection[] : [];
    } catch {
      return [];
    }
  }, [app.state.settings.results]);
  const filesById = useMemo(() => new Map((app.state.files ?? []).map((file) => [file.id, file])), [app.state.files]);

  const buildInputs = async (skipSource: string) => {
    const texts: { name: string; text: string }[] = [];
    const tables: { name: string; columns: string[]; rows: string[][] }[] = [];
    const files: { name: string; mimeType: string; data: string }[] = [];
    let total = 0;
    for (const connected of app.sources) {
      if (connected.id === skipSource) continue;
      const definition = workspaceDefinition(connected.type);
      if (definition?.outputs.includes("text")) {
        const text = workspaceText(connected);
        if (text) texts.push({ name: connected.name, text });
      }
      if (definition?.outputs.includes("table")) {
        const table = workspaceTable(connected, props.graph);
        if (table) tables.push({ name: connected.name, columns: table.columns, rows: table.rows });
      }
      if (definition?.outputs.includes("files")) {
        for (const file of workspaceFiles(connected)) {
          if (file.size > FILE_LIMIT || total + file.size > TOTAL_FILE_LIMIT) continue;
          const data = await fileBase64(file);
          total += file.size;
          files.push({ name: file.name, mimeType: file.mimeType, data });
        }
      }
    }
    return {
      texts,
      tables,
      files,
      controls: connectedControls(props.graph, props.workspace.id),
    };
  };

  const execute = () => app.run(async () => {
    abort.current = new AbortController();
    const timeout = Math.max(1, Math.min(20, Number(app.state.settings.timeout ?? 8)));
    const inputs = await buildInputs(source ? source.id : "");
    const result = await studioRequest("python", { code, timeout, inputs }, abort.current.signal) as SandboxResult;
    runId.current += 1;
    const nonce = runId.current;
    const files: ContentEntry[] = [];
    const sections: StoredSection[] = result.sections.map((section, sectionIndex) => {
      const imageIds = section.images.map((image, imageIndex) => {
        const id = `python-${nonce}-${sectionIndex}-${imageIndex}`;
        files.push({ id, name: image.name, mimeType: image.mimeType, size: image.size, dataUrl: image.dataUrl });
        return id;
      });
      return {
        title: section.title,
        stdout: section.stdout,
        stderr: section.stderr,
        imageIds,
        error: section.error,
        durationMs: section.durationMs,
      };
    });
    const table: TableState | null = result.table
      ? { kind: "data-table", columns: result.table.columns, rows: result.table.rows }
      : null;
    app.patch({
      output: result.stdout,
      table,
      files,
      settings: {
        ...app.state.settings,
        sourceId,
        timeout,
        results: JSON.stringify(sections),
        lastRun: new Date().toISOString(),
        lastDurationMs: result.sections.reduce((sum, section) => sum + section.durationMs, 0),
      },
    });
  });

  const signature = JSON.stringify({
    code,
    sourceId,
    timeout: String(app.state.settings.timeout ?? 8),
    sources: app.sources.map((item) => [
      item.id,
      workspaceDefinition(item.type)?.outputs ?? [],
      workspaceText(item),
      workspaceTable(item, props.graph),
      workspaceFiles(item).map((file) => [file.id, file.size]),
    ]),
    controls: connectedControls(props.graph, props.workspace.id),
  });
  useAutoProcess(autoUpdateEnabled(props.workspace), signature, execute);

  const clear = () => app.patch({
    output: "", table: null, files: [],
    settings: { ...app.state.settings, results: "", lastRun: "", lastDurationMs: "" },
  });
  const loadExample = () => app.patch({
    text: PYTHON_SANDBOX_EXAMPLE, output: "", table: null, files: [],
    settings: { ...app.state.settings, sourceId: "", results: "", lastRun: "", lastDurationMs: "" },
  });

  return <StudioShell
    kind="python-sandbox"
    status={`${app.status} · ${stored.length} section${stored.length === 1 ? "" : "s"}${app.state.settings.lastRun ? ` · last run ${new Date(String(app.state.settings.lastRun)).toLocaleTimeString()}` : ""}`}
    error={app.error}
    actions={<>
      <button className="tool-primary" disabled={app.busy || !code.trim()} onClick={() => void execute()}>{app.busy ? "Running…" : "Run"}</button>
      {app.busy && <button onClick={() => abort.current?.abort()}>Cancel</button>}
      <button onClick={loadExample}>Example / reset</button>
      <button disabled={app.busy} onClick={clear}>Clear output</button>
      <label>Timeout <input aria-label="Timeout seconds" type="text" inputMode="decimal" value={String(app.state.settings.timeout ?? 8)} onChange={(event) => app.setting("timeout", event.target.value.replace(/[^0-9.]/g, ""))} style={{ width: 42 }} />s</label>
    </>}
  >
    <label className="tool-field">Python code from
      <select value={sourceId} onChange={(event) => app.setting("sourceId", event.target.value)}>
        <option value="">This workspace</option>
        {codeSources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
      </select>
    </label>
    {sourceId && !source && <p className="tool-warning">The selected code source is disconnected. Showing this workspace&apos;s code instead.</p>}
    {!source && <>
      <SelectionTextarea
        className="studio-code python-code"
        aria-label="Python code"
        spellCheck={false}
        value={code}
        onChange={(event) => app.patch({ text: event.target.value })}
      />
      <small className="tool-hint">Use <code># %% Section name</code> to split this document into separately rendered output blocks. Sections share variables in order. Connect text, tables, images, or controls to expose them as <code>texts</code>, <code>tables</code>, <code>files</code>, and <code>controls</code>. Select an Ollama workspace under &quot;Python code from&quot; to run model-generated Python (markdown fences are stripped automatically). Set <code>result</code> to a dict of columns/rows, a list of dicts, or a DataFrame-like object with <code>to_dict()</code> to publish a table. Matplotlib figures, PIL images, and PNG files written to the working directory are captured automatically.</small>
    </>}
    {app.sources.length > 0 && <div className="tool-summary">{app.sources.filter((item) => item.id !== source?.id).map((item) => <div key={item.id}><strong>{item.name}</strong><small> {workspaceDefinition(item.type)?.outputs.join(", ") || item.type}</small></div>)}</div>}
    {!stored.length && <p className="tool-hint">Press Run to execute. Output appears here, section by section.</p>}
    {stored.map((section, index) => <section className={`python-section${section.error ? " python-section-error" : ""}`} key={`${index}-${section.title}`}>
      <header>
        <strong>{section.title}</strong>
        <span>{section.durationMs} ms{section.error ? " · error" : ""}</span>
      </header>
      {section.stdout && <pre className="studio-output">{section.stdout}</pre>}
      {section.stderr && <pre className="studio-output python-stderr">{section.stderr}</pre>}
      {section.imageIds.map((id) => {
        const file = filesById.get(id);
        return file ? <figure className="python-figure" key={id}><Image src={file.dataUrl} alt={file.name} width={800} height={420} unoptimized /><figcaption><a href={file.dataUrl} download={file.name}>{file.name}</a> · {Math.max(1, Math.round(file.size / 1024))} KB</figcaption></figure> : null;
      })}
    </section>)}
    {!stored.length && app.state.output && <pre className="studio-output">{app.state.output}</pre>}
    {app.state.table && <div className="data-table-container"><table className="data-table"><thead><tr>{app.state.table.columns.map((name, i) => <th key={"col-" + i}>{name}</th>)}</tr></thead><tbody>{app.state.table.rows.slice(0, 200).map((row, i) => <tr key={"row-" + i}>{row.map((cell, j) => <td key={"cell-" + j}>{cell}</td>)}</tr>)}</tbody></table></div>}
  </StudioShell>;
}
