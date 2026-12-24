import { type BufferGeometry, Color, Mesh, ShaderMaterial, SRGBColorSpace, TextureLoader, type WebGLRenderer } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BASE } from './base';

/** The home of section 6. All its light is baked, so it costs one draw call. top: from this height on the wall melts into the page. */
export async function createNiche(loader: GLTFLoader, renderer: WebGLRenderer, model = `${BASE}models/nisha.glb`, texture = `${BASE}textures/niche.webp`, top = 100) {
  const [gltf, map] = await Promise.all([loader.loadAsync(model), new TextureLoader().loadAsync(texture)]);
  map.flipY = false;
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  let geometry: BufferGeometry | undefined;
  gltf.scene.traverse((o) => { if ((o as Mesh).isMesh) geometry = (o as Mesh).geometry; });
  if (!geometry) throw new Error(`The niche is missing in ${model}`);
  const page = new Color();
  const material = new ShaderMaterial({
    uniforms: { uMap: { value: map }, uShow: { value: 0 }, uPage: { value: page }, uTop: { value: top } },
    vertexShader: 'varying vec2 vUv; varying float vY; void main() { vUv = uv; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec2 vUv; varying float vY; uniform float uTop; uniform sampler2D uMap; uniform float uShow; uniform vec3 uPage;
      void main() {
        vec3 c = texture2D( uMap, vUv ).rgb;
        c = pow( c, vec3( 0.82 ) ) * vec3( 1.10, 1.05, 0.98 );
        // Sunlit spots light up first, the shade follows.
        float bright = dot( c, vec3( 0.33 ) );
        gl_FragColor = vec4( mix( uPage, c, smoothstep( 0.0, 1.0, uShow * 1.6 - 0.6 * ( 1.0 - smoothstep( 0.25, 0.8, bright ) ) ) * ( 1.0 - smoothstep( uTop, uTop + 0.45, vY ) ) ), 1.0 );
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = -3;
  return { mesh, map, show(v: number, bg: string) { page.set(bg); mesh.visible = v > 0.001; material.uniforms.uShow.value = v; } };
}
