"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Img } from "./Img";

const chip = "pointer-events-none rounded-full px-4 py-1.5 font-[family-name:var(--font-mono)] text-[12px] uppercase tracking-[.08em]";

type Labels = { before: string; after: string; slider: string; moreDamaged: string; moreRepaired: string; beforeAlt: string; afterAlt: string };

// Drag, swipe or use the arrow keys to compare the damaged and repaired truck.
// Only horizontal movement is captured, so the page still scrolls on phones.
export function BeforeAfter({ before, after, labels, className = "", priority = false, sweep = false, children, chipsBottom = false }:
  { before: string; after: string; labels: Labels; className?: string; priority?: boolean; sweep?: boolean; children?: ReactNode; chipsBottom?: boolean }) {
  const [pos, setPos] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const touched = useRef(false);

  const move = useCallback((x: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r) setPos(Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100)));
  }, []);

  useEffect(() => {
    if (!sweep || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const start = window.setTimeout(() => {
      const t0 = performance.now(), dur = 2800;
      const tick = (t: number) => {
        if (touched.current) return;
        const k = Math.min(1, (t - t0) / dur);
        setPos(50 + 36 * Math.sin(k * Math.PI * 2) * (1 - k * 0.15));
        if (k < 1) raf = requestAnimationFrame(tick); else setPos(50);
      };
      raf = requestAnimationFrame(tick);
    }, 1600);
    return () => { clearTimeout(start); cancelAnimationFrame(raf); };
  }, [sweep]);

  return (
    <div ref={box} className={`relative cursor-ew-resize select-none overflow-hidden ${className}`} style={{ touchAction: "pan-y" }}
      onPointerDown={(e) => { if ((e.target as HTMLElement).closest("a,button,[data-nodrag]")) return; dragging.current = true; touched.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); move(e.clientX); }}
      onPointerMove={(e) => { if (dragging.current) move(e.clientX); }}
      onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }}>
      <Img name={after} alt={labels.afterAlt} priority={priority} sizes="(min-width:1440px) 1380px, 100vw" className="absolute inset-0 h-full w-full object-cover object-[50%_62%]" />
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        <Img name={before} alt={labels.beforeAlt} priority={priority} sizes="(min-width:1440px) 1380px, 100vw" className="absolute inset-0 h-full w-full object-cover object-[50%_62%]" />
      </div>
      {children}
      <span className={`${chip} absolute left-4 bg-black/60 text-white backdrop-blur-md ${chipsBottom ? "bottom-4 lg:bottom-6 lg:left-8" : "top-4"}`}>{labels.before}</span>
      <span className={`${chip} absolute right-4 bg-sun text-black ${chipsBottom ? "bottom-4 lg:bottom-6 lg:right-8" : "top-4"}`}>{labels.after}</span>
      <div className="pointer-events-none absolute inset-y-0 w-[3px] -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.15)]" style={{ left: `${pos}%` }}>
        <div role="slider" tabIndex={0} aria-label={labels.slider} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos)}
          aria-valuetext={pos > 50 ? labels.moreDamaged : labels.moreRepaired}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 4; touched.current = true;
            if (e.key === "ArrowLeft") { setPos((p) => Math.max(0, p - step)); e.preventDefault(); }
            if (e.key === "ArrowRight") { setPos((p) => Math.min(100, p + step)); e.preventDefault(); }
            if (e.key === "Home") { setPos(0); e.preventDefault(); }
            if (e.key === "End") { setPos(100); e.preventDefault(); }
          }}
          className="pointer-events-auto absolute left-1/2 top-1/2 grid h-[56px] w-[56px] -translate-x-1/2 -translate-y-1/2 cursor-ew-resize place-items-center rounded-full bg-sun text-[20px] shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white">
          <span aria-hidden>↔</span>
        </div>
      </div>
    </div>
  );
}
