#!/usr/bin/env python3
import argparse, hashlib, json, math
from pathlib import Path
from PIL import Image, ImageChops
TILE = 512
LEVELS = (-2, -1, 0)
def build(source, target):
    sha = hashlib.sha256(source.read_bytes()).hexdigest()
    target.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        image = image.convert('RGB')
        w, h = image.size
        assert (w, h) == (7016, 4960), 'Unexpected map size'
        overview = image.resize((w//8, h//8), Image.Resampling.LANCZOS)
        overview.save(target / 'overview.webp', 'WEBP', lossless=True, method=3)
        levels = {}
        for z in LEVELS:
            scale = 2 ** z
            sw, sh = math.ceil(w * scale), math.ceil(h * scale)
            scaled = image if z == 0 else image.resize((sw, sh), Image.Resampling.LANCZOS)
            nx, ny = math.ceil(sw / TILE), math.ceil(sh / TILE)
            folder = target / str(z)
            folder.mkdir(exist_ok=True)
            total = 0
            for row in range(ny):
                bottom = sh - row * TILE
                top = max(0, bottom - TILE)
                for x in range(nx):
                    left = x * TILE
                    crop = scaled.crop((left, top, min(sw, left + TILE), bottom))
                    tile = Image.new('RGBA', (TILE, TILE))
                    tile.paste(crop, (0, TILE - crop.height))
                    file = folder / f'{x}_{row}.webp'
                    tile.save(file, 'WEBP', lossless=True, method=3)
                    with Image.open(file) as check:
                        restored = check.crop((0, TILE-crop.height, crop.width, TILE)).convert('RGB')
                        assert ImageChops.difference(crop, restored).getbbox() is None, file
                    total += file.stat().st_size
            levels[str(z)] = {'columns': nx, 'rows': ny, 'bytes': total}
        manifest = {'version': 1, 'sourceSha256': sha, 'width': w, 'height': h, 'tileSize': TILE, 'overviewBytes': (target / 'overview.webp').stat().st_size, 'levels': levels}
        (target / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
        print(json.dumps(manifest, indent=2))
if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=Path('map.jpg'))
    parser.add_argument('--target', type=Path, default=Path('assets/map-tiles-v1'))
    args = parser.parse_args()
    build(args.source, args.target)
