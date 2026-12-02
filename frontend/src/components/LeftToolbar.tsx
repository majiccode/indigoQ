"use client";

import { useMemo, useState } from "react";
import { getWorkspaceTypes } from "@/lib/workspaceRegistry";

interface LeftToolbarProps {
  onCreate: (type: string) => void;
  disabled?: boolean;
}

export default function LeftToolbar({ onCreate, disabled = false }: LeftToolbarProps) {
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
    <aside className="left-toolbar">
      <button
        type="button"
        className={`left-toolbar-toggle ${open ? "is-open" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-label={open ? "Collapse toolbar" : "Expand toolbar"}
        title={open ? "Collapse toolbar" : "Expand toolbar"}
      >
        {open ? "✕" : "+"}
      </button>

      {open && (
        <div className="left-toolbar-body">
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
              className={`workspace-add-item ${disabled ? "is-disabled" : ""}`}
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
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
    </aside>
  );
}
