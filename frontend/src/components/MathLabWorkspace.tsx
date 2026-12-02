"use client";

import { useRef, useState } from "react";
import { connectedWorkspaces, type TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import type { MathState } from "@/lib/types";
import { parseMath } from "@/lib/mathEngine";
import { contourField } from "@/lib/contour";
import { downloadText, workspaceTable, workspaceText } from "@/lib/workspaceData";
import { connectedControls, useLiveRevision } from "@/lib/studioRuntime";
import { useToolState } from "./useToolState";
import NumberField from "./NumberField";

const EXAMPLE = "amplitude = 2\nfrequency = 1.5\ndamping = 0.15\n\ny = amplitude * exp(-damping * abs(x)) * sin(frequency * x)\ny = amplitude * cos(frequency * x)\nx = amplitude * sin(y) - 5\nx = 3 * cos(t), y = 2 * sin(t)\nr = 2.5 + 0.8 * cos(4 * theta)\nx^2 + y^2 = 9\ny < sin(x) * 1.2";
type PlotItem = { label: string; path: string; fill?: string; points: [number, number][] };
const COLORS = ["#c8a4ff", "#9cdbbd", "#f2bd78", "#86bdf6", "#f296ac"];
const DEFAULT: MathState = { kind: "math-lab", expressions: EXAMPLE, sourceId: "", parameters: {}, bounds: [-10, 10, -5, 5], xColumn: "", yColumn: "" };

function buildPlots(parsed: ReturnType<typeof parseMath>, scope: Record<string, number>, [xmin, xmax, ymin, ymax]: MathState["bounds"]): PlotItem[] {
  const px = (x: number) => (x - xmin) / (xmax - xmin) * 800;
  const py = (y: number) => 400 - (y - ymin) / (ymax - ymin) * 400;
  const trace = (points: [number, number][]) => {
    let path = "", previous: [number, number] | null = null;
    const kept: [number, number][] = [];
    for (const point of points) {
      const sx = px(point[0]), sy = py(point[1]);
      if (Number.isFinite(sx) && Number.isFinite(sy) && sx >= -800 && sx <= 1200 && sy >= -800 && sy <= 1200) {
        kept.push(point);
        const jump = previous !== null && (Math.abs(previous[0] - sx) > 400 || Math.abs(previous[1] - sy) > 400);
        path += `${previous === null || jump ? "M" : "L"}${sx.toFixed(2)},${sy.toFixed(2)} `;
        previous = [sx, sy];
      } else previous = null;
    }
    return { path, points: kept };
  };
  const sampled = (count: number, at: (step: number) => [number, number] | null) => Array.from({ length: count + 1 }, (_, i) => at(i / count)).filter((point): point is [number, number] => point !== null);
  const segmentPath = (segments: [number, number, number, number][]) => segments.map(([x1, y1, x2, y2]) => `M${px(x1).toFixed(2)} ${py(y1).toFixed(2)}L${px(x2).toFixed(2)} ${py(y2).toFixed(2)}`).join(" ");
  const tMin = Number.isFinite(scope.tmin) ? scope.tmin : 0;
  const tMax = Number.isFinite(scope.tmax) ? scope.tmax : Math.PI * 2;
  return [
    ...parsed.curves.map((curve): PlotItem => ({ label: curve.label, ...trace(sampled(800, (step) => {
      const x = xmin + (xmax - xmin) * step;
      const y = curve.evaluate({ ...scope, x });
      return Number.isFinite(y) ? [x, y] : null;
    })) })),
    ...parsed.inverse.map((plot): PlotItem => ({ label: plot.label, ...trace(sampled(800, (step) => {
      const y = ymin + (ymax - ymin) * step;
      const x = plot.evaluate({ ...scope, y });
      return Number.isFinite(x) ? [x, y] : null;
    })) })),
    ...parsed.parametric.map((plot): PlotItem => ({ label: plot.label, ...trace(sampled(1200, (step) => {
      const t = tMin + (tMax - tMin) * step;
      const x = plot.xEvaluate({ ...scope, t }), y = plot.yEvaluate({ ...scope, t });
      return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
    })) })),
    ...parsed.polar.map((plot): PlotItem => ({ label: plot.label, ...trace(sampled(1200, (step) => {
      const theta = tMin + (tMax - tMin) * step;
      const r = plot.evaluate({ ...scope, theta, t: theta });
      return Number.isFinite(r) ? [r * Math.cos(theta), r * Math.sin(theta)] : null;
    })) })),
    ...parsed.implicit.map((plot): PlotItem => {
      const contour = contourField(plot.evaluate, scope, xmin, xmax, ymin, ymax, 240, 120, false);
      return { label: plot.label, path: segmentPath(contour.segments), points: contour.segments.flatMap(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]] as [number, number][]) };
    }),
    ...parsed.regions.map((plot): PlotItem => {
      const contour = contourField(plot.evaluate, scope, xmin, xmax, ymin, ymax, 240, 120);
      return {
        label: plot.label,
        path: segmentPath(contour.segments),
        fill: contour.fills.map((polygon) => `M${polygon.map(([x, y]) => `${px(x).toFixed(2)},${py(y).toFixed(2)}`).join("L")}Z`).join(" "),
        points: contour.segments.flatMap(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]] as [number, number][]),
      };
    }),
  ];
}

export default function MathLabWorkspace({ workspace, graph, onOperation }: TypedWorkspaceProps) {
  const { state, update, status } = useToolState(workspace.tool?.kind === "math-lab" ? workspace.tool : DEFAULT, onOperation, !workspace.tool);
  const [hidden, setHidden] = useState<number[]>([]);
  const [hover, setHover] = useState<[number, number] | null>(null);
  type InspectMark = { label: string; color: string; sx: number; sy: number; wx: number; wy: number; cx: number; cy: number; tx: number; ty: number };
  const [inspects, setInspects] = useState<InspectMark[]>([]);
  const drag = useRef<{ x: number; y: number; bounds: MathState["bounds"] } | null>(null);
  const sources = connectedWorkspaces(graph, workspace.id, "incoming", "text").filter((source) => source.type !== "math-lab");
  const source = sources.find((item) => item.id === state.sourceId);
  const expressions = source ? workspaceText(source) : state.expressions;
  const parsed = parseMath(expressions);
  useLiveRevision();
  const controls = connectedControls(graph, workspace.id);
  const { parameters, bounds } = state;
  const scope = { ...Object.fromEntries(Object.entries(parsed.parameters).map(([name, value]) => [name, parameters[name]?.value ?? value])), ...Object.fromEntries(Object.entries(controls).filter(([, value]) => typeof value === "number")) } as Record<string, number>;
  const [xmin, xmax, ymin, ymax] = bounds;
  const px = (x: number) => (x - xmin) / (xmax - xmin) * 800;
  const py = (y: number) => 400 - (y - ymin) / (ymax - ymin) * 400;
  const plots = buildPlots(parsed, scope, bounds);
  const tables = connectedWorkspaces(graph, workspace.id, "incoming", "table");
  const data = tables.flatMap((item) => { const table = workspaceTable(item, graph); return table ? [table] : []; })[0] ?? null;
  const xIndex = Math.max(0, data?.columns.indexOf(state.xColumn) ?? 0);
  const yIndex = state.yColumn ? data?.columns.indexOf(state.yColumn) ?? 1 : 1;
  const scatter = data?.rows.flatMap((row) => {
    const x = Number(row[xIndex]), y = Number(row[yIndex]);
    return row[xIndex]?.trim() && row[yIndex]?.trim() && Number.isFinite(x) && Number.isFinite(y) ? [[x, y]] : [];
  }) ?? [];
  const zoom = (factor: number) => {
    const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
    const dx = Math.min(1e8, Math.max(1e-8, (xmax - xmin) * factor / 2));
    const dy = Math.min(1e8, Math.max(1e-8, (ymax - ymin) * factor / 2));
    update({ ...state, bounds: [cx - dx, cx + dx, cy - dy, cy + dy] });
  };
  const ticks = (min: number, max: number) => {
    const rough = (max - min) / 8, magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 5, 10].find((n) => n * magnitude >= rough)! * magnitude;
    return Array.from({ length: Math.min(20, Math.ceil((max - min) / step) + 1) }, (_, i) => Math.ceil(min / step) * step + i * step).filter((n) => n <= max);
  };

  return <div className="tool-workspace" onDoubleClick={(event) => event.stopPropagation()}>
    <div className="tool-toolbar"><strong>ƒ Math Lab</strong><span className="tool-badge">LIVE</span><button onClick={() => update({ ...DEFAULT })}>Example / reset</button>
      <button onClick={() => downloadText("curves.csv", "curve,x,y\n" + plots.flatMap((plot, i) => hidden.includes(i) ? [] : plot.points.map(([x, y]) => `${i + 1},${x},${y}`)).join("\n"), "text/csv")}>Export points</button></div>
    <div className="tool-scroll">
      <label className="tool-field">Equations from<select value={source?.id ?? ""} onChange={(event) => update({ ...state, sourceId: event.target.value, parameters: {} })}><option value="">This workspace</option>{sources.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {state.sourceId && !source && <p className="tool-warning">Equation source is disconnected. Showing local equations.</p>}
      <textarea className="math-expressions" aria-label="Math expressions" value={expressions} readOnly={!!source} spellCheck={false} onChange={(event) => update({ ...state, expressions: event.target.value, parameters: {} })} />
      <small className="tool-hint">One equation per line. y = f(x) · x = f(y) · parametric: x = f(t), y = g(t) · polar: r = f(theta) · implicit: f(x, y) = 0 · regions: y &lt; sin(x). Use pi, e, sin, cos, exp, sqrt, abs, log and ^. Use * for multiplication. tmin/tmax parameters set the sweep range.</small>
      {!!Object.keys(controls).length && <small className="tool-hint">Connected controls override matching parameters: {Object.entries(controls).filter(([, value]) => typeof value === "number").map(([name, value]) => `${name}=${Number(Number(value).toFixed(3))}`).join(" · ")}</small>}
      {!!parsed.errors.length && <div className="tool-error" role="alert">{parsed.errors.map((error) => <div key={error}>{error}</div>)}</div>}
      <div className="math-parameters">{Object.entries(parsed.parameters).map(([name, initial]) => {
        const radius = Math.max(1, Math.abs(initial) * 2);
        const parameter = state.parameters[name] ?? { value: initial, min: -radius, max: radius };
        const change = (patch: Partial<typeof parameter>) => update({ ...state, parameters: { ...state.parameters, [name]: { ...parameter, ...patch } } });
        return <div className="math-parameter" key={name}><label className="editor-knob"><span className="editor-knob-face" style={{ background: `conic-gradient(from 220deg, #b997ef ${Math.max(0, Math.min(1, (parameter.value - parameter.min) / (parameter.max - parameter.min))) * 280}deg, #3c4938 0deg 280deg, transparent 0)` }}><span><i>{name}</i><strong>{Number(parameter.value.toFixed(3))}</strong></span><input aria-label={`Adjust ${name}`} type="range" min={parameter.min} max={parameter.max} step={(parameter.max - parameter.min) / 1000} value={parameter.value} onChange={(event) => change({ value: Number(event.target.value) })} /></span><small>{name}</small></label>
          <div className="math-range">{(["min", "value", "max"] as const).map((field) => <label key={field}>{field}<NumberField ariaLabel={`${name} ${field}`} step="any" value={parameter[field]} min={field === "min" ? undefined : parameter.min} max={field === "max" ? undefined : parameter.max} onChange={(n) => {
            const next = { ...parameter, [field]: n };
            if (next.min < next.max) change({ ...next, value: Math.max(next.min, Math.min(next.max, next.value)) });
          }} /></label>)}</div></div>;
      })}</div>
      {data && <div className="tool-toolbar"><span>Scatter overlay</span>{["X", "Y"].map((axis) => <label key={axis}>{axis} <select aria-label={`Scatter ${axis} column`} value={data.columns[axis === "X" ? xIndex : yIndex] ?? ""} onChange={(event) => update({ ...state, [axis === "X" ? "xColumn" : "yColumn"]: event.target.value })}>{data.columns.map((column, i) => <option key={i}>{column}</option>)}</select></label>)}</div>}
      <div className="math-chart-toolbar"><button onClick={() => zoom(0.7)} aria-label="Zoom in plot">+</button><button onClick={() => zoom(1.4)} aria-label="Zoom out plot">−</button><button onClick={() => update({ ...state, bounds: DEFAULT.bounds })}>Reset view</button><span>{inspects.length ? inspects.map((m) => `${m.label} x ${m.wx.toPrecision(4)} y ${m.wy.toPrecision(4)}`).join("   ") : hover ? `x ${hover[0].toPrecision(5)} · y ${hover[1].toPrecision(5)}` : "Drag to pan · hover a curve to inspect"}</span></div>
      <svg className="math-chart" viewBox="0 0 800 400" preserveAspectRatio="none" role="img" aria-label="Interactive equation plot" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY, bounds: state.bounds }; }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => { setHover(null); setInspects([]); }} onPointerMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const sx0 = event.clientX - rect.left, sy0 = event.clientY - rect.top;
        const cx = sx0 / rect.width * 800, cy = sy0 / rect.height * 400;
        setHover([xmin + sx0 / rect.width * (xmax - xmin), ymax - sy0 / rect.height * (ymax - ymin)]);
        if (drag.current) {
          const { bounds: [a, b, c, d], x, y } = drag.current;
          const dx = (event.clientX - x) / rect.width * (b - a), dy = (event.clientY - y) / rect.height * (d - c);
          update({ ...state, bounds: [a - dx, b - dx, c + dy, d + dy] });
        } else {
          const marks: InspectMark[] = [];
          const maxDist2 = 60 * 60;
          plots.forEach((plot, i) => {
            if (hidden.includes(i)) return;
            const color = COLORS[i % COLORS.length];
            const pts = plot.points;
            let bestD = maxDist2, bsx = cx, bsy = cy, btx = 0, bty = 0;
            for (let k = 0; k + 1 < pts.length; k++) {
              const [x1, y1] = pts[k], [x2, y2] = pts[k + 1];
              const s1x = px(x1), s1y = py(y1), s2x = px(x2), s2y = py(y2);
              const dx = s2x - s1x, dy = s2y - s1y;
              const len2 = dx * dx + dy * dy;
              if (!len2) continue;
              let t = ((cx - s1x) * dx + (cy - s1y) * dy) / len2;
              if (t < 0) t = 0; else if (t > 1) t = 1;
              const nx = s1x + t * dx, ny = s1y + t * dy;
              const d2 = (cx - nx) * (cx - nx) + (cy - ny) * (cy - ny);
              if (d2 < bestD) {
                const len = Math.sqrt(len2);
                bestD = d2;
                bsx = nx; bsy = ny; btx = (dx / len) * 35; bty = (dy / len) * 35;
              }
            }
            if (bestD < maxDist2) marks.push({ label: plot.label, color, sx: bsx, sy: bsy, tx: btx, ty: bty, cx, cy, wx: xmin + bsx / 800 * (xmax - xmin), wy: ymax - bsy / 400 * (ymax - ymin) });
          });
          setInspects(marks);
        }
      }}>
        <defs><clipPath id={`plot-${workspace.id}`}><rect width="800" height="400" /></clipPath></defs>
        {ticks(xmin, xmax).map((x) => <g key={x}><path d={`M${px(x)} 0V400`} stroke="#344334" /><text x={px(x) + 4} y="390">{Number(x.toPrecision(4))}</text></g>)}
        {ticks(ymin, ymax).map((y) => <g key={y}><path d={`M0 ${py(y)}H800`} stroke="#344334" /><text x="5" y={py(y) - 5}>{Number(y.toPrecision(4))}</text></g>)}
        <g clipPath={`url(#plot-${workspace.id})`}><path d={`M${px(0)} 0V400M0 ${py(0)}H800`} stroke="#82937b" />{plots.map((plot, i) => !hidden.includes(i) && plot.fill && <path key={`fill-${i}`} d={plot.fill} fill={COLORS[i % COLORS.length]} opacity="0.22" />)}{plots.map((plot, i) => !hidden.includes(i) && <path key={i} d={plot.path} stroke={COLORS[i % COLORS.length]} strokeWidth={plot.fill ? 1.5 : 2.5} fill="none" />)}{scatter.map(([x, y], i) => <circle key={i} cx={px(x)} cy={py(y)} r="3" fill="#ffcb79" />)}        {inspects.map((mark, i) => <g key={i} stroke={mark.color} strokeWidth="1.5"><line x1={mark.cx} y1={mark.cy} x2={mark.cx} y2={mark.sy} strokeDasharray="3 3" /><line x1={mark.cx} y1={mark.sy} x2={mark.sx} y2={mark.sy} strokeDasharray="3 3" /><line x1={mark.sx - mark.tx} y1={mark.sy - mark.ty} x2={mark.sx + mark.tx} y2={mark.sy + mark.ty} /><circle cx={mark.sx} cy={mark.sy} r="3" fill={mark.color} /></g>)}</g>
      </svg>
      <div className="math-legend">{plots.map((plot, i) => <label key={i} style={{ color: COLORS[i % COLORS.length] }}><input type="checkbox" checked={!hidden.includes(i)} onChange={() => setHidden(hidden.includes(i) ? hidden.filter((n) => n !== i) : [...hidden, i])} />{plot.label}</label>)}</div>
    </div><footer className="tool-footer" role="status">{status} · {plots.length} plots · {scatter.length} data points</footer>
  </div>;
}
