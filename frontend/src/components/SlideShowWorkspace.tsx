"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal, flushSync } from "react-dom";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { flushWorkspaces } from "@/lib/workspaceFlush";
import type { Graph, StudioState, TableState, Workspace } from "@/lib/types";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { getWorkspaceType } from "@/lib/workspaceRegistry";
import { parseSlides, workspaceFiles, workspaceText, type Slide } from "@/lib/workspaceData";
import { liveOutput } from "@/lib/studioRuntime";
import { resolveSlideContent, SLIDE_LAYOUTS, slideBinding, slideBlocks, slideRegions, type SlideBinding, type SourceView } from "@/lib/slideshow";
import { StudioShell, useStudio } from "./StudioKit";
import { MarkdownDocument } from "./DocumentWorkspace";

function Plot({ table, line }: { table: TableState; line: boolean }) {
  const series = table.columns.slice(1).map((name, column) => ({ name, points: table.rows.map((row, i) => ({ label: row[0], x: Number.isFinite(Number(row[0])) ? Number(row[0]) : i, y: Number(row[column + 1]), valid: row[column + 1]?.trim() !== "" })).filter((p) => p.valid && Number.isFinite(p.y)) }));
  const points = series.flatMap((s) => s.points);
  if (!points.length) return <p>No numeric values in this table.</p>;
  const minX = Math.min(...points.map((p) => p.x)), maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(0, ...points.map((p) => p.y)), maxY = Math.max(0, ...points.map((p) => p.y));
  const x = (n: number) => 50 + (n - minX) / (maxX - minX || 1) * 510;
  const y = (n: number) => 300 - (n - minY) / (maxY - minY || 1) * 250;
  const colors = ["#c8a4ff", "#62dfcd", "#ffca80"];
  return <svg className="slide-plot" viewBox="0 0 620 360" role="img" aria-label={`${line ? "Line" : "Bar"} chart: ${table.columns.join(", ")}`}>
    {[0, 1, 2, 3, 4].map((n) => <g key={n}><path d={`M50 ${50 + n * 62.5} H570`} stroke="#ffffff18" /><text x="44" y={54 + n * 62.5} textAnchor="end">{Number((maxY - n / 4 * (maxY - minY)).toPrecision(3))}</text></g>)}
    {series.map((s, j) => <g key={s.name} fill={colors[j % 3]}>{line ? <polyline fill="none" stroke={colors[j % 3]} strokeWidth="3" points={s.points.map((p) => `${x(p.x)},${y(p.y)}`).join(" ")} /> : s.points.map((p, i) => <g key={i}><rect x={55 + i * 510 / s.points.length + j * 32 / series.length} y={Math.min(y(0), y(p.y))} width={30 / series.length} height={Math.abs(y(p.y) - y(0))} rx="3" /><text transform={`translate(${65 + i * 510 / s.points.length},320) rotate(-12)`}>{j === 0 ? p.label : ""}</text></g>)}<text x={60 + j * 160} y="20">{s.name}</text></g>)}
    {line && <><text x="50" y="324">{minX.toFixed(1)}</text><text x="540" y="324">{maxX.toFixed(1)}</text></>}
  </svg>;
}

function Content({ binding, sources, graph }: { binding: SlideBinding | null; sources: Workspace[]; graph: Graph }) {
  const content = resolveSlideContent(binding, sources, graph);
  if (content.kind === "missing") return <div className="slide-missing">{content.message}</div>;
  if (content.kind === "image") return <Image className="slide-image" src={content.url} alt={content.name} width={1000} height={700} unoptimized />;
  if (content.kind === "text") return <MarkdownDocument text={content.text} />;
  if (content.kind === "bar" || content.kind === "line") return <Plot table={content.table} line={content.kind === "line"} />;
  return <div className="slide-table-wrap"><table><thead><tr>{content.table.columns.map((col, i) => <th key={i}>{col}</th>)}</tr></thead><tbody>{content.table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>;
}

function SlideCanvas({ slide, layout, settings, sources, graph, onSource }: { slide: Slide; layout: string; settings: StudioState["settings"]; sources: Workspace[]; graph: Graph; onSource?: (tag: string) => void }) {
  const definition = SLIDE_LAYOUTS.find((item) => item.id === layout) ?? SLIDE_LAYOUTS[1];
  const regions = slideRegions(slide.body);
  const files = sources.flatMap(workspaceFiles);
  const background = String(settings.backgroundImage ?? "");
  const style = { "--slide-columns": definition.columns, "--slide-rows": definition.rows, backgroundImage: background ? `linear-gradient(#0b102b9c,#0b102bd9), url(${JSON.stringify(files.find((f) => f.name === background)?.dataUrl ?? background)})` : undefined } as CSSProperties;
  return <article className={`slide-canvas layout-${definition.id}`} style={style} aria-label={`Slide ${slide.index + 1}: ${slide.title}`}>
    <div className="slide-brand">{String(settings.headerText ?? "INDIGOQ / CONNECTED IDEAS")}</div>
    <h1>{slide.title}</h1>
    <div className="slide-regions">{regions.map((region, i) => <section className="slide-region" key={i}>{slideBlocks(region).map((block, j) => block.kind === "source" ? <div className="slide-embed" key={j}>
      {onSource && <button className="slide-tag" onClick={() => onSource(block.text)} aria-label={`Configure source ${block.text}`}>{`{{source:${block.text}}}`} · {slideBinding(settings, block.text)?.view ?? "choose source"}</button>}
      <Content binding={slideBinding(settings, block.text)} sources={sources} graph={graph} />
    </div> : <MarkdownDocument key={j} text={block.text} components={{ img: ({ src, alt }: { src?: string; alt?: string }) => <Image className="slide-image" src={files.find((f) => f.name === src || `./${f.name}` === src)?.dataUrl ?? src ?? ""} alt={alt ?? ""} width={1000} height={700} unoptimized /> }} />)}</section>)}</div>
    <footer><span>{String(settings.footerText ?? "")}</span><span>{slide.index + 1}</span></footer>
  </article>;
}

function ScaledSlide({ children }: { children: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 960, height: 540 });
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div className="slide-stage" ref={host}><div style={{ width: 960, height: 540, position: "absolute", left: "50%", top: "50%", transform: `translate(-50%, -50%) scale(${Math.min(size.width / 960, size.height / 540)})`, transformOrigin: "center" }}>{children}</div></div>;
}

export default function SlideShowWorkspace(props: TypedWorkspaceProps) {
  const router = useRouter();
  const app = useStudio(props, "slide-show");
  const picker = useRef<HTMLDialogElement>(null), templates = useRef<HTMLDialogElement>(null), presentation = useRef<HTMLDivElement>(null);
  const returnEditor = useRef<string | null>(null);
  const [current, setCurrent] = useState(0), [presenting, setPresenting] = useState(false), [tag, setTag] = useState("");
  const [workspaceId, setWorkspaceId] = useState(""), [view, setView] = useState<SourceView>("text"), [fileId, setFileId] = useState("");
  const sources = app.sources.map((source) => {
    const live = props.workspace.autoUpdate !== false ? liveOutput(source.id) : undefined;
    if (!live || !source.tool || !("output" in source.tool)) return source;
    return { ...source, tool: { ...source.tool, output: live.text ?? source.tool.output, table: live.table ?? ("table" in source.tool ? source.tool.table : undefined) } };
  });
  const textSources = sources.filter((s) => getWorkspaceType(s.type)?.outputs.includes("text"));
  const deckSource = textSources.find((s) => s.id === app.state.settings.deckSource) ?? textSources.find((s) => s.type === "text-editor") ?? textSources[0];
  const slides = parseSlides(deckSource ? workspaceText(deckSource) : "");
  const index = Math.max(0, Math.min(current, slides.length - 1)), slide = slides[index];
  const layout = String(app.state.settings[`tpl:${index}`] ?? "full");
  const openSource = (name: string) => {
    const binding = slideBinding(app.state.settings, name);
    setTag(name); setWorkspaceId(binding?.workspaceId ?? ""); setView(binding?.view ?? "text"); setFileId(binding?.fileId ?? "");
    picker.current?.showModal();
  };
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const name = params.get("configureSource");
    if (!name) return;
    const timer = window.setTimeout(() => window.dispatchEvent(new CustomEvent("indigoq:slide-source", { detail: { targetId: props.workspace.id, tag: name, returnEditor: params.get("returnEditor") } })), 0);
    return () => window.clearTimeout(timer);
  }, [props.workspace.id]);
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ targetId: string; tag: string; returnEditor?: string }>).detail;
      if (detail.targetId === props.workspace.id) {
        returnEditor.current = detail.returnEditor ?? null;
        const slideIndex = slides.findIndex((s) => slideBlocks(s.body).some((b) => b.kind === "source" && b.text === detail.tag));
        if (slideIndex >= 0) setCurrent(slideIndex);
        openSource(detail.tag);
      }
    };
    const bind = (event: Event) => {
      const detail = (event as CustomEvent<{ targetId: string; tag: string; binding: SlideBinding }>).detail;
      if (detail.targetId === props.workspace.id) app.setting(`binding:${detail.tag}`, JSON.stringify(detail.binding));
    };
    window.addEventListener("indigoq:slide-source", handler);
    window.addEventListener("indigoq:bind-slide-source", bind);
    return () => { window.removeEventListener("indigoq:slide-source", handler); window.removeEventListener("indigoq:bind-slide-source", bind); };
  });
  const sourceClosed = async () => {
    const editorId = returnEditor.current;
    returnEditor.current = null;
    if (!editorId) return;
    try { await flushWorkspaces(); }
    catch { app.setError("Unable to save source selection before returning to editor"); return; }
    if (window.location.pathname.startsWith("/workspace")) router.push(`/workspace/?id=${encodeURIComponent(editorId)}`);
    else window.dispatchEvent(new CustomEvent("indigoq:return-slide-editor", { detail: { editorId } }));
  };
  useEffect(() => {
    if (!presenting) return;
    const handler = (event: KeyboardEvent) => {
      if (["ArrowRight", "ArrowLeft", " ", "Enter", "Escape"].includes(event.key)) { event.preventDefault(); event.stopPropagation(); }
      if (["ArrowRight", " ", "Enter"].includes(event.key)) setCurrent((n) => Math.min(n + 1, slides.length - 1));
      if (event.key === "ArrowLeft") setCurrent((n) => Math.max(n - 1, 0));
      if (event.key === "Escape") setPresenting(false);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [presenting, slides.length]);
  useEffect(() => {
    if (!presenting) return;
    const element = presentation.current;
    const changed = () => { if (!document.fullscreenElement) setPresenting(false); };
    document.addEventListener("fullscreenchange", changed);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => {});
    };
  }, [presenting]);
  const present = (n: number) => {
    flushSync(() => { setCurrent(n); setPresenting(true); });
    const element = presentation.current;
    if (element?.requestFullscreen) void element.requestFullscreen().catch(() => app.setError("Browser fullscreen was unavailable; presentation still fills the window."));
  };
  const selected = sources.find((s) => s.id === workspaceId);
  const tags = slide ? slideBlocks(slide.body).filter((b) => b.kind === "source").map((b) => b.text) : [];
  const canvas = slide && <SlideCanvas slide={slide} layout={layout} settings={app.state.settings} sources={sources} graph={props.graph} onSource={presenting ? undefined : openSource} />;
  return <StudioShell kind="slide-show" status={`${app.status} · ${slides.length} slides`} error={app.error} actions={<>
    <button disabled={!slide} onClick={() => present(index)}>Present</button><button disabled={!slide} onClick={() => templates.current?.showModal()}>Layout</button>
  </>}>
    <div className="slideshow-settings"><label>Slide text<select aria-label="Slide text source" value={deckSource?.id ?? ""} onChange={(e) => app.setting("deckSource", e.target.value)}>{textSources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Header<input value={String(app.state.settings.headerText ?? "")} onChange={(e) => app.setting("headerText", e.target.value)} /></label><label>Footer<input value={String(app.state.settings.footerText ?? "")} onChange={(e) => app.setting("footerText", e.target.value)} /></label>
      <label>Background image URL / filename<input value={String(app.state.settings.backgroundImage ?? "")} onChange={(e) => app.setting("backgroundImage", e.target.value)} /></label>
    </div>
    <p className="tool-hint">Write sections in TextEditor using # %% Title. Separate layout regions with ---. Insert {"{{source:name}}"} anywhere and click its badge to choose connected content. Matching tags share a source; distinct names can show different content on the same slide.</p>
    <div className="slideshow-editor"><nav aria-label="Slides">{slides.map((s) => <div key={s.index} className={s.index === index ? "selected" : ""}><button onClick={() => setCurrent(s.index)} onDoubleClick={() => present(s.index)}>{s.index + 1}. {s.title}</button><button aria-label={`Layout for slide ${s.index + 1}`} onClick={() => { setCurrent(s.index); templates.current?.showModal(); }}>Layout</button></div>)}</nav><div className="slideshow-preview">{canvas && <ScaledSlide>{canvas}</ScaledSlide>}<div className="slide-source-list">{tags.map((name, i) => <button key={`${name}-${i}`} onClick={() => openSource(name)}>Source: {name}</button>)}</div></div></div>
    <dialog ref={templates} className="about-dialog slide-layout-dialog" aria-label="Choose slide layout" onKeyDown={(e) => e.stopPropagation()}><header><h2>Choose a layout</h2><button aria-label="Close layouts" onClick={() => templates.current?.close()}>×</button></header><p>All layouts support Markdown, tables, plots and images in every region.</p><div className="slide-layout-grid">{SLIDE_LAYOUTS.map((item) => <button key={item.id} aria-pressed={layout === item.id} onClick={() => { app.setting(`tpl:${index}`, item.id); templates.current?.close(); }}><div className={`layout-thumbnail layout-${item.id}`} style={{ gridTemplateColumns: item.columns, gridTemplateRows: item.rows }}>{Array.from({ length: item.columns.split(" ").length * item.rows.split(" ").length }, (_, i) => <span key={i}><strong>{["Ideas & evidence", "Connected insight", "Next steps"][i % 3]}</strong><small>▁▃▆▄▇ · Sample content</small></span>)}</div><strong>{item.name}</strong></button>)}</div></dialog>
    <dialog ref={picker} className="about-dialog slide-source-dialog" aria-label="Choose source content" onClose={() => void sourceClosed()} onKeyDown={(e) => e.stopPropagation()}><header><h2>Source: {tag}</h2><button aria-label="Close source picker" onClick={() => picker.current?.close()}>×</button></header><p>This content renders exactly at {`{{source:${tag}}}`}, independently of layout.</p>
      <label>Connected workspace<select aria-label="Connected workspace" value={workspaceId} onChange={(e) => { setWorkspaceId(e.target.value); setFileId(""); }}><option value="">Choose…</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Content view<select aria-label="Content view" value={view} onChange={(e) => setView(e.target.value as SourceView)}><option value="text">Text / Markdown</option><option value="table">Table</option><option value="bar">Bar chart from table</option><option value="line">Line plot (Math Lab / table)</option><option value="image">Published image / Python figure</option></select></label>
      {view === "image" && <label>Image<select aria-label="Source image" value={fileId} onChange={(e) => setFileId(e.target.value)}><option value="">First published image (follows new runs)</option>{selected && workspaceFiles(selected).filter((f) => f.mimeType.startsWith("image/")).map((f) => <option key={f.id} value={f.name}>{f.name}</option>)}</select></label>}
      {workspaceId && <div className="slide-source-preview"><Content binding={{ workspaceId, view, fileId }} sources={sources} graph={props.graph} /></div>}
      <button disabled={!workspaceId} onClick={() => { app.setting(`binding:${tag}`, JSON.stringify({ workspaceId, view, fileId })); picker.current?.close(); }}>Use this content</button>
    </dialog>
    {presenting && slide && createPortal(<div className="slide-presentation" ref={presentation} role="dialog" aria-label="Slide presentation"><ScaledSlide>{canvas}</ScaledSlide><button className="slide-exit" onClick={() => setPresenting(false)}>Exit · Esc</button></div>, document.body)}
  </StudioShell>;
}
