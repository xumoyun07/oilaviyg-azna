import { describe, expect, it } from 'vitest';
import { LOCK } from '../src/core/state';
import { sizingWidthPhone } from '../src/core/place';
import { DURATION, STOPS, buildStory, createPhoneState } from '../src/mobile/story';

function at(time: number) {
  const state = createPhoneState();
  buildStory(state).time(time);
  return state;
}
const pose = (time: number) => {
  const { x, y, size, yaw } = at(time).chest;
  return [x, y, size, yaw].map((n) => Math.round(n * 10) / 10);
};
const plain = (s: object) => JSON.parse(JSON.stringify(s, (k, v) => (k === '_gsap' ? undefined : v)));

describe('phone story', () => {
  it('lasts 12 screens', () => expect(buildStory(createPhoneState()).duration()).toBe(DURATION));

  it('opens on the closed chest under the name', () => expect(pose(0)).toEqual([50, 64, 96, -30]));

  it('brings the lock to 50, 40 at 470 %', () => {
    expect(pose(2)).toEqual([50, 40, 470, 0]);
    expect(at(2).chest.ay).toBe(LOCK.y);
  });

  it('has the lid open at 105 degrees in section 3', () => {
    expect(at(4.2).lid).toBeCloseTo(105);
    expect(pose(4.2)).toEqual([50, 74, 96, -22]);
  });

  it('ends on the closed chest in its niche', () => {
    expect(pose(12)).toEqual([50, 40, 84, -22]);
    expect(at(12)).toMatchObject({ lid: 0, niche: 1, inside: 1 });
  });

  it('comes back to the start exactly after a fast run to the end', () => {
    const state = createPhoneState();
    const tl = buildStory(state);
    tl.time(DURATION);
    tl.time(0);
    expect(plain(state)).toEqual(plain(createPhoneState()));
  });

  it('gives the same picture on the way down and on the way up', () => {
    for (const t of [1.4, 3.5, 5.8, 8.2, 9.9, 10.7]) {
      const state = createPhoneState();
      const tl = buildStory(state);
      for (let x = 0; x <= DURATION; x += 0.1) tl.time(x);
      for (let x = DURATION; x > t; x -= 0.1) tl.time(x);
      tl.time(t);
      const down = plain(at(t));
      const up = plain(state);
      expect(up.chest.y).toBeCloseTo(down.chest.y, 5);
      expect(up.chest.size).toBeCloseTo(down.chest.size, 5);
      expect(up.lid).toBeCloseTo(down.lid, 5);
      expect(up.bg).toBe(down.bg);
    }
  });

  it('shows one text at a time where the sections stand', () => {
    STOPS.forEach((time, i) => {
      const shown = at(time).copy.map((c) => c.o);
      expect(shown[i]).toBe(1);
      expect(shown.filter((o) => o > 0.01)).toHaveLength(1);
    });
  });

  it('never stands still for longer than a fifth of a screen', () => {
    const moving = ({ chest, girih, phone, sweep, lid, niche }: ReturnType<typeof at>) => JSON.stringify(plain({ chest, girih, phone, sweep, lid, niche }));
    for (let i = 0; i < DURATION * 5; i++) expect(moving(at(i / 5))).not.toBe(moving(at((i + 1) / 5)));
  });

  it('gets smaller as a whole when the address bar takes a part of the screen', () => {
    expect(sizingWidthPhone(393, 852)).toBe(393);
    expect(sizingWidthPhone(393, 659)).toBeCloseTo(304, 0);
    expect(sizingWidthPhone(740, 360)).toBe(370);
  });
});
