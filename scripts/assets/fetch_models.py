#!/usr/bin/env python3
"""Downloads the Sketchfab models listed in models.json (glTF archives) into
scripts/assets/.cache/models/<name>/ and checks each licence is CC BY or CC0.

    SKETCHFAB_TOKEN=... python scripts/assets/fetch_models.py [name ...]

Then run `node scripts/assets/optimize_models.mjs` to write app/models/*.glb.
The token is read from the environment and never printed.
"""
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, '.cache', 'models')
OK_LICENCES = ('CC Attribution', 'CC0 Public Domain')


def api(url, token):
    req = urllib.request.Request(url, headers={'Authorization': 'Token ' + token})
    for k in range(8):
        try:
            return json.load(urllib.request.urlopen(req, timeout=60))
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
            wait = int(e.headers.get('Retry-After') or 0) or 60 * (k + 1)
            print(f'  rate limited, waiting {wait} s')
            time.sleep(wait)
    raise RuntimeError('still rate limited: ' + url)


def main():
    token = os.environ.get('SKETCHFAB_TOKEN')
    if not token:
        sys.exit('SKETCHFAB_TOKEN is not set')
    manifest = {k: v for k, v in json.load(open(os.path.join(HERE, 'models.json'), encoding='utf8')).items() if not k.startswith('_')}
    names = sys.argv[1:] or list(manifest)
    for name in names:
        m = manifest[name]
        dest = os.path.join(CACHE, name)
        if os.path.isdir(dest) and os.listdir(dest):
            print('cached ', name)
            continue
        info = api(f"https://api.sketchfab.com/v3/models/{m['uid']}", token)
        lic = info['license']['label']
        if lic not in OK_LICENCES:
            print(f'SKIP {name}: licence is {lic}')
            continue
        dl = api(f"https://api.sketchfab.com/v3/models/{m['uid']}/download", token)
        src = dl.get('gltf') or dl.get('glb')
        if not src:
            print(f'SKIP {name}: no glTF download offered')
            continue
        data = urllib.request.urlopen(src['url'], timeout=600).read()
        os.makedirs(dest, exist_ok=True)
        if data[:2] == b'PK':
            zipfile.ZipFile(io.BytesIO(data)).extractall(dest)
        else:
            open(os.path.join(dest, 'scene.glb'), 'wb').write(data)
        json.dump({'uid': m['uid'], 'title': info['name'], 'author': info['user']['username'],
                   'authorUrl': info['user'].get('profileUrl'), 'url': info.get('viewerUrl'), 'license': lic},
                  open(os.path.join(dest, 'source.json'), 'w', encoding='utf8'), indent=1)
        print(f'fetched {name} ({len(data) / 1e6:.1f} MB, {lic})')
        time.sleep(8)


if __name__ == '__main__':
    main()
