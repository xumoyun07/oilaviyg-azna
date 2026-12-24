import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, MathUtils, Matrix4, Mesh, MeshStandardMaterial, type Camera, Quaternion, Raycaster, ShaderMaterial, type Texture, Vector2, Vector3,
} from 'three';
import { share } from './family';
import data from './girih.json';

export const PANEL_WIDTH = data.width;
/** Phone outline in the units of the pattern: as wide as the panel, so both share one place on the screen. */
export const PHONE = { w: data.width, h: data.width * 2.08, r: data.width * 0.155 };
/** Share of each budget already spent, petals clockwise from the top right, and of the goal. */
const LEVELS = share.slice(0, 8);
const GOAL = share[8];

type P = [number, number];
const N = 30;
const HALF = 0.0052;
const HIGH = 0.0042;

const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Same line with n points; its corners stay corners. */
export function subdivide(line: P[], n: number): P[] {
  const parts = line.slice(1).map((p, i) => dist(line[i], p));
  const total = parts.reduce((a, b) => a + b, 0);
  const counts = parts.map((l) => Math.max(1, Math.floor((l / total) * (n - 1))));
  let left = n - 1 - counts.reduce((a, b) => a + b, 0);
  while (left !== 0) {
    const step = Math.sign(left);
    const i = counts.reduce((best, c, k) => (step < 0 && c < 2 ? best : best < 0 || (parts[k] / c - parts[best] / counts[best]) * step > 0 ? k : best), -1);
    counts[i] += step;
    left -= step;
  }
  const out: P[] = [line[0]];
  counts.forEach((c, i) => {
    for (let k = 1; k <= c; k++) out.push([MathUtils.lerp(line[i][0], line[i + 1][0], k / c), MathUtils.lerp(line[i][1], line[i + 1][1], k / c)]);
  });
  return out;
}

/** Point of the phone outline at distance s, clockwise from the middle of the top edge. */
export function phoneEdge(s: number): P {
  const { w, h, r } = PHONE;
  const a = w / 2 - r;
  const b = h / 2 - r;
  const q = (Math.PI / 2) * r;
  const loop = 4 * (a + b + q);
  s = ((s % loop) + loop) % loop;
  const steps: [number, (d: number) => P][] = [
    [a, (d) => [d, h / 2]],
    [q, (d) => [a + r * Math.sin(d / r), b + r * Math.cos(d / r)]],
    [2 * b, (d) => [w / 2, b - d]],
    [q, (d) => [a + r * Math.cos(d / r), -b - r * Math.sin(d / r)]],
    [2 * a, (d) => [a - d, -h / 2]],
    [q, (d) => [-a - r * Math.sin(d / r), -b - r * Math.cos(d / r)]],
    [2 * b, (d) => [-w / 2, -b + d]],
    [q, (d) => [-a - r * Math.cos(d / r), b + r * Math.sin(d / r)]],
    [a, (d) => [-a + d, h / 2]],
  ];
  for (const [len, at] of steps) {
    if (s <= len) return at(s);
    s -= len;
  }
  return [0, h / 2];
}

export const PHONE_LOOP = 4 * (PHONE.w / 2 - PHONE.r + PHONE.h / 2 - PHONE.r + (Math.PI / 2) * PHONE.r);

/** Every carved line and the piece of the phone outline it becomes. Together the pieces close the outline. */
export function morphPairs(): { from: P[]; to: P[] }[] {
  const clockwise = (p: P) => (Math.atan2(p[0], p[1]) + Math.PI * 2) % (Math.PI * 2);
  const lines = (data.lines as P[][]).map((l) => {
    const from = subdivide(l, N);
    const mid = from[N >> 1];
    return { from, len: l.slice(1).reduce((s, p, i) => s + dist(l[i], p), 0), a: clockwise(mid), mid };
  }).sort((p, q) => p.a - q.a);
  const total = lines.reduce((s, l) => s + l.len, 0);
  let done = 0;
  return lines.map(({ from, len }) => {
    const centre = ((done + len / 2) / total) * PHONE_LOOP;
    done += len;
    const run = Math.min(len, PHONE_LOOP * 0.3);
    let to = from.map((_, i) => phoneEdge(centre + (i / (N - 1) - 0.5) * run));
    if (dist(from[0], to[0]) + dist(from[N - 1], to[N - 1]) > dist(from[0], to[N - 1]) + dist(from[N - 1], to[0])) to = to.reverse();
    return { from, to };
  });
}

const EDGE = 48;
const ease = (t: number) => t * t * (3 - 2 * t);

/** Petal outline and the column of the chart it turns into, both starting at the bottom left going clockwise. */
function columns(): { from: P[]; to: P[]; mid: P; axis: P }[] {
  const sw = PHONE.w * 0.8;
  const step = sw / 8;
  const byX = data.petals.map((p, i) => ({ i, x: p.reduce((s, q) => s + q[0], 0), y: p.reduce((s, q) => s + q[1], 0) })).sort((a, b) => a.x - b.x || a.y - b.y).map((p) => p.i);
  return (data.petals as P[][]).map((petal, i) => {
    const mid: P = [petal.reduce((s, q) => s + q[0], 0) / petal.length, petal.reduce((s, q) => s + q[1], 0) / petal.length];
    const l = Math.hypot(...mid);
    const from = subdivide([...petal, petal[0]], EDGE + 1).slice(0, EDGE);
    const x = -sw / 2 + step * (byX.indexOf(i) + 0.5);
    const y0 = -PHONE.h * 0.3;
    const y1 = y0 + LEVELS[i] * PHONE.h * 0.36;
    const hw = step * 0.33;
    const box: P[] = [[x - hw, y0], [x - hw, y1], [x + hw, y1], [x + hw, y0]];
    let to = subdivide([...box, box[0]], EDGE + 1).slice(0, EDGE);
    const area = petal.reduce((s, p, k) => { const q = petal[(k + 1) % petal.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    if (area > 0) to = to.reverse();
    // Turn the start point so the outline does not twist on the way.
    let best = 0;
    let least = Infinity;
    const c: P = [x, (y0 + y1) / 2];
    for (let k = 0; k < EDGE; k++) {
      const sum = from.reduce((s, p, j) => { const q = to[(j + k) % EDGE]; return s + dist([p[0] - mid[0], p[1] - mid[1]], [(q[0] - c[0]) * 0.6, (q[1] - c[1]) * 0.6]); }, 0);
      if (sum < least) { least = sum; best = k; }
    }
    to = [...to.slice(best), ...to.slice(0, best)];
    return { from, to, mid, axis: [mid[0] / l, mid[1] / l] };
  });
}

/** wave: metres a line jumps out of the panel; the middle ones go first. */
export function createGirih(env: Texture, wave = 0) {
  const group = new Group();
  const pairs = morphPairs();
  // Ribbon: three faces per piece (left side, top, right side), two vertices per ring and face.
  const verts = pairs.length * N * 6;
  const position = new BufferAttribute(new Float32Array(verts * 3), 3).setUsage(DynamicDrawUsage);
  const normal = new BufferAttribute(new Float32Array(verts * 3), 3).setUsage(DynamicDrawUsage);
  const index: number[] = [];
  pairs.forEach((_, l) => {
    for (let i = 0; i < N - 1; i++) for (let f = 0; f < 3; f++) {
      const a = (l * N + i) * 6 + f * 2;
      index.push(a, a + 1, a + 7, a, a + 7, a + 6);
    }
  });
  const ribbon = new BufferGeometry().setAttribute('position', position).setAttribute('normal', normal);
  ribbon.setIndex(index);
  const lineMaterial = new MeshStandardMaterial({ roughness: 0.36, metalness: 0.9, envMap: env, envMapIntensity: 1, fog: false });
  const lines = new Mesh(ribbon, lineMaterial);
  lines.frustumCulled = false;

  const shapes = columns();
  const star = data.star as P[];
  const count = shapes.length * (EDGE + 1) + star.length + 1;
  const pp = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  const along = new BufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  const which = new BufferAttribute(new Float32Array(count), 1);
  const pi: number[] = [];
  shapes.forEach((_, k) => {
    const base = k * (EDGE + 1);
    for (let i = 0; i <= EDGE; i++) which.array[base + i] = k;
    for (let i = 0; i < EDGE; i++) pi.push(base, base + 1 + i, base + 1 + ((i + 1) % EDGE));
  });
  const sb = shapes.length * (EDGE + 1);
  for (let i = 0; i <= star.length; i++) which.array[sb + i] = 8;
  for (let i = 0; i < star.length; i++) pi.push(sb, sb + 1 + i, sb + 1 + ((i + 1) % star.length));
  const petals = new BufferGeometry().setAttribute('position', pp).setAttribute('along', along).setAttribute('which', which);
  petals.setIndex(pi);
  const petalMaterial = new ShaderMaterial({
    transparent: true,
    side: 2,
    uniforms: { uLevel: { value: new Array(9).fill(0) }, uLit: { value: new Array(9).fill(0) }, uShow: { value: 0 }, uChart: { value: 0 } },
    vertexShader: 'attribute float along; attribute float which; varying float vA; varying float vW; void main() { vA = along; vW = which; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying float vA; varying float vW; uniform float uLevel[9]; uniform float uLit[9]; uniform float uShow; uniform float uChart;
      void main() {
        int k = int( vW + 0.5 );
        float level = 0.0; float lit = 0.0;
        for ( int i = 0; i < 9; i ++ ) if ( i == k ) { level = uLevel[ i ]; lit = uLit[ i ]; }
        float soft = fwidth( vA ) * 1.2 + 0.0001;
        float full = 1.0 - smoothstep( level - soft, level + soft, vA );
        vec3 empty = vec3( 0.105, 0.235, 0.212 );
        vec3 clay = mix( vec3( 0.565, 0.275, 0.17 ), vec3( 0.70, 0.385, 0.255 ), vA );
        vec3 brass = mix( vec3( 0.72, 0.56, 0.30 ), vec3( 0.93, 0.79, 0.52 ), vA );
        vec3 ink = k == 8 ? brass : clay;
        ink = mix( ink, ink * 1.22 + 0.06, lit );
        vec3 c = mix( mix( empty, empty * 1.22, lit ), ink, full );
        // The line where the filling stands now.
        c += ( 1.0 - smoothstep( 0.0, soft * 2.5, abs( vA - level ) ) ) * vec3( 0.30, 0.24, 0.15 ) * step( 0.01, level ) * ( 1.0 - uChart );
        gl_FragColor = vec4( c, uShow );
      }`,
  });
  const inlay = new Mesh(petals, petalMaterial);
  inlay.position.z = -0.004;
  inlay.frustumCulled = false;
  inlay.renderOrder = 3;
  group.add(inlay, lines);

  const wood = new Color(0x4d6f66);
  const brass = new Color(0xc2a06a);
  const pts: P[] = Array.from({ length: N }, () => [0, 0]);
  let last = '';

  function shape(toPhone: number, lift: number) {
    const key = `${toPhone.toFixed(4)} ${lift.toFixed(4)}`;
    if (key === last) return;
    last = key;
    const p = position.array as Float32Array;
    const n = normal.array as Float32Array;
    pairs.forEach(({ from, to }, l) => {
      const order = l / pairs.length;
      const e = ease(MathUtils.clamp((toPhone - order * 0.3) / 0.7, 0, 1));
      const bow = Math.sin(Math.PI * e);
      const far = Math.min(1, Math.hypot(from[N >> 1][0], from[N >> 1][1]) / 0.3);
      const jump = wave * Math.sin(Math.PI * MathUtils.clamp(lift * 1.7 - far * 0.7, 0, 1));
      const z = (l % 7) * 0.0006 * lift + jump + bow * (0.02 + 0.07 * Math.abs(Math.sin(l * 2.4)));
      const hw = HALF * MathUtils.lerp(0.75, 1, lift) * MathUtils.lerp(1, 1.5, e);
      for (let i = 0; i < N; i++) {
        const swirl = bow * 0.22;
        const x = MathUtils.lerp(from[i][0], to[i][0], e);
        const y = MathUtils.lerp(from[i][1], to[i][1], e);
        pts[i][0] = x * Math.cos(swirl) + y * Math.sin(swirl);
        pts[i][1] = y * Math.cos(swirl) - x * Math.sin(swirl);
      }
      for (let i = 0; i < N; i++) {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[i];
        const c = pts[Math.min(N - 1, i + 1)];
        let x1 = b[0] - a[0], y1 = b[1] - a[1], x2 = c[0] - b[0], y2 = c[1] - b[1];
        const l1 = Math.hypot(x1, y1) || 1, l2 = Math.hypot(x2, y2) || 1;
        if (i === 0) { x1 = x2 / l2; y1 = y2 / l2; } else { x1 /= l1; y1 /= l1; }
        if (i === N - 1) { x2 = x1; y2 = y1; } else { x2 /= l2; y2 /= l2; }
        let nx = -(y1 + y2), ny = x1 + x2;
        const m = Math.hypot(nx, ny) || 1;
        nx /= m; ny /= m;
        const w = hw / Math.max(0.45, -nx * y1 + ny * x1);
        const v = (l * N + i) * 18;
        const lx = b[0] + nx * w, ly = b[1] + ny * w, rx = b[0] - nx * w, ry = b[1] - ny * w;
        const top = z + HIGH;
        p.set([lx, ly, z - HIGH, lx, ly, top, lx, ly, top, rx, ry, top, rx, ry, top, rx, ry, z - HIGH], v);
        const k = 0.42, u = 0.907;
        n.set([nx, ny, 0, nx, ny, 0, nx * k, ny * k, u, -nx * k, -ny * k, u, -nx, -ny, 0, -nx, -ny, 0], v);
      }
    });
    position.needsUpdate = normal.needsUpdate = true;

    const q = pp.array as Float32Array;
    const al = along.array as Float32Array;
    shapes.forEach(({ from, to, mid, axis }, k) => {
      const e = ease(MathUtils.clamp((toPhone - k * 0.03) / 0.76, 0, 1));
      const base = k * (EDGE + 1);
      const reach = from.map(([x, y]) => x * axis[0] + y * axis[1]);
      const lo = Math.min(...reach), hi = Math.max(...reach);
      let sx = 0, sy = 0;
      from.forEach((f, i) => {
        const x = MathUtils.lerp(f[0], to[i][0], e), y = MathUtils.lerp(f[1], to[i][1], e);
        sx += x; sy += y;
        q.set([x, y, 0], (base + 1 + i) * 3);
        al[base + 1 + i] = MathUtils.lerp((reach[i] - lo) / (hi - lo), 0.3, e);
      });
      q.set([sx / EDGE, sy / EDGE, 0], base * 3);
      al[base] = MathUtils.lerp((mid[0] * axis[0] + mid[1] * axis[1] - lo) / (hi - lo), 0.3, e);
    });
    const e = ease(toPhone);
    q.set([0, PHONE.h * 0.2 * e, 0], sb * 3);
    al[sb] = 0;
    star.forEach(([x, y], i) => {
      const s = MathUtils.lerp(1, 1.9, e);
      q.set([x * s, y * s + PHONE.h * 0.2 * e, 0], (sb + 1 + i) * 3);
      al[sb + 1 + i] = 1;
    });
    pp.needsUpdate = along.needsUpdate = true;
  }

  const ray = new Raycaster();
  const inverse = new Matrix4();
  const lit = new Array(9).fill(0);

  return {
    group,
    /** petal: index of the petal under the pointer or being filled now, 8 for the star, -1 for none. */
    update(g: { lift: number; fill: number; toPhone: number }, petal: number, screenOn = 0) {
      group.visible = g.lift > 0.001;
      if (!group.visible) return;
      shape(g.toPhone, g.lift);
      lineMaterial.color.lerpColors(wood, brass, MathUtils.smoothstep(g.lift, 0.05, 0.7));
      lineMaterial.metalness = MathUtils.lerp(0.1, 0.9, g.lift);
      petalMaterial.uniforms.uShow.value = MathUtils.smoothstep(g.lift, 0.55, 1) * Math.max(0, 1 - screenOn * 3);
      // Under the lines in the pattern, in front of the glass on the phone.
      inlay.position.z = MathUtils.lerp(-0.004, 0.035, g.toPhone);
      inlay.visible = screenOn < 0.999;
      petalMaterial.uniforms.uChart.value = g.toPhone;
      petalMaterial.uniforms.uLevel.value = [...LEVELS, GOAL].map((level, i) => MathUtils.lerp(level * MathUtils.smoothstep(g.fill * 9, i, i + 1), g.fill * 1.2, g.toPhone));
      petalMaterial.uniforms.uLit.value = lit.map((_, i) => (i === petal && g.toPhone < 0.02 ? 1 : 0));
    },
    /** Petal under a point of the screen, coordinates from -1 to 1. */
    hit(point: Vector2, camera: Camera): number {
      ray.setFromCamera(point, camera);
      ray.ray.applyMatrix4(inverse.copy(group.matrixWorld).invert());
      const at = ray.ray.origin.clone().addScaledVector(ray.ray.direction, -ray.ray.origin.z / ray.ray.direction.z);
      if (Math.hypot(at.x, at.y) < 0.05) return 8;
      const found = shapes.findIndex(({ from }) => {
        let inside = false;
        for (let i = 0, j = from.length - 1; i < from.length; j = i++)
          if (from[i][1] > at.y !== from[j][1] > at.y && at.x < ((from[j][0] - from[i][0]) * (at.y - from[i][1])) / (from[j][1] - from[i][1]) + from[i][0]) inside = !inside;
        return inside;
      });
      return found;
    },
  };
}

const p1 = new Vector3(), q1 = new Quaternion(), s1 = new Vector3();
/** Moves the pattern from its place in the panel to its own place on the screen. */
export function blendFrom(group: Group, home: Matrix4, free: number) {
  home.decompose(p1, q1, s1);
  group.position.lerpVectors(p1, group.position, free);
  group.quaternion.slerpQuaternions(q1, group.quaternion.clone(), free);
}
