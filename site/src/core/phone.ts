import { CanvasTexture, ExtrudeGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Path, ShaderMaterial, Shape, ShapeGeometry, SRGBColorSpace, type Texture, Vector3, Quaternion, Euler, type Object3D } from 'three';
import { PHONE } from './girih';
import { BASE } from './base';

const SCREEN = { w: PHONE.w * 0.93, h: PHONE.w * 0.93 * (844 / 390), r: PHONE.r - PHONE.w * 0.035 };

function rounded<T extends Path>(path: T, w: number, h: number, r: number): T {
  const x = -w / 2, y = -h / 2;
  path.moveTo(x + r, y).lineTo(x + w - r, y).absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x + w, y + h - r).absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  path.lineTo(x + r, y + h).absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x, y + r).absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/** Real screens of the app (site/scripts/app-screens.mjs) under the status bar of a phone. */
async function screens(dir: string, lang: string): Promise<Texture[]> {
  const images = await Promise.all([1, 2, 3].map(async (i) => {
    const img = new Image();
    img.src = `${dir}app-${i}${lang}.webp`;
    await img.decode();
    return img;
  }));
  return images.map((img) => {
    const c = document.createElement('canvas');
    c.width = 780;
    c.height = 1688;
    const g = c.getContext('2d')!;
    g.fillStyle = '#2f5a52';
    g.fillRect(0, 0, 780, 1688);
    g.drawImage(img, 0, 94);
    g.fillStyle = '#f3eee3';
    g.font = "600 32px 'Onest Variable'";
    g.textBaseline = 'middle';
    g.fillText('19:40', 84, 54);
    g.fillStyle = '#140c07';
    g.beginPath();
    g.roundRect(278, 24, 224, 60, 30);
    g.fill();
    g.fillStyle = '#f3eee3';
    g.lineWidth = 3;
    g.strokeStyle = '#f3eee3';
    g.beginPath();
    g.roundRect(642, 41, 50, 26, 8);
    g.stroke();
    g.beginPath();
    g.roundRect(647, 46, 32, 16, 4);
    g.roundRect(695, 49, 4, 10, 2);
    g.fill();
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
}

export async function createPhone(env: Texture, dir = `${BASE}textures/`, lang = '') {
  const [a, b, c] = await screens(dir, lang);
  const depth = PHONE.w * 0.085;
  const body = new MeshStandardMaterial({ color: 0x241811, metalness: 0.7, roughness: 0.38, envMap: env, envMapIntensity: 0.8, transparent: true, fog: false });
  const shell = new Mesh(
    new ExtrudeGeometry(rounded(new Shape(), PHONE.w * 0.975, PHONE.h - PHONE.w * 0.025, PHONE.r), { depth, bevelEnabled: true, bevelThickness: PHONE.w * 0.012, bevelSize: PHONE.w * 0.012, bevelSegments: 4, curveSegments: 20 }).translate(0, 0, -depth - PHONE.w * 0.012),
    body,
  );
  const glass = new ShaderMaterial({
    transparent: true,
    uniforms: { uA: { value: a }, uB: { value: b }, uC: { value: c }, uStep: { value: 0 }, uOn: { value: 0 }, uShow: { value: 0 }, uTurn: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec2 vUv; uniform sampler2D uA; uniform sampler2D uB; uniform sampler2D uC; uniform float uStep; uniform float uOn; uniform float uShow; uniform float uTurn;
      void main() {
        vec3 app = mix( mix( texture2D( uA, vUv ).rgb, texture2D( uB, vUv ).rgb, clamp( uStep, 0.0, 1.0 ) ), texture2D( uC, vUv ).rgb, clamp( uStep - 1.0, 0.0, 1.0 ) );
        vec3 night = vec3( 0.012, 0.008, 0.006 );
        vec3 col = mix( night, app, uOn );
        float band = vUv.x * 0.9 + vUv.y * 0.55 - 0.72 - uTurn;
        col += ( smoothstep( -0.20, -0.02, band ) - smoothstep( 0.0, 0.14, band ) ) * mix( 0.014, 0.03, uOn );
        gl_FragColor = vec4( col, uShow * mix( 0.86, 1.0, uOn ) );
        #include <colorspace_fragment>
      }`,
  });
  const flat = new ShapeGeometry(rounded(new Shape(), SCREEN.w, SCREEN.h, SCREEN.r), 20);
  const uv = flat.attributes.uv;
  const pos = flat.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / SCREEN.w + 0.5, pos.getY(i) / SCREEN.h + 0.5);
  const front = new Mesh(flat, glass);
  front.position.z = 0.001;
  shell.renderOrder = 1;
  front.renderOrder = 2;
  const group = new Group();
  group.add(shell, front);

  const start = new Vector3(), above = new Vector3(), inside = new Vector3();
  const lying = new Quaternion(), tilt = new Quaternion();
  const flatTurn = new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0));

  return {
    group,
    front,
    textures: [a, b, c],
    update(p: { yaw: number; on: number; step: number; show: number }) {
      group.visible = p.show > 0.001;
      body.opacity = p.show;
      body.depthWrite = p.show > 0.5;
      glass.uniforms.uShow.value = p.show;
      glass.uniforms.uOn.value = p.on;
      glass.uniforms.uStep.value = p.step;
      glass.uniforms.uTurn.value = MathUtils.degToRad(p.yaw) * 0.9;
    },
    /** home 0..1: from its own place over the open chest, then down on the linen. */
    goHome(home: number, chest: Object3D) {
      if (home <= 0) return;
      chest.localToWorld(above.set(0, 1.32, 0.06));
      chest.localToWorld(inside.set(0, 0.2, 0.0));
      chest.getWorldQuaternion(tilt);
      lying.copy(tilt).multiply(flatTurn);
      const go = MathUtils.smoothstep(home, 0, 0.6);
      const drop = MathUtils.clamp((home - 0.5) / 0.5, 0, 1) ** 2;
      start.copy(group.position).lerp(above, go).lerp(inside, drop);
      group.position.copy(start);
      group.quaternion.slerp(lying, MathUtils.smoothstep(home, 0.12, 0.78));
      group.scale.multiplyScalar(MathUtils.lerp(1, 0.56, go));
    },
  };
}
