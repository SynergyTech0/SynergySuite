"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ParticipantTile, useLocalParticipant, useMaybeTrackRefContext, useRoomContext } from "@livekit/components-react";
import { Participant, RoomEvent, Track } from "livekit-client";
import { addStroke, colorOf, opacityOf, pictureBox, pointIn, readStroke, still, type Box, type Point, type Stroke } from "@/lib/draw";

type Drawing = { on: boolean; strokes: Stroke[]; now: number; draw: (part: { id: string; share: string; points: Point[] }) => void };
const DrawingContext = createContext<Drawing | null>(null);

export function DrawingProvider({ on, children }: { on: boolean; children: ReactNode }) {
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const onData = (payload: Uint8Array, from?: Participant, _kind?: unknown, topic?: string) => {
      const part = topic === "draw" && from ? readStroke(payload) : null;
      if (part && from) setStrokes((s) => addStroke(s, from, part, Date.now()));
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room]);

  const drawn = strokes.length > 0;
  useEffect(() => {
    if (!drawn) return;
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setStrokes((s) => { const left = still(s, at); return left.length === s.length ? s : left; });
    }, 100);
    return () => clearInterval(t);
  }, [drawn]);

  const draw = useCallback((part: { id: string; share: string; points: Point[] }) => {
    setStrokes((s) => addStroke(s, localParticipant, part, Date.now()));
    localParticipant.publishData(new TextEncoder().encode(JSON.stringify(part)), { reliable: true, topic: "draw" });
  }, [localParticipant]);

  const value = useMemo(() => ({ on, strokes, now, draw }), [on, strokes, now, draw]);
  return <DrawingContext.Provider value={value}>{children}</DrawingContext.Provider>;
}

export default function ShareTile() {
  const ref = useMaybeTrackRefContext();
  const wrap = useRef<HTMLDivElement | null>(null);
  const shared = ref?.source === Track.Source.ScreenShare ? ref.publication?.trackSid : undefined;
  return (
    <div className="mtile" ref={wrap}>
      <ParticipantTile />
      {shared && <DrawLayer share={shared} wrap={wrap} />}
    </div>
  );
}

function DrawLayer({ share, wrap }: { share: string; wrap: { current: HTMLDivElement | null } }) {
  const d = useContext(DrawingContext);
  const { localParticipant } = useLocalParticipant();
  const [box, setBox] = useState<Box | null>(null);
  const pen = useRef<{ id: string; waiting: Point[]; last: Point; sent: number } | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const v = el.querySelector("video");
      const next = v ? pictureBox(el.clientWidth, el.clientHeight, v.videoWidth, v.videoHeight) : null;
      setBox((b) => (JSON.stringify(b) === JSON.stringify(next) ? b : next));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    const t = setInterval(measure, 1000);
    return () => { seen.disconnect(); clearInterval(t); };
  }, [wrap, share]);

  if (!d || !box) return null;
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return pointIn({ left: 0, top: 0, width: r.width, height: r.height }, e.clientX - r.left, e.clientY - r.top);
  };
  const flush = () => {
    const p = pen.current;
    if (!p || !p.waiting.length) return;
    d.draw({ id: p.id, share, points: p.waiting });
    p.waiting = [];
    p.sent = Date.now();
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    const point = d.on && e.button === 0 ? at(e) : null;
    if (!point) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pen.current = { id: crypto.randomUUID(), waiting: [point], last: point, sent: 0 };
    flush();
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const p = pen.current;
    const point = p && at(e);
    if (!p || !point || Math.hypot(point[0] - p.last[0], point[1] - p.last[1]) < 0.002) return;
    p.last = point;
    p.waiting.push(point);
    if (Date.now() - p.sent > 60) flush();
  };
  const up = () => { flush(); pen.current = null; };

  return (
    <svg className={`drawlayer ${d.on ? "on" : ""}`} style={{ ...box, cursor: d.on ? "crosshair" : undefined }}
      viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden={!d.on} aria-label="Draw on the shared screen"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      color={colorOf(localParticipant.identity)}>
      {d.strokes.filter((s) => s.share === share).map((s) => (
        <polyline key={s.id} points={(s.points.length === 1 ? [s.points[0], s.points[0]] : s.points).map((p) => p.join(",")).join(" ")}
          fill="none" stroke={s.color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" opacity={opacityOf(s, d.now)}>
          <title>{s.by}</title>
        </polyline>
      ))}
    </svg>
  );
}
