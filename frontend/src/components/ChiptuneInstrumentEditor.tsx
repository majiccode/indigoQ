"use client";

import {
  CHIPTUNE_DEPTH_BOUNDS,
  CHIPTUNE_TARGETS,
  CHIPTUNE_WAVES,
  type ChiptuneEnvelope,
  type ChiptuneInstrument,
  type ChiptuneTarget,
  type ChiptuneWave,
} from "@/lib/chiptune";

interface ChiptuneInstrumentEditorProps {
  song: { instruments: ChiptuneInstrument[] };
  selected: number;
  onSelect: (index: number) => void;
  onInstrument: (index: number, instrument: ChiptuneInstrument) => boolean;
  onAdd: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onAudition: (instrument: ChiptuneInstrument) => void;
}

const TARGET_LABELS: Record<ChiptuneTarget, string> = {
  volume: "Volume",
  pitch: "Pitch",
  cutoff: "Cutoff",
  pulse: "Pulse",
};

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

function NumberCommit({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => boolean }) {
  const commit = (input: HTMLInputElement) => {
    const parsed = Number(input.value);
    const next = Number.isFinite(parsed) ? clamp(parsed, min, max) : value;
    if (next === value) { input.value = String(value); return; }
    input.value = String(onChange(next) ? next : value);
  };
  return <label className="chiptune-num"><span>{label}</span><input key={value} aria-label={label} type="number" min={min} max={max} step={step} defaultValue={String(value)} onBlur={(event) => commit(event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}

function NameCommit({ value, onCommit }: { value: string; onCommit: (value: string) => boolean }) {
  const commit = (input: HTMLInputElement) => {
    const next = (input.value.trim() || value).slice(0, 80);
    if (next === value) { input.value = next; return; }
    input.value = onCommit(next) ? next : value;
  };
  return <input key={value} aria-label="Instrument name" defaultValue={value} maxLength={80} onBlur={(event) => commit(event.currentTarget)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} />;
}

export default function ChiptuneInstrumentEditor({ song, selected, onSelect, onInstrument, onAdd, onDuplicate, onRemove, onAudition }: ChiptuneInstrumentEditorProps) {
  const index = Math.min(selected, song.instruments.length - 1);
  const instrument = song.instruments[index];
  const edit = (change: Partial<ChiptuneInstrument>) => onInstrument(index, { ...instrument, ...change });
  const editEnvelope = (target: ChiptuneTarget, change: Partial<ChiptuneEnvelope>) => onInstrument(index, {
    ...instrument,
    envelopes: { ...instrument.envelopes, [target]: { ...instrument.envelopes[target], ...change } },
  });
  return <div className="chiptune-instrument-layout">
    <div className="chiptune-instrument-list" aria-label="Instruments">
      {song.instruments.map((item, position) => <button key={position} type="button" className={`chiptune-instrument-choice${position === index ? " is-active" : ""}`} onClick={() => onSelect(position)}><span>{String(position + 1).padStart(2, "0")}</span>{item.name}</button>)}
      <div className="tool-toolbar">
        <button type="button" disabled={song.instruments.length >= 32} onClick={onAdd}>+ New</button>
        <button type="button" disabled={song.instruments.length >= 32} onClick={onDuplicate}>Duplicate</button>
        <button type="button" disabled={song.instruments.length <= 1} onClick={onRemove}>Delete</button>
      </div>
    </div>
    <div className="chiptune-instrument-form">
      <div className="chiptune-instrument-head">
        <label className="tool-field">Name<NameCommit value={instrument.name} onCommit={(name) => edit({ name })} /></label>
        <label className="tool-field">Wave<select aria-label="Instrument wave" value={instrument.wave} onChange={(event) => edit({ wave: event.target.value as ChiptuneWave })}>{CHIPTUNE_WAVES.map((wave) => <option key={wave} value={wave}>{wave}</option>)}</select></label>
        <button type="button" onClick={() => onAudition(instrument)}>▶ Audition</button>
      </div>
      <div className="chiptune-sliders">
        <label><span>Volume</span><input aria-label="Instrument volume" type="range" min={0} max={1} step={0.01} value={instrument.volume} onChange={(event) => edit({ volume: Number(event.target.value) })} /><output>{instrument.volume.toFixed(2)}</output></label>
        <label><span>Tune</span><input aria-label="Instrument tune" type="range" min={-24} max={24} step={1} value={instrument.tune} onChange={(event) => edit({ tune: Number(event.target.value) })} /><output>{instrument.tune > 0 ? `+${instrument.tune}` : instrument.tune} st</output></label>
        <label><span>Pulse</span><input aria-label="Instrument pulse width" type="range" min={0.05} max={0.95} step={0.01} value={instrument.pulse} onChange={(event) => edit({ pulse: Number(event.target.value) })} /><output>{Math.round(instrument.pulse * 100)}%</output></label>
        <label><span>Cutoff</span><input aria-label="Instrument cutoff" type="range" min={100} max={18000} step={100} value={instrument.cutoff} onChange={(event) => edit({ cutoff: Number(event.target.value) })} /><output>{Math.round(instrument.cutoff)} Hz</output></label>
      </div>
      <h4>Envelopes</h4>
      <div className="chiptune-envelopes">
        {CHIPTUNE_TARGETS.map((target) => {
          const envelope = instrument.envelopes[target];
          const [low, high] = CHIPTUNE_DEPTH_BOUNDS[target];
          const depthStep = target === "pitch" ? 1 : target === "cutoff" ? 100 : 0.01;
          return <fieldset key={target} className="chiptune-envelope">
            <legend>{TARGET_LABELS[target]}</legend>
            <NumberCommit label={`${TARGET_LABELS[target]} attack`} value={envelope.attack} min={0} max={10} step={0.005} onChange={(attack) => editEnvelope(target, { attack })} />
            <NumberCommit label={`${TARGET_LABELS[target]} decay`} value={envelope.decay} min={0} max={10} step={0.005} onChange={(decay) => editEnvelope(target, { decay })} />
            <NumberCommit label={`${TARGET_LABELS[target]} sustain`} value={envelope.sustain} min={0} max={1} step={0.01} onChange={(sustain) => editEnvelope(target, { sustain })} />
            <NumberCommit label={`${TARGET_LABELS[target]} release`} value={envelope.release} min={0} max={10} step={0.005} onChange={(release) => editEnvelope(target, { release })} />
            <NumberCommit label={`${TARGET_LABELS[target]} depth`} value={envelope.depth} min={low} max={high} step={depthStep} onChange={(depth) => editEnvelope(target, { depth })} />
          </fieldset>;
        })}
      </div>
      <small className="tool-hint">Attack, decay and release are seconds; sustain is 0–1. Depth adds the envelope to the wave, tuning, filter cutoff or pulse width. Audition and Play render a fresh take, so edits apply on the next audition or Play. Deleting an instrument moves its notes to the first instrument.</small>
    </div>
  </div>;
}
