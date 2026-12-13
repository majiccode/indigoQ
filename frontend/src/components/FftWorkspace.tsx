"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TableState } from "@/lib/types";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { getAnalyser } from "@/lib/audioRuntime";
import { fftMagnitude, numbersFromTable, numbersFromText } from "@/lib/fft";
import { workspaceTable, workspaceText } from "@/lib/workspaceData";
import { SourceSelect, StudioShell, useStudio } from "./StudioKit";

const FFT_SIZES = [1024, 2048, 4096] as const;

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : "Something went wrong";
}

function sourceSamples(source: TypedWorkspaceProps["graph"]["workspaces"][number] | undefined, graph: TypedWorkspaceProps["graph"]) {
  if (!source || source.type === "chiptune") return new Float32Array(0);
  const table = workspaceTable(source, graph);
  if (table) {
    const values = numbersFromTable(table.rows, table.columns);
    if (values.length >= 2) return values;
  }
  return numbersFromText(workspaceText(source));
}

export default function FftWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "fft");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const source = app.sources.find((item) => item.id === app.state.settings.sourceId) ?? app.sources[0];
  const numeric = useMemo(() => sourceSamples(source, props.graph), [source, props.graph]);
  const sourceRef = useRef({ id: "", name: "", audioOnly: false, samples: new Float32Array(0) });
  const fftSize = FFT_SIZES.includes(Number(app.state.settings.fftSize) as (typeof FFT_SIZES)[number]) ? Number(app.state.settings.fftSize) : 2048;
  const smoothing = clamp(Number(app.state.settings.smoothing ?? 0.6), 0, 0.95);
  const scale = app.state.settings.scale === "linear" ? "linear" : "log";
  const minFreq = clamp(Number(app.state.settings.minFreq ?? 40) || 40, 20, 20000);
  const maxFreq = clamp(Number(app.state.settings.maxFreq ?? 16000) || 16000, minFreq + 10, 22050);

  useEffect(() => {
    sourceRef.current = { id: source?.id ?? "", name: source?.name ?? "", audioOnly: source?.type === "chiptune", samples: numeric };
  }, [source, numeric]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let frame = 0;
    let smoothed = new Float32Array(0);
    let peaks = new Float32Array(0);

    const draw = () => {
      const info = sourceRef.current;
      const live = info.id ? getAnalyser(info.id) : null;
      let samples: Float32Array<ArrayBuffer> | null = null;
      let rate = 22050;
      if (live) {
        samples = new Float32Array(live.analyser.fftSize);
        live.analyser.getFloatTimeDomainData(samples);
        rate = live.sampleRate;
      } else if (!info.audioOnly && info.samples.length >= 2) {
        samples = info.samples;
      }

      const width = canvas.width;
      const height = canvas.height;
      const background = context.createLinearGradient(0, 0, 0, height);
      background.addColorStop(0, "#081417");
      background.addColorStop(1, "#0d1f22");
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);

      if (!samples || samples.length < 2) {
        context.fillStyle = "#86a79b";
        context.font = "14px ui-monospace, monospace";
        const text = info.audioOnly ? "Press ▶ Play in the connected Chiptune workspace" : info.id ? "Waiting for numeric samples" : "Wire Chiptune audio, a table, or numeric text into this workspace";
        context.fillText(text, 20, height / 2);
        frame = requestAnimationFrame(draw);
        return;
      }

      const magnitude = fftMagnitude(samples, fftSize);
      const top = 28;
      const bottom = 26;
      const plotHeight = height - top - bottom;
      const bars = Math.max(32, Math.min(160, Math.floor(width / 5)));
      if (smoothed.length !== bars) {
        smoothed = new Float32Array(bars);
        peaks = new Float32Array(bars);
      }
      const gap = 2;
      const barWidth = Math.max(1, (width - (bars - 1) * gap) / bars);
      let maximum = 0;
      for (const value of magnitude) if (value > maximum) maximum = value;
      if (maximum <= 0) maximum = 1;

      context.strokeStyle = "rgba(126, 190, 170, 0.14)";
      context.fillStyle = "rgba(126, 190, 170, 0.4)";
      context.font = "10px ui-monospace, monospace";
      context.lineWidth = 1;
      for (const decibels of [-20, -40, -60, -80]) {
        const y = top + plotHeight * (1 - (decibels + 90) / 90);
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
        context.fillText(`${decibels} dB`, 5, y - 3);
      }
      for (const frequency of [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
        if (frequency < minFreq || frequency > maxFreq) continue;
        const ratio = scale === "log" ? Math.log(frequency / minFreq) / Math.log(maxFreq / minFreq) : (frequency - minFreq) / (maxFreq - minFreq);
        const x = ratio * width;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, top + plotHeight);
        context.stroke();
        context.fillStyle = "rgba(126, 190, 170, 0.5)";
        context.fillText(frequency >= 1000 ? `${frequency / 1000}k` : String(frequency), Math.min(width - 26, x + 3), height - 10);
      }

      for (let index = 0; index < bars; index++) {
        const fraction = bars === 1 ? 0 : index / (bars - 1);
        const frequency = scale === "log" ? minFreq * (maxFreq / minFreq) ** fraction : minFreq + (maxFreq - minFreq) * fraction;
        const bin = Math.round((frequency / (rate / 2)) * (magnitude.length - 1));
        const raw = magnitude[clamp(bin, 0, magnitude.length - 1)] / (live ? 1 : maximum);
        const decibels = 20 * Math.log10(raw + 1e-9);
        const level = clamp((decibels + 90) / 90, 0, 1);
        smoothed[index] = smoothed[index] * smoothing + level * (1 - smoothing);
        const value = smoothed[index];
        peaks[index] = Math.max(value, peaks[index] - 0.006);
        const barHeight = value * plotHeight;
        const x = index * (barWidth + gap);
        const y = top + plotHeight - barHeight;
        const hue = 185 + fraction * 115;
        const gradient = context.createLinearGradient(0, top + plotHeight, 0, top);
        gradient.addColorStop(0, `hsl(${hue} 85% 30%)`);
        gradient.addColorStop(0.55, `hsl(${hue} 90% 56%)`);
        gradient.addColorStop(1, `hsl(${Math.min(330, hue + 30)} 95% 72%)`);
        context.fillStyle = gradient;
        context.fillRect(x, y, barWidth, barHeight);
        const peakY = top + plotHeight - peaks[index] * plotHeight;
        context.fillStyle = `hsl(${hue} 95% 80%)`;
        context.fillRect(x, peakY, barWidth, 2);
      }

      context.fillStyle = live ? "#7be0c0" : "#e2bd5a";
      context.font = "11px ui-monospace, monospace";
      context.fillText(`${live ? "LIVE" : "STATIC"} · ${(rate / 1000).toFixed(1)} kHz · ${fftSize}-point FFT · ${info.name || "input"}`, 8, 17);
      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [fftSize, smoothing, scale, minFreq, maxFreq]);

  const publish = () => {
    setError("");
    setNotice("");
    try {
      const info = sourceRef.current;
      const live = info.id ? getAnalyser(info.id) : null;
      let samples: Float32Array<ArrayBuffer> | null = null;
      let rate = 22050;
      if (live) {
        samples = new Float32Array(live.analyser.fftSize);
        live.analyser.getFloatTimeDomainData(samples);
        rate = live.sampleRate;
      } else if (!info.audioOnly && info.samples.length >= 2) {
        samples = info.samples;
      }
      if (!samples) throw new Error("No samples to analyze yet. Press Play in Chiptune or connect a numeric source.");
      const magnitude = fftMagnitude(samples, fftSize);
      const stride = Math.max(1, Math.floor(magnitude.length / 128));
      const rows: string[][] = [];
      for (let bin = 0; bin < magnitude.length; bin += stride) {
        rows.push([(bin * rate / fftSize).toFixed(1), (20 * Math.log10(magnitude[bin] + 1e-9)).toFixed(2)]);
      }
      const table: TableState = { kind: "data-table", columns: ["frequency_hz", "level_db"], rows };
      app.patch({ table, output: `FFT ${fftSize} bins at ${rate} Hz from ${info.name || "input"}` });
      setNotice("Published spectrum table");
    } catch (reason) {
      setError(message(reason));
    }
  };

  const status = source
    ? `${source.name} · ${fftSize}-point ${scale} FFT · ${smoothing.toFixed(2)} smoothing`
    : "No connected source";

  return <StudioShell kind="fft" status={notice || status} error={app.error || error}>
    <div className="tool-toolbar">
      <SourceSelect sources={app.sources} value={String(app.state.settings.sourceId ?? "")} onChange={(id) => app.setting("sourceId", id)} />
      <label>FFT<select aria-label="FFT size" value={fftSize} onChange={(event) => app.setting("fftSize", Number(event.target.value))}>{FFT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
      <label>Scale<select aria-label="Frequency scale" value={scale} onChange={(event) => app.setting("scale", event.target.value)}><option value="log">Log</option><option value="linear">Linear</option></select></label>
      <label>Smoothing<input aria-label="Smoothing" type="range" min={0} max={0.95} step={0.01} value={smoothing} onChange={(event) => app.setting("smoothing", Number(event.target.value))} /></label>
      <label>Min Hz<input aria-label="Minimum frequency" type="number" min={20} max={20000} step={10} value={minFreq} onChange={(event) => app.setting("minFreq", Number(event.target.value))} /></label>
      <label>Max Hz<input aria-label="Maximum frequency" type="number" min={30} max={22050} step={10} value={maxFreq} onChange={(event) => app.setting("maxFreq", Number(event.target.value))} /></label>
      <button type="button" onClick={publish}>Publish spectrum</button>
    </div>
    <canvas className="studio-visual" ref={canvasRef} width={720} height={340} aria-label="Fast Fourier transform spectrum" />
    <small className="tool-hint">Wire <strong>Chiptune</strong> (or another live <code>audio</code> source) here and press Play for a realtime spectrum, or wire a table/text of numbers for a static FFT. Bars use a Hann window and dB scaling; <strong>Publish spectrum</strong> saves a frequency/level table and text summary for downstream workspaces. Audio is read through an in-page analyser, so no audio is uploaded or persisted.</small>
  </StudioShell>;
}
