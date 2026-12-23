import gsap from 'gsap';
import { BG, CENTRE, LEFT_PANEL, LOCK, createState, type StoryState } from '../core/state';

/** Screens of scrolling. One second of the timeline is one screen. */
export const DURATION = 12;
/** Where each section stands still enough to be read. */
export const STOPS = [0, 2.5, 4.9, 7.3, 9.2, 11.8];

const anchor = (p: { x: number; y: number; z: number }) => ({ ax: p.x, ay: p.y, az: p.z });

/** Upright screen: things travel up and down, the words have the other half. */
export function createPhoneState(): StoryState {
  const s = createState();
  Object.assign(s.chest, { x: 50, y: 64, size: 96, yaw: -30, pitch: 13 });
  Object.assign(s.girih.pose, { x: 50, y: 42, size: 92 });
  Object.assign(s.phone, { x: 50, y: 62, size: 58, yaw: -14 });
  s.copy.forEach((c, i) => { c.y = [0, 8, -8, 8, -8, 8][i]; });
  return s;
}

export function buildStory(s: StoryState): gsap.core.Timeline {
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' } });
  const move = (target: object, from: number, to: number, vars: gsap.TweenVars) => tl.to(target, { duration: to - from, ...vars }, from);
  const leave = (i: number, from: number, to: number, y: number) => move(s.copy[i], from, to, { ease: 'power1.in', o: 0, y });
  const come = (i: number, from: number, to: number) => move(s.copy[i], from, to, { ease: 'power2.out', o: 1, y: 0 });

  // 1. The closed chest under its name.
  move(s.chest, 0, 0.9, { yaw: -24 });
  move(s, 0, 0.9, { sweep: -0.4 });

  // The chest climbs the screen and turns its face to the reader until the lock is nearly as wide as the phone.
  move(s.chest, 0.9, 2.0, { ease: 'power2.inOut', y: 40, yaw: 0, pitch: 3, ...anchor(LOCK) });
  move(s.chest, 0.9, 2.0, { ease: 'power2.in', size: 470 });
  move(s, 1.0, 1.9, { ease: 'sine.inOut', bg: BG.walnut, dusk: 1, plaster: 0 });
  move(s, 0.9, 1.5, { floor: 0 });
  leave(0, 0.9, 1.22, -6);
  come(1, 1.65, 2.0);

  // 2. The lock.
  move(s, 1.7, 3.1, { sweep: 1 });
  move(s.chest, 2.0, 2.9, { yaw: 5 });

  // The circle parts along the seam: the lower half sinks with the body and takes the words along, the upper one flies up.
  move(s.chest, 2.9, 4.2, { ease: 'power2.inOut', y: 74, yaw: -22, pitch: 20, ...anchor(CENTRE) });
  move(s.chest, 2.9, 4.2, { ease: 'power2.out', size: 96 });
  move(s, 2.9, 4.2, { ease: 'power1.inOut', lid: 105 });
  move(s, 3.0, 4.2, { ease: 'sine.in', glow: 1 });
  leave(1, 2.9, 3.4, 34);
  come(2, 3.8, 4.2);

  // 3. Three entries climb out, one above the other.
  move(s, 3.7, 4.75, { tokens: 1 });
  move(s.chest, 4.2, 5.2, { yaw: -16 });

  // They drop back, the lid shuts, the camera dives to the carving.
  move(s, 5.1, 5.65, { ease: 'power1.in', tokens: 0 });
  move(s, 5.3, 5.85, { ease: 'power1.inOut', lid: 0 });
  move(s, 5.2, 5.8, { glow: 0 });
  move(s.chest, 5.2, 6.4, { ease: 'power2.inOut', y: 42, yaw: 0, pitch: 0, size: 254.3, ...anchor(LEFT_PANEL) });
  move(s, 5.4, 6.3, { ease: 'sine.inOut', bg: BG.turquoise, dusk: 0.3 });
  move(s.girih, 5.65, 6.35, { ease: 'power1.inOut', lift: 1 });
  move(s.girih, 6.05, 6.45, { ease: 'sine.inOut', free: 1 });
  move(s, 5.95, 6.5, { ease: 'sine.inOut', veil: 1 });
  leave(2, 5.15, 5.6, -16);
  come(3, 6.1, 6.45);

  // 4. Petals fill with spending, the star is the goal.
  move(s.girih, 6.35, 7.75, { fill: 1 });
  move(s.girih.pose, 6.45, 7.8, { yaw: 14 });

  // The pattern is pulled down into the outline of a phone.
  move(s.girih, 7.8, 8.7, { toPhone: 1 });
  move(s.girih.pose, 7.8, 8.6, { ease: 'power2.inOut', y: 62, size: 58 });
  move(s.girih.pose, 7.8, 8.8, { ease: 'power1.inOut', yaw: -14 });
  move(s, 7.8, 8.2, { ease: 'sine.in', bg: BG.shade });
  move(s, 8.2, 8.7, { ease: 'sine.out', bg: BG.clay });
  move(s.phone, 8.25, 8.6, { show: 1 });
  move(s.phone, 8.62, 8.86, { on: 1 });
  leave(3, 7.8, 8.2, 24);
  come(4, 8.4, 8.75);

  // 5. The entry waits for a connection. The chest already rises from below to fetch it.
  move(s.phone, 8.8, 9.6, { yaw: 8 });
  move(s.girih.pose, 8.8, 9.6, { yaw: 8 });
  move(s.phone, 8.98, 9.1, { step: 1 });
  move(s.phone, 9.32, 9.42, { step: 2 });
  tl.set(s.chest, { x: 50, y: 128, size: 104, yaw: -30, pitch: 22, ...anchor(CENTRE) }, 7.75);
  move(s, 8.7, 9.3, { ease: 'sine.inOut', veil: 0 });
  move(s, 9.3, 10.0, { ease: 'power1.inOut', lid: 105 });
  move(s, 9.3, 10.0, { glow: 0.8 });
  move(s.chest, 9.2, 10.15, { ease: 'power2.inOut', y: 80, size: 98, yaw: -16 });
  move(s.phone, 9.5, 10.1, { ease: 'power2.inOut', y: 33, size: 44 });
  move(s.girih.pose, 9.5, 10.1, { ease: 'power2.inOut', y: 33, size: 44 });
  move(s.phone, 9.55, 10.2, { send: 1 });
  leave(4, 9.45, 9.75, -16);

  // The phone follows its entry, the lid closes, the chest is lifted into its niche.
  move(s.phone, 10.1, 10.45, { on: 0 });
  move(s.phone, 10.1, 10.75, { home: 1 });
  move(s, 10.6, 11.0, { ease: 'power1.in', lid: 0 });
  move(s, 10.65, 11.0, { glow: 0 });
  move(s.chest, 10.45, 11.1, { ease: 'power2.inOut', y: 40, size: 84, yaw: -26, pitch: 11 });
  move(s, 10.5, 11.1, { ease: 'sine.inOut', bg: BG.plaster, dusk: 0 });
  move(s, 10.4, 11.1, { niche: 1 });
  move(s, 10.7, 11.1, { ease: 'sine.inOut', inside: 1 });
  come(5, 10.85, 11.15);

  // 6. At home, evening light.
  move(s, 11.1, 12, { sweep: 0.2 });
  move(s.chest, 11.1, 12, { yaw: -22 });
  return tl;
}
