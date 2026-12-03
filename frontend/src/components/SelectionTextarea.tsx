"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { detectSelectionTokens, type SelectionToken } from "@/lib/selectionEditors";
import SelectionEditors from "./SelectionEditors";

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange"> & {
  value: string;
  onChange: (event: { target: { value: string } }) => void;
};

export default function SelectionTextarea({ value, onChange, onSelect, onKeyUp, onMouseUp, readOnly, disabled, ...props }: Props) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(value);
  const selection = useRef({ from: 0, to: 0 });
  const selecting = useRef(false);
  const [picked, setPicked] = useState<{ text: string; tokens: SelectionToken[] } | null>(null);
  useEffect(() => { latest.current = value; }, [value]);

  const inspect = (element: HTMLTextAreaElement) => {
    if (selecting.current) return;
    const { selectionStart: from, selectionEnd: to } = element;
    selection.current = { from, to };
    setPicked({ text: element.value, tokens: detectSelectionTokens(element.value, 0, from, to) });
  };

  useEffect(() => {
    const settle = () => {
      if (!selecting.current) return;
      selecting.current = false;
      editor.current?.parentElement?.classList.remove("is-pointer-selecting");
      if (editor.current) inspect(editor.current);
    };
    window.addEventListener("pointerup", settle);
    window.addEventListener("pointercancel", settle);
    window.addEventListener("blur", settle);
    return () => {
      window.removeEventListener("pointerup", settle);
      window.removeEventListener("pointercancel", settle);
      window.removeEventListener("blur", settle);
    };
  }, []);

  const replace = (token: SelectionToken, replacement: string) => {
    const element = editor.current;
    if (!element || readOnly || disabled) return;
    const text = latest.current;
    const current = detectSelectionTokens(text, 0, selection.current.from, selection.current.to)
      .find((item) => item.from === token.from && item.kind === token.kind);
    if (!current) return;
    const next = text.slice(0, current.from) + replacement + text.slice(current.to);
    const range = { from: current.from, to: current.from + replacement.length };
    latest.current = next;
    selection.current = range;
    onChange({ target: { value: next } });
    setPicked({ text: next, tokens: detectSelectionTokens(next, 0, range.from, range.to) });
    element.value = next;
    element.setSelectionRange(range.from, range.to);
  };

  return <div className="selection-textarea">
    <textarea {...props} ref={editor} value={value} readOnly={readOnly} disabled={disabled}
      onChange={(event) => { latest.current = event.target.value; onChange(event); inspect(event.currentTarget); }}
      onPointerDown={(event) => { if (event.button === 0) { selecting.current = true; event.currentTarget.parentElement?.classList.add("is-pointer-selecting"); } props.onPointerDown?.(event); }}
      onKeyUp={(event) => { inspect(event.currentTarget); onKeyUp?.(event); }}
      onMouseUp={(event) => { inspect(event.currentTarget); onMouseUp?.(event); }}
      onSelect={(event) => { inspect(event.currentTarget); onSelect?.(event); }} />
    {!readOnly && !disabled && picked?.text === value && picked.tokens.length > 0 && <div className="textarea-instruments"><SelectionEditors tokens={picked.tokens} onChange={replace} /></div>}
  </div>;
}
