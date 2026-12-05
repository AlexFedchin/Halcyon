#!/usr/bin/env python3
"""Builds the game's PBR texture sets from ambientCG CC0 materials (https://ambientcg.com).

Downloads each material as a 2K JPG zip into scripts/assets/.cache/ambientcg/<id>/ and writes
app/textures/<name>_c.jpg  colour (sRGB)
app/textures/<name>_n.jpg  normal map (OpenGL convention, as three.js expects)
app/textures/<name>_arm.jpg  R = ambient occlusion, G = roughness, B = metalness (three.js channels)

    python scripts/assets/build_textures.py [name ...]

Requirements: Python 3, Pillow, curl on PATH.
"""
import io
import os
import subprocess
import sys
import zipfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '.cache', 'ambientcg')
OUT = os.path.join(HERE, '..', '..', 'app', 'textures')
UA = 'halcyon-texture-build/1.0'

# name: (ambientCG id, output size)
SETS = {
    'grass':    ('Grass004', 2048),
    'sand':     ('Ground080', 2048),
    'soil':     ('Ground037', 2048),
    'rock':     ('Rock030', 2048),
    'mud':      ('Ground068', 1024),
    'moss':     ('Moss002', 1024),
    'tiles':    ('Tiles107', 1024),
    'pooltile': ('Tiles133A', 1024),
    'marble':   ('Marble012', 1024),
    'concrete': ('Concrete034', 1024),
    'paving':   ('PavingStones128', 2048),
    'wood':     ('WoodFloor043', 1024),
    'plastic':  ('Plastic010', 1024),
    'metal':    ('Metal009', 1024),
    'leather':  ('Leather039', 1024),
    'rug':      ('Carpet012', 1024),
    'carpet':   ('Carpet016', 1024),
}


def fetch(aid):
    d = os.path.join(SRC, aid)
    if os.path.isdir(d) and os.listdir(d):
        return d
    os.makedirs(d, exist_ok=True)
    url = f'https://ambientcg.com/get?file={aid}_2K-JPG.zip'
    data = subprocess.check_output(['curl', '-sSL', '-A', UA, url])
    zipfile.ZipFile(io.BytesIO(data)).extractall(d)
    print('fetched', aid)
    return d


def find(d, *keys):
    for f in sorted(os.listdir(d)):
        low = f.lower()
        if any(low.endswith(f'_{k.lower()}.jpg') or low.endswith(f'_{k.lower()}.png') for k in keys):
            return Image.open(os.path.join(d, f))
    return None


def build(name):
    aid, size = SETS[name]
    d = fetch(aid)
    col = find(d, 'Color')
    nor = find(d, 'NormalGL')
    rough = find(d, 'Roughness')
    ao = find(d, 'AmbientOcclusion')
    metal = find(d, 'Metalness')
    sz = (size, size)
    os.makedirs(OUT, exist_ok=True)
    col.convert('RGB').resize(sz, Image.LANCZOS).save(os.path.join(OUT, f'{name}_c.jpg'), quality=90)
    if nor:
        nor.convert('RGB').resize(sz, Image.LANCZOS).save(os.path.join(OUT, f'{name}_n.jpg'), quality=92)
    r = rough.convert('L').resize(sz, Image.LANCZOS) if rough else Image.new('L', sz, 180)
    a = ao.convert('L').resize(sz, Image.LANCZOS) if ao else Image.new('L', sz, 255)
    m = metal.convert('L').resize(sz, Image.LANCZOS) if metal else Image.new('L', sz, 0)
    Image.merge('RGB', (a, r, m)).save(os.path.join(OUT, f'{name}_arm.jpg'), quality=90)
    print('built', name, '<-', aid)


if __name__ == '__main__':
    for n in (sys.argv[1:] or SETS):
        build(n)
