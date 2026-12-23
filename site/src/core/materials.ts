import { Color, MeshStandardMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture, TextureLoader, type WebGLRenderer } from 'three';
import { BASE } from './copy';

type Age = { tint: [number, number, number]; dirt: [number, number, number]; worn: [number, number, number] };

/**
 * Repeating texture plus the age baked in Blender. uAge: dirt, knocks, cracks. uWear: r worn edges, b tone.
 * The colours are the ones of site/blender/sandiq_materials.py, linear.
 */
function aged(material: MeshStandardMaterial, dark: Texture, wear: Texture, age: Age) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uAge: { value: dark },
      uWear: { value: wear },
      uTint: { value: new Color(...age.tint) },
      uDirt: { value: new Color(...age.dirt) },
      uWorn: { value: new Color(...age.worn) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 uv1;\nvarying vec2 vAgeUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvAgeUv = uv1;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uAge;\nuniform sampler2D uWear;\nuniform vec3 uTint;\nuniform vec3 uDirt;\nuniform vec3 uWorn;\nvarying vec2 vAgeUv;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float ageDark = texture2D( uAge, vAgeUv ).r;
        vec3 ageWear = texture2D( uWear, vAgeUv ).rgb;
        diffuseColor.rgb *= uTint * ageWear.b;
        diffuseColor.rgb = mix( diffuseColor.rgb, uWorn, ageWear.r * ( 1.0 - ageDark ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, uDirt, ageDark );`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = min( 1.0, roughnessFactor + ageDark * 0.35 );');
  };
  return material;
}

export async function loadMaterials(renderer: WebGLRenderer, dir = `${BASE}textures/`): Promise<Record<string, MeshStandardMaterial>> {
  const loader = new TextureLoader().setPath(dir);
  const sharp = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const load = async (name: string, color: boolean) => {
    const t = await loader.loadAsync(`${name}.webp`);
    t.flipY = false;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
    t.anisotropy = sharp;
    return t;
  };
  const [walnut, linen, dark, wear, panels, lock, lockRough, brass, brassRough] = await Promise.all([
    load('walnut', true), load('linen', true), load('age-dark', false), load('age-wear', false), load('panels', true),
    load('lock', true), load('lock-rough', false), load('brass', true), load('brass-rough', false),
  ]);
  const metal = (map: Texture, roughnessMap: Texture) => new MeshStandardMaterial({ map, roughnessMap, metalness: 1, roughness: 1, envMapIntensity: 1.7 });
  return {
    web_walnut: aged(new MeshStandardMaterial({ map: walnut, bumpMap: walnut, bumpScale: 1.6, roughness: 0.46 }), dark, wear, {
      tint: [0.84, 0.86, 0.66], dirt: [0.022, 0.011, 0.006], worn: [0.33, 0.165, 0.075],
    }),
    web_linen: aged(new MeshStandardMaterial({ map: linen, bumpMap: linen, bumpScale: 1, roughness: 0.95 }), dark, wear, {
      tint: [1.55, 1.52, 1.62], dirt: [0.075, 0.05, 0.03], worn: [0.52, 0.42, 0.3],
    }),
    web_panels: new MeshStandardMaterial({ map: panels, bumpMap: panels, bumpScale: 0.6, roughness: 0.78 }),
    web_lock: metal(lock, lockRough),
    web_brass: metal(brass, brassRough),
  };
}
