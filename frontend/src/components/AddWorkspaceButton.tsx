"use client";

import { useMemo, useState } from "react";
import { getWorkspaceTypes } from "@/lib/workspaceRegistry";

interface AddWorkspaceButtonProps {
  onCreate: (type: string) => void;
  label?: string;
  className?: string;
  disabled?: boolean;
}

export default function AddWorkspaceButton({
  onCreate,
  label = "Add workspace",
  className,
  disabled = false,
}: AddWorkspaceButtonProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const types = useMemo(
    () => getWorkspaceTypes().slice().sort((a, b) => a.name.localeCompare(b.name)),
    [],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return !q
      ? types
      : types.filter((type) => `${type.name} ${type.type} ${type.description}`.toLowerCase().includes(q));
  }, [query, types]);

  return (
    <div className="add-workspace-button-wrap" style={{ position: "relative", display: "inline-block" }}>
      <button
        type="button"
        className={`hud-button ${className ?? ""}`}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        aria-label={label}
        title={label}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
          <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      {open && (
        <div
          className="workspace-add-menu"
          style={{ position: "absolute", top: 42, left: 0, zIndex: 60 }}
          role="menu"
          aria-label="Workspace types"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <input
            className="workspace-add-search"
            aria-label="Search workspace types"
            placeholder="Search types…"
            value={query}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setQuery("");
                setOpen(false);
              }
            }}
          />
          {visible.map((type) => (
            <button
              key={type.type}
              type="button"
              role="menuitem"
              className="workspace-add-item"
              onClick={() => {
                setOpen(false);
                setQuery("");
                onCreate(type.type);
              }}
            >
              <strong>{type.name}</strong>
              <small>{type.description}</small>
            </button>
          ))}
          {!visible.length && (
            <small className="workspace-add-empty">No types match “{query.trim()}”.</small>
          )}
        </div>
      )}
    </div>
  );
}
