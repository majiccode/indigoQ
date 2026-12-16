"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { noteName, trackerKeyOffset, type ChiptuneCell, type ChiptuneRow, type ChiptuneSong } from "@/lib/chiptune";

interface ChiptuneTrackerProps {
  song: ChiptuneSong;
  pattern: number;
  instrument: number;
  playhead: { pattern: number; row: number } | null;
  onPattern: (index: number) => void;
  onInstrument: (index: number) => void;
  onCell: (pattern: number, row: number, channel: number, cell: ChiptuneCell | null) => boolean;
  onAddPattern: () => void;
  onDuplicatePattern: () => void;
  onRemovePattern: () => void;
  onAppendOrder: () => boolean;
  onRemoveOrder: (position: number) => boolean;
  onMoveOrder: (position: number, delta: number) => boolean;
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

export default function ChiptuneTracker({ song, pattern, instrument, playhead, onPattern, onInstrument, onCell, onAddPattern, onDuplicatePattern, onRemovePattern, onAppendOrder, onRemoveOrder, onMoveOrder }: ChiptuneTrackerProps) {
  const [cursor, setCursor] = useState({ row: 0, channel: 0 });
  const [octave, setOctave] = useState(4);
  const [orderFocus, setOrderFocus] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const selectedCell = useRef<HTMLDivElement>(null);
  const playingRowElement = useRef<HTMLDivElement>(null);

  const scrollRowIntoGrid = (element: HTMLElement | null) => {
    const container = grid.current;
    if (!container || !element) return;
    const containerRect = container.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    const top = elementRect.top - containerRect.top + container.scrollTop;
    const bottom = top + elementRect.height;
    const head = container.querySelector(".chiptune-grid-head");
    const headHeight = head ? head.getBoundingClientRect().height : 0;
    const viewTop = container.scrollTop + headHeight;
    const viewBottom = container.scrollTop + container.clientHeight;
    if (top < viewTop) container.scrollTop = Math.max(0, top - headHeight);
    else if (bottom > viewBottom) container.scrollTop = bottom - container.clientHeight;
  };

  const activePattern = Math.min(pattern, song.patterns.length - 1);
  const activeInstrument = Math.min(instrument, song.instruments.length - 1);
  const row = Math.min(cursor.row, song.rows - 1);
  const channel = Math.min(cursor.channel, 3);
  const orderPosition = Math.min(orderFocus, song.order.length - 1);
  const playingRow = playhead && playhead.pattern === activePattern ? playhead.row : null;
  const rows: ChiptuneRow[] = song.patterns[activePattern];

  useEffect(() => {
    scrollRowIntoGrid(selectedCell.current);
  }, [row, channel, activePattern]);

  useEffect(() => {
    if (playingRow !== null) scrollRowIntoGrid(playingRowElement.current);
  }, [playingRow, activePattern]);

  const edit = (cell: ChiptuneCell | null, advance: boolean) => {
    if (!onCell(activePattern, row, channel, cell)) return;
    if (advance) setCursor({ row: Math.min(song.rows - 1, row + 1), channel });
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    let nextRow = row;
    let nextChannel = channel;
    if (key === "ArrowUp") nextRow = Math.max(0, row - 1);
    else if (key === "ArrowDown" || key === "Enter") nextRow = Math.min(song.rows - 1, row + 1);
    else if (key === "ArrowLeft") nextChannel = Math.max(0, channel - 1);
    else if (key === "ArrowRight") nextChannel = Math.min(3, channel + 1);
    else if (key === "PageUp") nextRow = Math.max(0, row - 16);
    else if (key === "PageDown") nextRow = Math.min(song.rows - 1, row + 16);
    else if (key === "Home") nextRow = 0;
    else if (key === "End") nextRow = song.rows - 1;
    else if (key === "Backspace" || key === "Delete") {
      event.preventDefault();
      edit(null, false);
      return;
    } else if (key === " " || key === "`") {
      event.preventDefault();
      edit({ note: "off", instrument: activeInstrument }, true);
      return;
    } else if (key === "[") {
      event.preventDefault();
      setOctave((value) => clamp(value - 1, 1, 7));
      return;
    } else if (key === "]") {
      event.preventDefault();
      setOctave((value) => clamp(value + 1, 1, 7));
      return;
    } else if (/^[0-9]$/.test(key)) {
      event.preventDefault();
      const index = Number(key);
      if (index < song.instruments.length) onInstrument(index);
      return;
    } else {
      const offset = trackerKeyOffset(key);
      if (offset === null) return;
      event.preventDefault();
      edit({ note: clamp(12 * (octave + 1) + offset, 24, 107), instrument: activeInstrument }, true);
      return;
    }
    event.preventDefault();
    setCursor({ row: nextRow, channel: nextChannel });
  };

  return <>
    <div className="tool-toolbar chiptune-tracker-toolbar">
      <label>Pattern<select aria-label="Pattern" value={activePattern} onChange={(event) => onPattern(Number(event.target.value))}>{song.patterns.map((_, index) => <option key={index} value={index}>{String(index + 1).padStart(2, "0")}</option>)}</select></label>
      <button type="button" disabled={song.patterns.length >= 16} onClick={onAddPattern}>+ Pattern</button>
      <button type="button" disabled={song.patterns.length >= 16} onClick={onDuplicatePattern}>Duplicate</button>
      <button type="button" disabled={song.patterns.length <= 1} onClick={onRemovePattern}>Delete</button>
      <label>Pen<select aria-label="Note instrument" value={activeInstrument} onChange={(event) => onInstrument(Number(event.target.value))}>{song.instruments.map((item, index) => <option key={index} value={index}>{String(index + 1).padStart(2, "0")} {item.name}</option>)}</select></label>
      <label>Octave<select aria-label="Note octave" value={octave} onChange={(event) => setOctave(Number(event.target.value))}>{[1, 2, 3, 4, 5, 6, 7].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
    </div>
    <div className="tool-toolbar chiptune-order-toolbar">
      <span>Order</span>
      <div className="chiptune-order" role="list" aria-label="Song order">
        {song.order.map((entry, position) => <button key={position} type="button" role="listitem" title={`Step ${position + 1}: pattern ${entry + 1}`} className={`chiptune-order-step${position === orderPosition ? " is-active" : ""}`} onClick={() => { setOrderFocus(position); onPattern(entry); }}>{String(entry + 1).padStart(2, "0")}</button>)}
      </div>
      <button type="button" title="Append the current pattern to the song order" disabled={song.order.length >= 64} onClick={() => { if (onAppendOrder()) setOrderFocus(song.order.length); }}>Append</button>
      <button type="button" aria-label="Move order step left" disabled={orderPosition <= 0} onClick={() => { if (onMoveOrder(orderPosition, -1)) setOrderFocus(orderPosition - 1); }}>←</button>
      <button type="button" aria-label="Move order step right" disabled={orderPosition >= song.order.length - 1} onClick={() => { if (onMoveOrder(orderPosition, 1)) setOrderFocus(orderPosition + 1); }}>→</button>
      <button type="button" disabled={song.order.length <= 1} onClick={() => { if (onRemoveOrder(orderPosition)) setOrderFocus(Math.max(0, Math.min(orderPosition, song.order.length - 2))); }}>Remove</button>
    </div>
    <div ref={grid} className="chiptune-grid" role="grid" tabIndex={0} aria-label={`Pattern ${activePattern + 1} editor`} onKeyDown={keyDown}>
      <div className="chiptune-grid-head" role="row">
        <span>ROW</span>
        {[1, 2, 3, 4].map((header) => <span key={header}>CH {header}</span>)}
      </div>
      {rows.map((patternRow, rowIndex) => <div key={rowIndex} role="row" ref={rowIndex === playingRow ? playingRowElement : undefined} aria-current={rowIndex === playingRow ? "true" : undefined} className={`chiptune-row${rowIndex % 4 === 3 ? " is-beat" : ""}${rowIndex === row ? " is-cursor" : ""}${rowIndex === playingRow ? " is-playing" : ""}`}>
        <span className="chiptune-row-label">{String(rowIndex).padStart(2, "0")}</span>
        {patternRow.map((cell, channelIndex) => {
          const selected = rowIndex === row && channelIndex === channel;
          return <div key={channelIndex} ref={selected ? selectedCell : undefined} role="gridcell" aria-selected={selected} aria-label={`Channel ${channelIndex + 1} row ${rowIndex + 1}: ${cell ? `${noteName(cell.note)} instrument ${cell.instrument + 1}` : "empty"}`} className={`chiptune-cell${cell ? " is-note" : ""}${selected ? " is-selected" : ""}`} onPointerDown={(event) => { if (event.button !== 0) return; event.preventDefault(); setCursor({ row: rowIndex, channel: channelIndex }); grid.current?.focus(); }}>
            <span className="chiptune-note">{cell ? noteName(cell.note) : "···"}</span>
            <span className="chiptune-inst">{cell ? String(cell.instrument + 1).padStart(2, "0") : "--"}</span>
          </div>;
        })}
      </div>)}
    </div>
    <small className="tool-hint">During playback the green playhead follows the current row and scrolls the grid. Click a cell, then use A W S E D F T G Y H U J K to enter notes (K is the next C). Digits pick the pen instrument, Space writes OFF, Backspace clears, [ and ] change octave, arrows or Enter move, and Page Up/Down jump 16 rows. Click an order step to jump to its pattern; Append adds the current pattern.</small>
  </>;
}
