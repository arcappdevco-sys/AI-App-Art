"use client";

import { useEffect, type RefObject } from "react";
import { CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM, zoomCanvasAtPoint, type CanvasViewport } from "./canvas-zoom";

type ZoomableFlow = {
  getViewport: () => CanvasViewport;
  setViewport: (viewport: CanvasViewport, options?: { duration?: number }) => Promise<boolean>;
};

export function useCanvasNodeWheelZoom(
  canvasRef: RefObject<HTMLElement | null>,
  flowRef: RefObject<ZoomableFlow | null>,
) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0 || !(event.target instanceof Element)) return;
      if (!event.target.closest(".react-flow__node")
        || event.target.closest(".nowheel, input, textarea, select, [contenteditable='true']")) return;
      const flow = flowRef.current;
      if (!flow) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = canvas.getBoundingClientRect();
      void flow.setViewport(zoomCanvasAtPoint(
        flow.getViewport(),
        { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
        event.deltaY,
        CANVAS_MIN_ZOOM,
        CANVAS_MAX_ZOOM,
      ), { duration: 0 });
    };
    canvas.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => canvas.removeEventListener("wheel", onWheel, { capture: true });
  }, [canvasRef, flowRef]);
}
