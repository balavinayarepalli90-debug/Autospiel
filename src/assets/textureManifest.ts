export type TextureKey =
  | 'sky'
  | 'asphaltAlbedo'
  | 'asphaltRoughness'
  | 'asphaltNormal'
  | 'gravelAlbedo'
  | 'gravelNormal'
  | 'rockCliffAlbedo'
  | 'groundAlbedo'
  | 'seaNormal';

export type ProceduralKind =
  | 'sky'
  | 'asphalt'
  | 'roughness'
  | 'asphaltNormal'
  | 'gravel'
  | 'gravelNormal'
  | 'rock'
  | 'ground'
  | 'seaNormal';

export interface TextureManifestEntry {
  key: TextureKey;
  /** Optional file generated in Google Flow / AI Studio (see docs/ASSET-PROMPTS.md). */
  path: string;
  /** sRGB for colour maps; linear for data maps (normal, roughness). */
  colorSpace: 'srgb' | 'linear';
  wrap: 'repeat' | 'clamp';
  /** Procedural canvas texture used whenever the file is absent. */
  fallback: ProceduralKind;
  /** Procedural fallback resolution (px). */
  size: number;
}

export const TEXTURE_MANIFEST: readonly TextureManifestEntry[] = [
  { key: 'sky', path: '/textures/sky_horizon.jpg', colorSpace: 'srgb', wrap: 'clamp', fallback: 'sky', size: 1024 },
  { key: 'asphaltAlbedo', path: '/textures/asphalt_albedo.jpg', colorSpace: 'srgb', wrap: 'repeat', fallback: 'asphalt', size: 512 },
  { key: 'asphaltRoughness', path: '/textures/asphalt_roughness.jpg', colorSpace: 'linear', wrap: 'repeat', fallback: 'roughness', size: 256 },
  { key: 'asphaltNormal', path: '/textures/asphalt_normal.jpg', colorSpace: 'linear', wrap: 'repeat', fallback: 'asphaltNormal', size: 512 },
  { key: 'gravelAlbedo', path: '/textures/gravel_albedo.jpg', colorSpace: 'srgb', wrap: 'repeat', fallback: 'gravel', size: 512 },
  { key: 'gravelNormal', path: '/textures/gravel_normal.jpg', colorSpace: 'linear', wrap: 'repeat', fallback: 'gravelNormal', size: 512 },
  { key: 'rockCliffAlbedo', path: '/textures/rock_cliff_albedo.jpg', colorSpace: 'srgb', wrap: 'repeat', fallback: 'rock', size: 512 },
  { key: 'groundAlbedo', path: '/textures/ground_grass_dry_albedo.jpg', colorSpace: 'srgb', wrap: 'repeat', fallback: 'ground', size: 512 },
  { key: 'seaNormal', path: '/textures/sea_normal.jpg', colorSpace: 'linear', wrap: 'repeat', fallback: 'seaNormal', size: 512 },
] as const;
