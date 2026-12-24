import { describe, expect, it } from 'vitest';
import { share, plan } from '../src/core/family';
import { PHONE, PHONE_LOOP, morphPairs, phoneEdge, subdivide } from '../src/core/girih';
import data from '../src/core/girih.json';

describe('pattern', () => {
  it('has eight petals and a star', () => {
    expect(data.petals).toHaveLength(8);
    expect(data.star.length).toBeGreaterThan(10);
    expect(plan).toHaveLength(9);
    share.forEach((s) => { expect(s).toBeGreaterThan(0); expect(s).toBeLessThan(1); });
  });

  it('keeps the corners of a line when it adds points', () => {
    const line: [number, number][] = [[0, 0], [1, 0], [1, 3]];
    const out = subdivide(line, 30);
    expect(out).toHaveLength(30);
    line.forEach((c) => expect(out.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 1e-9)).toBe(true));
  });

  it('gives both ends of the change the same number of points', () => {
    morphPairs().forEach(({ from, to }) => expect(from.length).toBe(to.length));
  });

  it('closes the outline of the phone without gaps', () => {
    const near = 0.012;
    const points = morphPairs().flatMap((p) => p.to);
    for (let s = 0; s < PHONE_LOOP; s += 0.01) {
      const e = phoneEdge(s);
      expect(Math.min(...points.map((p) => Math.hypot(p[0] - e[0], p[1] - e[1])))).toBeLessThan(near);
    }
    expect(Math.max(...points.map((p) => Math.abs(p[0])))).toBeCloseTo(PHONE.w / 2);
    expect(Math.max(...points.map((p) => Math.abs(p[1])))).toBeCloseTo(PHONE.h / 2);
  });
});
