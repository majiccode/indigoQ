export const CHIPTUNE_WAVES = ["sine", "triangle", "saw", "square", "noise"] as const;
export type ChiptuneWave = (typeof CHIPTUNE_WAVES)[number];

export const CHIPTUNE_TARGETS = ["volume", "pitch", "cutoff", "pulse"] as const;
export type ChiptuneTarget = (typeof CHIPTUNE_TARGETS)[number];

export interface ChiptuneEnvelope {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  depth: number;
}

export interface ChiptuneInstrument {
  name: string;
  wave: ChiptuneWave;
  volume: number;
  tune: number;
  pulse: number;
  cutoff: number;
  envelopes: Record<ChiptuneTarget, ChiptuneEnvelope>;
}

export interface ChiptuneCell {
  note: number | "off";
  instrument: number;
}

export type ChiptuneRow = (ChiptuneCell | null)[];

export interface ChiptuneSong {
  version: 1;
  title: string;
  bpm: number;
  rows: 16 | 32 | 64;
  patterns: ChiptuneRow[][];
  order: number[];
  instruments: ChiptuneInstrument[];
}

export const CHIPTUNE_EXAMPLE_NAMES = ["Copper Comet", "Pocket Observatory", "Rain on the Arcade"] as const;
export const CHIPTUNE_MAX_SECONDS = 120;
const ATTACK_FLOOR = 0.003;
const RELEASE_FLOOR = 0.005;
export const CHIPTUNE_DEPTH_BOUNDS: Record<ChiptuneTarget, [number, number]> = {
  volume: [0, 1],
  pitch: [-48, 48],
  cutoff: [-18000, 18000],
  pulse: [-0.9, 0.9],
};

const TRACKER_SEMITONES: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12,
};

export function defaultInstrument(name = "New instrument"): ChiptuneInstrument {
  const envelopes = {} as Record<ChiptuneTarget, ChiptuneEnvelope>;
  for (const target of CHIPTUNE_TARGETS) {
    envelopes[target] = { attack: 0.005, decay: 0.12, sustain: 0.65, release: 0.12, depth: target === "volume" ? 1 : 0 };
  }
  return { name, wave: "square", volume: 0.65, tune: 0, pulse: 0.5, cutoff: 12000, envelopes };
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function keys(value: unknown, expected: readonly string[], label: string): Record<string, unknown> {
  const object = record(value, label);
  const actual = Object.keys(object).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    throw new Error(`${label} must contain exactly: ${expected.join(", ")}`);
  }
  return object;
}

function number(value: unknown, low: number, high: number, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high) {
    throw new Error(`${label} must be a finite number in ${low}..${high}`);
  }
  return value;
}

function integer(value: unknown, low: number, high: number, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) {
    throw new Error(`${label} must be an integer in ${low}..${high}`);
  }
  return value;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 80 || !value.trim() || [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) > 126)) {
    throw new Error(`${label} must be 1..80 printable ASCII characters`);
  }
  return value;
}

export function validateInstrument(value: unknown): ChiptuneInstrument {
  const instrument = keys(value, ["name", "wave", "volume", "tune", "pulse", "cutoff", "envelopes"], "instrument");
  text(instrument.name, "instrument name");
  if (!CHIPTUNE_WAVES.includes(instrument.wave as ChiptuneWave)) {
    throw new Error(`instrument wave must be one of ${CHIPTUNE_WAVES.join(", ")}`);
  }
  number(instrument.volume, 0, 1, "volume");
  number(instrument.tune, -24, 24, "tune");
  number(instrument.pulse, 0.05, 0.95, "pulse");
  number(instrument.cutoff, 100, 18000, "cutoff");
  const envelopes = keys(instrument.envelopes, CHIPTUNE_TARGETS, "envelopes");
  for (const target of CHIPTUNE_TARGETS) {
    const envelope = keys(envelopes[target], ["attack", "decay", "sustain", "release", "depth"], target);
    number(envelope.attack, 0, 10, `${target} attack`);
    number(envelope.decay, 0, 10, `${target} decay`);
    number(envelope.sustain, 0, 1, `${target} sustain`);
    number(envelope.release, 0, 10, `${target} release`);
    number(envelope.depth, CHIPTUNE_DEPTH_BOUNDS[target][0], CHIPTUNE_DEPTH_BOUNDS[target][1], `${target} depth`);
  }
  return value as ChiptuneInstrument;
}

export function validateSong(value: unknown): ChiptuneSong {
  const song = keys(value, ["version", "title", "bpm", "rows", "patterns", "order", "instruments"], "song");
  integer(song.version, 1, 1, "version");
  text(song.title, "title");
  const bpm = number(song.bpm, 40, 300, "bpm");
  const rows = integer(song.rows, 16, 64, "rows");
  if (rows !== 16 && rows !== 32 && rows !== 64) throw new Error("rows must be 16, 32, or 64");
  if (!Array.isArray(song.instruments) || song.instruments.length < 1 || song.instruments.length > 32) {
    throw new Error("instruments must be a list with 1..32 entries");
  }
  const instruments = song.instruments.map(validateInstrument);
  if (!Array.isArray(song.patterns) || song.patterns.length < 1 || song.patterns.length > 16) {
    throw new Error("patterns must be a list with 1..16 entries");
  }
  for (const pattern of song.patterns) {
    if (!Array.isArray(pattern) || pattern.length !== rows) throw new Error("all patterns must have exactly rows rows");
    for (const row of pattern) {
      if (!Array.isArray(row) || row.length !== 4) throw new Error("each row must contain exactly four cells");
      for (const cell of row) {
        if (cell === null) continue;
        const entry = keys(cell, ["note", "instrument"], "cell");
        if (entry.note !== "off") integer(entry.note, 24, 107, "note");
        integer(entry.instrument, 0, instruments.length - 1, "instrument index");
      }
    }
  }
  if (!Array.isArray(song.order) || song.order.length < 1 || song.order.length > 64) {
    throw new Error("order must be a list with 1..64 entries");
  }
  for (const index of song.order) integer(index, 0, song.patterns.length - 1, "order index");
  const duration = (song.order.length * rows * 15) / bpm;
  if (duration + tailSeconds(instruments) > CHIPTUNE_MAX_SECONDS) {
    throw new Error("song including release tail must not exceed 120 seconds");
  }
  return value as ChiptuneSong;
}

function tailSeconds(instruments: ChiptuneInstrument[]) {
  return Math.max(RELEASE_FLOOR, ...instruments.map((instrument) => instrument.envelopes.volume.release));
}

export function parseSongText(text: string): ChiptuneSong {
  return validateSong(JSON.parse(text));
}

const JSON_FENCE = /```(?:json)?\s*([\s\S]*?)\s*```/i;

export function parseGeneratedSong(text: string): ChiptuneSong {
  const trimmed = text.trim();
  const fenced = trimmed.match(JSON_FENCE);
  const body = fenced ? fenced[1] : trimmed;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The model did not return a song JSON object.");
  return validateSong(JSON.parse(body.slice(start, end + 1)));
}

export const CHIPTUNE_AI_SYSTEM = [
  "You compose original chiptune tracker songs. Reply with ONLY one JSON object and no prose or Markdown.",
  'Top-level keys: version, title, bpm, rows, patterns, order, instruments. version is 1.',
  "title is 1-80 printable ASCII characters. bpm is 40-300. rows is 16, 32, or 64.",
  "patterns holds 1-16 patterns. Each pattern has exactly `rows` rows and each row has exactly four channel cells.",
  'A cell is null (sustain the previous note), or {"note": midi, "instrument": index} where midi is 24-107, or {"note": "off"} to release.',
  "order lists pattern indices to play in sequence (1-64 entries).",
  "instruments holds 1-32 voices. Each voice has exactly: name, wave, volume, tune, pulse, cutoff, envelopes.",
  'wave is "sine", "triangle", "saw", "square", or "noise". volume is 0-1, tune -24..24, pulse 0.05-0.95, cutoff 100-18000.',
  "envelopes has exactly volume, pitch, cutoff, and pulse; each has exactly attack (0-10), decay (0-10), sustain (0-1), release (0-10), and depth.",
  "depth ranges: volume 0-1, pitch -48..48, cutoff -18000..18000, pulse -0.9..0.9.",
  "Use MIDI notes (69 = A4). Keep the whole song including release tails under 120 seconds. Do not add keys not listed here.",
"Example shape (one 16-row pattern, two instruments):",
'{"version":1,"title":"AI Example","bpm":120,"rows":16,"patterns":[[[{"note":60,"instrument":0},null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null],[null,null,null,null]]],"order":[0],"instruments":[{"name":"Lead","wave":"square","volume":0.7,"tune":0,"pulse":0.5,"cutoff":8000,"envelopes":{"volume":{"attack":0.005,"decay":0.12,"sustain":0.65,"release":0.12,"depth":1},"pitch":{"attack":0.005,"decay":0.12,"sustain":0.65,"release":0.12,"depth":0},"cutoff":{"attack":0.005,"decay":0.12,"sustain":0.65,"release":0.12,"depth":0},"pulse":{"attack":0.005,"decay":0.12,"sustain":0.65,"release":0.12,"depth":0}}}]}',
].join("\n");

export function serializeSong(song: ChiptuneSong): string {
  return JSON.stringify(song, null, 2);
}

export function songDurationSeconds(song: ChiptuneSong): number {
  return (song.rows * song.order.length * 15) / song.bpm;
}

export function rowSample(rowIndex: number, bpm: number, sampleRate = 22050): number {
  return Math.round((rowIndex * sampleRate * 15) / bpm);
}

export function noteName(note: number | "off"): string {
  if (note === "off") return "OFF";
  if (!Number.isInteger(note) || note < 0 || note > 127) return "...";
  return `${["C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-"][note % 12]}${Math.floor(note / 12) - 1}`;
}

export function exampleSong(index = 0): ChiptuneSong {
  integer(index, 0, CHIPTUNE_EXAMPLE_NAMES.length - 1, "example index");
  if (index === 0) {
    const lead = defaultInstrument("Raster pulse lead");
    lead.volume = 0.7;
    lead.pulse = 0.22;
    lead.cutoff = 6500;
    Object.assign(lead.envelopes.volume, { attack: 0.004, decay: 0.07, sustain: 0.72, release: 0.045 });
    Object.assign(lead.envelopes.pulse, { attack: 0.18, decay: 0.22, sustain: 0.35, depth: 0.24 });
    Object.assign(lead.envelopes.pitch, { attack: 0, decay: 0.025, sustain: 0, depth: 0.7 });
    const bass = defaultInstrument("Disk drive bass");
    bass.wave = "saw";
    bass.volume = 0.85;
    bass.cutoff = 650;
    Object.assign(bass.envelopes.volume, { attack: 0.003, decay: 0.1, sustain: 0.35, release: 0.035 });
    Object.assign(bass.envelopes.cutoff, { attack: 0, decay: 0.09, sustain: 0, depth: 2200 });
    const arp = defaultInstrument("Three-note illusion");
    arp.volume = 0.4;
    arp.pulse = 0.5;
    arp.cutoff = 4800;
    Object.assign(arp.envelopes.volume, { attack: 0.003, decay: 0.065, sustain: 0.15, release: 0.02 });
    const kick = defaultInstrument("SID-style kick");
    kick.wave = "triangle";
    kick.volume = 1;
    kick.cutoff = 1800;
    Object.assign(kick.envelopes.volume, { attack: 0, decay: 0.13, sustain: 0, release: 0.02 });
    Object.assign(kick.envelopes.pitch, { attack: 0, decay: 0.035, sustain: 0, depth: 30 });
    const snare = defaultInstrument("Noise backbeat");
    snare.wave = "noise";
    snare.volume = 0.8;
    snare.cutoff = 6500;
    Object.assign(snare.envelopes.volume, { attack: 0, decay: 0.105, sustain: 0, release: 0.02 });
    const hat = defaultInstrument("Pixel hi-hat");
    hat.wave = "noise";
    hat.volume = 0.32;
    hat.cutoff = 10000;
    Object.assign(hat.envelopes.volume, { attack: 0, decay: 0.025, sustain: 0, release: 0.01 });

    const roots = [33, 29, 36, 31];
    const thirds = [3, 4, 4, 4];
    const themeA = [
      [69, 72, 76, 79, 76, 72, 71, 76],
      [69, 72, 77, 76, 72, 69, 67, 69],
      [67, 72, 76, 79, 81, 79, 76, 72],
      [71, 74, 79, 77, 74, 71, 67, 68],
    ];
    const themeB = [
      [81, 79, 76, 72, 76, 79, 83, 81],
      [81, 77, 76, 72, 69, 72, 76, 77],
      [79, 76, 72, 67, 72, 76, 79, 84],
      [83, 81, 79, 74, 77, 74, 71, 68],
    ];
    const sections = ["intro", "a", "a-answer", "b", "b-answer", "break", "final", "final-answer"];
    const patterns: ChiptuneRow[][] = [];
    const phraseSteps = [0, 2, 5, 6, 8, 10, 12, 14];
    for (const section of sections) {
      const pattern: ChiptuneRow[] = Array.from({ length: 64 }, () => [null, null, null, null]);
      for (let bar = 0; bar < roots.length; bar++) {
        const root = roots[bar];
        const chord = [root + 24, root + 24 + thirds[bar], root + 31];
        for (let step = 0; step < 16; step++) {
          const row = bar * 16 + step;
          if (section !== "break" || step % 2 === 0) pattern[row][2] = { note: chord[step % 3], instrument: 2 };
          if ([0, 3, 6, 8, 11, 14].includes(step) && (section !== "intro" || bar >= 2)) {
            const bassNote = root + (step === 6 || step === 14 ? 12 : step === 11 ? 7 : 0);
            pattern[row][1] = { note: bassNote, instrument: 1 };
            if (row + 1 < 64) pattern[row + 1][1] = { note: "off", instrument: 1 };
          }
          if (section === "intro" && bar < 2) continue;
          let drum: number | null;
          if (section === "break" && bar < 2) {
            drum = step % 4 === 2 ? 5 : null;
          } else {
            drum = [0, 8].includes(step) ? 3 : [4, 12].includes(step) ? 4 : step % 2 === 0 ? 5 : null;
          }
          if (bar === 3 && section.endsWith("answer") && step >= 12) drum = [4, 5, 4, 4][step - 12];
          if (drum !== null) pattern[row][3] = { note: drum === 3 ? 36 : 60, instrument: drum };
          const melody = section.startsWith("b") ? themeB[bar] : themeA[bar];
          for (let phraseNote = 0; phraseNote < phraseSteps.length; phraseNote++) {
            const phraseStep = phraseSteps[phraseNote];
            if (section === "intro" && (bar !== 3 || phraseStep < 8)) continue;
            if (section === "break" && phraseStep !== 0 && phraseStep !== 8) continue;
            let note = melody[phraseNote];
            if (section.endsWith("answer") && bar >= 2) note += phraseNote === 4 || phraseNote === 6 ? 12 : 0;
            const melodyRow = bar * 16 + phraseStep;
            pattern[melodyRow][0] = { note, instrument: 0 };
            if ([2, 6, 10, 14].includes(phraseStep) && melodyRow + 1 < 64) pattern[melodyRow + 1][0] = { note: "off", instrument: 0 };
          }
        }
      }
      patterns.push(pattern);
    }
    return validateSong({
      version: 1,
      title: CHIPTUNE_EXAMPLE_NAMES[index],
      bpm: 144,
      rows: 64,
      patterns,
      order: [0, 1, 2, 1, 2, 3, 4, 5, 6, 7],
      instruments: [lead, bass, arp, kick, snare, hat],
    });
  }

  const lead = defaultInstrument("Comet lead");
  lead.wave = (["square", "triangle", "saw"] as const)[index];
  lead.volume = 0.55;
  lead.cutoff = [7000, 4200, 3200][index];
  lead.pulse = 0.3;
  Object.assign(lead.envelopes.volume, { decay: 0.09, sustain: 0.5, release: 0.1 });
  Object.assign(lead.envelopes.cutoff, { depth: 2200, decay: 0.16, sustain: 0.1 });
  const bass = defaultInstrument("Orbit bass");
  bass.wave = "triangle";
  bass.volume = 0.75;
  bass.cutoff = 1600;
  Object.assign(bass.envelopes.volume, { decay: 0.12, sustain: 0.5 });
  const kick = defaultInstrument("Tiny kick");
  kick.wave = "sine";
  kick.volume = 0.85;
  kick.cutoff = 1800;
  Object.assign(kick.envelopes.volume, { attack: 0, decay: 0.11, sustain: 0, release: 0.04 });
  Object.assign(kick.envelopes.pitch, { attack: 0, decay: 0.045, sustain: 0, depth: 20 });
  const hat = defaultInstrument("Pixel snare");
  hat.wave = "noise";
  hat.volume = 0.35;
  hat.cutoff = 6500;
  Object.assign(hat.envelopes.volume, { attack: 0, decay: 0.055, sustain: 0, release: 0.025 });

  const melodies = [
    [72, 76, 79, 83, 79, 76, 74, 71],
    [69, 72, 76, 74, 81, 76, 72, 67],
    [74, 77, 81, 84, 79, 77, 72, 69],
  ];
  const roots = [
    [36, 41],
    [33, 38],
    [38, 34],
  ][index];
  const patterns: ChiptuneRow[][] = [];
  for (let part = 0; part < 2; part++) {
    const rows: ChiptuneRow[] = Array.from({ length: 32 }, () => [null, null, null, null]);
    for (let row = 0; row < 32; row++) {
      if (row % 4 === 0) rows[row][0] = { note: melodies[index][(Math.floor(row / 4) + part * 3) % 8] + (part === 0 ? 0 : -2), instrument: 0 };
      if (row % 4 === 3) rows[row][0] = { note: "off", instrument: 0 };
      if (row % 8 === 0) rows[row][1] = { note: roots[part] + (row === 24 ? 7 : 0), instrument: 1 };
      if (row % 8 === 6) rows[row][1] = { note: "off", instrument: 1 };
      if (row % 8 === 0 || (part === 1 && row === 22)) rows[row][2] = { note: 36, instrument: 2 };
      if (row % 4 === 2 || row % 8 === 4) rows[row][3] = { note: 60, instrument: 3 };
    }
    patterns.push(rows);
  }
  return validateSong({
    version: 1,
    title: CHIPTUNE_EXAMPLE_NAMES[index],
    bpm: [132, 112, 148][index],
    rows: 32,
    patterns,
    order: [0, 1],
    instruments: [lead, bass, kick, hat],
  });
}

export function trackerKeyOffset(key: string): number | null {
  return TRACKER_SEMITONES[key.toLowerCase()] ?? null;
}

function emptyRow(): ChiptuneRow {
  return [null, null, null, null];
}

function cloneCell(cell: ChiptuneCell | null): ChiptuneCell | null {
  return cell ? { note: cell.note, instrument: cell.instrument } : null;
}

function cloneInstrument(instrument: ChiptuneInstrument): ChiptuneInstrument {
  const envelopes = {} as Record<ChiptuneTarget, ChiptuneEnvelope>;
  for (const target of CHIPTUNE_TARGETS) envelopes[target] = { ...instrument.envelopes[target] };
  return { ...instrument, envelopes };
}

export function cloneSong(song: ChiptuneSong): ChiptuneSong {
  return {
    version: 1,
    title: song.title,
    bpm: song.bpm,
    rows: song.rows,
    order: [...song.order],
    instruments: song.instruments.map(cloneInstrument),
    patterns: song.patterns.map((pattern) => pattern.map((row) => row.map(cloneCell))),
  };
}

export function emptySong(title = "New chiptune"): ChiptuneSong {
  return validateSong({
    version: 1,
    title,
    bpm: 120,
    rows: 32,
    patterns: [Array.from({ length: 32 }, emptyRow)],
    order: [0],
    instruments: [defaultInstrument("Square lead")],
  });
}

export function updateSong(song: ChiptuneSong, change: { title?: string; bpm?: number; rows?: 16 | 32 | 64 }): ChiptuneSong {
  const next = cloneSong(song);
  if (change.title !== undefined) next.title = change.title;
  if (change.bpm !== undefined) next.bpm = change.bpm;
  if (change.rows !== undefined && change.rows !== song.rows) {
    const rows = change.rows;
    next.rows = rows;
    next.patterns = next.patterns.map((pattern) => Array.from({ length: rows }, (_, index) => {
      const row = pattern[index];
      return row ? row.map(cloneCell) : emptyRow();
    }));
  }
  return validateSong(next);
}

export function setCell(song: ChiptuneSong, pattern: number, row: number, channel: number, cell: ChiptuneCell | null): ChiptuneSong {
  const patternIndex = integer(pattern, 0, song.patterns.length - 1, "pattern index");
  const rowIndex = integer(row, 0, song.rows - 1, "row index");
  const channelIndex = integer(channel, 0, 3, "channel");
  const next = cloneSong(song);
  next.patterns[patternIndex][rowIndex][channelIndex] = cell ? { note: cell.note, instrument: cell.instrument } : null;
  return validateSong(next);
}

export function updateInstrument(song: ChiptuneSong, index: number, instrument: ChiptuneInstrument): ChiptuneSong {
  const target = integer(index, 0, song.instruments.length - 1, "instrument index");
  const next = cloneSong(song);
  next.instruments[target] = cloneInstrument(validateInstrument(instrument));
  return validateSong(next);
}

export function addInstrument(song: ChiptuneSong, instrument = defaultInstrument(`Instrument ${song.instruments.length + 1}`)): ChiptuneSong {
  if (song.instruments.length >= 32) throw new Error("instruments must be a list with 1..32 entries");
  const next = cloneSong(song);
  next.instruments.push(cloneInstrument(validateInstrument(instrument)));
  return validateSong(next);
}

export function duplicateInstrument(song: ChiptuneSong, index: number): ChiptuneSong {
  if (song.instruments.length >= 32) throw new Error("instruments must be a list with 1..32 entries");
  const source = integer(index, 0, song.instruments.length - 1, "instrument index");
  const instrument = song.instruments[source];
  const suffix = " copy";
  const name = instrument.name.length + suffix.length <= 80
    ? instrument.name + suffix
    : instrument.name.slice(0, 80 - suffix.length) + suffix;
  return addInstrument(song, { ...cloneInstrument(instrument), name });
}

export function removeInstrument(song: ChiptuneSong, index: number): ChiptuneSong {
  if (song.instruments.length <= 1) throw new Error("at least one instrument is required");
  const target = integer(index, 0, song.instruments.length - 1, "instrument index");
  const next = cloneSong(song);
  next.instruments.splice(target, 1);
  for (const pattern of next.patterns) for (const row of pattern) for (const cell of row) {
    if (!cell) continue;
    if (cell.instrument === target) cell.instrument = 0;
    else if (cell.instrument > target) cell.instrument -= 1;
  }
  return validateSong(next);
}

export function addPattern(song: ChiptuneSong): ChiptuneSong {
  if (song.patterns.length >= 16) throw new Error("patterns must be a list with 1..16 entries");
  const next = cloneSong(song);
  next.patterns.push(Array.from({ length: song.rows }, emptyRow));
  return validateSong(next);
}

export function duplicatePattern(song: ChiptuneSong, index: number): ChiptuneSong {
  if (song.patterns.length >= 16) throw new Error("patterns must be a list with 1..16 entries");
  const source = integer(index, 0, song.patterns.length - 1, "pattern index");
  const next = cloneSong(song);
  next.patterns.push(next.patterns[source].map((row) => row.map(cloneCell)));
  return validateSong(next);
}

export function removePattern(song: ChiptuneSong, index: number): ChiptuneSong {
  if (song.patterns.length <= 1) throw new Error("at least one pattern is required");
  const target = integer(index, 0, song.patterns.length - 1, "pattern index");
  const next = cloneSong(song);
  next.patterns.splice(target, 1);
  next.order = next.order.filter((entry) => entry !== target).map((entry) => entry > target ? entry - 1 : entry);
  if (!next.order.length) next.order = [0];
  return validateSong(next);
}

export function appendOrderStep(song: ChiptuneSong, pattern: number): ChiptuneSong {
  if (song.order.length >= 64) throw new Error("order must be a list with 1..64 entries");
  const patternIndex = integer(pattern, 0, song.patterns.length - 1, "pattern index");
  const next = cloneSong(song);
  next.order.push(patternIndex);
  return validateSong(next);
}

export function removeOrderStep(song: ChiptuneSong, position: number): ChiptuneSong {
  if (song.order.length <= 1) throw new Error("order must keep at least one step");
  const target = integer(position, 0, song.order.length - 1, "order position");
  const next = cloneSong(song);
  next.order.splice(target, 1);
  return validateSong(next);
}

export function moveOrderStep(song: ChiptuneSong, position: number, delta: number): ChiptuneSong {
  const target = integer(position, 0, song.order.length - 1, "order position");
  const destination = integer(target + delta, 0, song.order.length - 1, "order destination");
  const next = cloneSong(song);
  const [step] = next.order.splice(target, 1);
  next.order.splice(destination, 0, step);
  return validateSong(next);
}

function adsrAt(time: number, envelope: ChiptuneEnvelope, gate: number, amplitude: boolean): number {
  if (time < 0) return 0;
  const attack = Math.max(envelope.attack, amplitude ? ATTACK_FLOOR : 0);
  const decay = envelope.decay;
  const sustain = envelope.sustain;
  const release = Math.max(envelope.release, amplitude ? RELEASE_FLOOR : 0);
  let held: number;
  if (attack && time < attack) held = time / attack;
  else if (decay && time < attack + decay) held = 1 - (1 - sustain) * (time - attack) / decay;
  else held = sustain;
  if (time < gate) return held;
  let level: number;
  if (attack && gate < attack) level = gate / attack;
  else if (decay && gate < attack + decay) level = 1 - (1 - sustain) * (gate - attack) / decay;
  else level = sustain;
  if (!release) return 0;
  return level * Math.max(0, 1 - (time - gate) / release);
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function voice(output: Float32Array, start: number, gate: number, end: number, instrument: ChiptuneInstrument, note: number, sampleRate: number, seed: number) {
  const envelope = instrument.envelopes;
  const gateSeconds = (gate - start) / sampleRate;
  const random = seededRandom(seed);
  let phase = 0;
  let previous = 0;
  for (let offset = start; offset < Math.min(end, output.length); offset += 256) {
    const count = Math.min(256, end - offset, output.length - offset);
    let cutoffSum = 0;
    for (let index = 0; index < count; index++) {
      const time = (offset + index - start) / sampleRate;
      const level = adsrAt(time, envelope.cutoff, gateSeconds, false);
      cutoffSum += Math.min(sampleRate * 0.45, Math.max(100, instrument.cutoff + level * envelope.cutoff.depth));
    }
    const cutoff = cutoffSum / count;
    const coefficient = Math.exp((-2 * Math.PI * cutoff) / sampleRate);
    for (let index = 0; index < count; index++) {
      const time = (offset + index - start) / sampleRate;
      const pitchLevel = adsrAt(time, envelope.pitch, gateSeconds, false);
      const frequency = Math.min(sampleRate * 0.45, 440 * 2 ** ((note - 69 + instrument.tune + pitchLevel * envelope.pitch.depth) / 12));
      const cycle = phase;
      let signal: number;
      if (instrument.wave === "sine") signal = Math.sin(2 * Math.PI * cycle);
      else if (instrument.wave === "triangle") signal = 1 - 4 * Math.abs(cycle - 0.5);
      else if (instrument.wave === "saw") signal = 2 * cycle - 1;
      else if (instrument.wave === "square") {
        const pulse = Math.min(0.95, Math.max(0.05, instrument.pulse + adsrAt(time, envelope.pulse, gateSeconds, false) * envelope.pulse.depth));
        signal = cycle < pulse ? 1 : -1;
      } else signal = random() * 2 - 1;
      phase = (phase + frequency / sampleRate) % 1;
      previous = (1 - coefficient) * signal + coefficient * previous;
      const volumeLevel = adsrAt(time, envelope.volume, gateSeconds, true);
      let amplitude = 1 - envelope.volume.depth + envelope.volume.depth * volumeLevel;
      amplitude *= Math.min(1, time / ATTACK_FLOOR);
      amplitude *= Math.min(1, Math.max(0, (end - (offset + index)) / (sampleRate * RELEASE_FLOOR)));
      output[offset + index] += previous * amplitude * instrument.volume * 0.18;
    }
  }
}

function mutedChannels(muted: readonly number[]): Set<number> {
  const result = new Set<number>();
  for (const channel of muted) result.add(integer(channel, 0, 3, "muted channel"));
  return result;
}

function render(song: ChiptuneSong, sampleRate: number, muted: Set<number>, loop: boolean): Float32Array<ArrayBuffer> {
  const totalRows = song.rows * song.order.length;
  const body = rowSample(totalRows, song.bpm, sampleRate);
  const tail = Math.ceil(tailSeconds(song.instruments) * sampleRate);
  const output = new Float32Array(loop ? 2 * body : body + tail);
  for (let channel = 0; channel < 4; channel++) {
    if (muted.has(channel)) continue;
    const events: { position: number; cell: ChiptuneCell }[] = [];
    for (let cycle = 0; cycle < (loop ? 3 : 1); cycle++) {
      for (let orderIndex = 0; orderIndex < song.order.length; orderIndex++) {
        const pattern = song.patterns[song.order[orderIndex]];
        for (let rowIndex = 0; rowIndex < song.rows; rowIndex++) {
          const cell = pattern[rowIndex][channel];
          if (cell) events.push({ position: cycle * body + rowSample(orderIndex * song.rows + rowIndex, song.bpm, sampleRate), cell });
        }
      }
    }
    let nextNote = output.length + tail;
    const following = new Array<number>(events.length).fill(nextNote);
    for (let index = events.length - 1; index >= 0; index--) {
      following[index] = nextNote;
      if (events[index].cell.note !== "off") nextNote = events[index].position;
    }
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      if (event.cell.note === "off" || event.position >= output.length) continue;
      const instrument = song.instruments[event.cell.instrument];
      const gate = index + 1 < events.length ? events[index + 1].position : body;
      const release = Math.max(instrument.envelopes.volume.release, RELEASE_FLOOR);
      const end = Math.min(gate + Math.ceil(release * sampleRate), following[index] + Math.ceil(RELEASE_FLOOR * sampleRate));
      voice(output, event.position, gate, end, instrument, event.cell.note, sampleRate, channel * 100003 + (index % Math.max(1, Math.floor(events.length / (loop ? 3 : 1)))));
    }
  }
  for (let index = 0; index < output.length; index++) output[index] = Math.tanh(output[index]);
  return output;
}

export function renderSong(song: ChiptuneSong, sampleRate = 22050, muted: readonly number[] = [], loop = false): Float32Array<ArrayBuffer> {
  validateSong(song);
  if (sampleRate !== 22050 && sampleRate !== 44100) throw new Error("sampleRate must be 22050 or 44100");
  return render(song, sampleRate, mutedChannels(muted), loop);
}

export function renderAudition(instrument: ChiptuneInstrument, note = 60, sampleRate = 22050): Float32Array<ArrayBuffer> {
  validateInstrument(instrument);
  integer(note, 24, 107, "note");
  const gate = Math.round(0.45 * sampleRate);
  const release = Math.max(instrument.envelopes.volume.release, RELEASE_FLOOR);
  const output = new Float32Array(gate + Math.ceil(release * sampleRate));
  voice(output, 0, gate, output.length, instrument, note, sampleRate, 0);
  for (let index = 0; index < output.length; index++) output[index] = Math.tanh(output[index]);
  return output;
}
