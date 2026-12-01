"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject, type PointerEventHandler, type DragEventHandler } from "react";
import { worldToScreen } from "@/lib/geometry";
import type { Graph, Viewport, Workspace } from "@/lib/types";

// Below this scale, render the same live React tree as a read-only preview.
const INTERACTION_SCALE = 0.35;

export default function GraphWorkspace({ workspace, selected, graphRef, viewportRef, onOpen, onRename, onPointerDown, onDrop, children }: {
  workspace: Workspace;
  selected: boolean;
  graphRef: RefObject<Graph>;
  viewportRef: RefObject<Viewport>;
  onOpen: () => void;
  onRename: () => void;
  onPointerDown: PointerEventHandler<HTMLDivElement>;
  onDrop: DragEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [interactive, setInteractive] = useState(true);

  useEffect(() => {
    let frame = 0;
    let previousInteractive = true;
    const update = () => {
      const container = containerRef.current;
      const current = graphRef.current.workspaces.find((item) => item.id === workspace.id);
      const viewport = viewportRef.current;
      if (container && current) {
        const screen = worldToScreen(viewport, { x: current.x, y: current.y });
        container.style.transform = `translate(${screen.x}px, ${screen.y}px) scale(${viewport.scale})`;
        container.style.width = `${current.width}px`;
        container.style.height = `${current.height}px`;
        container.style.setProperty('--checker-tile', `${32 / viewport.scale}px`);
        container.style.setProperty('--ws-border', `${1.4 / viewport.scale}px`);
        container.style.setProperty('--ws-selected-border', `${2 / viewport.scale}px`);
        container.style.setProperty('--ws-glow', `${7 / viewport.scale}px`);
        const nextInteractive = viewport.scale >= INTERACTION_SCALE;
        if (nextInteractive !== previousInteractive) {
          previousInteractive = nextInteractive;
          setInteractive(nextInteractive);
        }
      }
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [workspace.id, graphRef, viewportRef]);

  return (
    <div ref={containerRef} className={`graph-workspace-content${selected ? " is-selected" : ""}`} data-workspace-id={workspace.id}
      data-detail={interactive ? "interactive" : "preview"}
      style={{ width: workspace.width, height: workspace.height, zIndex: selected ? 2 : 1 }}
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest(".graph-workspace-header")) onRename();
        else onOpen();
      }}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
      onDrop={onDrop}>
      <div className="graph-workspace-clip">
        <div className="graph-workspace-header" aria-hidden="true">
          <span className="graph-workspace-dots" />
          <span className="graph-workspace-title">{workspace.name}</span>
          <span className="graph-workspace-magnify" />
        </div>
        <div className="graph-workspace-body">
          <div className="workspace-live-surface" inert={!interactive}>{children}</div>
          {!interactive && (
            <button type="button" className="workspace-preview-cover" aria-label={`Open ${workspace.name}`}
              onDoubleClick={(event) => { event.stopPropagation(); onOpen(); }}
              onKeyDown={(event) => { if (event.key === "Enter") onOpen(); }} />
          )}
        </div>
      </div>
      <div className="graph-workspace-border" aria-hidden="true" />
    </div>
  );
}
