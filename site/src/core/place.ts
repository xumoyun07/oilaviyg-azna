import { MathUtils, type Object3D, type PerspectiveCamera } from 'three';
import type { Pose } from './state';

const CHEST_DEPTH = 0.87;

/** A turned chest shows its side too. Size in the story is what the eye measures, so count the side in. */
export function widthWhenTurned(width: number, yaw: number, depth = CHEST_DEPTH): number {
  const a = MathUtils.degToRad(yaw);
  return width * Math.abs(Math.cos(a)) + depth * Math.abs(Math.sin(a));
}

/** Width that sizes are counted from. On a very wide window it follows the height, so nothing grows out of the screen. */
export function sizingWidth(v: { w: number; h: number }): number {
  return Math.max(Math.min(v.w, v.h * 1.72), v.w * 0.78);
}

/** The same for a phone held upright: drawn for 393x852, on a shorter one everything gets smaller together. */
export function sizingWidthPhone(w: number, seen: number): number {
  return Math.max(Math.min(w, seen * (393 / 852)), w * 0.5);
}

/** u: width that sizes are counted from. seen: height that is visible while the address bar of the phone is open. */
export type Viewport = { w: number; h: number; u?: number; seen?: number };

/**
 * Puts the object where the pose says. The camera stands at the origin and looks along -z, so size is
 * set by distance: a chest that grows on the screen really comes closer and its perspective changes.
 */
export function placeOnScreen(object: Object3D, widthMeters: number, pose: Pose, camera: PerspectiveCamera, viewport: Viewport): void {
  const halfH = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const halfW = halfH * (viewport.w / viewport.h);
  const distance = widthMeters / ((pose.size / 100) * 2 * halfW * ((viewport.u ?? sizingWidth(viewport)) / viewport.w));
  const y = pose.y * ((viewport.seen ?? viewport.h) / viewport.h);
  object.position.set((pose.x / 50 - 1) * halfW * distance, (1 - y / 50) * halfH * distance, -distance);
  object.rotation.y = MathUtils.degToRad(pose.yaw);
}
