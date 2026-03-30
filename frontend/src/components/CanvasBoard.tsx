import { useEffect, useMemo, useRef } from "react";
import type React from "react";
import type { DrawAction } from "../lib/socketEvents";

type CanvasBoardProps = {
  resetKey: string | number;
  isDrawer: boolean;
  incomingActions: DrawAction[];
  onDrawBatch: (actions: DrawAction[]) => void;
  color: string;
  lineWidthNorm: number; // relative to min(width,height)
  toolMode: "draw" | "erase" | "bucket";
};

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n));
}

export function CanvasBoard({
  resetKey,
  isDrawer,
  incomingActions,
  onDrawBatch,
  color,
  lineWidthNorm,
  toolMode,
}: CanvasBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const cssSizeRef = useRef({ w: 1, h: 1 });
  const dprRef = useRef(1);

  const lastAppliedKeyRef = useRef<string>("");
  const rafFlushRef = useRef<number | null>(null);
  const pendingTimeoutRef = useRef<number | null>(null);
  const lastSentAtRef = useRef<number>(0);
  const bufferRef = useRef<DrawAction[]>([]);
  const isDrawingRef = useRef(false);

  const sendColor = useMemo(() => color, [color]);
  const sendLineWidth = useMemo(() => lineWidthNorm, [lineWidthNorm]);
  const sendMode = useMemo(() => toolMode, [toolMode]);

  function resizeIfNeeded() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width);
    const cssH = Math.max(1, rect.height);
    cssSizeRef.current = { w: cssW, h: cssH };
    const dpr = window.devicePixelRatio || 1;
    dprRef.current = dpr;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctxRef.current = ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }

  function clearCanvas() {
    const ctx = ctxRef.current;
    const canvas = canvasRef.current;
    if (!ctx || !canvas) return;
    const { w, h } = cssSizeRef.current;
    ctx.clearRect(0, 0, w, h);
    // Ensure erase/draw mode doesn't leak into later strokes.
    ctx.globalCompositeOperation = "source-over";
  }

  function applyAction(action: DrawAction) {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const { w: cssW, h: cssH } = cssSizeRef.current;
    const minDim = Math.min(cssW, cssH);

    if (action.type === "clear") {
      clearCanvas();
      return;
    }
    if (action.type === "fill") {
      const { w, h } = cssSizeRef.current;
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = action.color ?? "#000000";
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      return;
    }

    const mode = action.mode ?? "draw";
    // Save/restore so globalCompositeOperation doesn't leak across actions.
    ctx.save();
    ctx.globalCompositeOperation = mode === "erase" ? "destination-out" : "source-over";

    // For stroke actions, we need style per action.
    if (action.color) ctx.strokeStyle = action.color;
    if (typeof action.lineWidth === "number") {
      ctx.lineWidth = Math.max(1, action.lineWidth * minDim);
    }

    const x = typeof action.x === "number" ? clamp01(action.x) * cssW : 0;
    const y = typeof action.y === "number" ? clamp01(action.y) * cssH : 0;

    if (action.type === "start") {
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else if (action.type === "move") {
      ctx.lineTo(x, y);
      ctx.stroke();
    } else if (action.type === "end") {
      ctx.closePath();
    }

    ctx.restore();
  }

  function flushBuffer() {
    rafFlushRef.current = null;
    const minIntervalMs = 50; // Reduce network chatter for stability.
    const now = Date.now();
    if (now - lastSentAtRef.current < minIntervalMs) {
      const remaining = minIntervalMs - (now - lastSentAtRef.current);
      if (pendingTimeoutRef.current == null) {
        pendingTimeoutRef.current = window.setTimeout(() => {
          pendingTimeoutRef.current = null;
          flushBuffer();
        }, remaining);
      }
      return;
    }
    const buf = bufferRef.current;
    if (buf.length === 0) return;
    const out = buf.splice(0, buf.length);
    onDrawBatch(out);
    lastSentAtRef.current = now;
  }

  function addToBuffer(action: DrawAction) {
    bufferRef.current.push(action);
    if (rafFlushRef.current == null) {
      rafFlushRef.current = window.requestAnimationFrame(() => flushBuffer());
    }
  }

  useEffect(() => {
    resizeIfNeeded();
    const onResize = () => resizeIfNeeded();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Round changes: clear and reset any internal caches.
    resizeIfNeeded();
    clearCanvas();
    bufferRef.current = [];
    isDrawingRef.current = false;
    lastAppliedKeyRef.current = "";
  }, [resetKey]);

  useEffect(() => {
    // Apply only when resetKey is stable; also avoid applying same incoming array.
    if (incomingActions.length === 0) return;
    const key = `${resetKey}:${incomingActions.length}:${incomingActions[incomingActions.length - 1]?.timestamp ?? 0}`;
    if (key === lastAppliedKeyRef.current) return;
    lastAppliedKeyRef.current = key;
    clearCanvas();
    for (const a of incomingActions) applyAction(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingActions, resetKey]);

  function getNormPos(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const x = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
    const y = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0;
    return { x: clamp01(x), y: clamp01(y) };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawer) return;
    (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
    if (sendMode === "bucket") {
      const act: DrawAction = {
        type: "fill",
        color: sendColor,
        mode: "draw",
        timestamp: Date.now(),
      };
      applyAction(act);
      addToBuffer(act);
      return;
    }
    isDrawingRef.current = true;
    const { x, y } = getNormPos(e);
    const act: DrawAction = {
      type: "start",
      x,
      y,
      color: sendColor,
      lineWidth: sendLineWidth,
      mode: sendMode,
      timestamp: Date.now(),
    };
    applyAction(act);
    addToBuffer(act);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawer) return;
    if (!isDrawingRef.current) return;
    const { x, y } = getNormPos(e);
    const act: DrawAction = {
      type: "move",
      x,
      y,
      color: sendColor,
      lineWidth: sendLineWidth,
      mode: sendMode === "bucket" ? "draw" : sendMode,
      timestamp: Date.now(),
    };
    applyAction(act);
    addToBuffer(act);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawer) return;
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const { x, y } = getNormPos(e);
    const act: DrawAction = {
      type: "end",
      x,
      y,
      color: sendColor,
      lineWidth: sendLineWidth,
      mode: sendMode === "bucket" ? "draw" : sendMode,
      timestamp: Date.now(),
    };
    applyAction(act);
    addToBuffer(act);
  }

  return (
    <div className="relative w-full rounded-xl overflow-hidden border border-white/10 bg-white/0">
      <canvas
        ref={canvasRef}
        className={`w-full h-[520px] touch-none ${
          isDrawer ? "cursor-crosshair" : "cursor-default"
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          // If user leaves while drawing, stop gracefully.
          if (!isDrawer) return;
          if (!isDrawingRef.current) return;
          isDrawingRef.current = false;
        }}
      />
      {isDrawer ? (
        <div className="absolute top-3 left-3 rounded-full bg-blue-600/90 text-white px-3 py-1 text-xs">
          你在绘画
        </div>
      ) : null}
    </div>
  );
}

