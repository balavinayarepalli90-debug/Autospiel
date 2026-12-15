"""Turn generated source photos (Gemini image model) into seamless game textures.

Usage: python3 tools/textures/make_textures.py <src_dir>
Expects <src_dir>/{asphalt,gravel,rock,ground}_src.jpg (1024x1024, top-down, flat light).
Writes public/textures/*.jpg with the filenames in src/assets/textureManifest.ts.
Steps: remove low-frequency lighting (FFT Gaussian divide), make seamless (half-offset
cross-fade), derive roughness/normal maps from luminance height, procedural sea normal.
"""
import sys
import numpy as np
from PIL import Image

OUT = 'public/textures'

def blur(a, sigma):
    n = a.shape[0]
    f = np.fft.fftfreq(n)
    g = np.exp(-2 * (np.pi * sigma) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    if a.ndim == 3:
        return np.stack([np.real(np.fft.ifft2(np.fft.fft2(a[..., c]) * g)) for c in range(3)], -1)
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g))

def seamless(a):
    n = a.shape[0]
    x = np.linspace(0, 1, n, endpoint=False)
    w1 = np.sin(np.pi * x) ** 2
    w = np.outer(w1, w1) ** 0.6
    if a.ndim == 3:
        w = w[..., None]
    r = np.roll(np.roll(a, n // 2, 0), n // 2, 1)
    return a * w + r * (1 - w)

def flatten(a, sigma):
    lo = blur(a, sigma)
    m = lo.mean(axis=(0, 1), keepdims=True)
    return np.clip(a / np.maximum(lo, 1e-3) * m, 0, 1)

def lum(a):
    return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722

def normal(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5

def save(a, name, size, q=86):
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    if size != im.size[0]:
        im = im.resize((size, size), Image.LANCZOS)
    im.save(f'{OUT}/{name}', quality=q, optimize=True, progressive=True)

def main(src):
    load = lambda n: np.asarray(Image.open(f'{src}/{n}_src.jpg').convert('RGB')).astype(np.float32) / 255.0
    out = {n: seamless(flatten(load(n), s)) for n, s in [('asphalt', 60), ('gravel', 60), ('rock', 90), ('ground', 60)]}
    a = out['asphalt'] * 0.85
    save(a, 'asphalt_albedo.jpg', 1024)
    h = lum(a) - blur(lum(a), 6)
    rough = np.clip(0.78 - h * 1.2, 0.55, 0.95)
    save(np.repeat(rough[..., None], 3, -1), 'asphalt_roughness.jpg', 512, 90)
    save(normal(blur(lum(a), 0.8), 6.0), 'asphalt_normal.jpg', 1024, 92)
    save(out['gravel'], 'gravel_albedo.jpg', 1024)
    save(normal(blur(lum(out['gravel']), 1.0), 5.0), 'gravel_normal.jpg', 1024, 92)
    save(out['rock'], 'rock_cliff_albedo.jpg', 1024)
    save(out['ground'], 'ground_grass_dry_albedo.jpg', 1024)
    rng = np.random.default_rng(3)
    noise = rng.standard_normal((512, 512))
    sh = blur(noise, 8) + blur(noise, 3) * 0.3
    sh = (sh - sh.min()) / (sh.max() - sh.min())
    save(normal(sh, 5.0), 'sea_normal.jpg', 512, 92)

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '.')
