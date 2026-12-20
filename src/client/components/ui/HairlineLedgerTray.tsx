import React, { useEffect, useRef } from 'react';

type Pt2 = [number, number];
type RingPt = { u: number; v: number; nx: number; ny: number };

const N = 4;
const W = 96;
const H = 56;
const G = 20;
const TW = 24;
const TH = 8;
const TK = 1.6;
const TABS = [7, 29, 51, 66] as const;
const REST_A = [-16, -12, -9, -6] as const;
const REST_Z = [0, 0, 0, 4] as const;
const BACK = -23;
const FWD = 17;
const LIFT = 16;
const X0 = -7;
const X1 = W + 7;
const Y0 = -10;
const Y1 = (N - 1) * G + 13;
const WH = 22;
const WR = 7;
const WT = 2.8;
const DURATION_MS = 700;
const STAGGER_MS = 45;

const RAD = Math.PI / 180;
const YAW_RAD = 45 * RAD;
const CA = Math.cos(YAW_RAD);
const SA = Math.sin(YAW_RAD);
const PITCH = 0.5;
const SCALE = 1.66;

const fmt = (n: number): string => n.toFixed(1);

function rawProject(x: number, y: number, z: number): Pt2 {
  return [(x - y) * CA * SCALE, ((x + y) * SA * PITCH - z) * SCALE];
}

// Compute camera fit offset once at module load so frame 0 is centered at (200, 166)
const FIT_OFFSET: Pt2 = (() => {
  const box: [number, number, number][] = [
    [X0, Y0, 0],
    [X1, Y1, -10],
    [X1, Y0, 0],
    [X0, Y1, 0],
    [X0, Y0, H + TH + LIFT],
    [X1, Y1, H + TH + LIFT],
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y, z] of box) {
    const [px, py] = rawProject(x, y, z);
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  return [200 - (minX + maxX) / 2, 166 - (minY + maxY) / 2];
})();

function project(x: number, y: number, z: number): Pt2 {
  const [px, py] = rawProject(x, y, z);
  return [px + FIT_OFFSET[0], py + FIT_OFFSET[1]];
}

function isFrontNormal(q: RingPt): boolean {
  return q.nx * SA + q.ny * CA > 0;
}

function polyPath(pts: Pt2[]): string {
  if (pts.length === 0) return '';
  let d = `M${fmt(pts[0][0])},${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    d += `L${fmt(pts[i][0])},${fmt(pts[i][1])}`;
  }
  return `${d}Z`;
}

function openPath(pts: Pt2[]): string {
  if (pts.length === 0) return '';
  let d = `M${fmt(pts[0][0])},${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    d += `L${fmt(pts[i][0])},${fmt(pts[i][1])}`;
  }
  return d;
}

function segPath(a: Pt2, b: Pt2): string {
  return `M${fmt(a[0])},${fmt(a[1])}L${fmt(b[0])},${fmt(b[1])}`;
}

function rrect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  steps = 6,
): RingPt[] {
  const rr = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
  const corners: [number, number, number, number][] = [
    [x1 - rr, y0 + rr, -Math.PI / 2, 0],
    [x1 - rr, y1 - rr, 0, Math.PI / 2],
    [x0 + rr, y1 - rr, Math.PI / 2, Math.PI],
    [x0 + rr, y0 + rr, Math.PI, (3 * Math.PI) / 2],
  ];
  const out: RingPt[] = [];
  for (const [cx, cy, a0, a1] of corners) {
    for (let k = 0; k <= steps; k++) {
      const a = a0 + ((a1 - a0) * k) / steps;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      out.push({ u: cx + rr * nx, v: cy + rr * ny, nx, ny });
    }
  }
  return out;
}

function convexHull(pts: Pt2[]): Pt2[] {
  const sorted = pts
    .slice()
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  const cross = (o: Pt2, a: Pt2, b: Pt2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Pt2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function contiguousRun(ring: RingPt[], pred: (q: RingPt) => boolean): RingPt[] {
  const n = ring.length;
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (pred(ring[i]) && !pred(ring[(i - 1 + n) % n])) {
      start = i;
      break;
    }
  }
  if (start < 0) return ring.filter(pred);
  const out: RingPt[] = [];
  for (let k = 0; k < n; k++) {
    const q = ring[(start + k) % n];
    if (!pred(q)) break;
    out.push(q);
  }
  return out;
}

function filletPolygon(verts: Pt2[], radii: number[], steps = 4): Pt2[] {
  const n = verts.length;
  const out: Pt2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = verts[(i - 1 + n) % n];
    const curr = verts[i];
    const next = verts[(i + 1) % n];
    const r = radii[i] ?? 0;
    if (r <= 0) {
      out.push(curr);
      continue;
    }
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-6 || l2 < 1e-6) {
      out.push(curr);
      continue;
    }
    const d1x = v1x / l1;
    const d1y = v1y / l1;
    const d2x = v2x / l2;
    const d2y = v2y / l2;
    const dot = Math.max(-1, Math.min(1, d1x * d2x + d1y * d2y));
    const halfAng = Math.acos(dot) / 2;
    const tanHalf = Math.tan(halfAng);
    if (tanHalf < 1e-6) {
      out.push(curr);
      continue;
    }
    const trim = Math.min(r / tanHalf, l1 * 0.45, l2 * 0.45);
    const actualR = trim * tanHalf;
    const p1: Pt2 = [curr[0] + d1x * trim, curr[1] + d1y * trim];
    const p2: Pt2 = [curr[0] + d2x * trim, curr[1] + d2y * trim];
    const bx = d1x + d2x;
    const by = d1y + d2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) {
      out.push(curr);
      continue;
    }
    const dist = actualR / Math.sin(halfAng);
    const cx = curr[0] + (bx / bl) * dist;
    const cy = curr[1] + (by / bl) * dist;
    const a1 = Math.atan2(p1[1] - cy, p1[0] - cx);
    let a2 = Math.atan2(p2[1] - cy, p2[0] - cx);
    let delta = a2 - a1;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    a2 = a1 + delta;
    for (let k = 0; k <= steps; k++) {
      const a = a1 + ((a2 - a1) * k) / steps;
      out.push([cx + actualR * Math.cos(a), cy + actualR * Math.sin(a)]);
    }
  }
  return out;
}

function ringAt(ring: RingPt[], z: number): Pt2[] {
  return ring.map((q) => project(q.u, q.v, z));
}

function leftToRight(pts: Pt2[]): Pt2[] {
  if (pts.length < 2) return pts;
  return pts[0][0] <= pts[pts.length - 1][0] ? pts : pts.slice().reverse();
}

interface StaticTrayPaths {
  reflection: string;
  far: [string, string][];
  near: [string, string][];
}

const TRAY_PATHS: StaticTrayPaths = (() => {
  const outer = rrect(X0, Y0, X1, Y1, WR, 6);
  const inner = rrect(X0 + WT, Y0 + WT, X1 - WT, Y1 - WT, WR - WT, 6);

  const far: [string, string][] = [
    [polyPath(convexHull(ringAt(outer, 0).concat(ringAt(outer, WH)))), 'og-hl-sil'],
    [polyPath(ringAt(inner, WH)), 'og-hl-nf'],
    [openPath(ringAt(contiguousRun(inner, (q) => !isFrontNormal(q)), 3)), 'og-hl-nf og-hl-lo'],
  ];

  const iF = leftToRight(ringAt(contiguousRun(inner, isFrontNormal), WH));
  const oT = leftToRight(ringAt(contiguousRun(outer, isFrontNormal), WH));
  const oB = leftToRight(ringAt(contiguousRun(outer, isFrontNormal), 0));
  const hx = (X0 + X1) / 2;
  const onFront = (ring: RingPt[]): Pt2[] => ring.map((q) => project(q.u, Y1, q.v));

  const near: [string, string][] = [
    [polyPath([...iF, oT[oT.length - 1], ...oB.slice().reverse(), oT[0]]), 'og-hl-fo'],
    [openPath(oT), 'og-hl-nf og-hl-lo'],
    [openPath(iF), 'og-hl-nf'],
    [openPath([oT[0], ...oB, oT[oT.length - 1]]), 'og-hl-nf og-hl-sil'],
    [polyPath(onFront(rrect(hx - 14, 7.5, hx + 14, 14.5, 3.5, 5))), 'og-hl-nf'],
    [polyPath(onFront(rrect(hx - 12, 9.2, hx + 12, 12.8, 1.8, 5))), 'og-hl-nf og-hl-lo'],
  ];

  // Quiet mirrored floor reflection beneath the front rim
  const refl = openPath(ringAt(contiguousRun(outer, isFrontNormal), -11));

  return { reflection: refl, far, near };
})();

interface DividerSpec {
  index: number;
  slotNum: number;
  t0: number;
  shape: Pt2[];
}

const DIVIDER_SPECS: DividerSpec[] = Array.from({ length: N }, (_, i) => {
  const t0 = TABS[i];
  const shape = filletPolygon(
    [
      [0, 0],
      [W, 0],
      [W, H],
      [t0 + TW, H],
      [t0 + TW, H + TH],
      [t0, H + TH],
      [t0, H],
      [0, H],
    ],
    [1.2, 1.2, 3.4, 2, 2.6, 2.6, 2, 3.4],
  );
  return { index: i, slotNum: N - i, t0, shape };
});

interface DividerPose {
  back: string;
  face: string;
  head: string;
  rules: string;
  dots: Pt2[];
}

function computePose(spec: DividerSpec, angleDeg: number, lift: number): DividerPose {
  const yb = spec.index * G;
  const s = Math.sin(angleDeg * RAD);
  const c = Math.cos(angleDeg * RAD);
  const w = (u: number, v: number): Pt2 => project(u, yb + v * s, v * c + lift);
  const wb = (u: number, v: number): Pt2 =>
    project(u, yb + v * s - TK * c, v * c + TK * s + lift);

  const dots: Pt2[] = [0, 1, 2, 3].map((k) =>
    w(spec.t0 + TW / 2 + (k - 1.5) * 4.4, H + TH / 2),
  );

  return {
    back: polyPath(spec.shape.map((p) => wb(p[0], p[1]))),
    face: polyPath(spec.shape.map((p) => w(p[0], p[1]))),
    head: segPath(w(7, H - 11), w(W - 7, H - 11)),
    rules: [H - 20, H - 29, H - 38].map((v) => segPath(w(7, v), w(W - 7, v))).join(''),
    dots,
  };
}

const REST_POSES: DividerPose[] = DIVIDER_SPECS.map((spec, i) =>
  computePose(spec, REST_A[i], REST_Z[i]),
);

// Static rest-pose hit-band geometry (Hairline Rule 05: hit targets never chase motion)
const HIT_BAND = (() => {
  const restTop = (i: number): Pt2 =>
    project(
      W / 2,
      i * G + H * Math.sin(REST_A[i] * RAD),
      H * Math.cos(REST_A[i] * RAD) + REST_Z[i],
    );
  const c0 = restTop(0);
  const cLast = restTop(N - 1);
  const stepVec: Pt2 = [(cLast[0] - c0[0]) / (N - 1), (cLast[1] - c0[1]) / (N - 1)];
  const px0 = project(0, 0, 0);
  const px1 = project(1, 0, 0);
  const ex: Pt2 = [px1[0] - px0[0], px1[1] - px0[1]];
  const det = stepVec[0] * ex[1] - stepVec[1] * ex[0];
  return { c0, stepVec, ex, det, half: W / 2 + 8 };
})();

function hitTestRestBand(x: number, y: number): number {
  const qx = x - HIT_BAND.c0[0];
  const qy = y - HIT_BAND.c0[1];
  const s = (qx * HIT_BAND.ex[1] - qy * HIT_BAND.ex[0]) / HIT_BAND.det;
  const r = (HIT_BAND.stepVec[0] * qy - HIT_BAND.stepVec[1] * qx) / HIT_BAND.det;
  if (Math.abs(r) > HIT_BAND.half || s < -0.55 || s > N - 0.15) return -1;
  return Math.max(0, Math.min(N - 1, Math.round(s)));
}

/** Exact cubic-bezier(0.32, 0.72, 0, 1) easing solver matching Hairline & Apple drawer feel. */
function easeDrawer(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const x1 = 0.32;
  const y1 = 0.72;
  const x2 = 0;
  const y2 = 1;
  const sampleX = (t: number) => ((3 * x1 - 3 * x2 + 1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
  const sampleY = (t: number) => ((3 * y1 - 3 * y2 + 1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
  const derivX = (t: number) => (3 * (3 * x1 - 3 * x2 + 1) * t + 2 * (3 * x2 - 6 * x1)) * t + 3 * x1;

  let t = u;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(t) - u;
    const dx = derivX(t);
    if (Math.abs(err) < 1e-5 || Math.abs(dx) < 1e-6) break;
    t -= err / dx;
  }
  return sampleY(Math.max(0, Math.min(1, t)));
}

interface TweenChannel {
  from: number;
  to: number;
  start: number;
  duration: number;
}

function evalTween(ch: TweenChannel, now: number): number {
  if (ch.duration <= 0 || now >= ch.start + ch.duration) return ch.to;
  if (now <= ch.start) return ch.from;
  const u = (now - ch.start) / ch.duration;
  return ch.from + (ch.to - ch.from) * easeDrawer(u);
}

function setTween(
  ch: TweenChannel,
  target: number,
  now: number,
  delay: number,
  duration: number,
): void {
  const current = evalTween(ch, now);
  ch.from = current;
  ch.to = target;
  ch.start = now + delay;
  ch.duration = duration;
}

interface DividerDomRefs {
  back: SVGPathElement | null;
  face: SVGPathElement | null;
  head: SVGPathElement | null;
  rules: SVGPathElement | null;
  dots: (SVGCircleElement | null)[];
}

export interface HairlineLedgerTrayProps {
  /** Rendered display width in px (aspect ratio is locked at 400:320 = 5:4). */
  width?: number;
  className?: string;
}

/**
 * Isometric Hairline figure representing Oilaviy G'azna's four-currency household ledger tray.
 * Strictly follows Hairline's 10 rules: 2:1 axonometric camera, filleted solids, back-to-front
 * occlusion, static rest-pose hit targets, single accent highlight transfer, sleeping rAF loop,
 * prefers-reduced-motion snap, and zero text inside SVG.
 */
export function HairlineLedgerTray({
  width = 200,
  className,
}: HairlineLedgerTrayProps): React.ReactElement {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const refs = useRef<DividerDomRefs[]>(
    Array.from({ length: N }, () => ({
      back: null,
      face: null,
      head: null,
      rules: null,
      dots: [null, null, null, null],
    })),
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const channels = Array.from({ length: N }, (_, i) => ({
      a: { from: REST_A[i], to: REST_A[i], start: 0, duration: 0 } as TweenChannel,
      z: { from: REST_Z[i], to: REST_Z[i], start: 0, duration: 0 } as TweenChannel,
      lastA: Number(REST_A[i]),
      lastZ: Number(REST_Z[i]),
    }));

    let activeIndex = -1;
    let rafId: number | null = null;
    let visible = true;

    const prefersReducedMotion = (): boolean =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const paintDivider = (i: number, angle: number, lift: number): void => {
      const ch = channels[i];
      if (Math.abs(angle - ch.lastA) < 1e-4 && Math.abs(lift - ch.lastZ) < 1e-4) {
        return;
      }
      ch.lastA = angle;
      ch.lastZ = lift;
      const dom = refs.current[i];
      if (!dom) return;
      const pose = computePose(DIVIDER_SPECS[i], angle, lift);
      dom.back?.setAttribute('d', pose.back);
      dom.face?.setAttribute('d', pose.face);
      dom.head?.setAttribute('d', pose.head);
      dom.rules?.setAttribute('d', pose.rules);
      for (let k = 0; k < 4; k++) {
        const dotEl = dom.dots[k];
        if (dotEl) {
          dotEl.setAttribute('cx', fmt(pose.dots[k][0]));
          dotEl.setAttribute('cy', fmt(pose.dots[k][1]));
        }
      }
    };

    const stopLoop = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number): void => {
      rafId = null;
      if (!visible) return;
      let moving = false;
      for (let i = 0; i < N; i++) {
        const ch = channels[i];
        const angle = evalTween(ch.a, now);
        const lift = evalTween(ch.z, now);
        paintDivider(i, angle, lift);
        if (now < ch.a.start + ch.a.duration || now < ch.z.start + ch.z.duration) {
          moving = true;
        }
      }
      if (moving) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const wake = (): void => {
      if (!visible || rafId !== null) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const setActive = (next: number): void => {
      if (next === activeIndex) return;
      const now = performance.now();
      const from = next >= 0 ? next : activeIndex;
      activeIndex = next;
      const hiIdx = next >= 0 ? next : N - 1;
      const reduced = prefersReducedMotion();

      for (let i = 0; i < N; i++) {
        const delay = reduced ? 0 : Math.abs(i - from) * STAGGER_MS;
        const duration = reduced ? 0 : DURATION_MS;
        const targetAngle = next < 0 ? REST_A[i] : i < next ? BACK : i > next ? FWD : 0;
        const targetLift = next < 0 ? REST_Z[i] : i === next ? LIFT : 0;

        setTween(channels[i].a, targetAngle, now, delay, duration);
        setTween(channels[i].z, targetLift, now, delay, duration);

        const dom = refs.current[i];
        const isHi = i === hiIdx;
        dom?.face?.classList.toggle('og-hl-hi', isHi);
        dom?.head?.classList.toggle('og-hl-hi', isHi);
        const slotNum = DIVIDER_SPECS[i].slotNum;
        for (let k = 0; k < slotNum; k++) {
          dom?.dots[k]?.classList.toggle('og-hl-dot-m', !isHi);
        }

        if (reduced) {
          paintDivider(i, targetAngle, targetLift);
        }
      }

      if (!reduced) {
        wake();
      }
    };

    const toSvgPoint = (e: PointerEvent): Pt2 | null => {
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return [
        ((e.clientX - rect.left) / rect.width) * 400,
        ((e.clientY - rect.top) / rect.height) * 320,
      ];
    };

    const handlePointerMove = (e: PointerEvent): void => {
      const pt = toSvgPoint(e);
      if (!pt) return;
      setActive(hitTestRestBand(pt[0], pt[1]));
    };

    const handlePointerDown = (e: PointerEvent): void => {
      const pt = toSvgPoint(e);
      if (!pt) return;
      const hit = hitTestRestBand(pt[0], pt[1]);
      // On touch tap, toggle the tapped divider so users can inspect slots without hover
      if (e.pointerType === 'touch') {
        setActive(hit === activeIndex ? -1 : hit);
      } else {
        setActive(hit);
      }
    };

    const handlePointerLeave = (): void => {
      setActive(-1);
    };

    svg.addEventListener('pointermove', handlePointerMove);
    svg.addEventListener('pointerdown', handlePointerDown);
    svg.addEventListener('pointerleave', handlePointerLeave);
    svg.addEventListener('pointercancel', handlePointerLeave);

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          visible = entries.some((entry) => entry.isIntersecting);
          if (!visible) {
            stopLoop();
          }
        },
        { threshold: 0.05 },
      );
      observer.observe(svg);
    }

    return () => {
      stopLoop();
      observer?.disconnect();
      svg.removeEventListener('pointermove', handlePointerMove);
      svg.removeEventListener('pointerdown', handlePointerDown);
      svg.removeEventListener('pointerleave', handlePointerLeave);
      svg.removeEventListener('pointercancel', handlePointerLeave);
    };
  }, []);

  const height = Math.round((width * 320) / 400);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 400 320"
      width={width}
      height={height}
      aria-hidden="true"
      data-testid="hairline-ledger-tray"
      className={className ? `og-hairline ${className}` : 'og-hairline'}
    >
      <g>
        <path d={TRAY_PATHS.reflection} className="og-hl-refl" />
        {TRAY_PATHS.far.map(([d, cls], idx) => (
          <path key={`far-${idx}`} d={d} className={cls} />
        ))}

        {DIVIDER_SPECS.map((spec, i) => {
          const rest = REST_POSES[i];
          const isRestFront = i === N - 1;
          return (
            <g key={`slot-${spec.slotNum}`} data-slot={spec.slotNum}>
              <path
                ref={(el) => {
                  refs.current[i].back = el;
                }}
                d={rest.back}
                className="og-hl-lo"
              />
              <path
                ref={(el) => {
                  refs.current[i].face = el;
                }}
                d={rest.face}
                className={isRestFront ? 'og-hl-sil og-hl-hi' : 'og-hl-sil'}
              />
              <path
                ref={(el) => {
                  refs.current[i].head = el;
                }}
                d={rest.head}
                className={isRestFront ? 'og-hl-nf og-hl-hi' : 'og-hl-nf'}
              />
              <path
                ref={(el) => {
                  refs.current[i].rules = el;
                }}
                d={rest.rules}
                className="og-hl-nf og-hl-lo"
              />
              {rest.dots.map(([cx, cy], k) => {
                const activeDot = k < spec.slotNum;
                const dotCls = activeDot
                  ? isRestFront
                    ? 'og-hl-dot'
                    : 'og-hl-dot og-hl-dot-m'
                  : 'og-hl-dot og-hl-dot-off';
                return (
                  <circle
                    key={`dot-${k}`}
                    ref={(el) => {
                      refs.current[i].dots[k] = el;
                    }}
                    cx={fmt(cx)}
                    cy={fmt(cy)}
                    r={1.35}
                    className={dotCls}
                  />
                );
              })}
            </g>
          );
        })}

        {TRAY_PATHS.near.map(([d, cls], idx) => (
          <path key={`near-${idx}`} d={d} className={cls} />
        ))}
      </g>
    </svg>
  );
}
