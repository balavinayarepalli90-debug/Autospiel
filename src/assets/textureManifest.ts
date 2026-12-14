export type TextureKey =
  | 'sky'
  | 'asphaltAlbedo'
  | 'asphaltRoughness'
  | 'gravelAlbedo'
  | 'hudSkillMark';

export interface TextureManifestEntry {
  key: TextureKey;
  path: string;
  /** sRGB for color maps; false for data maps */
  colorSpace: 'srgb' | 'linear';
  wrap: 'repeat' | 'clamp';
  fallback: 'sky' | 'asphalt' | 'roughness' | 'gravel' | 'icon';
}

export const TEXTURE_MANIFEST: readonly TextureManifestEntry[] = [
  {
    key: 'sky',
    path: '/textures/sky_golden_hour.jpg',
    colorSpace: 'srgb',
    wrap: 'clamp',
    fallback: 'sky',
  },
  {
    key: 'asphaltAlbedo',
    path: '/textures/asphalt_albedo.png',
    colorSpace: 'srgb',
    wrap: 'repeat',
    fallback: 'asphalt',
  },
  {
    key: 'asphaltRoughness',
    path: '/textures/asphalt_roughness.png',
    colorSpace: 'linear',
    wrap: 'repeat',
    fallback: 'roughness',
  },
  {
    key: 'gravelAlbedo',
    path: '/textures/gravel_albedo.png',
    colorSpace: 'srgb',
    wrap: 'repeat',
    fallback: 'gravel',
  },
  {
    key: 'hudSkillMark',
    path: '/textures/hud_skill_mark.png',
    colorSpace: 'srgb',
    wrap: 'clamp',
    fallback: 'icon',
  },
] as const;
