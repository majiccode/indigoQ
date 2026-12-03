"use client";

import { rounded } from "@/lib/selectionEditors";

export interface KnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  display?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  onChange: (value: number) => void;
}

export default function Knob({ label, value, min, max, step = 0.01, unit = "", display, disabled, ariaLabel, className = "", onChange }: KnobProps) {
  const fraction = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  return <label className={`editor-knob ${className}`.trim()}>
    <span className="editor-knob-face" style={{ background: `conic-gradient(from 220deg, #b997ef ${fraction * 280}deg, #3c4938 0deg 280deg, transparent 0)` }}>
      <span><i>{label}</i><strong>{display ?? rounded(value)}{unit}</strong></span>
      <input aria-label={ariaLabel ?? `Adjust ${label}`} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(event) => onChange(Number(event.target.value))} />
    </span>
  </label>;
}
