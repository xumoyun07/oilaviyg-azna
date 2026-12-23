import { Object3D, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { placeOnScreen, sizingWidth, widthWhenTurned } from '../src/core/place';

const viewport = { w: 1512, h: 945 };

function camera() {
  const c = new PerspectiveCamera(26, viewport.w / viewport.h, 0.05, 60);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  return c;
}

function px(point: Vector3, c: PerspectiveCamera) {
  const p = point.clone().project(c);
  return [(p.x * 0.5 + 0.5) * viewport.w, (0.5 - p.y * 0.5) * viewport.h];
}

describe('placeOnScreen', () => {
  it.each([[64, 56, 52], [66, 50, 246], [50, 66, 40]])('puts the centre at %i, %i and makes it %i %% wide', (x, y, size) => {
    const c = camera();
    const o = new Object3D();
    placeOnScreen(o, 1.545, { x, y, size, yaw: 0 }, c, viewport);
    const [cx, cy] = px(o.position, c);
    expect(Math.abs(cx - (x / 100) * viewport.w)).toBeLessThan(1);
    expect(Math.abs(cy - (y / 100) * viewport.h)).toBeLessThan(1);
    const [l] = px(o.position.clone().add(new Vector3(-1.545 / 2, 0, 0)), c);
    const [r] = px(o.position.clone().add(new Vector3(1.545 / 2, 0, 0)), c);
    expect(Math.abs(r - l - (size / 100) * viewport.w)).toBeLessThan(1);
  });
});

it('counts the side of a turned chest in its width', () => {
  expect(widthWhenTurned(1.545, 0)).toBeCloseTo(1.545);
  expect(widthWhenTurned(1.545, -90)).toBeCloseTo(0.87);
  expect(widthWhenTurned(1.545, -32)).toBeCloseTo(widthWhenTurned(1.545, 32));
});

it('counts sizes from the height on a very wide window', () => {
  expect(sizingWidth({ w: 1512, h: 945 })).toBe(1512);
  expect(sizingWidth({ w: 1920, h: 945 })).toBeCloseTo(1625.4);
  expect(sizingWidth({ w: 3440, h: 1300 })).toBeCloseTo(2683.2);
});
