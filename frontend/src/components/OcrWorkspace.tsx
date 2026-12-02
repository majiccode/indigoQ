"use client";

import { useRef, useState } from "react";
import type { TableState } from "@/lib/types";
import { type TypedWorkspaceProps } from "@/lib/workspaceRegistry";
import { tableCSV, workspaceFiles } from "@/lib/workspaceData";
import { studioRequest } from "@/lib/studioApi";
import { StudioShell, useStudio } from "./StudioKit";
import FileDropArea from "./FileDropArea";

interface OcrWord {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  conf: number;
}

interface OcrResult {
  text: string;
  words: OcrWord[];
  mimeType: string;
  name: string;
  size: number;
}

const LANGUAGES = [
  { value: "eng", label: "English" },
  { value: "spa", label: "Spanish" },
  { value: "fra", label: "French" },
  { value: "deu", label: "German" },
  { value: "ita", label: "Italian" },
  { value: "por", label: "Portuguese" },
  { value: "nld", label: "Dutch" },
  { value: "jpn", label: "Japanese" },
  { value: "chi_sim", label: "Chinese (Simplified)" },
  { value: "kor", label: "Korean" },
] as const;

const PSM_MODES = [
  { value: 3, label: "Fully automatic page segmentation (OSD)" },
  { value: 4, label: "Single column of text" },
  { value: 6, label: "Single uniform block of text" },
  { value: 11, label: "Sparse text" },
  { value: 12, label: "Sparse text with OSD" },
] as const;

export default function OcrWorkspace(props: TypedWorkspaceProps) {
  const app = useStudio(props, "ocr");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState<string>(String(app.state.settings.local ?? ""));
  const [localName, setLocalName] = useState(String(app.state.settings.localName ?? ""));
  const [localMime, setLocalMime] = useState<string>(String(app.state.settings.localMime ?? ""));
  const inputFiles = app.sources.flatMap(workspaceFiles).filter(
    (file) => file.mimeType.startsWith("image/") || file.mimeType === "application/pdf"
  );
  const defaultFileId = inputFiles.length === 1 ? inputFiles[0].id : "";
  const activeFileId = app.state.settings.file ?? (local ? "" : defaultFileId);
  const operation = String(app.state.settings.operation ?? "ocr-image");
  const language = String(app.state.settings.language ?? "eng");
  const psm = Number(app.state.settings.psm ?? 0) || undefined;
  const selectedFile = inputFiles.find((file) => file.id === activeFileId);
  const isPdf = operation === "ocr-pdf" || selectedFile?.mimeType === "application/pdf" || (!selectedFile && localMime === "application/pdf");
  const sourceCount = inputFiles.length + (local ? 1 : 0);

  const loadLocal = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      setLocal(String(reader.result));
      setLocalName(file.name);
      setLocalMime(file.type || "application/octet-stream");
      app.patch({ settings: { ...app.state.settings, local: String(reader.result), localName: file.name, localMime: file.type || "application/octet-stream", file: "" } });
    };
    reader.readAsDataURL(file);
  };

  const runOcr = async () => {
    if (!selectedFile && !local) { app.setError("Choose an image or scanned PDF file"); return; }
    let dataUrl: string;
    try {
      if (selectedFile) {
        dataUrl = selectedFile.dataUrl;
      } else {
        dataUrl = local;
      }
    } catch (reason) {
      app.setError(reason instanceof Error ? reason.message : "Unable to read input file");
      return;
    }
    const body = { input: dataUrl, operation: isPdf ? "ocr-pdf" : operation, language, ...(psm ? { psm } : {}) };
    await app.run(async () => {
      const result = await studioRequest("ocr", body) as OcrResult;
      const columns = ["text", "left", "top", "width", "height", "conf"];
      const rows = result.words.map((word) => [word.text, String(word.left), String(word.top), String(word.width), String(word.height), String(word.conf)]);
      const table: TableState = { kind: "data-table", columns, rows };
      app.patch({
        text: result.text,
        output: result.text,
        table,
        settings: { ...app.state.settings, file: selectedFile?.id ?? "", local: selectedFile ? "" : local },
      });
    });
  };

  return (
    <StudioShell kind="ocr" status={`${app.status} · ${sourceCount} source${sourceCount === 1 ? "" : "s"} · ${isPdf ? "PDF" : "image"}`} error={app.error} actions={
      <button type="button" onClick={() => {
        if (!selectedFile && !local) { fileInputRef.current?.click(); return; }
        runOcr();
      }}>{selectedFile || local ? "Run OCR" : "Choose a file"}</button>
    }>
      <FileDropArea onFilesDrop={(files) => { if (files[0]) loadLocal(files[0]); }}>
        <label className="tool-field">Source
          <select aria-label="Input file" value={String(activeFileId)} onChange={(event) => { setLocal(""); app.patch({ settings: { ...app.state.settings, file: event.target.value, local: "", localName: "", localMime: "" } }); }}>
            <option value="">Local file</option>
            {inputFiles.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}
          </select>
          {!selectedFile && <button type="button" className="tool-field" onClick={() => fileInputRef.current?.click()}>Load file</button>}
          <input ref={fileInputRef} type="file" aria-label="Local image or PDF" accept="image/*,application/pdf" style={{ display: "none" }} onChange={(event) => {
            const file = event.target.files?.[0]; if (!file) return;
            loadLocal(file);
          }} />
        </label>
      </FileDropArea>
      <label className="tool-field">Language
        <select aria-label="OCR language" value={language} onChange={(event) => app.setting("language", event.target.value)}>
          {LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="tool-field">Page segmentation
        <select aria-label="PSM mode" value={String(psm ?? 3)} onChange={(event) => app.setting("psm", event.target.value === "" ? 3 : Number(event.target.value))}>
          {PSM_MODES.map((item) => <option key={item.value} value={String(item.value)}>{item.label}</option>)}
        </select>
      </label>
      <label className="tool-field">Operation
        <select aria-label="OCR operation" value={operation} onChange={(event) => app.setting("operation", event.target.value)}>
          <option value="ocr-image">Image</option>
          <option value="ocr-pdf">Scanned PDF</option>
        </select>
      </label>
      {selectedFile ? <small className="tool-hint">{selectedFile.name} · {selectedFile.mimeType}</small> : local && <small className="tool-hint">{localName || "Local file"} · {localMime || "application/octet-stream"} · loaded</small>}
      <div className="tool-toolbar" style={{ marginTop: 10 }}>
        <strong>Extracted text</strong>
        <textarea value={app.state.text} onChange={(event) => app.patch({ text: event.target.value, output: event.target.value })} style={{ width: "100%", minHeight: 200, fontFamily: "ui-monospace, monospace", fontSize: 11 }} />
      </div>
      {app.state.table?.rows.length && <>
        <div className="tool-toolbar" style={{ marginTop: 10 }}>
          <strong>Bounding boxes ({app.state.table.rows.length} words)</strong>
        </div>
        <div style={{ overflowX: "auto", maxHeight: 300 }}>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 11 }}>
            <thead>
              <tr style={{ background: "#232d36" }}>
                {app.state.table.columns.map((column) => (
                  <th key={column} style={{ border: "1px solid #3c4938", padding: "4px 6px", textAlign: "left", color: "#bac9ae" }}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {app.state.table.rows.slice(0, 50).map((row, i) => (
                <tr key={"row-" + i} style={{ background: i % 2 ? "#131b20" : "#1b2731" }}>
                  {row.map((cell, j) => (
                    <td key={"cell-" + j} style={{ border: "1px solid #3c4938", padding: "2px 6px", color: "#ddd" }}>{cell}</td>
                  ))}
                </tr>
              ))}
              {app.state.table.rows.length > 50 && <tr>
                <td colSpan={app.state.table.columns.length} style={{ padding: "4px 6px", color: "#8a9aab", fontSize: 10 }}>…and {app.state.table.rows.length - 50} more rows</td>
              </tr>}
            </tbody>
          </table>
        </div>
        <a className="tool-field" download="ocr-words.csv" href={`data:text/csv;base64,${btoa(tableCSV(app.state.table))}`} style={{ marginTop: 8, fontSize: 11, color: "#c8a4ff", display: "inline-block" }}>Download words CSV</a>
      </>}
      {app.state.files?.map((file) => <a key={file.id} className="tool-field" download={file.name} href={file.dataUrl} style={{ fontSize: 11, color: "#c8a4ff", display: "block", marginTop: 8 }}>Download {file.name}</a>)}
      <small className="tool-hint">Runs Tesseract OCR on the backend. Extracted text flows to connected TextEditor/Ollama workspaces; bounding boxes flow to Data Table/Dashboard as a table. Requires tesseract and poppler-utils (pdftoppm) on the backend host.</small>
    </StudioShell>
  );
}
