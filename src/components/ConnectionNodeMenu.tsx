"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { OnConnectEnd } from "@xyflow/react";

export type ConnectionMenuState = {
  nodeId: string;
  handleId: string;
  handleType: "source" | "target";
  x: number;
  y: number;
};

export function useConnectionNodeMenu(scope: string) {
  const [stored, setMenu] = useState<{ scope: string; menu: ConnectionMenuState } | null>(null);
  useEffect(() => () => setMenu(null), [scope]);
  const onConnectEnd: OnConnectEnd = (event, state) => {
    const handle = state.fromHandle;
    if (!handle || !handle.nodeId || !handle.id || state.isValid !== null) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!point) return;
    const target = document.elementFromPoint(point.clientX, point.clientY);
    if (!target?.classList.contains("react-flow__pane")) return;
    setMenu({ scope, menu: {
      nodeId: handle.nodeId, handleId: handle.id, handleType: handle.type,
      x: point.clientX, y: point.clientY,
    } });
  };
  const closeMenu = useCallback(() => setMenu(null), []);
  return { menu: stored?.scope === scope ? stored.menu : null, closeMenu, onConnectEnd };
}

export function ConnectionNodeMenu({ menu, options, onChoose, onClose }: {
  menu: ConnectionMenuState;
  options: { key: string; label: string; detail: string }[];
  onChoose: (key: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    };
    const pointerdown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as globalThis.Node)) onClose();
    };
    document.addEventListener("keydown", keydown);
    document.addEventListener("pointerdown", pointerdown);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", pointerdown);
    };
  }, [onClose]);

  return <div ref={ref} className="ff-connection-menu nodrag nowheel"
    style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 288)), top: Math.max(8, Math.min(menu.y, window.innerHeight - 320)) }}
    role="dialog" aria-label="Add connected node" onPointerDown={(event) => event.stopPropagation()}>
    <div className="ff-connection-menu-heading">
      <strong>Add connected node</strong>
      <button type="button" aria-label="Close connected node menu" onClick={onClose}>×</button>
    </div>
    {options.length ? <div className="ff-connection-menu-options">
      {options.map((option) => <button type="button" key={option.key} onClick={() => onChoose(option.key)}>
        <span>{option.label}</span><small>{option.detail}</small>
      </button>)}
    </div> : <p>No compatible nodes are available for this connector.</p>}
  </div>;
}
