import {
  AmbientLight, BackSide, BoxGeometry, Color, DirectionalLight, DoubleSide, Fog, Group, MathUtils, Mesh, MeshBasicMaterial, NeutralToneMapping,
  Object3D, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Scene, ShaderMaterial,
  ShadowMaterial, SphereGeometry, TextureLoader, Vector2, WebGLRenderer,
} from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PageWords } from '../page/render';
import { BASE } from './base';
import { entriesOf } from './family';
import { PANEL_WIDTH, blendFrom, createGirih } from './girih';
import { loadMaterials } from './materials';
import { createNiche } from './niche';
import { createPhone } from './phone';
import { placeOnScreen, sizingWidth, sizingWidthPhone, widthWhenTurned, type Viewport } from './place';
import { CHEST_WIDTH, LEFT_PANEL, createState, type StoryState } from './state';
import { createTokens, type TokenLayout } from './tokens';

export type StoryScene = {
  /** turn: extra yaw in degrees from the visitor's pointer. petal: the one to light up. */
  render(state: StoryState, turn?: number, petal?: number): void;
  /** Petal under the pointer, -1 for none. */
  petalAt(clientX: number, clientY: number): number;
  resize(): void;
  /** Fewer pixels for a graphics card that does not keep up. */
  coarser(): void;
  dispose(): void;
  info(): { triangles: number; calls: number; programs: number };
};

/** More pixels than this cost an integrated graphics card its second frame and are hard to see. */
const PIXELS = 3.6e6;

/** Soft boxes of a photo studio, only seen as reflections in the brass and as fill on the wood. */
function studio(renderer: WebGLRenderer) {
  const room = new Scene();
  const glow = (r: number, g: number, b: number) => new MeshBasicMaterial({ color: new Color(r, g, b), side: DoubleSide });
  room.add(new Mesh(new SphereGeometry(20, 24, 12), new MeshBasicMaterial({ color: new Color(0.36, 0.34, 0.31), side: BackSide })));
  const box = (x: number, y: number, z: number, w: number, h: number, power: number, warm = 1) => {
    const m = new Mesh(new PlaneGeometry(w, h), glow(power, power * (0.93 + 0.07 * (1 - warm)), power * (0.84 + 0.16 * (1 - warm))));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  box(-9, 7, 7, 7, 7, 9);
  box(10, 3, 6, 4, 9, 3.2, 0.4);
  box(0, 12, 0, 12, 8, 3);
  box(-3, 2, 13, 16, 1.1, 2.4);
  box(2, -11, 4, 18, 14, 0.5);
  const pmrem = new PMREMGenerator(renderer);
  const map = pmrem.fromScene(room, 0.03).texture;
  pmrem.dispose();
  return map;
}

/** Dark, soft patch right under the chest, where a lamp never reaches. */
function contactShadow() {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uStrength: { value: 1 }, uDusk: { value: 0 } },
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec2 vP; uniform float uStrength; uniform float uDusk;
      void main() {
        vec2 q = abs( vP ) - vec2( 0.70, 0.37 );
        float d = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 );
        float a = 0.62 * ( 1.0 - smoothstep( -0.16, 0.16, d ) ) + 0.16 * ( 1.0 - smoothstep( 0.0, 0.55, d ) );
        gl_FragColor = vec4( vec3( 0.10, 0.065, 0.04 ) * ( 1.0 - uDusk ), a * uStrength );
      }`,
  });
  const mesh = new Mesh(new PlaneGeometry(3.4, 2.6), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  mesh.renderOrder = -1;
  return { mesh, material };
}

/** The phone draws no live shadows: this one is baked in Blender (nisha_tall.py, shadow()), 5 x 4 m. */
async function bakedShadow() {
  const map = await new TextureLoader().loadAsync(`${BASE}textures/m/shadow.webp`);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uMap: { value: map }, uStrength: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: 'varying vec2 vUv; uniform sampler2D uMap; uniform float uStrength; void main() { gl_FragColor = vec4( 0.10, 0.06, 0.03, ( 1.0 - texture2D( uMap, vUv ).r ) * uStrength ); }',
  });
  const mesh = new Mesh(new PlaneGeometry(5, 4), material);
  mesh.renderOrder = -2;
  return { mesh, set: (v: number) => { material.uniforms.uStrength.value = v; } };
}

type Kit = { fov: number; textures: string; niche: [model: string, texture: string, top: number]; tokens?: TokenLayout; wave: number };
/** What differs between the two versions of the page. */
const KIT: Record<'desktop' | 'mobile', Kit> = {
  desktop: { fov: 26, textures: `${BASE}textures/`, niche: [`${BASE}models/nisha.glb`, `${BASE}textures/niche.webp`, 100], wave: 0 },
  mobile: {
    fov: 40,
    textures: `${BASE}textures/m/`,
    niche: [`${BASE}models/nisha-tall.glb`, `${BASE}textures/m/niche.webp`, 2.5],
    // One entry per member of the family, in a zigzag, large enough to read on a phone.
    tokens: {
      who: [1, 2, 0],
      places: [[0.30, 1.90, 0.0], [-0.30, 1.48, 0.12], [0.30, 1.06, 0.26]],
      order: [0, 1.5, 3],
      scale: 1.72,
      courier: { out: [0.5, 0.1, 4], to: [0, 0.7, 0], scale: [1, 1.1] },
    },
    wave: 0.14,
  },
};

export async function createScene(canvas: HTMLCanvasElement, quality: 'desktop' | 'mobile', words: PageWords): Promise<StoryScene> {
  const kit = KIT[quality];
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = quality === 'desktop';
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  const camera = new PerspectiveCamera(kit.fov, 1, 0.05, 60);
  scene.environment = studio(renderer);

  const draco = new DRACOLoader().setDecoderPath(`${BASE}draco/`);
  const loader = new GLTFLoader().setDRACOLoader(draco);
  // The words on the brass entries and on the phone are drawn with the fonts of the page.
  await Promise.all(["800 40px 'Piazzolla Variable'", "600 40px 'Onest Variable'"].map((f) => document.fonts.load(f, 'Gʻazna 0')));
  const [gltf, materials, niche, phone] = await Promise.all([
    loader.loadAsync(`${BASE}models/sandiq.glb`), loadMaterials(renderer, kit.textures), createNiche(loader, renderer, ...kit.niche), createPhone(scene.environment, kit.textures, words.app === 'uz' ? '' : `-${words.app}`),
  ]);
  draco.dispose();

  // pivot stands on the screen point, tilt leans the chest to the viewer, model hangs from the anchor.
  const pivot = new Group();
  const tilt = new Group();
  const model = new Group();
  scene.add(tilt);
  tilt.add(pivot);
  pivot.add(model);
  model.add(gltf.scene);
  let lid: Object3D | undefined;
  gltf.scene.traverse((o) => {
    if (o.name.startsWith('chest_lid')) lid = o;
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as MeshBasicMaterial;
    mesh.material = materials[old.name.replace(/\.?\d+$/, '')] ?? materials.web_walnut;
    old.dispose();
    mesh.castShadow = mesh.receiveShadow = true;
  });
  if (!lid) throw new Error('chest_lid is missing in sandiq.glb');

  const shade = quality === 'mobile' ? await bakedShadow() : null;
  const floorMaterial = new ShadowMaterial({ color: 0x1a0f08 });
  const floor = shade?.mesh ?? new Mesh(new PlaneGeometry(9, 7), floorMaterial);
  floor.position.y = shade ? 0.001 : 0;
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const contact = contactShadow();
  model.add(floor, contact.mesh);

  // The page shows through the canvas, so the gaps between boards need darkness behind them.
  const dark = new MeshBasicMaterial({ color: 0x0b0603 });
  const behindPanels = new Mesh(new BoxGeometry(1.46, 0.6, 0.002), dark);
  behindPanels.position.set(0, 0.45, 0.4);
  const underLid = new Mesh(new BoxGeometry(1.5, 0.012, 0.83), dark);
  underLid.position.y = 0.7935;
  model.add(behindPanels, underLid);

  const tokens = createTokens(entriesOf(words), scene.environment, kit.tokens);
  model.add(tokens.group);
  const girih = createGirih(scene.environment, kit.wave);
  const panel = new Object3D();
  model.add(panel);
  // The room does not turn with the chest: it shares its floor and its lean only.
  const room = new Group();
  room.add(niche.mesh);
  tilt.add(room);
  scene.add(girih.group, phone.group, tokens.courier);
  const fog = new Fog(0x000000, 100, 200);
  scene.fog = fog;

  const key = new DirectionalLight(0xfff2e2, 2.6);
  key.castShadow = quality === 'desktop';
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 9;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.006;
  Object.assign(key.shadow.camera, { left: -1.7, right: 1.7, top: 1.7, bottom: -1.7, near: 0.5, far: 9 });
  const sweep = new PointLight(0xffd9a0, 0, 0, 2);
  const inside = new PointLight(0xffc27a, 0, 3, 1.6);
  // Not a child of the chest: a lamp that is hidden with it would make every material compile again.
  scene.add(inside);
  const fill = new AmbientLight(0xfff4e6, 0.12);
  scene.add(key, key.target, sweep, fill);

  const viewport: Viewport = { w: 1, h: 1 };
  let drawn = '';
  let detail = 1;
  const frame = { triangles: 0, calls: 0, programs: 0 };

  function resize() {
    viewport.w = canvas.clientWidth || 1;
    viewport.h = canvas.clientHeight || 1;
    viewport.seen = quality === 'mobile' ? document.querySelector('.seen')!.clientHeight || viewport.h : viewport.h;
    viewport.u = quality === 'mobile' ? sizingWidthPhone(viewport.w, viewport.seen) : sizingWidth(viewport);
    // The address bar of a phone sends resize too, although the canvas stays as it is.
    const now = [viewport.w, viewport.h, viewport.seen, window.devicePixelRatio, detail].join();
    if (now === drawn) return;
    drawn = now;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, Math.max(1, Math.sqrt(PIXELS / (viewport.w * viewport.h)))) * detail);
    renderer.setSize(viewport.w, viewport.h, false);
    camera.aspect = viewport.w / viewport.h;
    camera.updateProjectionMatrix();
  }

  function render(s: StoryState, turn = 0, petal = -1) {
    placeOnScreen(tilt, widthWhenTurned(CHEST_WIDTH, s.chest.yaw), { ...s.chest, yaw: 0 }, camera, viewport);
    tilt.rotation.x = MathUtils.degToRad(s.chest.pitch);
    pivot.rotation.y = MathUtils.degToRad(s.chest.yaw + turn);
    model.position.set(-s.chest.ax, -s.chest.ay, -s.chest.az);
    underLid.visible = s.lid < 1.5;
    lid!.rotation.x = -MathUtils.degToRad(s.lid);

    const at = tilt.position;
    // The chest dissolves into the colour of the page, far parts first.
    const d = -at.z;
    fog.color.set(s.bg);
    fog.near = s.veil > 0 ? d + 1.5 - 3.4 * s.veil : 100;
    fog.far = fog.near + 1.5;
    pivot.visible = s.veil < 0.995;

    room.position.set(0, -s.chest.ay, -1.5 * (1 - s.inside));
    niche.show(s.niche, s.bg);
    tokens.update(s.tokens, s.chest.yaw + turn);

    placeOnScreen(phone.group, PANEL_WIDTH, s.phone, camera, viewport);
    phone.group.rotation.set(0, MathUtils.degToRad(s.phone.yaw), 0);
    phone.group.scale.setScalar(1);
    phone.update({ ...s.phone, show: s.phone.home > 0.98 && s.lid < 8 ? 0 : s.phone.show });
    scene.updateMatrixWorld();
    phone.goHome(s.phone.home, model);
    model.localToWorld(inside.position.set(0, 0.55, 0));

    placeOnScreen(girih.group, PANEL_WIDTH, s.girih.pose, camera, viewport);
    girih.group.rotation.set(0, MathUtils.degToRad(s.girih.pose.yaw), 0);
    panel.position.set(LEFT_PANEL.x, LEFT_PANEL.y, LEFT_PANEL.z + 0.006 + 0.12 * s.girih.lift);
    if (s.girih.free < 1) {
      panel.updateWorldMatrix(true, false);
      blendFrom(girih.group, panel.matrixWorld, s.girih.free);
    }
    girih.update(s.girih, petal, s.phone.home > 0 ? 1 : s.phone.on);
    girih.group.scale.setScalar(1);
    if (s.phone.home > 0) {
      // The brass outline is the rim of the phone and travels with it.
      girih.group.position.copy(phone.group.position);
      girih.group.quaternion.copy(phone.group.quaternion);
      girih.group.scale.copy(phone.group.scale);
      girih.group.visible = phone.group.visible;
    }
    phone.group.updateMatrixWorld();
    tokens.send(s.phone.send, phone.group, model);

    key.target.position.copy(at);
    key.position.set(at.x - 2.4, at.y + 3.6, at.z + 2.9);
    key.intensity = MathUtils.lerp(3.0, 0.55, s.dusk);
    fill.intensity = MathUtils.lerp(0.12, 0.02, s.dusk);
    scene.environmentIntensity = MathUtils.lerp(0.95, 0.3, s.dusk);
    sweep.position.set(at.x + s.sweep * 0.55, at.y + 0.22, at.z + 0.42);
    sweep.intensity = s.dusk * 0.42;
    inside.intensity = s.glow * 2.4;
    if (shade) shade.set(0.24 * s.floor);
    else floorMaterial.opacity = 0.22 * s.floor;
    contact.material.uniforms.uStrength.value = s.floor;
    contact.material.uniforms.uDusk.value = s.dusk;
    floor.visible = contact.mesh.visible = s.floor > 0.01;

    renderer.render(scene, camera);
    frame.triangles = renderer.info.render.triangles;
    frame.calls = renderer.info.render.calls;
    frame.programs = renderer.info.programs?.length ?? 0;
  }

  resize();
  // Everything goes to the graphics card now, so the first scroll does not wait for it.
  for (const m of Object.values(materials)) for (const t of [m.map, m.roughnessMap]) if (t) renderer.initTexture(t);
  for (const t of [...phone.textures, niche.map]) renderer.initTexture(t);
  const all = createState();
  Object.assign(all, { lid: 105, dusk: 0.5, glow: 0.5, tokens: 0.9, niche: 0.5 });
  Object.assign(all.girih, { lift: 1, fill: 0.5, toPhone: 0.5 });
  Object.assign(all.phone, { show: 1, on: 1, step: 1, send: 0.5 });
  render(all);
  await renderer.compileAsync(scene, camera);
  render(all);
  render(createState());

  return {
    render,
    resize,
    coarser() {
      if (detail < 0.7) return;
      detail *= 0.85;
      resize();
    },
    petalAt: (x, y) => girih.hit(new Vector2((x / viewport.w) * 2 - 1, 1 - (y / viewport.h) * 2), camera),
    info: () => ({ ...frame }),
    dispose() {
      scene.traverse((o) => (o as Mesh).geometry?.dispose());
      Object.values(materials).forEach((m) => { m.map?.dispose(); m.roughnessMap?.dispose(); m.dispose(); });
      scene.environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
