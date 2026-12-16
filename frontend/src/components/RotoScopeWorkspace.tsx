"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { ContentEntry } from "@/lib/types";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { connectedWorkspaces } from "@/lib/workspaceRegistry";
import { workspaceFiles } from "@/lib/workspaceData";
import { studioRequest } from "@/lib/studioApi";
import { isVideo } from "@/lib/media";
import {
  ROTOSCOPE_MIME,
  ROTOSCOPE_PALETTE,
  analysisTrackPolygonsAt,
  buildAnimationFromAnalysis,
  buildStandalonePlayer,
  dataUrlBytes,
  decodeRotoscope,
  drawRotoscope,
  encodeRotoscope,
  rotoscopeDataUrl,
  sanitizeFileBase,
} from "@/lib/rotoscope";
import type { RotoscopeAnalysis, RotoscopeAnimation, RotoscopePolygons } from "@/lib/rotoscope";
import { StudioShell, useStudio } from "./StudioKit";
import FileDropArea from "./FileDropArea";

const MAX_FILE_BYTES = 100_000_000;
const MIN_CLIP_SECONDS = 0.05;

type TimelineDragMode = "scrub" | "move" | "start" | "end";

type TimelineDragState = {
  mode: TimelineDragMode;
  pointerId: number;
  grabTime: number;
  start: number;
  end: number;
};

type TimelineClip = {
  start: number;
  end: number;
  onChange: (start: number, end: number, previewTime?: number) => void;
  onSetIn: () => void;
  onSetOut: () => void;
  onFull: () => void;
};

function clampTime(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return minutes > 0 ? `${minutes}:${rest.toFixed(2).padStart(5, "0")}` : `${rest.toFixed(2)}s`;
}

function formatTickLabel(seconds: number, step: number): string {
  if (step < 1) return `${seconds.toFixed(step < 0.25 ? 2 : 1)}s`;
  if (seconds >= 60) {
    const minutes = Math.floor(seconds / 60);
    const rest = Math.round(seconds - minutes * 60);
    return `${minutes}:${String(rest).padStart(2, "0")}`;
  }
  return `${Math.round(seconds)}s`;
}

function buildTimelineTicks(duration: number) {
  if (!(duration > 0)) return [];
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const target = duration / 8;
  const step = steps.find((candidate) => candidate >= target) ?? steps[steps.length - 1];
  const count = Math.floor(duration / step + 1e-6);
  const ticks: { time: number; percent: number; label: string }[] = [];
  for (let index = 0; index <= count; index += 1) {
    const time = index * step;
    ticks.push({
      time,
      percent: (time / duration) * 100,
      label: formatTickLabel(time, step),
    });
  }
  return ticks;
}

function RotoTimeline({
  duration,
  time,
  playing,
  onTogglePlay,
  onSeek,
  onScrubStart,
  clip,
  loop,
  label = "Video timeline",
}: {
  duration: number;
  time: number;
  playing: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onScrubStart?: () => void;
  clip?: TimelineClip;
  loop?: { value: boolean; onChange: (value: boolean) => void };
  label?: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<TimelineDragState | null>(null);
  const [dragMode, setDragMode] = useState<TimelineDragMode | null>(null);
  const ticks = useMemo(() => buildTimelineTicks(duration), [duration]);
  const hasDuration = duration > 0;
  const minClip = hasDuration ? Math.min(MIN_CLIP_SECONDS, duration) : MIN_CLIP_SECONDS;
  const windowStart = clip
    ? hasDuration
      ? clampTime(clip.start, 0, Math.max(0, duration - minClip))
      : clip.start
    : 0;
  const windowEnd = clip
    ? hasDuration
      ? clampTime(clip.end, windowStart + minClip, duration)
      : clip.end
    : duration;
  const startPercent = hasDuration ? (windowStart / duration) * 100 : 0;
  const endPercent = hasDuration ? (windowEnd / duration) * 100 : 100;
  const playheadPercent = hasDuration ? (clampTime(time, 0, duration) / duration) * 100 : 0;

  const timeAtClientX = (clientX: number) => {
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || !hasDuration) return 0;
    return clampTime(((clientX - rect.left) / rect.width) * duration, 0, duration);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragMode(null);
    if (railRef.current?.hasPointerCapture(event.pointerId)) {
      railRef.current.releasePointerCapture(event.pointerId);
    }
  };

  const beginHandleDrag = (mode: "move" | "start" | "end", event: ReactPointerEvent<HTMLElement>) => {
    if (!clip || !hasDuration || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const focusTarget = mode === "move" ? railRef.current : event.currentTarget;
    focusTarget?.focus({ preventScroll: true });
    railRef.current?.setPointerCapture(event.pointerId);
    const grabTime = timeAtClientX(event.clientX);
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      grabTime,
      start: windowStart,
      end: windowEnd,
    };
    setDragMode(mode);
    onScrubStart?.();
    if (mode === "start") onSeek(windowStart);
    else if (mode === "end") onSeek(windowEnd);
    else onSeek(clampTime(grabTime, windowStart, windowEnd));
  };

  const handleRailPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!hasDuration || event.button !== 0) return;
    event.preventDefault();
    railRef.current?.focus({ preventScroll: true });
    railRef.current?.setPointerCapture(event.pointerId);
    const nextTime = timeAtClientX(event.clientX);
    dragRef.current = {
      mode: "scrub",
      pointerId: event.pointerId,
      grabTime: nextTime,
      start: windowStart,
      end: windowEnd,
    };
    setDragMode("scrub");
    onScrubStart?.();
    onSeek(nextTime);
  };

  const handleRailPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !hasDuration) return;
    const pointerTime = timeAtClientX(event.clientX);
    if (drag.mode === "scrub") {
      onSeek(pointerTime);
      return;
    }
    if (!clip) return;
    if (drag.mode === "start") {
      const nextStart = clampTime(pointerTime, 0, drag.end - minClip);
      clip.onChange(nextStart, drag.end, nextStart);
      return;
    }
    if (drag.mode === "end") {
      const nextEnd = clampTime(pointerTime, drag.start + minClip, duration);
      clip.onChange(drag.start, nextEnd, nextEnd);
      return;
    }
    const clipDuration = drag.end - drag.start;
    const grabOffset = clampTime(drag.grabTime - drag.start, 0, clipDuration);
    const nextStart = clampTime(pointerTime - grabOffset, 0, Math.max(0, duration - clipDuration));
    const nextEnd = nextStart + clipDuration;
    clip.onChange(nextStart, nextEnd, clampTime(pointerTime, nextStart, nextEnd));
  };

  const handleRailKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!hasDuration) return;
    const key = event.key;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      const step = Math.min(event.shiftKey ? 1 : 0.1, duration);
      onSeek(time + (key === "ArrowLeft" ? -step : step));
      event.preventDefault();
      return;
    }
    if (key === "Home" || key === "End") {
      onSeek(key === "Home" ? 0 : duration);
      event.preventDefault();
      return;
    }
    if (key === " ") {
      onTogglePlay();
      event.preventDefault();
      return;
    }
    const lower = key.toLowerCase();
    if (clip && lower === "i") {
      clip.onSetIn();
      event.preventDefault();
    } else if (clip && lower === "o") {
      clip.onSetOut();
      event.preventDefault();
    }
  };

  const handleHandleKeyDown = (mode: "start" | "end", event: ReactKeyboardEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!clip || !hasDuration) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const step = Math.min(event.shiftKey ? 1 : 0.1, duration);
    const delta = event.key === "ArrowLeft" ? -step : step;
    event.preventDefault();
    if (mode === "start") {
      const nextStart = clampTime(windowStart + delta, 0, windowEnd - minClip);
      clip.onChange(nextStart, windowEnd, nextStart);
    } else {
      const nextEnd = clampTime(windowEnd + delta, windowStart + minClip, duration);
      clip.onChange(windowStart, nextEnd, nextEnd);
    }
  };

  const clipLabel = clip
    ? `${(windowEnd - windowStart).toFixed(2)} s · in ${formatTimecode(windowStart)} · out ${formatTimecode(windowEnd)}`
    : "";

  return (
    <div className={`rotoscope-timeline${clip ? "" : " is-playback"}`}>
      <div className="rotoscope-timeline-bar">
        <div className="rotoscope-timeline-title">
          <strong>{clip ? "Clip timeline" : "Playback timeline"}</strong>
          <span className="rotoscope-timecode">
            {formatTimecode(time)} <i>/</i> {formatTimecode(duration)}
          </span>
        </div>
        <div className="rotoscope-timeline-actions">
          <button type="button" onClick={onTogglePlay} disabled={!hasDuration}>
            {playing ? "Pause" : "Play"}
          </button>
          {clip && (
            <>
              <button type="button" onClick={clip.onSetIn} disabled={!hasDuration} title="Set clip start at playhead (I)">Set in</button>
              <button type="button" onClick={clip.onSetOut} disabled={!hasDuration} title="Set clip end at playhead (O)">Set out</button>
              <button type="button" onClick={clip.onFull} disabled={!hasDuration}>Full clip</button>
            </>
          )}
          {loop && (
            <label className="rotoscope-loop-check">
              <input type="checkbox" checked={loop.value} onChange={(event) => loop.onChange(event.target.checked)} /> Loop
            </label>
          )}
        </div>
      </div>

      <div className="rotoscope-ruler" aria-hidden>
        {ticks.map((tick, index) => (
          <span
            key={tick.time}
            className={`rotoscope-ruler-tick${index === 0 ? " is-start" : ""}${index === ticks.length - 1 && tick.percent > 92 ? " is-end" : ""}`}
            style={{ left: `${tick.percent}%` }}
          >
            {tick.label}
          </span>
        ))}
      </div>

      <div
        ref={railRef}
        className={`rotoscope-editor-rail${dragMode ? ` is-${dragMode}` : ""}${hasDuration ? "" : " is-disabled"}`}
        role="slider"
        tabIndex={hasDuration ? 0 : -1}
        aria-label={label}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 100) / 100}
        aria-valuenow={Math.round(clampTime(time, 0, duration) * 100) / 100}
        aria-valuetext={formatTimecode(time)}
        aria-disabled={!hasDuration}
        onPointerDown={handleRailPointerDown}
        onPointerMove={handleRailPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={() => {
          dragRef.current = null;
          setDragMode(null);
        }}
        onKeyDown={handleRailKeyDown}
      >
        {clip && (
          <>
            <div className="rotoscope-editor-dim" style={{ left: 0, width: `${Math.max(0, startPercent)}%` }} />
            <div className="rotoscope-editor-dim" style={{ left: `${Math.min(100, endPercent)}%`, width: `${Math.max(0, 100 - endPercent)}%` }} />
            <div
              className="rotoscope-editor-selection"
              style={{ left: `${startPercent}%`, width: `${Math.max(0, endPercent - startPercent)}%` }}
              onPointerDown={(event) => beginHandleDrag("move", event)}
            >
              <span className="rotoscope-editor-clip-label">{clipLabel}</span>
              <button
                type="button"
                className="rotoscope-editor-handle is-start"
                aria-label="Clip start handle"
                disabled={!hasDuration}
                role="slider"
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration * 100) / 100}
                aria-valuenow={Math.round(windowStart * 100) / 100}
                aria-valuetext={`In ${formatTimecode(windowStart)}`}
                title="Drag to trim clip start"
                onPointerDown={(event) => beginHandleDrag("start", event)}
                onKeyDown={(event) => handleHandleKeyDown("start", event)}
              />
              <button
                type="button"
                className="rotoscope-editor-handle is-end"
                aria-label="Clip end handle"
                disabled={!hasDuration}
                role="slider"
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration * 100) / 100}
                aria-valuenow={Math.round(windowEnd * 100) / 100}
                aria-valuetext={`Out ${formatTimecode(windowEnd)}`}
                title="Drag to trim clip end"
                onPointerDown={(event) => beginHandleDrag("end", event)}
                onKeyDown={(event) => handleHandleKeyDown("end", event)}
              />
            </div>
          </>
        )}
        <div className="rotoscope-editor-playhead" style={{ left: `${playheadPercent}%` }} aria-hidden>
          <span className="rotoscope-editor-playhead-head" />
        </div>
      </div>

      {clip && (
        <>
          <div className="rotoscope-clip-readout">
            <span><i className="rotoscope-readout-dot is-in" />In <strong>{formatTimecode(windowStart)}</strong></span>
            <span><i className="rotoscope-readout-dot is-out" />Out <strong>{formatTimecode(windowEnd)}</strong></span>
            <span>Window <strong>{Math.max(0, windowEnd - windowStart).toFixed(2)} s</strong></span>
          </div>
          <small className="tool-hint">
            Click or drag the track to scrub. Drag the purple clip to move it, drag its edge handles to trim, or press <kbd>I</kbd> / <kbd>O</kbd> at the playhead. <kbd>Space</kbd> plays; arrows nudge.
          </small>
        </>
      )}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function toDataUrl(url: string): Promise<string> {
  if (url.startsWith("data:")) return url;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to read video (${response.status})`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Unable to read video"));
    reader.readAsDataURL(blob);
  });
}

function drawOverlay(
  context: CanvasRenderingContext2D,
  polygons: RotoscopePolygons,
  color: string,
  selected: boolean,
) {
  context.beginPath();
  for (const ring of polygons) {
    if (!ring.length) continue;
    context.moveTo(ring[0][0], ring[0][1]);
    for (let index = 1; index < ring.length; index++) context.lineTo(ring[index][0], ring[index][1]);
    context.closePath();
  }
  context.save();
  context.lineWidth = selected ? 2.5 : 1.2;
  context.setLineDash(selected ? [] : [5, 4]);
  context.strokeStyle = color;
  context.globalAlpha = selected ? 0.95 : 0.45;
  if (selected) {
    context.fillStyle = color;
    context.globalAlpha = 0.22;
    context.fill("evenodd");
    context.globalAlpha = 0.95;
  }
  context.stroke();
  context.restore();
}

export default function RotoScopeWorkspace(props: TypedWorkspaceProps) {
  const { workspace, graph, onOperation } = props;
  const app = useStudio(props, "rotoscope");
  const localSourceId = `${workspace.id}-source`;
  const rotoId = `${workspace.id}-roto`;
  const playerId = `${workspace.id}-player`;
  const videoRef = useRef<HTMLVideoElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const rotoCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [sourcePlaying, setSourcePlaying] = useState(false);
  const [analysis, setAnalysis] = useState<RotoscopeAnalysis | null>(null);
  const [analysisScope, setAnalysisScope] = useState<"frame" | "window">("frame");
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [animation, setAnimation] = useState<RotoscopeAnimation | null>(null);
  const [animationError, setAnimationError] = useState("");
  const [view, setView] = useState<"source" | "overlay" | "rotoscope">(() =>
    (app.state.files ?? []).some((file) => file.id === rotoId || file.name.endsWith(".roto")) ? "rotoscope" : "source",
  );
  const [playing, setPlaying] = useState(true);
  const [playTime, setPlayTime] = useState(0);
  const [loop, setLoop] = useState(true);
  const playTimeRef = useRef(0);
  const playingRef = useRef(playing);
  const loopRef = useRef(loop);

  const fileList = app.state.files ?? [];
  const localSource = fileList.find((file) => file.id === localSourceId);
  const rotoFile = fileList.find((file) => file.id === rotoId || file.name.endsWith(".roto"));
  const rotoDataUrl = rotoFile?.dataUrl ?? "";
  const outputs = connectedWorkspaces(graph, workspace.id, "outgoing", "files").filter(
    (item) => item.type === "content-source",
  );
  const inputFiles = useMemo(() => {
    const connected = app.sources.flatMap((source) =>
      workspaceFiles(source)
        .filter((file) => isVideo(file))
        .map((file) => ({
          key: `${source.id}|${file.id}`,
          label: `${source.name} / ${file.name}`,
          file,
        })),
    );
    const local = localSource && isVideo(localSource)
      ? [{ key: `local|${localSource.id}`, label: `Local / ${localSource.name}`, file: localSource }]
      : [];
    return [...local, ...connected];
  }, [app.sources, localSource]);
  const activeEntry = inputFiles.find((item) => item.key === app.state.settings.file) ?? inputFiles[0];
  const sourceKey = activeEntry?.key ?? "";
  const videoUrl = activeEntry?.file.dataUrl ?? "";
  const numericSetting = (key: string, fallback: number, min: number, max: number) => {
    const value = Number(app.state.settings[key]);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  const sampleFps = numericSetting("sampleFps", 12, 1, 30);
  const maxEdge = numericSetting("maxEdge", 480, 120, 960);
  const sensitivity = numericSetting("sensitivity", 28, 1, 120);
  const simplification = numericSetting("simplification", 1.5, 0, 10);
  const minArea = numericSetting("minArea", 80, 1, 100_000);
  const focusX = numericSetting("focusX", 50, 0, 100);
  const focusY = numericSetting("focusY", 52, 0, 100);
  const focusWidth = numericSetting("focusWidth", 40, 5, 100);
  const focusHeight = numericSetting("focusHeight", 90, 5, 100);
  const subjectThreshold = numericSetting("subjectThreshold", 0.8, 0.1, 2.5);
  const centerBias = numericSetting("centerBias", 5, 0, 20);
  const mode = app.state.settings.mode === "edges" ? "edges" : "motion";
  const stabilize = app.state.settings.stabilize !== false;
  const rawStart = Math.max(0, Number(app.state.settings.start ?? 0) || 0);
  const rawEnd = Math.max(0, Number(app.state.settings.end ?? 0) || 0);
  const rangeStart = duration > 0 ? Math.min(rawStart, Math.max(0, duration - 0.05)) : rawStart;
  const rangeEnd = duration > 0
    ? rawEnd > rangeStart ? Math.min(duration, rawEnd) : duration
    : rawEnd > rangeStart ? rawEnd : rangeStart + 0.1;

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);

  useEffect(() => {
    const data = rotoDataUrl;
    if (!data) return;
    let active = true;
    void (async () => {
      try {
        const bytes = dataUrlBytes(await toDataUrl(data));
        const decoded = decodeRotoscope(bytes);
        if (!active) return;
        setAnimation(decoded);
        setAnimationError("");
        setPlayTime(0);
        playTimeRef.current = 0;
      } catch (reason) {
        if (!active) return;
        setAnimation(null);
        setAnimationError(reason instanceof Error ? reason.message : "Unable to load rotoscope file");
      }
    })();
    return () => {
      active = false;
    };
  }, [rotoDataUrl]);

  useEffect(() => {
    if (view !== "source" || !analysis) return;
    const canvas = sourceCanvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    canvas.width = analysis.width;
    canvas.height = analysis.height;
    context.clearRect(0, 0, analysis.width, analysis.height);
    const frameIndex = Math.max(
      0,
      Math.min(
        analysis.frameCount - 1,
        Math.round((currentTime - analysis.clipStart) * analysis.sampleFps),
      ),
    );
    for (const track of analysis.tracks) {
      const polygons = analysisTrackPolygonsAt(track, frameIndex);
      if (!polygons) continue;
      const color = ROTOSCOPE_PALETTE[track.colorIndex % ROTOSCOPE_PALETTE.length] ?? ROTOSCOPE_PALETTE[0];
      drawOverlay(context, polygons, color, selected[track.id] !== false);
    }
  }, [analysis, currentTime, selected, view]);

  useEffect(() => {
    if ((view !== "rotoscope" && view !== "overlay") || !animation) return;
    const canvas = view === "overlay" ? overlayCanvasRef.current : rotoCanvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    canvas.width = animation.width;
    canvas.height = animation.height;
    let frameRequest = 0;
    let last = performance.now();
    let ticks = 0;
    const tick = (now: number) => {
      const delta = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (playingRef.current) {
        let nextTime = playTimeRef.current + delta;
        let wrapped = false;
        if (nextTime >= animation.duration) {
          if (loopRef.current) {
            nextTime = animation.duration > 0 ? nextTime % animation.duration : 0;
            wrapped = true;
          } else {
            nextTime = animation.duration;
            playingRef.current = false;
            setPlaying(false);
            if (view === "overlay") videoRef.current?.pause();
          }
        }
        playTimeRef.current = nextTime;
        if (view === "overlay") {
          const video = videoRef.current;
          if (video) {
            const offset = animation.clipStart ?? 0;
            const target = offset + nextTime;
            if (wrapped) {
              try {
                video.currentTime = offset;
              } catch {
                // Ignore seeking before metadata is available.
              }
            } else if (Math.abs(video.currentTime - target) > 0.12) {
              try {
                video.currentTime = target;
              } catch {
                // Ignore seeking before metadata is available.
              }
            }
          }
        }
        ticks += 1;
        if (ticks % 3 === 0) setPlayTime(nextTime);
      }
      drawRotoscope(context, animation, playTimeRef.current, { transparent: view === "overlay" });
      frameRequest = requestAnimationFrame(tick);
    };
    frameRequest = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameRequest);
  }, [animation, view]);

  useEffect(() => {
    if (view !== "overlay" || !animation) return;
    const video = videoRef.current;
    if (!video) return;
    const offset = animation.clipStart ?? 0;
    const target = offset + Math.min(animation.duration, Math.max(0, playTimeRef.current));
    try {
      video.currentTime = target;
    } catch {
      // Ignore seeking before metadata is available.
    }
    if (!playingRef.current) video.pause();
  }, [animation, view]);

  const loadLocal = (file: File) => {
    const entryProbe = { id: "probe", name: file.name, mimeType: file.type || "application/octet-stream", size: file.size, dataUrl: "" };
    if (!isVideo(entryProbe)) {
      app.setError("Choose a video file");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      app.setError("Video exceeds the 100 MB limit");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const entry: ContentEntry = {
        id: localSourceId,
        name: file.name,
        mimeType: file.type || "video/mp4",
        size: file.size,
        dataUrl,
      };
      const nextFiles = [
        ...fileList.filter((item) => item.id !== localSourceId && item.id !== rotoId && item.id !== playerId),
        entry,
      ];
      setAnalysis(null);
      setSelected({});
      setAnimation(null);
      setAnimationError("");
      setPlayTime(0);
      playTimeRef.current = 0;
      setDuration(0);
      setCurrentTime(0);
      setSourcePlaying(false);
      setView("source");
      app.patch({
        files: nextFiles,
        output: "",
        settings: { ...app.state.settings, file: `local|${localSourceId}`, start: 0, end: 0 },
      });
    };
    reader.onerror = () => app.setError("Unable to read local video");
    reader.readAsDataURL(file);
  };

  const selectSource = (key: string) => {
    const nextFiles = fileList.filter((item) => item.id !== rotoId && item.id !== playerId);
    const video = videoRef.current;
    if (video) video.pause();
    setAnalysis(null);
    setSelected({});
    setAnimation(null);
    setAnimationError("");
    setPlayTime(0);
    playTimeRef.current = 0;
    setDuration(0);
    setCurrentTime(0);
    setSourcePlaying(false);
    setView("source");
    app.patch({
      files: nextFiles,
      output: "",
      settings: { ...app.state.settings, file: key, start: 0, end: 0 },
    });
  };

  const seekSource = (time: number) => {
    const limit = duration > 0 ? duration : Math.max(0, time);
    const next = Math.max(0, Math.min(limit, time));
    setCurrentTime(next);
    const video = videoRef.current;
    if (video && Number.isFinite(next)) {
      try {
        video.currentTime = next;
      } catch {
        // Ignore seeking before metadata is available.
      }
    }
  };

  const updateTimelineRange = (start: number, end: number, previewTime?: number) => {
    if (!(duration > 0)) return;
    const minClip = Math.min(MIN_CLIP_SECONDS, duration);
    const nextStart = clampTime(start, 0, Math.max(0, duration - minClip));
    const nextEnd = clampTime(end, nextStart + minClip, duration);
    app.patch({
      settings: { ...app.state.settings, start: nextStart, end: nextEnd },
    });
    if (previewTime !== undefined) seekSource(previewTime);
  };

  const pauseSourceForScrub = () => {
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
    setSourcePlaying(false);
  };

  const setInAtPlayhead = () => {
    if (!(duration > 0)) return;
    const minClip = Math.min(MIN_CLIP_SECONDS, duration);
    const nextStart = clampTime(currentTime, 0, Math.max(0, rangeEnd - minClip));
    updateTimelineRange(nextStart, rangeEnd, nextStart);
  };

  const setOutAtPlayhead = () => {
    if (!(duration > 0)) return;
    const minClip = Math.min(MIN_CLIP_SECONDS, duration);
    const nextEnd = clampTime(currentTime, rangeStart + minClip, duration);
    updateTimelineRange(rangeStart, nextEnd, nextEnd);
  };

  const fullTimelineClip = () => {
    if (!(duration > 0)) return;
    updateTimelineRange(0, duration);
  };

  const toggleSourcePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().then(() => setSourcePlaying(true)).catch((reason) => {
        app.setError(reason instanceof Error ? reason.message : "Unable to play video");
      });
    } else {
      video.pause();
      setSourcePlaying(false);
    }
  };

  const detectObjects = async () => {
    if (!activeEntry) {
      app.setError("Choose a local or connected video file");
      return;
    }
    if (!duration) {
      app.setError("Video metadata is still loading");
      return;
    }
    await app.run(async () => {
      const video = videoRef.current;
      if (video && !video.paused) video.pause();
      setSourcePlaying(false);
      const liveTime = video && Number.isFinite(video.currentTime) ? video.currentTime : currentTime;
      const frameTime = clampTime(liveTime, 0, Math.max(0, duration - 0.001));
      const dataUrl = await toDataUrl(activeEntry.file.dataUrl);
      const result = await studioRequest<RotoscopeAnalysis>("rotoscope/detect", {
        input: dataUrl,
        time: frameTime,
        maxEdge,
        sensitivity,
        simplification,
        minArea,
        mode,
        focusX: focusX / 100,
        focusY: focusY / 100,
        focusWidth: focusWidth / 100,
        focusHeight: focusHeight / 100,
        subjectThreshold,
        centerBias,
      });
      setAnalysis(result);
      setAnalysisScope("frame");
      setSelected(Object.fromEntries(result.tracks.map((track) => [track.id, true])));
      setView("source");
      setCurrentTime(frameTime);
      app.patch({
        output: `Found ${result.tracks.length} object${result.tracks.length === 1 ? "" : "s"} on the frame at ${frameTime.toFixed(2)} s`,
        settings: {
          ...app.state.settings,
          file: activeEntry.key,
          maxEdge,
          sensitivity,
          simplification,
          minArea,
          mode,
          stabilize,
          focusX,
          focusY,
          focusWidth,
          focusHeight,
          subjectThreshold,
          centerBias,
        },
      });
    });
  };

  const generateRotoscope = async () => {
    if (!activeEntry) {
      app.setError("Choose a local or connected video file");
      return;
    }
    if (!duration) {
      app.setError("Video metadata is still loading");
      return;
    }
    if (!(rangeEnd > rangeStart)) {
      app.setError("Choose a clip window with positive duration");
      return;
    }
    await app.run(async () => {
      const inputDataUrl = await toDataUrl(activeEntry.file.dataUrl);
      const result = await studioRequest<RotoscopeAnalysis>("rotoscope/analyze", {
        input: inputDataUrl,
        start: rangeStart,
        end: rangeEnd,
        sampleFps,
        maxEdge,
        sensitivity,
        simplification,
        minArea,
        mode,
        stabilize,
        focusX: focusX / 100,
        focusY: focusY / 100,
        focusWidth: focusWidth / 100,
        focusHeight: focusHeight / 100,
        subjectThreshold,
        centerBias,
      });
      const previousSelection = selected;
      const nextSelected = Object.fromEntries(
        result.tracks.map((track) => [track.id, previousSelection[track.id] !== false]),
      );
      const selectedTrackIds = result.tracks
        .filter((track) => nextSelected[track.id] !== false)
        .map((track) => track.id);
      setAnalysis(result);
      setAnalysisScope("window");
      setSelected(nextSelected);
      if (!selectedTrackIds.length) {
        throw new Error(
          result.tracks.length
            ? "Select at least one detected object to record"
            : "No tracked objects were found in the selected window",
        );
      }
      const animationData = buildAnimationFromAnalysis(result, selectedTrackIds);
      const bytes = encodeRotoscope(animationData);
      const base = sanitizeFileBase(activeEntry?.file.name ?? "rotoscope");
      const name = `${base}-roto.roto`;
      const dataUrl = rotoscopeDataUrl(bytes);
      const entry: ContentEntry = {
        id: rotoId,
        name,
        mimeType: ROTOSCOPE_MIME,
        size: bytes.length,
        dataUrl,
      };
      const nextFiles = [...fileList.filter((item) => item.id !== rotoId && item.id !== playerId), entry];
      setAnimation(animationData);
      setAnimationError("");
      setPlayTime(0);
      playTimeRef.current = 0;
      setPlaying(true);
      setView("rotoscope");
      app.patch({
        files: nextFiles,
        output: `Generated ${name} (${formatSize(bytes.length)}, ${animationData.tracks.length} object${animationData.tracks.length === 1 ? "" : "s"})`,
        settings: {
          ...app.state.settings,
          file: activeEntry?.key ?? app.state.settings.file,
          start: rangeStart,
          end: rangeEnd,
          sampleFps,
          maxEdge,
          sensitivity,
          simplification,
          minArea,
          mode,
          stabilize,
          focusX,
          focusY,
          focusWidth,
          focusHeight,
          subjectThreshold,
          centerBias,
        },
      });
      const failures: string[] = [];
      for (const output of outputs) {
        try {
          await onOperation({ kind: "saveFile", workspaceId: output.id, name, mimeType: ROTOSCOPE_MIME, dataUrl });
        } catch (reason) {
          failures.push(`${output.name}: ${reason instanceof Error ? reason.message : "Unable to save"}`);
        }
      }
      if (failures.length) {
        throw new Error(`Rotoscope generated, but saving to FileWorkspace failed for ${failures.join("; ")}`);
      }
    });
  };

  const exportPlayer = async () => {
    if (!animation || !rotoFile) {
      app.setError("Generate a rotoscope before exporting a player");
      return;
    }
    await app.run(async () => {
      const bytes = dataUrlBytes(await toDataUrl(rotoFile.dataUrl));
      const base = sanitizeFileBase(activeEntry?.file.name ?? rotoFile.name.replace(/\.roto$/, ""));
      const html = buildStandalonePlayer(bytes, { title: `${base} rotoscope` });
      const htmlBytes = new TextEncoder().encode(html);
      const playerEntry: ContentEntry = {
        id: playerId,
        name: `${base}-player.html`,
        mimeType: "text/html",
        size: htmlBytes.length,
        dataUrl: rotoscopeDataUrl(htmlBytes, "text/html"),
      };
      const nextFiles = [...fileList.filter((item) => item.id !== playerId), playerEntry];
      app.patch({
        files: nextFiles,
        output: `Exported ${playerEntry.name} (${formatSize(htmlBytes.length)})`,
      });
      const failures: string[] = [];
      for (const output of outputs) {
        for (const file of [rotoFile, playerEntry]) {
          try {
            await onOperation({ kind: "saveFile", workspaceId: output.id, name: file.name, mimeType: file.mimeType, dataUrl: file.dataUrl });
          } catch (reason) {
            failures.push(`${output.name}/${file.name}: ${reason instanceof Error ? reason.message : "Unable to save"}`);
          }
        }
      }
      if (failures.length) {
        throw new Error(`Player exported, but saving to FileWorkspace failed for ${failures.join("; ")}`);
      }
    });
  };

  const seekAnimation = (time: number) => {
    const next = Math.max(0, Math.min(animation?.duration ?? 0, time));
    playTimeRef.current = next;
    setPlayTime(next);
  };

  const seekOverlay = (time: number) => {
    const next = Math.max(0, Math.min(animation?.duration ?? 0, time));
    playTimeRef.current = next;
    setPlayTime(next);
    const video = videoRef.current;
    if (video && animation) {
      try {
        video.currentTime = (animation.clipStart ?? 0) + next;
      } catch {
        // Ignore seeking before metadata is available.
      }
    }
  };

  const toggleOverlayPlay = () => {
    if (!animation) return;
    const video = videoRef.current;
    if (playing) {
      video?.pause();
      setPlaying(false);
      return;
    }
    if (playTimeRef.current >= animation.duration) seekOverlay(0);
    setPlaying(true);
    if (video) {
      try {
        video.currentTime = (animation.clipStart ?? 0) + playTimeRef.current;
      } catch {
        // Ignore seeking before metadata is available.
      }
      void video.play().catch(() => undefined);
    }
  };

  const showSourceView = () => {
    videoRef.current?.pause();
    setSourcePlaying(false);
    setPlaying(false);
    setView("source");
  };

  const showOverlayView = () => {
    if (!animation) return;
    const video = videoRef.current;
    if (video) video.pause();
    setSourcePlaying(false);
    setPlaying(false);
    const offset = animation.clipStart ?? 0;
    const target = Math.max(0, Math.min(animation.duration, currentTime - offset));
    playTimeRef.current = target;
    setPlayTime(target);
    if (video) {
      try {
        video.currentTime = offset + target;
      } catch {
        // Ignore seeking before metadata is available.
      }
    }
    setView("overlay");
  };

  const showRotoscopeView = () => {
    if (!animation) return;
    videoRef.current?.pause();
    setSourcePlaying(false);
    setView("rotoscope");
  };

  const resetDetectionSettings = () => {
    app.patch({
      settings: {
        ...app.state.settings,
        mode: "motion",
        sampleFps: 12,
        maxEdge: 480,
        sensitivity: 28,
        simplification: 1.5,
        minArea: 80,
        stabilize: true,
        focusX: 50,
        focusY: 52,
        focusWidth: 40,
        focusHeight: 90,
        subjectThreshold: 0.8,
        centerBias: 5,
      },
    });
  };

  const status = [
    app.status,
    activeEntry ? activeEntry.file.name : "No video selected",
    analysis ? `${analysis.tracks.length} object${analysis.tracks.length === 1 ? "" : "s"}` : "",
    animation ? `${animation.width} × ${animation.height} · ${animation.frameCount} frames` : "",
  ].filter(Boolean).join(" · ");

  return (
    <StudioShell
      kind="rotoscope"
      status={status}
      error={app.error || animationError}
      actions={
        <>
          <button type="button" disabled={!animation || !rotoFile || app.busy} onClick={() => void exportPlayer()}>Export player</button>
          <button type="button" disabled={!activeEntry || !duration || app.busy} onClick={() => void generateRotoscope()}>Generate rotoscope</button>
          <button type="button" disabled={!activeEntry || app.busy} onClick={() => void detectObjects()}>{app.busy ? "Working…" : "Detect objects"}</button>
        </>
      }
    >
      <FileDropArea onFilesDrop={(files) => { if (files[0]) loadLocal(files[0]); }}>
        <div className="tool-toolbar rotoscope-source-toolbar">
          <label className="tool-field">Video source
            <select
              aria-label="Video source"
              value={sourceKey}
              onChange={(event) => selectSource(event.target.value)}
            >
              <option value="">Choose video…</option>
              {inputFiles.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </label>
          <button type="button" className="tool-field" onClick={() => fileInputRef.current?.click()}>Load local video</button>
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Local video file"
            accept="video/*"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) loadLocal(file);
              event.target.value = "";
            }}
          />
          {activeEntry && <small className="tool-hint">{activeEntry.file.name} · {activeEntry.file.mimeType} · {formatSize(activeEntry.file.size)}</small>}
        </div>
        <details className="tool-details">
          <summary>Detection settings</summary>
          <div className="rotoscope-settings">
            <label>Mode
              <select aria-label="Detection mode" value={mode} onChange={(event) => app.setting("mode", event.target.value)}>
                <option value="motion">Main subject / moving regions</option>
                <option value="edges">Edges / static shapes</option>
              </select>
            </label>
            <label>Sample FPS
              <input type="number" aria-label="Sample FPS" min={1} max={30} step={1} value={sampleFps} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("sampleFps", Math.min(30, Math.max(1, value))); }} />
            </label>
            <label>Max edge (px)
              <input type="number" aria-label="Max edge" min={120} max={960} step={20} value={maxEdge} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("maxEdge", Math.min(960, Math.max(120, value))); }} />
            </label>
            <label>Sensitivity
              <input type="number" aria-label="Sensitivity" min={1} max={120} step={1} value={sensitivity} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("sensitivity", Math.min(120, Math.max(1, value))); }} />
            </label>
            <label>Simplify (px)
              <input type="number" aria-label="Simplification" min={0} max={10} step={0.25} value={simplification} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("simplification", Math.min(10, Math.max(0, value))); }} />
            </label>
            <label>Min area (px²)
              <input type="number" aria-label="Minimum area" min={1} max={100000} step={10} value={minArea} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("minArea", Math.min(100_000, Math.max(1, value))); }} />
            </label>
            <label>Focus X (%)
              <input type="number" aria-label="Focus X" min={0} max={100} step={2} value={focusX} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("focusX", Math.min(100, Math.max(0, value))); }} />
            </label>
            <label>Focus Y (%)
              <input type="number" aria-label="Focus Y" min={0} max={100} step={2} value={focusY} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("focusY", Math.min(100, Math.max(0, value))); }} />
            </label>
            <label>Subject width (%)
              <input type="number" aria-label="Subject width" min={5} max={100} step={5} value={focusWidth} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("focusWidth", Math.min(100, Math.max(5, value))); }} />
            </label>
            <label>Subject height (%)
              <input type="number" aria-label="Subject height" min={5} max={100} step={5} value={focusHeight} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("focusHeight", Math.min(100, Math.max(5, value))); }} />
            </label>
            <label>Subject threshold
              <input type="number" aria-label="Subject threshold" min={0.1} max={2.5} step={0.05} value={subjectThreshold} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("subjectThreshold", Math.min(2.5, Math.max(0.1, value))); }} />
            </label>
            <label>Center bias
              <input type="number" aria-label="Center bias" min={0} max={20} step={0.5} value={centerBias} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) app.setting("centerBias", Math.min(20, Math.max(0, value))); }} />
            </label>
            <label className="rotoscope-check"><input type="checkbox" checked={stabilize} onChange={(event) => app.setting("stabilize", event.target.checked)} /> Smooth jitter</label>
            <button type="button" onClick={resetDetectionSettings}>Reset defaults</button>
          </div>
          <small className="tool-hint">Focus X/Y and width/height frame the foreground area used for main-subject detection. Lower Subject threshold includes more pixels; higher Center bias keeps shapes near the focus point. Sensitivity and edges mode still use the edge/motion contrast threshold.</small>
        </details>

        <div className="tool-toolbar">
          <button type="button" aria-pressed={view === "source"} onClick={showSourceView}>Source &amp; objects</button>
          <button type="button" aria-pressed={view === "overlay"} disabled={!animation || !activeEntry} onClick={showOverlayView}>Overlay</button>
          <button type="button" aria-pressed={view === "rotoscope"} disabled={!animation} onClick={showRotoscopeView}>Rotoscope playback</button>
        </div>

        {!activeEntry && <div className="tool-hint">Load a local video or wire a FileWorkspace containing a video to this workspace.</div>}

        {activeEntry && (
          <div className="rotoscope-stage">
            {view === "source" || (view === "overlay" && animation) ? (
              <div className={`rotoscope-source-stage${view === "overlay" ? " is-overlay" : ""}`}>
                <video
                  key={videoUrl}
                  ref={videoRef}
                  src={videoUrl}
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    const value = event.currentTarget.duration;
                    setDuration(Number.isFinite(value) ? value : 0);
                  }}
                  onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                  onPlay={() => { if (view === "source") setSourcePlaying(true); }}
                  onPause={() => { if (view === "source") setSourcePlaying(false); }}
                  onEnded={() => { if (view === "source") setSourcePlaying(false); }}
                >
                  Your browser cannot play this video.
                </video>
                {view === "overlay" ? (
                  <canvas ref={overlayCanvasRef} className="rotoscope-overlay" aria-label="Source video with rotoscope overlay" />
                ) : (
                  <canvas ref={sourceCanvasRef} className="rotoscope-overlay" aria-label="Detected object outlines" />
                )}
              </div>
            ) : view === "rotoscope" && animation ? (
              <canvas ref={rotoCanvasRef} className="rotoscope-canvas" aria-label="Rotoscope playback" />
            ) : (
              <div className="tool-hint">No generated rotoscope file yet. Detect objects and press Generate rotoscope.</div>
            )}
            {view !== "source" && animation && (
              <div className="rotoscope-playback-row">
                <RotoTimeline
                  duration={animation.duration}
                  time={Math.min(animation.duration, playTime)}
                  playing={playing}
                  onTogglePlay={view === "overlay" ? toggleOverlayPlay : () => {
                    if (playTimeRef.current >= animation.duration) seekAnimation(0);
                    setPlaying((value) => !value);
                  }}
                  onSeek={view === "overlay" ? seekOverlay : seekAnimation}
                  onScrubStart={() => {
                    setPlaying(false);
                    if (view === "overlay") videoRef.current?.pause();
                  }}
                  loop={{ value: loop, onChange: setLoop }}
                  label={view === "overlay" ? "Overlay timeline" : "Rotoscope timeline"}
                />
              </div>
            )}
          </div>
        )}

        {analysis && view === "source" && (
          <div className="rotoscope-objects-panel">
            <div className="tool-toolbar">
              <strong>Detected objects</strong>
              <span>
                {analysisScope === "frame"
                  ? `Detected on the frame at ${analysis.clipStart.toFixed(2)} s. Tick objects to keep; Generate rotoscope tracks the whole window.`
                  : "Tick the objects you want to record."}
              </span>
              <button type="button" onClick={() => setSelected(Object.fromEntries(analysis.tracks.map((track) => [track.id, true])))}>All</button>
              <button type="button" onClick={() => setSelected(Object.fromEntries(analysis.tracks.map((track) => [track.id, false])))}>None</button>
            </div>
            {analysis.tracks.length ? (
              <div className="rotoscope-objects">
                {analysis.tracks.map((track) => {
                  const color = ROTOSCOPE_PALETTE[track.colorIndex % ROTOSCOPE_PALETTE.length] ?? ROTOSCOPE_PALETTE[0];
                  const checked = selected[track.id] !== false;
                  const start = analysis.clipStart + track.firstFrame / analysis.sampleFps;
                  const end = analysis.clipStart + (track.lastFrame + 1) / analysis.sampleFps;
                  return (
                    <label key={track.id} className="rotoscope-object">
                      <input type="checkbox" checked={checked} onChange={(event) => setSelected((current) => ({ ...current, [track.id]: event.target.checked }))} />
                      <span className="rotoscope-swatch" style={{ background: color }} />
                      Object {track.id}
                      <small>{analysisScope === "frame" ? `frame ${analysis.clipStart.toFixed(2)} s` : `${start.toFixed(2)}–${end.toFixed(2)} s`}</small>
                    </label>
                  );
                })}
              </div>
            ) : (
              <small className="tool-hint">
                {analysisScope === "frame"
                  ? "No objects were found on this frame. Scrub to another frame, lower the sensitivity threshold, reduce minimum area, or use Edges mode."
                  : "No tracked objects were found in this window. Try a wider window, lower sensitivity threshold (more sensitive), smaller minimum area, or choose Edges mode for static shapes."}
              </small>
            )}
          </div>
        )}

        {view === "source" && (
          <RotoTimeline
            duration={duration}
            time={Math.min(duration || 0, currentTime)}
            playing={sourcePlaying}
            onTogglePlay={toggleSourcePlay}
            onSeek={seekSource}
            onScrubStart={pauseSourceForScrub}
            clip={{
              start: rangeStart,
              end: rangeEnd,
              onChange: updateTimelineRange,
              onSetIn: setInAtPlayhead,
              onSetOut: setOutAtPlayhead,
              onFull: fullTimelineClip,
            }}
          />
        )}

        {fileList.length > 0 && (
          <div className="rotoscope-downloads">
            {fileList.map((file) => (
              <a key={file.id} className="tool-field" download={file.name} href={file.dataUrl} style={{ fontSize: 11, color: "#c8a4ff", display: "inline-block", marginTop: 8, marginRight: 10 }}>
                Download {file.name}{file.id === playerId || file.name.endsWith(".html") ? " (player)" : file.id === localSourceId ? " (source)" : ""}
              </a>
            ))}
          </div>
        )}
        <small className="tool-hint">
          <strong>Detect objects</strong> analyzes only the current frame for a quick preview. <strong>Generate rotoscope</strong> samples every frame in the selected window with local FFmpeg, tracks objects across frames, and converts silhouettes to polygons. Generated `.roto` files use delta-compressed vertex changes; the exported HTML player embeds the animation and renders Canvas polygons with pure JavaScript and no third-party libraries. Requires FFmpeg on the backend host and a browser that can play the source video.
        </small>
      </FileDropArea>
    </StudioShell>
  );
}
