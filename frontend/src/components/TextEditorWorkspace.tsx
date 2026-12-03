"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { autocompletion, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { Compartment, EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, Decoration, WidgetType, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, MatchDecorator, ViewPlugin, type DecorationSet } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, bracketMatching, codeFolding, foldGutter, foldKeymap, foldService } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { tags } from "@lezer/highlight";
import { PYTHON_SANDBOX_EXAMPLE } from "@/lib/studio";
import { connectedWorkspaces, type TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import type { EditorDocument, Workspace } from "@/lib/types";
import { fileText, workspaceFiles, workspaceText } from "@/lib/workspaceData";
import { flushWorkspaces, registerWorkspaceFlush } from "@/lib/workspaceFlush";
import { enqueueWorkspaceOperation, fetchGraph, workspaceOperation } from "@/lib/graphApi";
import { detectSelectionTokens, type SelectionToken } from "@/lib/selectionEditors";
import SelectionEditors from "./SelectionEditors";
import { useSpeechInput } from "./useSpeechInput";
import { appendSpeech } from "@/lib/speech";
import { SLIDE_STARTER, slideBinding, type SourceView } from "@/lib/slideshow";

const EXAMPLE = `// A living document. Select a value to shape it.\n\nconst signal = {\n  frequency: 220,\n  amplitude: 0.65,\n  phase: 0.25,\n};\n\n// Tune the curve with the controls below.\nconst envelope = {\n  attack: 0.12,\n  decay: 0.45,\n  sustain: 0.7,\n  release: 1.2,\n};\n\nconst points = [0.2, 0.85, 0.4, 0.65, 0.3];\n\n// Select these values for colour wheels, toggles, dials and XY pads.\nconst accent = "#c8a4ff";\nconst overlay = "rgba(200, 164, 255, 0.8)";\nconst tint = "hsv(264, 36%, 100%)";\nconst enabled = true;\nconst spacing = "24px";\nconst rotation = "45deg";\nconst position = { x: 10, y: 20 };\nconst anchor = [0.2, 0.8];\n\n// Wire a FileWorkspace → here to open a file.\n// Wire here → a FileWorkspace to save your document.\n`;

type LanguageMode = "auto" | "javascript" | "python" | "markdown" | "slide" | "text";
type ActiveLanguage = Exclude<LanguageMode, "auto">;

function detectLanguage(text: string, name: string): ActiveLanguage {
  if (/\.slides?(?:\.md)?$/i.test(name) || /\{\{source:[\w.-]+\}\}/.test(text)) return "slide";
  if (/\.pyw?$/i.test(name)) return "python";
  if (/\.(m?js|cjs|jsx|ts|tsx|json)$/i.test(name)) return "javascript";
  if (/\.md$/i.test(name)) return "markdown";
  const pythonSignals = (text.match(/(^|\n)\s*(def |class |from [\w.]+ import |import [\w.]+|#\s*%%)/g) ?? []).length;
  const javascriptSignals = (text.match(/(^|\n)\s*(const |let |var |function |export |import .* from )/g) ?? []).length;
  const markdownSignals = (text.match(/(^|\n)\s*(#{1,6}\s|>\s|\*\*|__|\[.*\]\(|^\s*[-*+]\s)/g) ?? []).length;
  if (markdownSignals > 0 && markdownSignals >= Math.max(pythonSignals, javascriptSignals)) return "markdown";
  return pythonSignals > javascriptSignals ? "python" : javascriptSignals ? "javascript" : "text";
}

function languageExtension(language: ActiveLanguage) {
  if (language === "python") return python();
  if (["markdown", "slide", "text"].includes(language)) return [];
  return javascript();
}

const sectionFold = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  if (!/^\s*#\s*%%/.test(line.text)) return null;
  let end = line.to;
  for (let number = line.number + 1; number <= state.doc.lines; number++) {
    const next = state.doc.line(number);
    if (/^\s*#\s*%%/.test(next.text)) break;
    end = next.to;
  }
  return end > line.to ? { from: line.to, to: end } : null;
});

const sourceTagMatcher = new MatchDecorator({ regexp: /\{\{source:[\w.-]+\}\}/g, decoration: Decoration.mark({ class: "cm-slide-source" }) });
const sourceTagHighlights = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = sourceTagMatcher.createDeco(view); }
  update(update: import("@codemirror/view").ViewUpdate) { this.decorations = sourceTagMatcher.updateDeco(update, this.decorations); }
}, { decorations: (plugin) => plugin.decorations });

const highlight = HighlightStyle.define([
  { tag: tags.comment, color: "#788575", fontStyle: "italic" },
  { tag: tags.number, color: "#c3a6f5" },
  { tag: tags.string, color: "#c7dc9b" },
  { tag: tags.keyword, color: "#e4bf87" },
  { tag: tags.propertyName, color: "#9ad6cf" },
  { tag: tags.operator, color: "#a4afa0" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", background: "#192019", color: "#e1e6d9", fontSize: "16px" },
  ".cm-scroller": { overflow: "auto", fontFamily: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif", lineHeight: "1.85" },
  // Horizontal inset lives on a margin (not line padding) so CodeMirror's
  // selection rectangles measure the true text edges inside scaled containers.
  ".cm-content": { padding: "18px 0 90px", margin: "0 24px", caretColor: "#d8c0ff" },
  ".cm-line": { padding: "0" },
  ".cm-gutters": { background: "#171e17", color: "#596754", borderRight: "1px solid #364232" },
  ".cm-gutterElement": { padding: "0 12px" },
  ".cm-activeLineGutter, .cm-activeLine": { background: "#242e2266" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { background: "#a98ac34a !important" },
  ".cm-cursor": { borderLeftColor: "#eadcff" },
}, { dark: true });

const instrumentRoots = new WeakMap<HTMLElement, Root>();

class InlineInstruments extends WidgetType {
  constructor(readonly tokens: SelectionToken[]) { super(); }
  eq(other: InlineInstruments) {
    return JSON.stringify(this.tokens) === JSON.stringify(other.tokens);
  }
  render(container: HTMLElement, view: EditorView) {
    let root = instrumentRoots.get(container);
    if (!root) { root = createRoot(container); instrumentRoots.set(container, root); }
    root.render(<SelectionEditors tokens={this.tokens} onChange={(token, replacement) => {
        // Read the current document rather than a stale React render during dragging.
        const current = detectSelectionTokens(view.state.doc.toString(), 0, view.state.selection.main.from, view.state.selection.main.to)
          .find((item) => item.from === token.from && item.kind === token.kind);
        if (!current) return;
        view.dispatch({ changes: { from: current.from, to: current.to, insert: replacement },
          selection: { anchor: token.from, head: token.from + replacement.length }, userEvent: "input.selection-editor" });
    }} />);
  }
  toDOM(view: EditorView) {
    const container = document.createElement("div");
    container.className = "editor-inline-instruments";
    this.render(container, view);
    return container;
  }
  updateDOM(container: HTMLElement, view: EditorView) { this.render(container, view); return true; }
  destroy(container: HTMLElement) {
    const root = instrumentRoots.get(container);
    instrumentRoots.delete(container);
    if (root) queueMicrotask(() => root.unmount());
  }
  ignoreEvent() { return true; }
}

const setPointerSelecting = StateEffect.define<boolean>();

const pointerSelectingField = StateField.define<boolean>({
  create: () => false,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setPointerSelecting)) return effect.value;
    }
    return value;
  },
});

function inlineDecorations(state: EditorState): DecorationSet {
  const selection = state.selection.main;
  // Reveal controls beside the edited text only after a deliberate selection.
  if (selection.empty) return Decoration.none;
  // Anchor the controls after the end of the selection (not the drag head) so a
  // right-to-left selection never splits its own highlight with the block widget.
  const line = state.doc.lineAt(selection.to);
  const tokens = detectSelectionTokens(state.doc.toString(), 0, selection.from, selection.to);
  return tokens.length ? Decoration.set([Decoration.widget({ widget: new InlineInstruments(tokens), block: true, side: 1 }).range(line.to)]) : Decoration.none;
}

const inlineInstrumentField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, transaction) => {
    // Keep the current controls frozen (and hidden via CSS) while a pointer
    // drag is in progress so the selection never shifts the layout mid-drag.
    if (transaction.state.field(pointerSelectingField)) return value;
    const settle = transaction.effects.some((effect) => effect.is(setPointerSelecting));
    return transaction.docChanged || transaction.selection || settle
      ? inlineDecorations(transaction.state)
      : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

type Picker = "open" | "save" | null;

export default function TextEditorWorkspace({ workspace, graph, onOperation }: TypedWorkspaceProps) {
  const router = useRouter();
  const initial = workspace.editor ?? { text: "", name: "untitled.txt", sourceWorkspaceId: null, sourceFileId: null };
  const [document, setDocument] = useState<EditorDocument>(initial);
  const [line, setLine] = useState(1);
  const [status, setStatus] = useState("Draft");
  const [picker, setPicker] = useState<Picker>(null);
  const [fileMenu, setFileMenu] = useState(false);
  const [destination, setDestination] = useState("");
  const [filename, setFilename] = useState(initial.name);
  const [overwrite, setOverwrite] = useState("");
  const [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<LanguageMode>("auto");
  const [activeLanguage, setActiveLanguage] = useState<ActiveLanguage>(() => detectLanguage(initial.text, initial.name));
  const languageCompartment = useRef(new Compartment());
  const slideCompartment = useRef(new Compartment());
  const languageRef = useRef<LanguageMode>("auto");
  const activeLanguageRef = useRef<ActiveLanguage>(activeLanguage);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const documentRef = useRef(document);
  const operationRef = useRef(onOperation);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Promise<unknown>>(Promise.resolve());
  const incoming = connectedWorkspaces(graph, workspace.id, "incoming", "files").map((item) => ({ ...item, contents: workspaceFiles(item) }));
  const outgoing = connectedWorkspaces(graph, workspace.id, "outgoing", "files").filter((item) => item.type === "content-source");
  const textInputs = connectedWorkspaces(graph, workspace.id, "incoming", "text");
  const graphRef = useRef(graph);
  useEffect(() => { graphRef.current = graph; }, [graph]);

  const restoreEditor = () => {
    const saved = sessionStorage.getItem(`indigoq:slide-editor:${workspace.id}`);
    const view = viewRef.current;
    if (!saved || !view) return;
    sessionStorage.removeItem(`indigoq:slide-editor:${workspace.id}`);
    try {
      const state = JSON.parse(saved);
      languageRef.current = state.language;
      activeLanguageRef.current = state.activeLanguage;
      setLanguage(state.language);
      setActiveLanguage(state.activeLanguage);
      view.dispatch({ selection: { anchor: Math.min(state.anchor, view.state.doc.length), head: Math.min(state.head, view.state.doc.length) }, effects: [languageCompartment.current.reconfigure(languageExtension(state.activeLanguage)), slideCompartment.current.reconfigure(state.activeLanguage === "slide" ? slideExtensions() : [])] });
      view.focus();
      view.requestMeasure({ read: () => null, write: () => { view.scrollDOM.scrollTop = state.scrollTop; view.scrollDOM.scrollLeft = state.scrollLeft; } });
    } catch { setStatus("Unable to restore editor position"); }
  };

  const slideCompletions = (context: CompletionContext) => {
    if (activeLanguageRef.current !== "slide") return null;
    const match = context.matchBefore(/\{\{(?:source:)?[\w. -]*/);
    if (!match) return null;
    const currentGraph = graphRef.current;
    const target = currentGraph.workspaces.find((item) => item.type === "slide-show" && currentGraph.wires.some((wire) => wire.source === workspace.id && wire.target === item.id));
    if (!target) return { from: match.from, options: [{ label: "Connect TextEditor → Slide Show first", apply: "{{source:visual}}", detail: "Unbound source tag" }] };
    const sourceIds = new Set(currentGraph.wires.filter((wire) => wire.target === target.id).map((wire) => wire.source));
    const options: { label: string; detail: string; apply: (view: EditorView, completion: unknown, from: number, to: number) => void }[] = [];
    for (const source of currentGraph.workspaces.filter((item) => sourceIds.has(item.id) && item.id !== workspace.id)) {
      const views: { view: SourceView; label: string; fileId?: string }[] = [];
      if (source.tool && (source.tool.kind === "data-table" || source.tool.kind === "math-lab" || ("table" in source.tool && source.tool.table))) views.push({ view: "table", label: "Table" }, { view: "bar", label: "Bar chart" }, { view: "line", label: "Line plot" });
      if (workspaceText(source)) views.push({ view: "text", label: "Text / Markdown" });
      for (const file of workspaceFiles(source).filter((f) => f.mimeType.startsWith("image/"))) views.push({ view: "image", label: file.name, fileId: file.name });
      for (const choice of views) {
        const name = `${source.id}-${choice.view}${choice.fileId ? `-${choice.fileId.replace(/[^\w.-]/g, "-")}` : ""}`;
        options.push({ label: `${source.name} · ${choice.label}`, detail: `{{source:${name}}}`, apply: (view, _completion, from, to) => {
          const end = view.state.doc.sliceString(to, to + 2) === "}}" ? to + 2 : to;
          const insert = `{{source:${name}}}`;
          view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length }, userEvent: "input.complete" });
          const binding = { workspaceId: source.id, view: choice.view, fileId: choice.fileId };
          void enqueueWorkspaceOperation(async () => {
            const latest = await fetchGraph();
            const tool = latest.workspaces.find((w) => w.id === target.id)?.tool;
            if (tool?.kind !== "slide-show") throw new Error("Slide Show is no longer available");
            await workspaceOperation(target.id, { kind: "tool", state: { ...tool, settings: { ...tool.settings, [`binding:${name}`]: JSON.stringify(binding) } } });
            window.dispatchEvent(new CustomEvent("indigoq:bind-slide-source", { detail: { targetId: target.id, tag: name, binding } }));
          }).catch((error) => setStatus(error instanceof Error ? error.message : "Unable to save source binding"));
        } });
      }
    }
    for (const block of documentRef.current.text.matchAll(/\{\{source:([\w.-]+)\}\}/g)) {
      if (options.some((option) => option.detail === block[0])) continue;
      const binding = target.tool?.kind === "slide-show" ? slideBinding(target.tool.settings, block[1]) : null;
      if (options.some((option) => option.label === block[1])) continue;
      options.push({ label: block[1], detail: binding ? `Existing ${binding.view} source` : "Existing source tag", apply: (view, _completion, from, to) => {
        const insert = block[0];
        const end = view.state.doc.sliceString(to, to + 2) === "}}" ? to + 2 : to;
        view.dispatch({ changes: { from, to: end, insert }, selection: { anchor: from + insert.length }, userEvent: "input.complete" });
      } });
    }
    return { from: match.from, filter: false, options: options.filter((option) => option.label.toLowerCase().includes(match.text.replace(/^\{\{(?:source:)?/, "").toLowerCase())) };
  };

  const slideExtensions = () => [sourceTagHighlights, autocompletion({ override: [slideCompletions], defaultKeymap: false, activateOnTypingDelay: 50 }), Prec.highest(keymap.of(completionKeymap))];

  useEffect(() => {
    const host = hostRef.current;
    const handler = async (event: Event) => {
      const { tag } = (event as CustomEvent<{ tag: string }>).detail;
      const target = graph.workspaces.find((item) => item.type === "slide-show" && graph.wires.some((wire) => wire.source === workspace.id && wire.target === item.id));
      if (target) {
        const view = viewRef.current;
        if (!view || activeLanguageRef.current !== "slide") return;
        sessionStorage.setItem(`indigoq:slide-editor:${workspace.id}`, JSON.stringify({ anchor: view.state.selection.main.anchor, head: view.state.selection.main.head, scrollTop: view.scrollDOM.scrollTop, scrollLeft: view.scrollDOM.scrollLeft, language: languageRef.current, activeLanguage: activeLanguageRef.current }));
        try {
          await flushWorkspaces();
          if (window.location.pathname.startsWith("/workspace")) router.push(`/workspace/?id=${encodeURIComponent(target.id)}&configureSource=${encodeURIComponent(tag)}&returnEditor=${encodeURIComponent(workspace.id)}`);
          else window.dispatchEvent(new CustomEvent("indigoq:slide-source", { detail: { targetId: target.id, tag, returnEditor: workspace.id } }));
        } catch { setStatus("Unable to save draft before opening source"); }
      }
    };
    host?.addEventListener("indigoq:edit-slide-source", handler);
    const restore = (event: Event) => { if ((event as CustomEvent).detail.editorId === workspace.id) restoreEditor(); };
    window.addEventListener("indigoq:return-slide-editor", restore);
    return () => { host?.removeEventListener("indigoq:edit-slide-source", handler); window.removeEventListener("indigoq:return-slide-editor", restore); };
    // The handlers read the current editor through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, workspace.id, router]);

  useEffect(() => { operationRef.current = onOperation; }, [onOperation]);
  useEffect(() => registerWorkspaceFlush(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current); timerRef.current = null;
      pendingRef.current = pendingRef.current.catch(() => {}).then(() => operationRef.current({ kind: "draft", document: documentRef.current }));
    }
    await pendingRef.current;
  }), []);

  useEffect(() => {
    if (!hostRef.current) return;
    const initialDocument = documentRef.current;
    const initialLanguage = detectLanguage(initialDocument.text, initialDocument.name);
    activeLanguageRef.current = initialLanguage;
    setActiveLanguage(initialLanguage);
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({ doc: initialDocument.text, extensions: [
        lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), history(), bracketMatching(), codeFolding(), foldGutter(), sectionFold,
        languageCompartment.current.of(languageExtension(initialLanguage)),
        syntaxHighlighting(highlight), theme, keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        EditorView.lineWrapping, pointerSelectingField, inlineInstrumentField, slideCompartment.current.of(initialLanguage === "slide" ? slideExtensions() : []),
        EditorView.contentAttributes.of({ "aria-label": "Text editor" }),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet || update.docChanged) {
            const selection = update.state.selection.main;
            const currentLine = update.state.doc.lineAt(selection.head);
            setLine(currentLine.number);
          }
          if (update.docChanged) {
            const next = { ...documentRef.current, text: update.state.doc.toString() };
            documentRef.current = next;
            setDocument(next);
            setStatus("Editing…");
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => {
              timerRef.current = null;
              pendingRef.current = pendingRef.current.catch(() => {}).then(() => operationRef.current({ kind: "draft", document: documentRef.current }))
                .then(() => setStatus("Draft saved"), (error) => setStatus(error instanceof Error ? error.message : "Unable to save draft"));
            }, 700);
          }
        }),
        EditorView.domEventHandlers({ mousedown: (event) => {
          if (activeLanguageRef.current !== "slide" || !event.ctrlKey || event.button !== 0) return false;
          const target = event.target instanceof Element ? event.target.closest(".cm-slide-source") : null;
          if (!target) return false;
          const rect = target.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) return false;
          const match = target.textContent?.match(/^\{\{source:([\w.-]+)\}\}$/);
          if (match) {
            event.preventDefault();
            hostRef.current?.dispatchEvent(new CustomEvent("indigoq:edit-slide-source", { bubbles: true, detail: { tag: match[1] } }));
            return true;
          }
          return false;
        } }),
      ] }),
    });
    viewRef.current = view;
    restoreEditor();
    const beginPointerSelection = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target || !view.dom.contains(target) || target.closest(".editor-inline-instruments")) return;
      view.dom.classList.add("is-pointer-selecting");
      if (!view.state.field(pointerSelectingField)) {
        view.dispatch({ effects: setPointerSelecting.of(true) });
      }
    };
    const endPointerSelection = () => {
      if (!view.dom.classList.contains("is-pointer-selecting")) return;
      view.dom.classList.remove("is-pointer-selecting");
      if (view.state.field(pointerSelectingField)) {
        view.dispatch({ effects: setPointerSelecting.of(false) });
      }
    };
    window.addEventListener("pointerdown", beginPointerSelection, true);
    window.addEventListener("pointerup", endPointerSelection, true);
    window.addEventListener("pointercancel", endPointerSelection, true);
    window.addEventListener("blur", endPointerSelection);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        const draft = documentRef.current;
        void pendingRef.current.catch(() => {}).then(() => operationRef.current({ kind: "draft", document: draft })).catch(() => {});
      }
      window.removeEventListener("pointerdown", beginPointerSelection, true);
      window.removeEventListener("pointerup", endPointerSelection, true);
      window.removeEventListener("pointercancel", endPointerSelection, true);
      window.removeEventListener("blur", endPointerSelection);
      view.destroy();
      viewRef.current = null;
    };
    // CodeMirror owns its lifecycle; callbacks read current state through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (languageRef.current !== "auto") return;
    const detected = detectLanguage(document.text, document.name);
    if (detected === activeLanguageRef.current) return;
    activeLanguageRef.current = detected;
    setActiveLanguage(detected);
    viewRef.current?.dispatch({ effects: [languageCompartment.current.reconfigure(languageExtension(detected)), slideCompartment.current.reconfigure(detected === "slide" ? slideExtensions() : [])] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document.text, document.name]);

  const textInputIds = textInputs.map((i) => i.id).sort().join(",");
  const sourceText = textInputs.map((item) => workspaceText(item)).filter(Boolean).join("\n\n");
  // Auto-import text from connected text sources when the editor is empty.
  useEffect(() => {
    if (!viewRef.current) return;
    if (documentRef.current.text.trim().length > 0) return;
    const source = textInputs.find((item) => Boolean(workspaceText(item)));
    if (source) {
      const text = workspaceText(source);
      if (text.trim()) {
        viewRef.current.dispatch({
          changes: { from: 0, to: viewRef.current.state.doc.length, insert: text },
          selection: { anchor: text.length },
        });
      }
    }
  }, [textInputIds, sourceText]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseLanguage = (next: LanguageMode) => {
    languageRef.current = next;
    setLanguage(next);
    const resolved = next === "auto" ? detectLanguage(documentRef.current.text, documentRef.current.name) : next;
    activeLanguageRef.current = resolved;
    setActiveLanguage(resolved);
    viewRef.current?.dispatch({ effects: [languageCompartment.current.reconfigure(languageExtension(resolved)), slideCompartment.current.reconfigure(resolved === "slide" ? slideExtensions() : [])] });
  };

  const insertSection = () => {
    const view = viewRef.current;
    if (!view) return;
    const selection = view.state.selection.main;
    const line = view.state.doc.lineAt(selection.head);
    const insert = `\n# %% Section\n`;
    view.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length } });
  };

  useSpeechInput(graph, workspace.id, (phrase) => {
    const view = viewRef.current;
    if (!view) return;
    const insert = appendSpeech(view.state.doc.toString(), phrase).slice(view.state.doc.length);
    view.dispatch({ changes: { from: view.state.doc.length, insert }, userEvent: "input.speech" });
  }, workspace.autoUpdate !== false);

  const flushDraft = async () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    await pendingRef.current;
    await operationRef.current({ kind: "draft", document: documentRef.current });
  };

  const applyDocument = (next: Workspace) => {
    if (!next.editor) return;
    documentRef.current = next.editor;
    setDocument(next.editor);
    setFilename(next.editor.name);
    const view = viewRef.current;
    if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next.editor.text }, selection: { anchor: 0 } });
    setPicker(null);
  };

  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    try { await operation(); } catch (error) { setStatus(error instanceof Error ? error.message : "Operation failed"); }
    finally { setBusy(false); }
  };

  const openFile = (sourceId: string, fileId: string) => run(async () => {
    await flushDraft();
    const source = incoming.find((item) => item.id === sourceId);
    if (source?.type === "content-source" || source?.type === "FileWorkspace") {
      applyDocument(await operationRef.current({ kind: "open", workspaceId: sourceId, fileId }));
    } else {
      const file = source?.contents.find((item) => item.id === fileId);
      if (!file) throw new Error("Connected file is no longer available");
      const document = { text: await fileText(file), name: file.name, sourceWorkspaceId: sourceId, sourceFileId: fileId };
      applyDocument(await operationRef.current({ kind: "draft", document }));
    }
    setStatus("File opened");
  });

  const saveFile = () => run(async () => {
    if (!destination || !filename.trim()) throw new Error("Choose an output workspace and a filename");
    await flushDraft();
    applyDocument(await operationRef.current({ kind: "save", workspaceId: destination, fileId: overwrite || undefined, name: filename.trim(), text: documentRef.current.text }));
    setStatus("Saved to FileWorkspace");
  });

  return (
    <div className="text-editor-workspace" onDoubleClick={(event) => event.stopPropagation()}>
      <div className="editor-toolbar">
        <div className="editor-file-menu">
          <button type="button" aria-label="File" aria-expanded={fileMenu} onClick={() => setFileMenu(!fileMenu)}>File <span aria-hidden>⌄</span></button>
          {fileMenu && <div role="menu" className="editor-menu">
            <button type="button" role="menuitem" onClick={() => { setPicker("open"); setFileMenu(false); }}>Open… <small>{incoming.length} inputs</small></button>
            <button type="button" role="menuitem" onClick={() => { setPicker("save"); setFileMenu(false); setDestination(outgoing[0]?.id ?? ""); setFilename(document.name); setOverwrite(""); }}>Save… <small>{outgoing.length} outputs</small></button>
            <button type="button" role="menuitem" onClick={() => { viewRef.current?.dispatch({ changes: { from: 0, to: viewRef.current.state.doc.length, insert: "" } }); documentRef.current = { ...documentRef.current, name: "untitled.txt", sourceFileId: null, sourceWorkspaceId: null }; setDocument(documentRef.current); setFileMenu(false); }}>New document</button>
          </div>}
        </div>
        <span className="editor-document-name">{document.name}</span>
        {!!textInputs.length && <select aria-label="Import connected text" value="" onChange={(event) => {
          const source = textInputs.find((item) => item.id === event.target.value);
          const view = viewRef.current;
          if (source && view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: workspaceText(source) } });
        }}><option value="">Import text…</option>{textInputs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
        <select aria-label="Editor language" value={language} onChange={(event) => chooseLanguage(event.target.value as LanguageMode)}>
          <option value="auto">Auto · {activeLanguage}</option>
          <option value="javascript">JavaScript</option>
          <option value="python">Python</option>
          <option value="markdown">Markdown / Plain Text</option>
          <option value="slide">Slide · Markdown + source tags</option>
          <option value="text">Plain Text</option>
        </select>
        <button type="button" className="editor-example" onClick={insertSection} title="Insert a # %% section marker">+ Section</button>
        {activeLanguage === "slide" && <button type="button" onClick={() => {
          const view = viewRef.current;
          if (view) view.dispatch(view.state.replaceSelection(`\n{{source:visual-${Date.now().toString(36)}}}\n`));
        }}>+ Source tag</button>}
        {activeLanguage === "slide" && <small className="editor-slide-hint">Type {"{{"} for sources · Ctrl-click tag to configure</small>}
        <button type="button" className="editor-example" onClick={() => viewRef.current?.dispatch({ changes: { from: 0, to: viewRef.current.state.doc.length, insert: activeLanguageRef.current === "python" ? PYTHON_SANDBOX_EXAMPLE : activeLanguageRef.current === "slide" ? SLIDE_STARTER : EXAMPLE } })}>Example</button>
        <span className="editor-live-badge">● LIVE TEXT</span>
      </div>
      <div className="editor-surface" ref={hostRef} />
      <footer className="editor-footer"><span role="status">{status}</span><span>Ln {line} · {document.text.length} chars · UTF-8</span></footer>

      {picker && <div className="editor-dialog-backdrop"><div className="editor-dialog" role="dialog" aria-label={picker === "open" ? "Open connected file" : "Save to connected workspace"}>
        <header><strong>{picker === "open" ? "Open a file" : "Save document"}</strong><button type="button" aria-label="Close file dialog" onClick={() => setPicker(null)}>×</button></header>
        <p>{picker === "open" ? "UTF-8 files exposed by incoming connections." : "Write text to an outgoing FileWorkspace connection."}</p>
        {picker === "open" ? incoming.length ? incoming.map((source) => <section key={source.id}><h4>{source.name}</h4>{source.contents.length ? source.contents.map((file) => <button className="editor-open-file" key={file.id} disabled={busy} onClick={() => openFile(source.id, file.id)}><span>▤ {file.name}</span><small>{file.mimeType}</small></button>) : <small>No files in this workspace.</small>}</section>) : <div className="editor-no-connections">Connect FileWorkspace → TextEditor to open files.</div> : outgoing.length ? <>
          <label>Destination<select aria-label="Save destination" value={destination} onChange={(event) => { setDestination(event.target.value); setOverwrite(""); }}>{outgoing.map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}</select></label>
          <label>File<select aria-label="Save file" value={overwrite} onChange={(event) => { setOverwrite(event.target.value); const file = outgoing.find((target) => target.id === destination)?.contents.find((file) => file.id === event.target.value); if (file) setFilename(file.name); }}><option value="">Create a new file</option>{outgoing.find((target) => target.id === destination)?.contents.map((file) => <option key={file.id} value={file.id}>Overwrite {file.name}</option>)}</select></label>
          <label>Filename<input aria-label="Filename" value={filename} onChange={(event) => setFilename(event.target.value)} /></label>
          <button type="button" className="editor-save-button" disabled={busy} onClick={saveFile}>{busy ? "Saving…" : "Save document"}</button>
        </> : <div className="editor-no-connections">Connect TextEditor → FileWorkspace to save files.</div>}
        <small role="status">{status}</small>
      </div></div>}
    </div>
  );
}
