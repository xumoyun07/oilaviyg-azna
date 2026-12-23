import { readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = new URL('../public/', import.meta.url);
const glb = readFileSync(new URL('models/sandiq.glb', dir));
const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));

describe('chest model', () => {
  it('keeps the names the scene looks for', () => {
    const names = json.nodes.map((n: { name: string }) => n.name.replace(/\.\d+$/, ''));
    for (const n of ['chest', 'chest_lid', 'web_body_wood', 'web_lid_wood', 'web_panels', 'web_lock_lower', 'web_lock_upper', 'web_brass_body', 'web_brass_lid', 'web_lining_body', 'web_lining_lid'])
      expect(names).toContain(n);
    expect(names).not.toContain('web_niche');
  });

  it('fits the phone limit of 60 000 triangles', () => {
    const tris = json.meshes.flatMap((m: { primitives: { indices: number }[] }) => m.primitives).reduce((n: number, p: { indices: number }) => n + json.accessors[p.indices].count / 3, 0);
    expect(tris).toBeGreaterThan(20_000);
    expect(tris).toBeLessThan(60_000);
  });

  it.each([['desktop', 'textures/', 'models/nisha.glb', 6], ['phone', 'textures/m/', 'models/nisha-tall.glb', 2.5]])('the %s set fits its weight', (_name, folder, niche, limit) => {
    const textures = readdirSync(new URL(folder as string, dir)).filter((f) => f.endsWith('.webp')).map((f) => statSync(new URL(`${folder}${f}`, dir)).size);
    expect(glb.length + statSync(new URL(niche as string, dir)).size + textures.reduce((a, b) => a + b, 0)).toBeLessThan((limit as number) * 1024 * 1024);
  });
});
