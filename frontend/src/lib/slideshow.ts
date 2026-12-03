import type { Graph, StudioState, TableState, Workspace } from "./types";
import { workspaceFiles, workspaceTable, workspaceText } from "./workspaceData";

export const SLIDE_LAYOUTS = [
  { id: "title", name: "Large title / description", columns: "1fr", rows: "1fr" },
  { id: "full", name: "Open canvas", columns: "1fr", rows: "1fr" },
  { id: "two-column", name: "Two columns", columns: "1fr 1fr", rows: "1fr" },
  { id: "two-row", name: "Two rows", columns: "1fr", rows: "1fr 1fr" },
  { id: "three-column", name: "Three columns", columns: "1fr 1fr 1fr", rows: "1fr" },
  { id: "three-row", name: "Three rows", columns: "1fr", rows: "1fr 1fr 1fr" },
  { id: "wide-left", name: "Wide left / narrow right", columns: "2fr 1fr", rows: "1fr" },
  { id: "wide-right", name: "Narrow left / wide right", columns: "1fr 2fr", rows: "1fr" },
  { id: "diagonal", name: "Diagonal split", columns: "1fr 1fr", rows: "1fr" },
  { id: "cards", name: "Three cards", columns: "1fr 1fr 1fr", rows: "1fr" },
  { id: "quote", name: "Quote / attribution", columns: "1fr", rows: "1fr" },
  { id: "hero", name: "Accent / section opener", columns: "1fr", rows: "1fr" },
] as const;

export type SourceView = "text" | "table" | "bar" | "line" | "image";
export interface SlideBinding { workspaceId: string; view: SourceView; fileId?: string }
export type SlideContent = { kind: "text"; text: string } | { kind: "image"; url: string; name: string } | { kind: "table" | "bar" | "line"; table: TableState } | { kind: "missing"; message: string };

export const SLIDE_STARTER = `# %% A connected story

## Markdown supplies the narrative

Pick a layout in Slide Show, then add evidence from another workspace.

# %% Evidence and explanation

{{source:evidence}}

---

## Where this comes from

Click the source tag to choose a connected workspace and view: table, bar chart, line plot, image or text.

The tag stays in the same region when you change layouts.
`;

export function slideBinding(settings: StudioState["settings"], tag: string): SlideBinding | null {
  try {
    const value = JSON.parse(String(settings[`binding:${tag}`] ?? "null"));
    return value && typeof value.workspaceId === "string" && ["text", "table", "bar", "line", "image"].includes(value.view) ? value : null;
  } catch { return null; }
}

export function slideBlocks(text: string): { kind: "markdown" | "source"; text: string }[] {
  const blocks: { kind: "markdown" | "source"; text: string }[] = [];
  const pattern = /\{\{source:([\w.-]+)\}\}/g;
  let start = 0;
  let fence = "";
  for (const match of text.matchAll(pattern)) {
    fence = "";
    for (const line of text.slice(0, match.index).split("\n")) {
      const marker = line.match(/^\s*(`{3,}|~{3,})/);
      if (marker) fence = fence ? (marker[1][0] === fence[0] && marker[1].length >= fence.length ? "" : fence) : marker[1];
    }
    if (fence) continue;
    if (match.index > start) blocks.push({ kind: "markdown", text: text.slice(start, match.index) });
    blocks.push({ kind: "source", text: match[1] });
    start = match.index + match[0].length;
  }
  if (start < text.length) blocks.push({ kind: "markdown", text: text.slice(start) });
  return blocks;
}

export function slideRegions(text: string): string[] {
  const regions = [""];
  let fence = "";
  for (const line of text.split("\n")) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) fence = fence ? (marker[1][0] === fence[0] && marker[1].length >= fence.length ? "" : fence) : marker[1];
    if (!fence && /^\s*---\s*$/.test(line)) regions.push("");
    else regions[regions.length - 1] += line + "\n";
  }
  return regions.map((region) => region.trim());
}

export function resolveSlideContent(binding: SlideBinding | null, sources: Workspace[], graph: Graph): SlideContent {
  if (!binding) return { kind: "missing", message: "Choose a connected workspace and content view" };
  const source = sources.find((item) => item.id === binding.workspaceId);
  if (!source) return { kind: "missing", message: "Source disconnected — reconnect it or choose another workspace" };
  if (binding.view === "text") return { kind: "text", text: workspaceText(source) };
  if (binding.view === "image") {
    const images = workspaceFiles(source).filter((file) => file.mimeType.startsWith("image/"));
    const file = binding.fileId ? images.find((file) => file.id === binding.fileId || file.name === binding.fileId) : images[0];
    return file ? { kind: "image", url: file.dataUrl, name: file.name } : { kind: "missing", message: "No published image yet — run or publish the source workspace" };
  }
  try {
    const table = workspaceTable(source, graph);
    return table?.columns.length ? { kind: binding.view, table } : { kind: "missing", message: "No table output yet" };
  } catch (reason) { return { kind: "missing", message: reason instanceof Error ? reason.message : "Unable to read source table" }; }
}
