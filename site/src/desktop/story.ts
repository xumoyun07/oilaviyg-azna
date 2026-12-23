import gsap from 'gsap';
import { BG, CENTRE, LEFT_PANEL, LOCK, type StoryState } from '../core/state';

/** Screens of scrolling. One second of the timeline is one screen. */
export const DURATION = 14;

const anchor = (p: { x: number; y: number; z: number }) => ({ ax: p.x, ay: p.y, az: p.z });

export function buildStory(s: StoryState): gsap.core.Timeline {
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' } });
  const move = (target: object, from: number, to: number, vars: gsap.TweenVars) => tl.to(target, { duration: to - from, ...vars }, from);
  const swap = (i: number, outFrom: number, outTo: number, inFrom: number, inTo: number, out: gsap.TweenVars = { y: -14 }) => {
    move(s.copy[i], outFrom, outTo, { ease: 'power1.in', o: 0, ...out });
    move(s.copy[i + 1], inFrom, inTo, { ease: 'power2.out', o: 1, y: 0 });
  };

  // 1. The closed chest, day.
  move(s.chest, 0, 1.2, { yaw: -26 });
  move(s, 0, 1.2, { sweep: -0.4 });

  // Flight to the lock.
  move(s.chest, 1.2, 2.6, { ease: 'power2.inOut', x: 66, y: 50, yaw: 0, pitch: 3, ...anchor(LOCK) });
  move(s.chest, 1.2, 2.6, { ease: 'power2.in', size: 246 });
  move(s, 1.35, 2.5, { ease: 'sine.inOut', bg: BG.walnut, dusk: 1, plaster: 0 });
  move(s, 1.2, 1.9, { floor: 0 });
  swap(0, 1.2, 1.75, 2.2, 2.6, { x: -46, y: 0 });

  // 2. The lock. Light slides over the brass.
  move(s, 2.2, 4.0, { sweep: 1 });
  move(s.chest, 2.6, 3.6, { yaw: 5 });

  // The seam opens, the camera steps back.
  move(s.chest, 3.6, 5.0, { ease: 'power2.inOut', x: 66, y: 64, yaw: -24, pitch: 17, ...anchor({ ...CENTRE, y: 0.47 }) });
  move(s.chest, 3.6, 5.0, { ease: 'power2.out', size: 53 });
  move(s, 3.6, 5.0, { ease: 'power1.inOut', lid: 105 });
  move(s, 3.7, 5.0, { ease: 'sine.in', glow: 1 });
  move(s, 4.5, 5.0, { floor: 0.7 });
  swap(1, 3.6, 4.2, 4.6, 5.0, { y: -40 });

  // 3. Five entries rise out of the chest.
  move(s, 4.5, 5.7, { tokens: 1 });
  move(s.chest, 5.0, 6.2, { yaw: -18 });

  // Entries fall back, the lid shuts, down to the left panel. The carving leaves the wood, the wood sinks into the colour.
  move(s, 6.1, 6.75, { ease: 'power1.in', tokens: 0 });
  move(s, 6.3, 6.95, { ease: 'power1.inOut', lid: 0 });
  move(s, 6.2, 6.9, { glow: 0 });
  move(s.chest, 6.2, 7.6, { ease: 'power2.inOut', x: 66, y: 50, yaw: 0, pitch: 0, size: 132.7, ...anchor(LEFT_PANEL) });
  move(s, 6.4, 7.5, { ease: 'sine.inOut', bg: BG.turquoise, floor: 0, dusk: 0.3 });
  move(s.girih, 6.75, 7.5, { ease: 'power2.inOut', lift: 1 });
  move(s.girih, 7.15, 7.6, { ease: 'sine.inOut', free: 1 });
  move(s, 7.05, 7.7, { ease: 'sine.inOut', veil: 1 });
  swap(2, 6.2, 6.8, 7.35, 7.7);

  // 4. Eight petals fill with spending one after another, the star is the goal.
  move(s.girih, 7.5, 9.1, { fill: 1 });
  move(s.girih.pose, 7.6, 9.2, { yaw: 22 });

  // The lines straighten into a phone, the petals stand up as columns.
  move(s.girih, 9.2, 10.3, { toPhone: 1 });
  move(s.girih.pose, 9.2, 10.0, { ease: 'power2.inOut', y: 50, size: 22 });
  move(s.girih.pose, 9.2, 10.4, { ease: 'power1.inOut', yaw: -18 });
  move(s, 9.2, 9.7, { ease: 'sine.in', bg: BG.shade });
  move(s, 9.7, 10.3, { ease: 'sine.out', bg: BG.clay });
  tl.set(s.chest, { x: 73, y: 62, size: 46, yaw: -34, pitch: 12, ...anchor(CENTRE) }, 9.1);
  move(s, 9.6, 10.5, { ease: 'sine.inOut', veil: 0.62 });
  move(s.phone, 9.75, 10.15, { show: 1 });
  move(s.phone, 10.2, 10.5, { on: 1 });
  swap(3, 9.2, 9.8, 10.0, 10.4, { y: 40 });

  // 5. The entry waits for a connection, then goes to the family.
  move(s.phone, 10.4, 11.6, { yaw: 8 });
  move(s.girih.pose, 10.4, 11.6, { yaw: 8 });
  move(s.phone, 10.65, 10.8, { step: 1 });
  move(s.phone, 11.1, 11.2, { step: 2 });
  move(s.phone, 11.12, 11.75, { send: 1 });

  // The phone goes home, the lid closes, the room appears around the chest.
  move(s, 11.4, 12.0, { ease: 'power1.inOut', lid: 105 });
  move(s, 11.4, 12.0, { glow: 0.8 });
  move(s, 11.4, 12.0, { ease: 'sine.inOut', veil: 0 });
  move(s.chest, 11.4, 12.2, { ease: 'power2.inOut', x: 50, y: 66, size: 54, yaw: -14, pitch: 17 });
  move(s.phone, 11.7, 12.05, { on: 0 });
  move(s.phone, 11.6, 12.4, { home: 1 });
  move(s, 12.2, 12.72, { ease: 'power1.in', lid: 0 });
  move(s, 12.3, 12.7, { glow: 0 });
  move(s.chest, 12.2, 13.0, { ease: 'power2.inOut', x: 50, y: 66, size: 40, yaw: -26, pitch: 11 });
  move(s, 12.2, 13.0, { ease: 'sine.inOut', bg: BG.plaster, dusk: 0, floor: 1 });
  move(s, 12.15, 12.95, { niche: 1 });
  move(s, 12.5, 13.0, { ease: 'sine.inOut', inside: 1 });
  swap(4, 11.4, 11.75, 12.7, 13.0, { x: -20, y: 0 });

  // 6. At home, evening light.
  move(s, 13, 14, { sweep: 0.2 });
  move(s.chest, 13, 14, { yaw: -22 });
  return tl;
}
