import { describe, expect, it } from 'vitest';
import { LOCK, createState } from '../src/core/state';
import { DURATION, buildStory } from '../src/desktop/story';

function at(time: number) {
  const state = createState();
  buildStory(state).time(time);
  return state;
}

function pose(time: number) {
  const { x, y, size, yaw } = at(time).chest;
  return [x, y, size, yaw].map((n) => Math.round(n * 100) / 100);
}

describe('desktop story', () => {
  it('lasts 14 screens', () => {
    expect(DURATION).toBe(14);
    expect(buildStory(createState()).duration()).toBe(14);
  });

  it('opens on the closed chest', () => {
    expect(pose(0)).toEqual([64, 56, 52, -32]);
    expect(at(0).lid).toBe(0);
  });

  it('brings the lock to 66, 50 at 246 %', () => {
    const s = at(2.6);
    expect(pose(2.6)).toEqual([66, 50, 246, 0]);
    expect([s.chest.ax, s.chest.ay, s.chest.az]).toEqual([LOCK.x, LOCK.y, LOCK.z]);
  });

  it('has the lid open at 105 degrees in section 3', () => {
    const s = at(5);
    expect(s.lid).toBeCloseTo(105);
    expect(pose(5).slice(0, 3)).toEqual([66, 64, 53]);
  });

  it('ends on the closed chest in its niche', () => {
    expect(pose(13)).toEqual([50, 66, 40, -26]);
    expect(at(13).lid).toBeCloseTo(0);
  });

  it('comes back to the start exactly after a fast run to the end', () => {
    const state = createState();
    const tl = buildStory(state);
    tl.time(14);
    tl.time(0);
    // GSAP keeps its own cache in a _gsap field.
    const plain = JSON.parse(JSON.stringify(state, (k, v) => (k === '_gsap' ? undefined : v)));
    expect(plain).toEqual(createState());
  });

  it('gives the same picture for a jump and for a slow walk', () => {
    const jumped = at(4.3);
    const walked = createState();
    const tl = buildStory(walked);
    for (let t = 0; t < 4.3; t += 0.05) tl.time(t);
    tl.time(4.3);
    expect(walked.chest.size).toBeCloseTo(jumped.chest.size, 6);
    expect(walked.lid).toBeCloseTo(jumped.lid, 6);
  });

  it('shows one section text at a time while a section is on screen', () => {
    [0.6, 3.1, 5.8, 8.4, 11, 13.8].forEach((time, i) => {
      const shown = at(time).copy.map((c) => c.o);
      expect(shown[i]).toBe(1);
      expect(shown.filter((o) => o > 0.01)).toHaveLength(1);
    });
  });
});
