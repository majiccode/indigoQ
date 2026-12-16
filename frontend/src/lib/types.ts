export type PortSide = "top" | "right" | "bottom" | "left";

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Port {
  side: PortSide;
  t: number;
}

export interface ContentEntry {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
}

export interface Workspace extends Rect {
  id: string;
  name: string;
  type: string | null;
  contents: ContentEntry[];
  autoUpdate?: boolean | null;
  editor?: EditorDocument | null;
  tool?: ToolState | null;
}

export type CurveFitKind = "none" | "linear" | "quadratic" | "cubic" | "exponential" | "power" | "logarithmic";

export interface MathLinearState {
  text: string;
  visible: boolean;
  selected: string;
}

export interface MathFieldState {
  mode: "off" | "real" | "complex";
  fx: string;
  fy: string;
  complex: string;
  density: number;
}

export interface MathComplexState {
  expression: string;
  z: [number, number];
}

export interface MathState {
  kind: "math-lab";
  expressions: string;
  sourceId: string;
  parameters: Record<string, { value: number; min: number; max: number }>;
  bounds: [number, number, number, number];
  xColumn: string;
  yColumn: string;
  fitKind?: CurveFitKind;
  linear?: MathLinearState;
  field?: MathFieldState;
  complex?: MathComplexState;
}

export interface TableState {
  kind: "data-table";
  columns: string[];
  rows: string[][];
}

export interface OllamaState {
  kind: "ollama";
  model: string;
  prompt: string;
  system: string;
  temperature: number;
  jsonOutput: boolean;
  think?: boolean;
  output: string;
  context: string;
  sourceIds: string[];
}

export type StudioKind = "controls" | "simulation" | "playground" | "audio-lab" | "beatbox" | "chiptune" | "fft" | "ffmpeg" | "http-client" | "transform" | "document-preview" | "diff" | "image-studio" | "ascii-art" | "ambient-mood" | "usb-debug" | "ble-explorer" | "sql" | "model-bench" | "knowledge" | "ocr" | "timeline" | "dashboard" | "chart-studio" | "speech-to-text" | "text-to-speech" | "system-monitor" | "electronic-workspace" | "model-workspace" | "world-workspace" | "python-sandbox" | "signal-loom" | "time-machine" | "state-store" | "slide-show" | "contract-mocker" | "rotoscope";
export interface StudioState {
  kind: StudioKind;
  settings: Record<string, string | number | boolean>;
  text: string;
  output: string;
  table?: TableState | null;
  files?: ContentEntry[];
}
export type ToolState = MathState | TableState | OllamaState | StudioState;

export interface EditorDocument {
  text: string;
  name: string;
  sourceWorkspaceId: string | null;
  sourceFileId: string | null;
}

export interface Wire {
  id: string;
  source: string;
  sourcePort: Port;
  target: string;
  targetPort: Port;
}

export interface Graph {
  workspaces: Workspace[];
  wires: Wire[];
}

export interface GraphSnapshot extends Graph {
  updatedAt: string | null;
}

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}
