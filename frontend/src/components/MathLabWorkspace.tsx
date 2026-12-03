"use client";

import { useRef, useState } from "react";
import { connectedWorkspaces, type TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import type { MathComplexState, MathFieldState, MathLinearState, MathState } from "@/lib/types";
import { compileExpression, parseMath } from "@/lib/mathEngine";
import { contourField } from "@/lib/contour";
import { FIT_OPTIONS, fitCurve, type FitResult } from "@/lib/curveFit";
import { compileComplexExpression, complex, evaluateLinearAlgebra, formatComplex, isMatrixValue, isVectorValue, linearShape, sampleVectorField, unitSquare, updateLinearAssignment, type Complex, type ComplexExpression, type FieldSample, type LinearValue } from "@/lib/linearAlgebra";
import { downloadText, workspaceTable, workspaceText } from "@/lib/workspaceData";
import { connectedControls, useLiveRevision } from "@/lib/studioRuntime";
import { useToolState } from "./useToolState";
import NumberField from "./NumberField";
import SelectionTextarea from "./SelectionTextarea";

const EXAMPLE = "amplitude = 2\nfrequency = 1.5\ndamping = 0.15\n\ny = amplitude * exp(-damping * abs(x)) * sin(frequency * x)\ny = amplitude * cos(frequency * x)\nx = amplitude * sin(y) - 5\nx = 3 * cos(t), y = 2 * sin(t)\nr = 2.5 + 0.8 * cos(4 * theta)\nx^2 + y^2 = 9\ny < sin(x) * 1.2";
type PlotItem = { label: string; path: string; fill?: string; points: [number, number][] };
const COLORS = ["#c8a4ff", "#9cdbbd", "#f2bd78", "#86bdf6", "#f296ac"];
const LINEAR_COLORS = ["#86bdf6", "#ffcb79", "#9cdbbd", "#c8a4ff", "#f296ac"];
const DEFAULT_LINEAR: MathLinearState = { text: "A = [[1, 0.5], [-0.5, 1]]\nv = [2, 1]\nA * v\ndot(v, v)\ndet(A)", visible: true, selected: "v" };
const DEFAULT_FIELD: MathFieldState = { mode: "off", fx: "-y", fy: "x", complex: "z^2", density: 16 };
const DEFAULT_COMPLEX: MathComplexState = { expression: "z^2 + 1", z: [1, 1] };
const DEFAULT: MathState = { kind: "math-lab", expressions: EXAMPLE, sourceId: "", parameters: {}, bounds: [-10, 10, -5, 5], xColumn: "", yColumn: "", fitKind: "none", linear: DEFAULT_LINEAR, field: DEFAULT_FIELD, complex: DEFAULT_COMPLEX };
const numberText = (value: number) => Number.isFinite(value) ? Number(value.toPrecision(6)).toString() : "NaN";

function arrowHead(x1: number, y1: number, x2: number, y2: number, size = 6) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const left = [x2 - size * Math.cos(angle - 0.5), y2 - size * Math.sin(angle - 0.5)];
  const right = [x2 - size * Math.cos(angle + 0.5), y2 - size * Math.sin(angle + 0.5)];
  return `M${x2.toFixed(2)} ${y2.toFixed(2)}L${left[0].toFixed(2)} ${left[1].toFixed(2)}L${right[0].toFixed(2)} ${right[1].toFixed(2)}Z`;
}

function buildPlots(parsed: ReturnType<typeof parseMath>, scope: Record<string, number>, [xmin, xmax, ymin, ymax]: MathState["bounds"], fit: FitResult | null = null): PlotItem[] {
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
    ...(fit ? [{ label: `fit: ${fit.formula}`, ...trace(sampled(800, (step) => {
      const x = xmin + (xmax - xmin) * step, y = fit.predict(x);
      return Number.isFinite(y) ? [x, y] : null;
    })) }] : []),
  ];
}

export default function MathLabWorkspace({ workspace, graph, onOperation }: TypedWorkspaceProps) {
  const { state, update, status } = useToolState(workspace.tool?.kind === "math-lab" ? workspace.tool : DEFAULT, onOperation, !workspace.tool);
  const [hidden, setHidden] = useState<number[]>([]);
  const [hover, setHover] = useState<[number, number] | null>(null);
  type InspectMark = { label: string; color: string; wx: number; wy: number };
  const [inspects, setInspects] = useState<InspectMark[]>([]);
  const drag = useRef<{ x: number; y: number; bounds: MathState["bounds"] } | null>(null);
  const linearEditor = useRef<HTMLDivElement | null>(null);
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
  const tables = connectedWorkspaces(graph, workspace.id, "incoming", "table");
  const data = tables.flatMap((item) => { const table = workspaceTable(item, graph); return table ? [table] : []; })[0] ?? null;
  const xIndex = Math.max(0, data?.columns.indexOf(state.xColumn) ?? 0);
  const yIndex = state.yColumn ? data?.columns.indexOf(state.yColumn) ?? 1 : 1;
  const scatter: [number, number][] = data?.rows.flatMap((row) => {
    const x = Number(row[xIndex]), y = Number(row[yIndex]);
    return row[xIndex]?.trim() && row[yIndex]?.trim() && Number.isFinite(x) && Number.isFinite(y) ? [[x, y] as [number, number]] : [];
  }) ?? [];
  const fitKind = state.fitKind ?? "none";
  const fit = fitKind === "none" ? null : fitCurve(scatter, fitKind);
  const fitOption = FIT_OPTIONS.find((option) => option.value === fitKind);
  const plots = buildPlots(parsed, scope, bounds, fit);
  const linear = { ...DEFAULT_LINEAR, ...(state.linear ?? {}) };
  const linearResult = evaluateLinearAlgebra(linear.text);
  const selectedVariable = linearResult.variables.find((variable) => variable.name === linear.selected) ?? linearResult.variables[0] ?? null;
  const selectedScalar = selectedVariable && typeof selectedVariable.value === "number" ? selectedVariable.value : null;
  const selectedVector = selectedVariable && isVectorValue(selectedVariable.value) ? selectedVariable.value : null;
  const selectedMatrix = selectedVariable && isMatrixValue(selectedVariable.value) ? selectedVariable.value : null;
  const linearVectors = linearResult.variables.flatMap((variable) => isVectorValue(variable.value) && variable.value.length === 2 ? [{ name: variable.name, value: [variable.value[0], variable.value[1]] as [number, number] }] : []);
  const linearMatrices = linearResult.variables.flatMap((variable) => isMatrixValue(variable.value) && variable.value.length === 2 && variable.value[0].length === 2 ? [{ name: variable.name, value: [[variable.value[0][0], variable.value[0][1]], [variable.value[1][0], variable.value[1][1]]] as [[number, number], [number, number]] }] : []);
  const applyLinearValue = (name: string, value: LinearValue) => update({ ...state, linear: { ...linear, text: updateLinearAssignment(linear.text, name, value), selected: name } });
  const selectLinearVariable = (name: string, reveal = false) => {
    update({ ...state, linear: { ...linear, selected: name } });
    if (reveal) requestAnimationFrame(() => linearEditor.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };
  const selectLinearFromTextarea = (element: HTMLTextAreaElement) => {
    const selected = element.value.slice(element.selectionStart, element.selectionEnd).trim();
    const before = element.value.slice(0, element.selectionStart).match(/[A-Za-z_]\w*$/)?.[0] ?? "";
    const after = element.value.slice(element.selectionStart).match(/^[A-Za-z_]\w*/)?.[0] ?? "";
    const token = /^[A-Za-z_]\w*$/.test(selected) ? selected : before + after;
    if (linearResult.variables.some((variable) => variable.name === token)) selectLinearVariable(token);
  };
  const field = state.field ?? DEFAULT_FIELD;
  const fieldColumns = Math.max(2, Math.min(60, Math.floor(field.density)));
  const fieldRows = Math.max(4, Math.min(60, Math.round(field.density / 2)));
  const complexScope = Object.fromEntries(Object.entries(scope).map(([name, value]) => [name, complex(value)]));
  let fieldSamples: FieldSample[] = [];
  let fieldError = "";
  let complexField: ComplexExpression | null = null;
  if (field.mode === "real") {
    try {
      const fx = compileExpression(field.fx), fy = compileExpression(field.fy);
      const center = { ...scope, x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 };
      fx(center); fy(center);
      fieldSamples = sampleVectorField((x, y) => [fx({ ...scope, x, y }), fy({ ...scope, x, y })], { xmin, xmax, ymin, ymax }, fieldColumns, fieldRows);
    } catch (reason) { fieldError = (reason as Error).message; }
  } else if (field.mode === "complex") {
    try {
      complexField = compileComplexExpression(field.complex);
      const evaluate = complexField;
      const center = complex((xmin + xmax) / 2, (ymin + ymax) / 2);
      evaluate({ ...complexScope, z: center, x: complex(center.re), y: complex(center.im) });
      fieldSamples = sampleVectorField((x, y) => {
        const value = evaluate({ ...complexScope, z: complex(x, y), x: complex(x), y: complex(y) });
        return [value.re, value.im];
      }, { xmin, xmax, ymin, ymax }, fieldColumns, fieldRows);
    } catch (reason) { fieldError = (reason as Error).message; }
  }
  const complexHover = complexField && hover ? (() => {
    try { return `z = ${formatComplex(complex(hover[0], hover[1]))} · f(z) = ${formatComplex(complexField!({ ...complexScope, z: complex(hover[0], hover[1]), x: complex(hover[0]), y: complex(hover[1]) }))}`; }
    catch { return ""; }
  })() : "";
  const maxFieldScreen = fieldSamples.reduce((max, sample) => Math.max(max, Math.hypot(sample.u * 800 / (xmax - xmin), sample.v * 400 / (ymax - ymin))), 0);
  const fieldScale = maxFieldScreen > 0 ? Math.min(800 / fieldColumns, 400 / fieldRows) * 0.85 / maxFieldScreen : 0;
  const complexCalc = state.complex ?? DEFAULT_COMPLEX;
  let complexResult: Complex | null = null;
  let complexError = "";
  try {
    complexResult = compileComplexExpression(complexCalc.expression)({ z: complex(complexCalc.z[0], complexCalc.z[1]) });
  } catch (reason) { complexError = (reason as Error).message; }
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
      <SelectionTextarea className="math-expressions" aria-label="Math expressions" value={expressions} readOnly={!!source} spellCheck={false} onChange={(event) => update({ ...state, expressions: event.target.value, parameters: {} })} />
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
      <details className="tool-details math-linear">
        <summary>Vectors &amp; matrices</summary>
        <SelectionTextarea className="math-expressions math-linear-input" aria-label="Vectors and matrices" value={linear.text} spellCheck={false} onChange={(event) => update({ ...state, linear: { ...linear, text: event.target.value } })} onClick={(event) => selectLinearFromTextarea(event.currentTarget)} onKeyUp={(event) => selectLinearFromTextarea(event.currentTarget)} onSelect={(event) => selectLinearFromTextarea(event.currentTarget)} />
        <small className="tool-hint">One statement per line. Define any variables: A = [[1, 2], [3, 4]] · v = [1, 2] · w = [3, 4]. Use +, -, *, /, dot(v, w), cross(v, w), scale(v, 2), det(A), inv(A), transpose(A), norm(v) and unit(v). Use * for multiplication.</small>
        {!!linearResult.variables.length && <small className="tool-hint">Click a variable name in the statements or its chip to edit its entries.</small>}
        {!!linearResult.variables.length && <div className="math-linear-variables">{linearResult.variables.map((variable) => <button key={variable.name} type="button" aria-pressed={variable.name === selectedVariable?.name} className={variable.name === selectedVariable?.name ? "is-active" : ""} onClick={() => selectLinearVariable(variable.name, true)}>{variable.name}<small>{linearShape(variable.value)}</small></button>)}</div>}
        {selectedVariable && <div className="math-linear-editor" ref={linearEditor} aria-label={`Edit ${selectedVariable.name}`}>
          <span className="math-linear-label">Edit {selectedVariable.name} · {linearShape(selectedVariable.value)}</span>
          {selectedScalar !== null && <label>Value<NumberField ariaLabel={`${selectedVariable.name} value`} step="any" value={selectedScalar} onChange={(next) => applyLinearValue(selectedVariable.name, next)} /></label>}
          {selectedVector && <div className="math-vector-inputs">{selectedVector.map((value, index) => <NumberField key={"vec-" + index} ariaLabel={`${selectedVariable.name} entry ${index + 1}`} step="any" value={value} onChange={(next) => { const updated = [...selectedVector]; updated[index] = next; applyLinearValue(selectedVariable.name, updated); }} />)}</div>}
          {selectedMatrix && <div className="math-matrix-inputs" style={{ gridTemplateColumns: `repeat(${selectedMatrix[0].length}, 72px)` }}>{selectedMatrix.map((row, rowIndex) => row.map((value, columnIndex) => <NumberField key={`${rowIndex}-${columnIndex}`} ariaLabel={`${selectedVariable.name} row ${rowIndex + 1} column ${columnIndex + 1}`} step="any" value={value} onChange={(next) => applyLinearValue(selectedVariable.name, selectedMatrix.map((currentRow, currentRowIndex) => currentRowIndex === rowIndex ? currentRow.map((current, currentColumnIndex) => currentColumnIndex === columnIndex ? next : current) : currentRow))} />))}</div>}
        </div>}
        {!!linearResult.errors.length && <div className="tool-error" role="alert">{linearResult.errors.map((error) => <div key={error}>{error}</div>)}</div>}
        <label className="math-check"><input type="checkbox" checked={linear.visible} onChange={(event) => update({ ...state, linear: { ...linear, visible: event.target.checked } })} /> Show vectors</label>
      </details>
      <details className="tool-details math-linear">
        <summary>2D vector field</summary>
        <div className="tool-toolbar">
          <label>Mode<select aria-label="Vector field mode" value={field.mode} onChange={(event) => update({ ...state, field: { ...field, mode: event.target.value as MathFieldState["mode"] } })}><option value="off">Off</option><option value="real">Real F(x, y)</option><option value="complex">Complex f(z)</option></select></label>
          <label>Grid<NumberField ariaLabel="Vector field grid columns" value={field.density} min={4} max={40} step={1} onChange={(value) => update({ ...state, field: { ...field, density: Math.round(value) } })} /></label>
        </div>
        {field.mode === "real" && <div className="tool-toolbar"><label>Fx <input aria-label="Vector field x component" value={field.fx} onChange={(event) => update({ ...state, field: { ...field, fx: event.target.value } })} /></label><label>Fy <input aria-label="Vector field y component" value={field.fy} onChange={(event) => update({ ...state, field: { ...field, fy: event.target.value } })} /></label></div>}
        {field.mode === "complex" && <div className="tool-toolbar"><label>f(z) <input aria-label="Complex vector field" value={field.complex} onChange={(event) => update({ ...state, field: { ...field, complex: event.target.value } })} /></label></div>}
        {field.mode === "complex" && <small className="tool-hint">Use z, x, y, i and sin, cos, exp, log, sqrt, abs, arg, conj, re, im. Example: z^2 + 1.</small>}
        {fieldError && <div className="tool-error" role="alert">{fieldError}</div>}
        {field.mode !== "off" && !fieldError && !fieldSamples.length && <p className="tool-warning">No finite vectors in this view.</p>}
        {complexHover && <small className="tool-hint">Hover: {complexHover}</small>}
      </details>
      <details className="tool-details math-linear">
        <summary>Complex numbers</summary>
        <div className="tool-toolbar"><label>f(z) <input aria-label="Complex expression" value={complexCalc.expression} onChange={(event) => update({ ...state, complex: { ...complexCalc, expression: event.target.value } })} /></label></div>
        <div className="math-linear-controls">
          <label>Re z<NumberField ariaLabel="Complex real part" step="any" value={complexCalc.z[0]} onChange={(next) => update({ ...state, complex: { ...complexCalc, z: [next, complexCalc.z[1]] } })} /></label>
          <label>Im z<NumberField ariaLabel="Complex imaginary part" step="any" value={complexCalc.z[1]} onChange={(next) => update({ ...state, complex: { ...complexCalc, z: [complexCalc.z[0], next] } })} /></label>
        </div>
        {complexError ? <div className="tool-error" role="alert">{complexError}</div> : complexResult && <code className="math-linear-result">z = {formatComplex(complex(complexCalc.z[0], complexCalc.z[1]))} · f(z) = {formatComplex(complexResult)} · |f(z)| = {numberText(Math.hypot(complexResult.re, complexResult.im))} · arg = {numberText(Math.atan2(complexResult.im, complexResult.re))}</code>}
        <small className="tool-hint">Use z, i, pi, e and sin, cos, exp, log, sqrt, abs, arg, conj, re, im.</small>
      </details>
      {data && <div className="tool-toolbar"><span>Scatter overlay</span>{["X", "Y"].map((axis) => <label key={axis}>{axis} <select aria-label={`Scatter ${axis} column`} value={data.columns[axis === "X" ? xIndex : yIndex] ?? ""} onChange={(event) => update({ ...state, [axis === "X" ? "xColumn" : "yColumn"]: event.target.value })}>{data.columns.map((column, i) => <option key={"column-" + i}>{column}</option>)}</select></label>)}<label>Fit <select aria-label="Curve fit" value={fitKind} onChange={(event) => update({ ...state, fitKind: event.target.value as MathState["fitKind"] })}>{FIT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label></div>}
      {data && fitKind !== "none" && <div className="math-fit">
        {fit ? <>
          <div className="math-fit-summary"><strong>{fit.label} fit</strong><span>R² {numberText(fit.r2)} · {fit.points} points</span></div>
          <code className="math-fit-formula">{fit.formula}</code>
          <code className="math-fit-code">{fit.code}</code>
          <div className="math-fit-actions"><button onClick={() => { void navigator.clipboard?.writeText(fit.formula).catch(() => {}); }}>Copy equation</button><button onClick={() => { void navigator.clipboard?.writeText(fit.code).catch(() => {}); }}>Copy code</button></div>
        </> : <p className="tool-warning">This fit needs at least {fitOption?.minPoints ?? 2} valid points within the model&apos;s domain (for example y &gt; 0 for exponential and x &gt; 0 for power/log).</p>}
      </div>}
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
            let bestD = maxDist2, bsx = cx, bsy = cy;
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
                bestD = d2;
                bsx = nx; bsy = ny;
              }
            }
            if (bestD < maxDist2) marks.push({ label: plot.label, color, wx: xmin + bsx / 800 * (xmax - xmin), wy: ymax - bsy / 400 * (ymax - ymin) });
          });
          setInspects(marks);
        }
      }}>
        <defs><clipPath id={`plot-${workspace.id}`}><rect width="800" height="400" /></clipPath></defs>
        {ticks(xmin, xmax).map((x) => <g key={`x-${x}`}><path d={`M${px(x)} 0V400`} stroke="#344334" /><text x={px(x) + 4} y="390">{Number(x.toPrecision(4))}</text></g>)}
        {ticks(ymin, ymax).map((y) => <g key={`y-${y}`}><path d={`M0 ${py(y)}H800`} stroke="#344334" /><text x="5" y={py(y) - 5}>{Number(y.toPrecision(4))}</text></g>)}
        <g clipPath={`url(#plot-${workspace.id})`}><path d={`M${px(0)} 0V400M0 ${py(0)}H800`} stroke="#82937b" />{plots.map((plot, i) => !hidden.includes(i) && plot.fill && <path key={`fill-${i}`} d={plot.fill} fill={COLORS[i % COLORS.length]} opacity="0.22" />)}{plots.map((plot, i) => !hidden.includes(i) && <path key={`plot-${i}`} d={plot.path} stroke={COLORS[i % COLORS.length]} strokeWidth={plot.fill ? 1 : 1.4} fill="none" />)}{scatter.map(([x, y], i) => <circle key={`scatter-${i}`} cx={px(x)} cy={py(y)} r="3" fill="#ffcb79" />)}
          {fieldSamples.map((sample, i) => {
            const x1 = px(sample.x), y1 = py(sample.y), x2 = px(sample.x + sample.u * fieldScale), y2 = py(sample.y + sample.v * fieldScale);
            if (!Number.isFinite(x2) || !Number.isFinite(y2) || Math.hypot(x2 - x1, y2 - y1) < 0.5) return null;
            return <g key={`field-${i}`} stroke="#9cdbbd" strokeWidth="1.1" opacity="0.7"><line x1={x1} y1={y1} x2={x2} y2={y2} /><path d={arrowHead(x1, y1, x2, y2, 4)} fill="#9cdbbd" stroke="none" /></g>;
          })}
          {linear.visible && <>
            {linearMatrices.map(({ name, value }, index) => {
              const color = LINEAR_COLORS[index % LINEAR_COLORS.length];
              const corners = unitSquare([value[0][0], value[0][1], value[1][0], value[1][1]]);
              const active = name === selectedVariable?.name;
              return <g key={`linear-matrix-${name}`} className="math-linear-mark" role="button" tabIndex={0} aria-label={`Select matrix ${name}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); selectLinearVariable(name, true); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectLinearVariable(name, true); } }}>
                <path d={`M${corners.map(([x, y]) => `${px(x).toFixed(2)} ${py(y).toFixed(2)}`).join("L")}Z`} fill={color} fillOpacity={active ? 0.14 : 0.08} stroke={color} strokeOpacity={active ? 0.95 : 0.5} strokeWidth={active ? 2.2 : 1} strokeDasharray="5 4" />
                <text x={px(corners[2][0]) + 6} y={py(corners[2][1]) - 6} fill={color} fontWeight={active ? 700 : 400}>{name}</text>
              </g>;
            })}
            {linearVectors.map(({ name, value }, index) => {
              const color = LINEAR_COLORS[(linearMatrices.length + index) % LINEAR_COLORS.length];
              const active = name === selectedVariable?.name;
              return <g key={`linear-vector-${name}`} className="math-linear-mark" role="button" tabIndex={0} aria-label={`Select vector ${name}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); selectLinearVariable(name, true); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectLinearVariable(name, true); } }}>
                <line x1={px(0)} y1={py(0)} x2={px(value[0])} y2={py(value[1])} stroke={color} strokeWidth={active ? 1.6 : 1} strokeDasharray="5 4" />
                <line x1={px(0)} y1={py(0)} x2={px(value[0])} y2={py(value[1])} stroke="transparent" strokeWidth="12" pointerEvents="stroke" />
                <path d={arrowHead(px(0), py(0), px(value[0]), py(value[1]), active ? 5 : 4)} fill={color} />
                <text x={px(value[0]) + 6} y={py(value[1]) - 6} fill={color} fontWeight={active ? 700 : 400}>{name}</text>
              </g>;
            })}
          </>}
          {hover && <g stroke="#a3b197" strokeWidth="0.75" strokeDasharray="2 4" opacity="0.8" pointerEvents="none"><line x1={px(hover[0])} y1="0" x2={px(hover[0])} y2="400" /><line x1="0" y1={py(hover[1])} x2="800" y2={py(hover[1])} /></g>}</g>
      </svg>
      <div className="math-legend">{plots.map((plot, i) => <label key={"legend-" + i} style={{ color: COLORS[i % COLORS.length] }}><input type="checkbox" checked={!hidden.includes(i)} onChange={() => setHidden(hidden.includes(i) ? hidden.filter((n) => n !== i) : [...hidden, i])} />{plot.label}</label>)}</div>
    </div><footer className="tool-footer" role="status">{status} · {plots.length} plots · {scatter.length} data points</footer>
  </div>;
}
