import { CanvasTexture, Group, LatheGeometry, MathUtils, Mesh, MeshStandardMaterial, SRGBColorSpace, CircleGeometry, type Object3D, type Texture, Vector2, Vector3 } from 'three';
import type { Entry } from './family';

const R = 0.205;
/**
 * who: which entries rise. places: where they hang above the open chest, metres in the space of the chest. order: who goes first.
 * courier: how far the sixth entry swings out on its way from the phone, and where in the chest it lands.
 */
export type TokenLayout = { who: number[]; places: number[][]; order: number[]; scale: number; courier: { out: [number, number, number]; to: [number, number, number]; scale: [number, number] } };

/** Two behind, three in front. */
const WIDE: TokenLayout = {
  who: [0, 1, 2, 3, 4],
  places: [[-0.25, 1.45, 0.02], [0.25, 1.45, 0.02], [-0.47, 1.01, 0.14], [0, 0.99, 0.2], [0.47, 1.01, 0.14]],
  order: [3, 4, 1, 0, 2],
  scale: 1,
  courier: { out: [0.5, 0.55, 3.6], to: [0, 0.86, 0.5], scale: [0.9, 0.5] },
};

function face(entry: Entry): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b8955c';
  g.fillRect(0, 0, 512, 512);
  // Turned on a lathe: thin rings of slightly different brass.
  for (let r = 4; r < 256; r += 1.5) {
    g.strokeStyle = `rgba(${r % 2 ? '70,44,14' : '255,226,160'},${0.05 + 0.07 * Math.abs(Math.sin(r * 12.9898))})`;
    g.beginPath();
    g.arc(256, 256, r, 0, Math.PI * 2);
    g.stroke();
  }
  // Enamel: turquoise brings money in, clay takes it out.
  g.lineWidth = 17;
  g.strokeStyle = entry.sum.startsWith('+') ? '#2f6a60' : '#8f4327';
  g.beginPath();
  g.arc(256, 256, 226, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#24140a';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const write = (text: string, y: number, size: number, font: string) => {
    let s = size;
    do g.font = `${font.replace('$', `${s}px`)}`; while (g.measureText(text).width > 388 && (s -= 2) > 20);
    g.fillText(text, 256, y);
  };
  write(entry.who, 152, 46, "500 $ 'Onest Variable'");
  write(entry.sum, 254, 92, "800 $ 'Piazzolla Variable'");
  write(entry.what, 350, 48, "600 $ 'Onest Variable'");
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Brass entries that rise from the chest. The sixth one travels from the phone to the chest in section 5. */
export function createTokens(entries: Entry[], env: Texture, layout = WIDE) {
  const rim = new LatheGeometry(
    [[0, -0.011], [R - 0.006, -0.011], [R, -0.006], [R, 0.007], [R - 0.004, 0.0115], [R - 0.014, 0.0115], [R - 0.019, 0.007]].map(([x, y]) => new Vector2(x, y)),
    72,
  ).rotateX(Math.PI / 2);
  const disc = new CircleGeometry(R - 0.018, 72).translate(0, 0, 0.0072);
  const edge = new MeshStandardMaterial({ color: 0xa98650, metalness: 1, roughness: 0.34, envMap: env, envMapIntensity: 0.9, fog: false });
  const make = (entry: Entry) => {
    const map = face(entry);
    const front = new MeshStandardMaterial({ map, metalness: 0.55, roughness: 0.42, envMap: env, envMapIntensity: 0.75, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.18, fog: false });
    const token = new Group();
    token.add(new Mesh(rim, edge), new Mesh(disc, front));
    token.visible = false;
    return token;
  };
  const group = new Group();
  const tokens = layout.who.map((i) => make(entries[i]));
  group.add(...tokens);
  const courier = make(entries[5]);
  const from = new Vector3();
  const to = new Vector3();

  return {
    group,
    courier,
    /** rise 0..1, yaw of the chest in degrees: the entries always face the reader. */
    update(rise: number, yaw: number) {
      tokens.forEach((token, i) => {
        const order = layout.order[i] * 0.1;
        const t = MathUtils.clamp((rise - order) / 0.6, 0, 1);
        const e = 1 - (1 - t) ** 3;
        const [x, y, z] = layout.places[i];
        token.visible = t > 0;
        token.position.set(MathUtils.lerp(x * 0.55, x, e), MathUtils.lerp(0.36, y, e), MathUtils.lerp(0, z, Math.min(1, e * 1.4)));
        token.rotation.y = -MathUtils.degToRad(yaw) + (1 - e) * Math.PI * 2;
        token.scale.setScalar(MathUtils.lerp(0.7, 1, e) * layout.scale);
      });
    },
    send(t: number, phone: Object3D, chest: Object3D) {
      courier.visible = t > 0.001 && t < 0.999;
      if (!courier.visible) return;
      const e = t * t * (3 - 2 * t);
      phone.localToWorld(from.set(0, 0.06, 0.06));
      chest.localToWorld(to.set(...layout.courier.to));
      courier.position.lerpVectors(from, to, e);
      courier.position.y += Math.sin(Math.PI * e) * layout.courier.out[1];
      courier.position.x += Math.sin(Math.PI * e) * layout.courier.out[0];
      courier.position.z += layout.courier.out[2] * e * (1 - e) ** 1.5; // out of the screen first, then back to the chest
      courier.rotation.y = -0.35 + 0.5 * e + e ** 4 * Math.PI * 2;
      courier.scale.setScalar(Math.min(1, t * 6) * MathUtils.lerp(...layout.courier.scale, e) * (1 - MathUtils.smoothstep(t, 0.9, 1)));
    },
  };
}
