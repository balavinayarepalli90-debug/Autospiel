import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * Probe a static model URL with HEAD before invoking GLTFLoader so a missing
 * optional .glb never triggers a 404/parse console error. SPA dev/preview servers
 * return 200 text/html for unknown routes, which counts as absent.
 */
async function modelFileExists(path: string): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(path, { method: 'HEAD' });
  } catch (err: unknown) {
    console.warn(`[Autospiel] model probe failed for ${path}, keeping procedural fallback`, err);
    return false;
  }
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  return res.ok && !contentType.includes('text/html');
}

/**
 * Load an optional glTF / GLB model using MeshoptDecoder (no external CDN decoders).
 * Returns null cleanly when the file is absent or fails to parse.
 */
export async function loadOptionalGlb(path: string): Promise<GLTF | null> {
  if (!(await modelFileExists(path))) return null;

  try {
    if (MeshoptDecoder && 'ready' in MeshoptDecoder && MeshoptDecoder.ready) {
      await MeshoptDecoder.ready;
    }
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    return await loader.loadAsync(path);
  } catch (err: unknown) {
    console.warn(`[Autospiel] failed to load GLB ${path}, keeping procedural fallback`, err);
    return null;
  }
}
