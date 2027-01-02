"use client";
import { useEffect, useRef } from "react";
import { formatPence } from "@/lib/formatGbp";
import { clamp } from "@/lib/mathClamp";
import type { PourLaneId } from "@/lib/landingPourData";
type Rgb = [number, number, number];
const EM: Rgb = [7, 134, 115];
const BOT: Rgb = [11, 46, 40];
const PINK: Rgb = [236, 86, 119];
const CREAM: Rgb = [240, 220, 203];
const WH: Rgb = [255, 255, 255];
type VesselSpec = {
  id: PourLaneId;
  o: string;
  i: string;
  top: number;
  bot: number;
  bw: number;
  c0: Rgb;
  c1: Rgb;
  ht: number;
  hc: Rgb;
  sc: Rgb;
  ba: number;
  bc: Rgb;
  st: Rgb;
  /** What sits in or on this glass, 0 to 1. */
  lumps?: number;
  ice?: number;
  lime?: number;
  straw?: number;
  pick?: number;
  cup?: number;
};
/* Sculpted half-silhouettes around CX=750, mirrored cleanly during morph */
export const VESSEL_SPECS: readonly VesselSpec[] = [
  { id: "beer", o: "M122,292 C128,326 133,348 131,368 C129,388 121,398 117,418 L92,794 Q90,812 74,812 L0,812", i: "M115,292 C121,326 126,348 124,368 C122,388 114,398 110,418 L86,780 Q85,790 76,790 L0,790", top: 332, bot: 790, bw: 92, c0: EM, c1: BOT, ht: 26, hc: WH, sc: CREAM, ba: 0.55, bc: WH, st: EM, lumps: 1, },
  { id: "guinness", o: "M104,292 C132,350 136,410 116,490 C100,560 88,690 84,796 Q82,812 68,812 L0,812", i: "M97,292 C125,352 129,410 109,488 C93,558 82,680 78,780 Q77,790 66,790 L0,790", top: 332, bot: 790, bw: 84, c0: [58, 34, 28], c1: [20, 12, 11], ht: 44, hc: [248, 236, 217], sc: CREAM, ba: 0.25, bc: WH, st: [58, 34, 28], lumps: 1, },
  { id: "cider", o: "M112,292 C118,420 100,640 88,796 Q86,812 70,812 L0,812", i: "M105,292 C111,420 93,640 82,780 Q81,790 70,790 L0,790", top: 332, bot: 790, bw: 78, c0: [240, 178, 72], c1: [205, 122, 34], ht: 0, hc: WH, sc: CREAM, ba: 0.9, bc: WH, st: [222, 150, 53], },
  { id: "wine", o: "M94,336 C120,404 126,474 102,542 C86,586 40,606 12,614 L9,782 C10,795 62,799 98,804 L98,812 L0,812", i: "M87,336 C113,404 119,472 96,538 C80,580 40,598 0,602", top: 394, bot: 602, bw: 80, c0: PINK, c1: [164, 34, 68], ht: 0, hc: WH, sc: WH, ba: 0, bc: WH, st: PINK, },
  { id: "prosecco", o: "M56,270 C70,390 66,540 36,606 C24,630 14,636 10,644 L8,782 C10,795 54,799 88,804 L88,812 L0,812", i: "M50,270 C63,390 59,536 30,600 C20,620 8,626 0,626", top: 320, bot: 626, bw: 40, c0: [250, 222, 150], c1: [226, 172, 84], ht: 0, hc: WH, sc: WH, ba: 0.9, bc: WH, st: [238, 197, 117], },
  { id: "cocktail", o: "M134,384 L15,566 Q9,574 9,586 L9,782 C10,795 64,799 104,804 L104,812 L0,812", i: "M124,384 L6,560 L0,561", top: 400, bot: 560, bw: 36, c0: [248, 178, 196], c1: PINK, ht: 0, hc: CREAM, sc: BOT, ba: 0.28, bc: WH, st: PINK, ice: 0.55, pick: 1, },
  { id: "gin", o: "M100,330 C150,400 152,520 98,584 C72,612 30,622 12,630 L9,782 C10,795 62,799 98,804 L98,812 L0,812", i: "M93,330 C142,402 144,516 92,578 C68,604 30,616 0,618", top: 390, bot: 618, bw: 96, c0: [214, 240, 233], c1: [140, 205, 192], ht: 0, hc: WH, sc: BOT, ba: 0.85, bc: WH, st: [177, 222, 212], ice: 1, lime: 1, },
  { id: "af", o: "M94,300 L88,796 Q87,812 72,812 L0,812", i: "M87,300 L82,770 Q81,780 72,780 L0,780", top: 340, bot: 780, bw: 64, c0: [195, 240, 232], c1: EM, ht: 0, hc: WH, sc: BOT, ba: 0.85, bc: WH, st: EM, ice: 1, lime: 1, straw: 1, },
  { id: "soft", o: "M112,300 L88,796 Q87,812 72,812 L0,812", i: "M105,300 L82,770 Q81,780 72,780 L0,780", top: 340, bot: 780, bw: 78, c0: [132, 62, 44], c1: [58, 24, 20], ht: 0, hc: WH, sc: BOT, ba: 0.85, bc: WH, st: [132, 62, 44], ice: 1, lime: 1, straw: 1, },
  { id: "coffee", o: "M128,522 C130,650 110,772 60,798 L58,812 L0,812", i: "M120,522 C122,640 104,752 56,778 L0,780", top: 550, bot: 780, bw: 84, c0: [107, 74, 51], c1: BOT, ht: 14, hc: CREAM, sc: CREAM, ba: 0, bc: WH, st: [107, 74, 51], cup: 1, },
];
export const CX = 750;
const M_PTS = 96;
const K_PTS = 64;
export const N_WAVE = 44;
export const LUMP_INDICES = [9, 13, 17, 21, 25, 29, 33];
export const ICE_SPECS = [
  { ox: -40, an: -12 },
  { ox: 10, an: 9 },
  { ox: 52, an: 22 },
];
export const BUBBLE_COUNT = 20;
function springStep(s: { x: number; v: number }, target: number, k: number, c: number, dt: number) {
  const n = Math.max(1, Math.ceil(dt / 0.008));
  const h = dt / n;
  for (let i = 0; i < n; i += 1) {
    s.v += (-k * (s.x - target) - c * s.v) * h;
    s.x += s.v * h;
  }
}
function mirrorPath(pts: Float32Array, count: number, close: boolean): string {
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = CX - (pts[i * 2] ?? 0);
    const y = pts[i * 2 + 1] ?? 0;
    parts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  for (let i = count - 1; i >= 0; i -= 1) {
    const x = CX + (pts[i * 2] ?? 0);
    const y = pts[i * 2 + 1] ?? 0;
    parts.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
  }
  if (close) parts.push("Z");
  return parts.join(" ");
}
export function usePourVesselEngine(laneIndex: number, budgetPence: number, rulerMaxPence: number, targetFrac: number) {
  const svgRef = useRef<SVGSVGElement>(null);
  const tmpPathRef = useRef<SVGPathElement>(null);
  const ggRef = useRef<SVGGElement>(null);
  const gfillRef = useRef<SVGPathElement>(null);
  const goutRef = useRef<SVGPathElement>(null);
  const cavPRef = useRef<SVGPathElement>(null);
  const liqRef = useRef<SVGPathElement>(null);
  const headRef = useRef<SVGPathElement>(null);
  const surfRef = useRef<SVGPathElement>(null);
  const shineRef = useRef<SVGPathElement>(null);
  const g0Ref = useRef<SVGStopElement>(null);
  const g1Ref = useRef<SVGStopElement>(null);
  const streamRef = useRef<SVGRectElement>(null);
  const lvlLineRef = useRef<SVGLineElement>(null);
  const knobRef = useRef<SVGGElement>(null);
  const knobBadgeTextRef = useRef<SVGTextElement>(null);
  const coffeeUnderRef = useRef<SVGGElement>(null);
  const strawRef = useRef<SVGGElement>(null);
  const pickRef = useRef<SVGGElement>(null);
  const limeRef = useRef<SVGGElement>(null);
  const steamRef = useRef<SVGGElement>(null);
  const iceGroupRef = useRef<SVGGElement>(null);
  const lumpsGroupRef = useRef<SVGGElement>(null);
  const bubsGroupRef = useRef<SVGGElement>(null);
  const engineRef = useRef({
    sampled: false,
    samplesO: [] as Float32Array[],
    samplesI: [] as Float32Array[],
    W: VESSEL_SPECS.map((_, i): number => (i === 0 ? 1 : 0)),
    Wf: VESSEL_SPECS.map((_, i): number => (i === 0 ? 1 : 0)),
    Wt: VESSEL_SPECS.map((_, i): number => (i === 0 ? 1 : 0)),
    mo: { x: 1, v: 0 },
    curO: new Float32Array(M_PTS * 2),
    curI: new Float32Array(K_PTS * 2),
    yTop: 332,
    yBot: 790,
    lvl: { x: targetFrac, v: 0 },
    targetFrac,
    rot: { x: 0, v: 0 },
    tilt: { x: 0, v: 0 },
    rotT: 0,
    streamW: 0,
    streamBoost: 0.55,
    T: 0,
    dragging: false,
    laneIndex: 0,
    budgetPence,
    rulerMaxPence,
    h: new Float32Array(N_WAVE),
    v: new Float32Array(N_WAVE),
    ys: new Float32Array(N_WAVE),
    bubs: Array.from({ length: BUBBLE_COUNT }, (_, i) => ({
      x: ((i * 37) % 100) / 50 - 1,
      y: 410 + ((i * 53) % 360),
      r: 2.0 + (i % 4) * 0.9,
      sp: 44 + (i % 5) * 18,
    })),
  });
  const wakeRef = useRef<() => void>(() => {});
  useEffect(() => {
    const E = engineRef.current;
    const prevLane = E.laneIndex;
    const prevFrac = E.targetFrac;
    E.laneIndex = laneIndex;
    E.budgetPence = budgetPence;
    E.rulerMaxPence = rulerMaxPence;
    E.targetFrac = targetFrac;
    if (prevLane !== laneIndex) {
      E.Wf = E.W.slice();
      E.Wt = VESSEL_SPECS.map((_, i) => (i === laneIndex ? 1 : 0));
      E.mo.x = 0;
      E.mo.v = 0;
      E.streamBoost = 0.5;
      E.rot.v += 18;
      const mid = Math.floor(N_WAVE / 2);
      E.v[mid] = (E.v[mid] ?? 0) + 120;
      E.v[mid - 3] = (E.v[mid - 3] ?? 0) - 65;
      E.v[mid + 3] = (E.v[mid + 3] ?? 0) - 65;
    } else if (Math.abs(targetFrac - prevFrac) > 0.002) {
      const delta = targetFrac - prevFrac;
      if (delta > 0) E.streamBoost = Math.max(E.streamBoost, 0.25);
      const mid = Math.floor(N_WAVE / 2);
      const imp = clamp(delta * 420, -110, 110);
      E.v[mid] = (E.v[mid] ?? 0) + imp;
      E.v[mid - 2] = (E.v[mid - 2] ?? 0) + imp * 0.6;
      E.v[mid + 2] = (E.v[mid + 2] ?? 0) + imp * 0.6;
    }
    wakeRef.current();
  }, [laneIndex, budgetPence, rulerMaxPence, targetFrac]);
  useEffect(() => {
    const tmp = tmpPathRef.current;
    if (!tmp) return;
    const E = engineRef.current;
    const samplePath = (d: string, count: number): Float32Array => {
      tmp.setAttribute("d", d);
      const len = tmp.getTotalLength();
      const out = new Float32Array(count * 2);
      for (let i = 0; i < count; i += 1) {
        const pt = tmp.getPointAtLength((len * i) / (count - 1));
        out[i * 2] = pt.x;
        out[i * 2 + 1] = pt.y;
      }
      return out;
    };
    if (!E.sampled) {
      E.samplesO = VESSEL_SPECS.map((sp) => samplePath(sp.o, M_PTS));
      E.samplesI = VESSEL_SPECS.map((sp) => samplePath(sp.i, K_PTS));
      E.sampled = true;
    }
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let reduced = motion?.matches ?? false;
    if (reduced) {
      E.lvl.x = E.targetFrac;
      E.streamBoost = 0;
    } else {
      const mid = Math.floor(N_WAVE / 2);
      E.v[mid] = 110;
      E.v[mid - 3] = -55;
      E.v[mid + 3] = -55;
    }
    const xs: number[] = [];
    for (let i = 0; i < N_WAVE; i += 1) {
      xs.push(CX - 155 + (i * 310) / (N_WAVE - 1));
    }
    let rafId = 0;
    let last = performance.now();
    let visible = true;
    const wake = () => {
      if (rafId || !visible || document.hidden) return;
      last = performance.now();
      rafId = requestAnimationFrame(frame);
    };
    wakeRef.current = wake;
    const onMotionChange = (event: MediaQueryListEvent) => {
      reduced = event.matches;
      wake();
    };
    motion?.addEventListener?.("change", onMotionChange);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      if (visible) wake();
      else { cancelAnimationFrame(rafId); rafId = 0; }
    });
    if (svgRef.current) observer.observe(svgRef.current);
    const onVisibility = () => {
      if (document.hidden) { cancelAnimationFrame(rafId); rafId = 0; }
      else wake();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const mixNum = (getter: (sp: VesselSpec) => number): number => {
      let s = 0;
      for (let j = 0; j < VESSEL_SPECS.length; j += 1) {
        s += (E.W[j] ?? 0) * getter(VESSEL_SPECS[j]!);
      }
      return s;
    };
    const mixRgb = (getter: (sp: VesselSpec) => Rgb): string => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < VESSEL_SPECS.length; j += 1) {
        const w = clamp(E.W[j] ?? 0, 0, 1);
        const col = getter(VESSEL_SPECS[j]!);
        r += w * col[0];
        g += w * col[1];
        b += w * col[2];
      }
      return `rgb(${Math.round(clamp(r, 0, 255))},${Math.round(clamp(g, 0, 255))},${Math.round(clamp(b, 0, 255))})`;
    };
    const updateVesselShape = (dt: number) => {
      if (reduced) {
        E.mo.x = 1;
        E.mo.v = 0;
      } else {
        springStep(E.mo, 1, 145, 17, dt);
      }
      for (let j = 0; j < VESSEL_SPECS.length; j += 1) {
        const wf = E.Wf[j] ?? 0;
        const wt = E.Wt[j] ?? 0;
        E.W[j] = wf + (wt - wf) * E.mo.x;
      }
      E.curO.fill(0);
      E.curI.fill(0);
      for (let j = 0; j < VESSEL_SPECS.length; j += 1) {
        const w = E.W[j] ?? 0;
        if (Math.abs(w) < 0.0005) continue;
        const sO = E.samplesO[j]!;
        const sI = E.samplesI[j]!;
        for (let i = 0; i < M_PTS * 2; i += 1) E.curO[i] = (E.curO[i] ?? 0) + w * (sO[i] ?? 0);
        for (let i = 0; i < K_PTS * 2; i += 1) E.curI[i] = (E.curI[i] ?? 0) + w * (sI[i] ?? 0);
      }
      E.yTop = mixNum((s) => s.top);
      E.yBot = mixNum((s) => s.bot);
    };

    const updateLiquid = (dt: number) => {
      const prevLvl = E.lvl.x;
      if (reduced) {
        E.lvl.x = E.targetFrac;
        E.lvl.v = 0;
        E.rot.x = E.rot.v = E.rotT = 0;
        E.tilt.x = E.tilt.v = 0;
        E.streamW = E.streamBoost = 0;
      } else {
        springStep(E.lvl, E.targetFrac, 110, 15, dt);
        springStep(E.rot, E.rotT, 120, 14, dt);
        springStep(E.tilt, -E.rot.x * 1.4, 52, 4.2, dt);
      }
      const ySurface = E.yBot - (0.05 + 0.95 * clamp(E.lvl.x, 0, 1)) * (E.yBot - E.yTop);
      if (E.streamBoost > 0) {
        E.streamBoost = Math.max(0, E.streamBoost - dt);
        const mid = Math.floor(N_WAVE / 2);
        E.v[mid] = (E.v[mid] ?? 0) + Math.sin(E.T * 24) * 14;
      }
      const rising = !reduced && (E.lvl.x - prevLvl > 0.0005 || E.streamBoost > 0);
      const targetStreamW = rising ? 13 : 0;
      E.streamW += (targetStreamW - E.streamW) * (1 - Math.exp(-dt * 16));
      if (reduced) {
        E.h.fill(0);
        E.v.fill(0);
      } else {
        const sub = Math.max(1, Math.ceil(dt / 0.008));
        const sh = dt / sub;
        for (let s = 0; s < sub; s += 1) {
          for (let i = 0; i < N_WAVE; i += 1) {
            const hi = E.h[i] ?? 0;
            const vi = E.v[i] ?? 0;
            const l = i > 0 ? (E.h[i - 1] ?? hi) : hi;
            const r = i < N_WAVE - 1 ? (E.h[i + 1] ?? hi) : hi;
            const acc = -92 * hi - 3.4 * vi + 310 * ((l + r) * 0.5 - hi);
            E.v[i] = vi + acc * sh;
          }
          for (let i = 0; i < N_WAVE; i += 1) {
            E.h[i] = clamp((E.h[i] ?? 0) + (E.v[i] ?? 0) * sh, -32, 32);
          }
        }
      }
      return ySurface;
    };

    const drawVessel = (ySurface: number, bw: number) => {
      const ht = mixNum((s) => s.ht);
      const yTarget = E.yBot - (0.05 + 0.95 * clamp(E.targetFrac, 0, 1)) * (E.yBot - E.yTop);
      const liqPts: string[] = [];
      const headBotPts: string[] = [];
      for (let i = 0; i < N_WAVE; i += 1) {
        const x = xs[i] ?? CX;
        const slope = ((i / (N_WAVE - 1)) - 0.5) * E.tilt.x * 8;
        const ripple = reduced ? 0 : Math.sin(E.T * 3.1 + i * 0.24) * 1.4;
        const y = ySurface + (E.h[i] ?? 0) + slope + ripple;
        E.ys[i] = y;
        liqPts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
        headBotPts.unshift(`L${x.toFixed(1)},${(y + ht).toFixed(1)}`);
      }
      const surfacePath = liqPts.join(" ");
      const liqD = `${surfacePath} L${(CX + 165).toFixed(1)},${(E.yBot + 36).toFixed(1)} L${(CX - 165).toFixed(1)},${(E.yBot + 36).toFixed(1)} Z`;
      const headD = ht > 1 ? `${surfacePath} ${headBotPts.join(" ")} Z` : "";
      const outD = mirrorPath(E.curO, M_PTS, false);
      const fillD = mirrorPath(E.curO, M_PTS, true);
      const cavD = mirrorPath(E.curI, K_PTS, true);
      gfillRef.current?.setAttribute("d", fillD);
      goutRef.current?.setAttribute("d", outD);
      cavPRef.current?.setAttribute("d", cavD);
      liqRef.current?.setAttribute("d", liqD);
      surfRef.current?.setAttribute("d", surfacePath);
      surfRef.current?.setAttribute("stroke", mixRgb((s) => s.sc));
      headRef.current?.setAttribute("d", headD);
      headRef.current?.setAttribute("fill", mixRgb((s) => s.hc));
      g0Ref.current?.setAttribute("stop-color", mixRgb((s) => s.c0));
      g1Ref.current?.setAttribute("stop-color", mixRgb((s) => s.c1));
      const shineX = CX - bw * 0.72;
      shineRef.current?.setAttribute(
        "d",
        `M${shineX.toFixed(1)},${(E.yTop + 26).toFixed(1)} L${(shineX + 10).toFixed(1)},${(E.yBot - 24).toFixed(1)}`,
      );
      ggRef.current?.setAttribute("transform", `rotate(${E.rot.x.toFixed(2)} ${CX} 812)`);
      if (streamRef.current) {
        const w = E.streamW;
        streamRef.current.setAttribute("x", (CX - w / 2).toFixed(1));
        streamRef.current.setAttribute("width", w.toFixed(1));
        streamRef.current.setAttribute("height", Math.max(0, ySurface - 144).toFixed(1));
        streamRef.current.setAttribute("fill", mixRgb((s) => s.st));
        streamRef.current.style.opacity = w > 0.35 ? "1" : "0";
      }
      lvlLineRef.current?.setAttribute("y1", yTarget.toFixed(1));
      lvlLineRef.current?.setAttribute("y2", yTarget.toFixed(1));
      knobRef.current?.setAttribute("transform", `translate(0 ${yTarget.toFixed(1)})`);
      if (knobBadgeTextRef.current) {
        knobBadgeTextRef.current.textContent = formatPence(E.budgetPence);
      }
    };

    const drawBubblesAndFoam = (dt: number, ySurface: number, bw: number) => {
      const ba = mixNum((s) => s.ba);
      const bubNodes = bubsGroupRef.current?.children;
      if (bubNodes) {
        const bc = mixRgb((s) => s.bc);
        for (let i = 0; i < E.bubs.length; i += 1) {
          const b = E.bubs[i]!;
          const el = bubNodes[i] as SVGCircleElement | undefined;
          if (!el) continue;
          if (!reduced) {
            b.y -= b.sp * dt;
            if (b.y < ySurface + 10) {
              b.y = E.yBot - 8 - ((i * 17) % 28);
            }
          }
          const bx = CX + b.x * bw * 0.78 + Math.sin(E.T * 2.5 + i) * 3;
          const visible = ba > 0.04 && b.y > ySurface + 6 && b.y < E.yBot - 4;
          el.setAttribute("cx", bx.toFixed(1));
          el.setAttribute("cy", b.y.toFixed(1));
          el.setAttribute("r", b.r.toFixed(1));
          el.setAttribute("fill", bc);
          el.setAttribute("fill-opacity", visible ? (ba * 0.72).toFixed(2) : "0");
        }
      }
      const lumpNodes = lumpsGroupRef.current?.children;
      const lumps = clamp(mixNum((s) => s.lumps ?? 0), 0, 1);
      if (lumpNodes) {
        for (let i = 0; i < LUMP_INDICES.length; i += 1) {
          const el = lumpNodes[i] as SVGCircleElement | undefined;
          if (!el) continue;
          const idx = LUMP_INDICES[i]!;
          const lx = xs[idx] ?? CX;
          const ly = (E.ys[idx] ?? ySurface) + 3;
          el.setAttribute("cx", lx.toFixed(1));
          el.setAttribute("cy", ly.toFixed(1));
          el.setAttribute("opacity", lumps.toFixed(2));
        }
      }
    };

    const drawIceAndGarnishes = (ySurface: number) => {
      const shown = (getter: (sp: VesselSpec) => number | undefined) => clamp(mixNum((s) => getter(s) ?? 0), 0, 1).toFixed(2);
      if (iceGroupRef.current) {
        iceGroupRef.current.setAttribute("opacity", shown((s) => s.ice));
        const children = iceGroupRef.current.children;
        for (let i = 0; i < ICE_SPECS.length; i += 1) {
          const spec = ICE_SPECS[i]!;
          const g = children[i] as SVGGElement | undefined;
          if (!g) continue;
          const bob = reduced ? 0 : Math.sin(E.T * 2.4 + i * 1.7) * 5;
          const rotDeg = spec.an + (reduced ? 0 : Math.sin(E.T * 1.9 + i) * 7) + E.tilt.x * 2;
          g.setAttribute(
            "transform",
            `translate(${(CX + spec.ox).toFixed(1)} ${(ySurface + 24 + bob).toFixed(1)}) rotate(${rotDeg.toFixed(1)})`,
          );
        }
      }
      const cup = shown((s) => s.cup);
      if (pickRef.current) pickRef.current.setAttribute("opacity", shown((s) => s.pick));
      if (strawRef.current) strawRef.current.setAttribute("opacity", shown((s) => s.straw));
      if (limeRef.current) limeRef.current.setAttribute("opacity", shown((s) => s.lime));
      if (coffeeUnderRef.current) coffeeUnderRef.current.setAttribute("opacity", cup);
      if (steamRef.current) {
        steamRef.current.setAttribute("opacity", cup);
        const paths = steamRef.current.children;
        for (let i = 0; i < paths.length; i += 1) {
          const p = paths[i] as SVGPathElement | undefined;
          if (!p) continue;
          const sx = CX - 34 + i * 34;
          const sway = reduced ? 0 : Math.sin(E.T * 2.3 + i * 1.6) * 9;
          p.setAttribute(
            "d",
            `M${sx},496 Q${(sx + sway).toFixed(1)},456 ${(sx - sway * 0.6).toFixed(1)},420 Q${(sx + sway * 0.7).toFixed(1)},392 ${sx},366`,
          );
        }
      }
    };

    const frame = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.032, Math.max(0.004, (now - last) / 1000));
      last = now;
      E.T += dt;
      updateVesselShape(dt);
      const ySurface = updateLiquid(dt);
      const bw = mixNum((s) => s.bw);
      drawVessel(ySurface, bw);
      drawBubblesAndFoam(dt, ySurface, bw);
      drawIceAndGarnishes(ySurface);

      const moving = E.dragging || E.streamBoost > 0 || E.streamW > 0.1 ||
        Math.abs(E.mo.x - 1) > 0.001 || Math.abs(E.mo.v) > 0.001 ||
        Math.abs(E.lvl.x - E.targetFrac) > 0.001 || Math.abs(E.lvl.v) > 0.001 ||
        Math.abs(E.rot.x - E.rotT) > 0.01 || Math.abs(E.rot.v) > 0.01 ||
        Math.abs(E.tilt.x + E.rot.x * 1.4) > 0.01 || Math.abs(E.tilt.v) > 0.01 ||
        E.h.some((value) => Math.abs(value) > 0.1) || E.v.some((value) => Math.abs(value) > 0.1);
      if (!reduced && moving) wake();
    };
    wake();
    return () => {
      observer.disconnect();
      motion?.removeEventListener?.("change", onMotionChange);
      document.removeEventListener("visibilitychange", onVisibility);
      cancelAnimationFrame(rafId);
      wakeRef.current = () => {};
    };
  }, []);
  return { svgRef, tmpPathRef, ggRef, gfillRef, goutRef, cavPRef, liqRef, headRef, surfRef, shineRef, g0Ref, g1Ref, streamRef, lvlLineRef, knobRef, knobBadgeTextRef, coffeeUnderRef, strawRef, pickRef, limeRef, steamRef, iceGroupRef, lumpsGroupRef, bubsGroupRef, engineRef, wakeRef };
}
