"use client";

import { useState } from "react";
import type { TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { connectedWorkspaces } from "@/lib/workspaceRegistry";
import { fileBase64, workspaceFiles } from "@/lib/workspaceData";
import { studioRequest } from "@/lib/studioApi";
import { StudioShell, useStudio } from "./StudioKit";

interface FfmpegResult {
  dataUrl: string;
  mimeType: string;
  name: string;
  size: number;
}

const AUDIO_OPERATIONS = [
  { value: "extract-audio" as const, label: "Extract Audio" },
  { value: "convert-audio" as const, label: "Convert Audio" },
] as const;
const VIDEO_OPERATIONS = [
  { value: "convert-video" as const, label: "Convert Video" },
  { value: "trim" as const, label: "Trim Clip" },
] as const;

const ALL_OPERATIONS = [...AUDIO_OPERATIONS, ...VIDEO_OPERATIONS];

const AUDIO_FORMATS = ["mp3", "wav", "aac", "ogg", "flac"] as const;
const VIDEO_FORMATS = ["mp4", "webm", "mkv"] as const;

const OUTPUT_MIME: Record<string, string> = {
  mp3: "audio/mpeg", wav: "audio/wav", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac",
  mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska",
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function FfmpegWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "ffmpeg");
  const [local, setLocal] = useState<string>(String(app.state.settings.local ?? ""));
  const [outputPreview, setOutputPreview] = useState<string | null>(null);
  const inputFiles = app.sources.flatMap(workspaceFiles).filter(
    (file) => file.mimeType.startsWith("audio/") || file.mimeType.startsWith("video/")
  );
  const outputs = connectedWorkspaces(props.graph, props.workspace.id, "outgoing", "files").filter(
    (item) => item.type === "content-source"
  );
  const operation = String(app.state.settings.operation ?? "extract-audio");
  const outputFormat = String(app.state.settings.outputFormat ?? "mp3");
  const startSeconds = Number(app.state.settings.startSeconds ?? 0) || 0;
  const durationSeconds = Number(app.state.settings.durationSeconds ?? 0) || undefined;
  const sampleRate = Number(app.state.settings.sampleRate ?? 0) || undefined;
  const bitrate = String(app.state.settings.bitrate ?? "");
  const selectedFile = inputFiles.find((file) => file.id === app.state.settings.file);
  const input = selectedFile ?? (local ? { id: "local", name: "Local file", mimeType: "", dataUrl: local, size: 0 } : null);
  const audioOp = operation === "extract-audio" || operation === "convert-audio";
  const formats = audioOp ? AUDIO_FORMATS : VIDEO_FORMATS;

  const transcode = async () => {
    if (!input) { app.setError("Choose an input audio or video file"); return; }
    let dataUrl: string;
    try {
      dataUrl = input.id === "local" ? local : `data:${input.mimeType};base64:${await fileBase64(input)}`;
    } catch (reason) {
      app.setError(reason instanceof Error ? reason.message : "Unable to read input file");
      return;
    }
    const body = {
      input: dataUrl,
      operation,
      outputFormat,
      ...(startSeconds > 0 ? { startSeconds } : {}),
      ...(durationSeconds ? { durationSeconds } : {}),
      ...(sampleRate ? { sampleRate } : {}),
      ...(bitrate ? { bitrate } : {}),
    };
    await app.run(async () => {
      const result = await studioRequest("ffmpeg", body) as FfmpegResult;
      app.patch({
        files: [{ id: `${props.workspace.id}-ffmpeg`, name: result.name, mimeType: result.mimeType, size: result.size, dataUrl: result.dataUrl }],
        output: `Transcoded ${input.name} → ${result.name} (${formatSize(result.size)})`,
      });
      setOutputPreview(result.dataUrl);
      const failures: string[] = [];
      for (const output of outputs) {
        try { await props.onOperation({ kind: "saveFile", workspaceId: output.id, name: result.name, mimeType: result.mimeType, dataUrl: result.dataUrl }); }
        catch (reason) { failures.push(`${output.name}: ${reason instanceof Error ? reason.message : "Unable to save"}`); }
      }
      if (failures.length) throw new Error(`Transcoded, but saving to FileWorkspace failed for ${failures.join("; ")}`);
    });
  };

  const isAudio = outputFormat in OUTPUT_MIME && OUTPUT_MIME[outputFormat].startsWith("audio/");

  return (
    <StudioShell kind="ffmpeg" status={app.status} error={app.error} actions={
      <button disabled={!input} onClick={transcode}>{input ? "Transcode" : "Choose a file"}</button>
    }>
      <label className="tool-field">Source
        <select aria-label="Input file" value={String(app.state.settings.file ?? "")} onChange={(event) => app.patch({ settings: { ...app.state.settings, file: event.target.value } })}>
          <option value="">Local file</option>
          {inputFiles.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}
        </select>
        {inputFiles.length && <input type="file" aria-label="Local media file" accept="audio/*,video/*" onChange={(event) => {
          const file = event.target.files?.[0]; if (!file) return;
          const reader = new FileReader(); reader.onload = () => { setLocal(String(reader.result)); app.patch({ settings: { ...app.state.settings, local: String(reader.result), file: "" } }); }; reader.readAsDataURL(file);
        }} />}
      </label>
      <div role="group" aria-label="Operation" style={{ display: "flex", gap: 10, marginBottom: 10 }}>
        {ALL_OPERATIONS.map((item) => (
          <label key={item.value} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="radio" name="ffmpeg-operation" checked={operation === item.value} onChange={() => app.setting("operation", item.value)} />
            {item.label}
          </label>
        ))}
      </div>
      <label className="tool-field">Output format
        <select aria-label="Output format" value={outputFormat} onChange={(event) => app.setting("outputFormat", event.target.value)}>
          {formats.map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}
        </select>
      </label>
      {operation === "trim" && <>
        <label className="tool-field">Start (seconds)<input type="text" inputMode="decimal" value={String(startSeconds)} onChange={(event) => app.setting("startSeconds", event.target.value.replace(/[^0-9.]/g, ""))} style={{ width: 90 }} /></label>
        <label className="tool-field">Duration (seconds)<input type="text" inputMode="decimal" value={String(durationSeconds ?? "")} onChange={(event) => app.setting("durationSeconds", event.target.value.replace(/[^0-9.]/g, ""))} style={{ width: 90 }} /></label>
      </>}
      {audioOp && <>
        <label className="tool-field">Sample rate (Hz)<input type="text" inputMode="decimal" value={String(sampleRate ?? "")} onChange={(event) => app.setting("sampleRate", event.target.value.replace(/[^0-9.]/g, ""))} style={{ width: 90 }} /></label>
        <label className="tool-field">Bitrate (e.g. 128k)<input type="text" value={bitrate} onChange={(event) => app.setting("bitrate", event.target.value)} style={{ width: 90 }} /></label>
      </>}
      {input && <small className="tool-hint">{input.name} · {input.mimeType}</small>}
      {outputPreview && <>
        <div className="tool-toolbar" style={{ marginTop: 10 }}>
          {isAudio ? <audio controls src={outputPreview} /> : <video controls src={outputPreview} playsInline style={{ maxHeight: "48vh" }} />}
          <a className="tool-field" download={app.state.files?.[0]?.name ?? "output"} href={outputPreview} style={{ marginLeft: 10 }}>Download {app.state.files?.[0]?.name ?? "output"}</a>
        </div>
      </>}
      {app.state.files?.map((file) => <a key={file.id} className="tool-field" download={file.name} href={file.dataUrl} style={{ fontSize: 11, color: "#c8a4ff", display: "block", marginTop: 8 }}>Download {file.name}</a>)}
      <small className="tool-hint">Wires a local FFmpeg process on the backend: extract audio from video, convert between MP3/WAV/AAC/OGG/FLAC and MP4/WebM/MKV, or trim clips. Output files are saved into connected FileWorkspaces. Requires FFmpeg installed on the backend host.</small>
    </StudioShell>
  );
}
