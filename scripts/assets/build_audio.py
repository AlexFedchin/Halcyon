#!/usr/bin/env python3
"""Halcyon - sound build.

Turns stock recordings into the game's audio (app/audio/**.ogg) and writes CREDITS-audio.md.

Sources
  * Freesound.org: CC0 recordings (HQ previews), fetched by sound id. The licence is checked
    on the sound's page and anything that is not CC0 is refused.
  * ../Music: Frutiger Aero music by 9JackJack8 from Pixabay (credited), downloaded by hand.
  * incompetech.com: music by Kevin MacLeod, CC BY 4.0 (credited; only the chase).

Processing
  * steps   - a walking recording is cut into single footsteps by onset detection
  * loop    - an excerpt made seamless with an equal-power crossfade of its tail into its head
  * shot    - a trimmed one-shot with short fades
  * music   - re-encoded, loudness matched
  Everything is loudness matched (RMS) to a per-kind target and encoded as Ogg Vorbis.

Requirements: Python 3.10+, numpy, ffmpeg (with libvorbis) on PATH.

    python scripts/assets/build_audio.py            # everything (sources are cached)
    python scripts/assets/build_audio.py steps amb  # only recipes whose name contains these
"""
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
CACHE = os.path.join(HERE, '.cache', 'audio')
OUT = os.path.join(ROOT, 'app', 'audio')
UA = {'User-Agent': 'Mozilla/5.0 halcyon-audio-build/1.0'}
SR = 44100

# ── recipes ──────────────────────────────────────────────────────────────────
# (kind, freesound id or music title, options)
STEPS = {
    # name: [(sound id, max steps taken from it)], number kept, (low, high) band-pass to clean it
    'grass':    ([(389625, 8), (331167, 8)], 8),
    'concrete': ([(459964, 10), (521590, 4)], 8),
    'wood':     ([(198962, 8), (459970, 6)], 8),
    'metal':    ([(208101, 10)], 8),
    'water':    ([(531566, 8), (106395, 6)], 8),
    'sand':     ([(539175, 10)], 8),
}

LOOPS = {
    # name: (id, start s, length s, channels, target dBFS RMS)
    'amb_birds':     (463903, 10, 60, 2, -26),
    'amb_jungle':    (423711, 2, 34, 2, -27),
    'amb_ocean':     (531015, 4, 60, 2, -23),
    'amb_wind':      (181252, 10, 60, 2, -28),
    'amb_fountain':  (169250, 5, 40, 1, -22),
    'amb_waterfall': (321886, 4, 50, 1, -20),
    'amb_crickets':  (522299, 20, 60, 2, -27),
    'amb_stream':    (433589, 5, 50, 1, -24),
    'amb_seagulls':  (353416, 1, 30, 2, -28),
    'amb_turbine':   (132724, 5, 45, 1, -24),
    'amb_drone':     (130982, 0, 22, 2, -24),
    'amb_terror':    (155142, 10, 60, 2, -25),
    'amb_tonalwind': (397091, 2, 55, 2, -25),
    'amb_hum':       (626096, 1, 18, 2, -27),
    'amb_rain':      (200273, 5, 60, 2, -24),
    'amb_underwater': (504641, 3, 40, 2, -22),
    'amb_neon':      (351430, 6, 18, 1, -26),
    'breath_run':    (456037, 2, 40, 1, -24),
    'breath_tired':  (249925, 4, 30, 1, -25),
    'breath_scared': (321669, 0, 11, 1, -24),
    'heartbeat':     (21409, 2, 30, 1, -20),
    'whispers':      (175944, 0, 22, 2, -26),
    'static_loop':   (17804, 0, 9, 1, -26),
    'monorail':      (469598, 30, 60, 2, -24),
}

SHOTS = {
    # name: (id, start s, length s, peak dBFS)
    'land_soft':     (572459, 0, 0.6, -6),
    'land_hard':     (364690, 0, 0.8, -4),
    'jump':          (422868, 0, 0.3, -8),
    'click':         (528561, 0, 0.25, -8),
    'blip':          (531512, 0, 1.6, -8),
    'bell':          (198416, 0, 9, -5),
    'littlebell':    (846674, 0, 4, -6),
    'chimes':        (660493, 2, 8, -8),
    'pop1':          (506546, 0, 0.15, -8),
    'pop2':          (506545, 0, 0.15, -8),
    'flashlight':    (187335, 0, 0.6, -8),
    'paper':         (181774, 0, 2.2, -8),
    'door_slide':    (452755, 0, 2.4, -7),
    'roar':          (398908, 0, 6, -2),
    'roar_far':      (261147, 0, 1.8, -6),
    'growl':         (404920, 3, 4, -6),
    'scream':        (391552, 6, 4, -3),
    'glitch':        (534695, 0, 3, -6),
    'static_burst':  (454259, 0, 2.5, -8),
    'creak':         (377552, 0, 0.9, -8),
    'thunder':       (267550, 0, 14, -3),
    'splash':        (434978, 0, 2.5, -6),
    'flicker':       (232446, 2, 5, -8),
    'impact':        (415278, 0, 6, -2),
}

# Music: Frutiger Aero tracks by 9JackJack8 from Pixabay (Pixabay Content License, credited),
# downloaded by hand into the Music/ folder next to the repo (../Music). The chase keeps
# Kevin MacLeod's "Unseen Horrors" (incompetech, CC BY 4.0): nothing in the folder is a chase.
MUSIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'Music')
PIXABAY_ARTIST = ('9JackJack8', 'https://pixabay.com/users/9jackjack8-44663645/')
MUSIC = {
    # name: (local file in ../Music, or ('km', incompetech title), target dBFS RMS)
    'm_menu':      ('9jackjack8-glass-horizon-frutiger-aero-dreamy-chill-644466.mp3', -20),
    'm_day1':      ('9jackjack8-water-gloss-frutiger-aero-553723.mp3', -20),
    'm_day2':      ('9jackjack8-aqua-frutiger-aero-chillwave-532669.mp3', -20),
    'm_day3':      ('9jackjack8-green-horizon-frutiger-aero-dreamy-630491.mp3', -20),
    'm_day4':      ('9jackjack8-dreamy-glass-aerowave-556871.mp3', -21),
    'm_day5':      ('9jackjack8-white-space-aerowave-ambient-nostalgic-600046.mp3', -21),
    'm_night1':    ('9jackjack8-aquatic-ambience-frutiger-aero-chill-519609.mp3', -22),
    'm_night2':    ('9jackjack8-drift-away-ambient-texture-619612.mp3', -22),
    'm_night3':    ('9jackjack8-aquatic-ambience-frutiger-aero-chill-519609.mp3', -23),
    'm_night4':    ('9jackjack8-drift-away-ambient-texture-619612.mp3', -23),
    'm_chase':     (('km', 'Unseen Horrors'), -19),
    'm_end':       ('9jackjack8-dreamwave-568690.mp3', -20),
}


def music_title(src):
    """'9jackjack8-water-gloss-frutiger-aero-553723.mp3' -> 'Water Gloss Frutiger Aero'."""
    base = re.sub(r'^9jackjack8-|-\d+\.mp3$', '', src)
    return ' '.join(w.capitalize() for w in base.split('-'))


# ── sources ──────────────────────────────────────────────────────────────────

def _get(url, binary=False):
    for k in range(8):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90)
            d = r.read()
            return (d if binary else d.decode('utf8', 'replace')), r.geturl()
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(8 + 8 * k)
                continue
            raise
    raise RuntimeError('rate limited: ' + url)


_meta = None


def meta():
    global _meta
    if _meta is None:
        p = os.path.join(CACHE, 'fs', 'meta.json')
        _meta = json.load(open(p, encoding='utf8')) if os.path.exists(p) else {}
    return _meta


def fs(sid):
    sid = str(sid)
    path = os.path.join(CACHE, 'fs', sid + '.mp3')
    m = meta()
    if os.path.exists(path) and sid in m:
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    page, final = _get(f'https://freesound.org/s/{sid}/')
    mp3 = re.search(r'data-mp3="([^"]+)"', page).group(1).replace('-lq.mp3', '-hq.mp3')
    lic = re.search(r'href="(https?://creativecommons\.org/[^"]+)"', page)
    m[sid] = {
        'title': html.unescape(re.search(r'data-title="([^"]*)"', page).group(1)),
        'user': re.search(r'/people/([^/]+)/sounds/', final).group(1),
        'license': lic.group(1) if lic else '?',
        'url': final,
    }
    if 'publicdomain/zero' not in m[sid]['license']:
        raise RuntimeError(f'freesound {sid} is not CC0: {m[sid]["license"]}')
    data, _ = _get(mp3, binary=True)
    open(path, 'wb').write(data)
    json.dump(m, open(os.path.join(CACHE, 'fs', 'meta.json'), 'w', encoding='utf8'), indent=1, ensure_ascii=False)
    time.sleep(1.5)
    return path


def km(title):
    path = os.path.join(CACHE, 'music', title + '.mp3')
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data, _ = _get('https://incompetech.com/music/royalty-free/mp3-royaltyfree/' + urllib.parse.quote(title + '.mp3'), binary=True)
        open(path, 'wb').write(data)
    return path

# ── dsp ──────────────────────────────────────────────────────────────────────

def read(path, ch, hp=None):
    af = ['-af', f'highpass=f={hp}'] if hp else []
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path] + af + ['-ac', str(ch), '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, ch).copy()


def write(x, name, quality=5):
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, name + '.ogg')
    x = np.clip(x, -1, 1).astype(np.float32)
    p = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-',
                        '-c:a', 'libvorbis', '-q:a', str(quality), out], input=x.tobytes(), capture_output=True)
    if p.returncode:
        raise RuntimeError(p.stderr.decode())
    return out


def rms_db(x):
    return 20 * np.log10(np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-9)


def to_rms(x, target):
    g = 10 ** ((target - rms_db(x)) / 20)
    y = x * g
    pk = np.abs(y).max()
    if pk > 0.89:  # soft safety: never clip, limit to -1 dBFS
        y *= 0.89 / pk
    return y


def to_peak(x, target):
    return x * (10 ** (target / 20) / (np.abs(x).max() + 1e-9))


def fade(x, a, b):
    n1, n2 = int(a * SR), int(b * SR)
    if n1:
        x[:n1] *= np.linspace(0, 1, n1)[:, None]
    if n2:
        x[-n2:] *= np.linspace(1, 0, n2)[:, None]
    return x


def seamless(x, xf=2.0):
    n = min(int(xf * SR), len(x) // 3)
    head, body, tail = x[:n], x[n:-n] if n else x, x[-n:]
    t = np.linspace(0, np.pi / 2, n)[:, None]
    mix = tail * np.cos(t) + head * np.sin(t)
    return np.concatenate([mix, body])

# ── builders ─────────────────────────────────────────────────────────────────

def build_steps(name, sources, keep):
    cands = []
    for sid, maxn in sources:
        x = read(fs(sid), 1, 60)
        hop = 256
        frames = len(x) // hop
        env = np.sqrt(np.mean(x[:frames * hop, 0].reshape(frames, hop) ** 2, axis=1))
        env = np.convolve(env, np.ones(3) / 3, mode='same')
        thr = max(np.percentile(env, 92) * 0.5, np.median(env) * 3)
        min_gap = int(0.28 * SR / hop)
        peaks = []
        i = 1
        while i < len(env) - 1:
            if env[i] > thr and env[i] >= env[i - 1] and env[i] >= env[i + 1]:
                if not peaks or i - peaks[-1] > min_gap:
                    peaks.append(i)
                elif env[i] > env[peaks[-1]]:
                    peaks[-1] = i
            i += 1
        got = []
        for p in peaks:
            s = p
            while s > 0 and p - s < int(0.06 * SR / hop) and env[s] > env[p] * 0.25:
                s -= 1
            a = max(0, s * hop - int(0.008 * SR))
            b = min(len(x), a + int(0.38 * SR))
            seg = x[a:b].copy()
            if len(seg) < int(0.2 * SR):
                continue
            # the step must die down: reject cuts that run into the next step
            tail = np.sqrt(np.mean(seg[-int(0.06 * SR):] ** 2))
            if tail > np.sqrt(np.mean(seg ** 2)) * 0.8:
                continue
            got.append((float(env[p]), seg))
        got.sort(key=lambda g: -g[0])
        cands += [g[1] for g in got[:maxn]]
    if not cands:
        raise RuntimeError('no steps found for ' + name)
    # keep the most even set: drop the loudest and quietest outliers
    cands.sort(key=lambda s: rms_db(s))
    while len(cands) > keep:
        cands.pop(0 if len(cands) % 2 else -1)
    for k, seg in enumerate(cands):
        seg = fade(seg, 0.003, 0.12)
        write(to_peak(seg, -4), f'steps_{name}_{k + 1}')
    print(f'steps {name}: {len(cands)}')
    return len(cands)


def build_loop(name, sid, start, length, ch, target):
    x = read(fs(sid), ch, 30)
    a = int(start * SR)
    b = min(len(x), a + int((length + 2) * SR))
    seg = x[a:b]
    if len(seg) < 4 * SR:
        seg = x
    seg = seamless(seg)
    write(to_rms(seg, target), name, 4)
    print(f'loop {name}: {len(seg) / SR:.1f} s')


def build_shot(name, sid, start, length, peak):
    x = read(fs(sid), 1)
    a = int(start * SR)
    seg = x[a:a + int(length * SR)].copy()
    # trim leading silence
    thr = np.abs(seg).max() * 0.03
    nz = np.nonzero(np.abs(seg[:, 0]) > thr)[0]
    if len(nz):
        seg = seg[max(0, nz[0] - int(0.005 * SR)):]
    seg = fade(seg, 0.002, min(0.25, len(seg) / SR * 0.3))
    write(to_peak(seg, peak), name)
    print(f'shot {name}: {len(seg) / SR:.2f} s')


def build_music(name, src, target):
    path = km(src[1]) if isinstance(src, tuple) else os.path.join(MUSIC_DIR, src)
    x = read(path, 2)
    write(fade(to_rms(x, target), 0.05, 1.5), name, 4)
    print(f'music {name}: {src} {len(x) / SR:.0f} s')


def credits():
    m = meta()
    used = {}
    for n, (srcs, _) in STEPS.items():
        for sid, _ in srcs:
            used.setdefault(str(sid), []).append('steps_' + n)
    for n, r in LOOPS.items():
        used.setdefault(str(r[0]), []).append(n)
    for n, r in SHOTS.items():
        used.setdefault(str(r[0]), []).append(n)
    lines = ['# Audio credits', '', '## Sound effects', '',
             'All sound effects are CC0 (public domain) recordings from [Freesound](https://freesound.org). Thank you to:', '']
    for sid, names in sorted(used.items(), key=lambda kv: int(kv[0])):
        if sid in m:
            e = m[sid]
            lines.append(f'- "{e["title"]}" by {e["user"]} - {e["url"]} - CC0 (`{", ".join(names)}`)')
    lines += ['', '## Music', '', f'Music by [{PIXABAY_ARTIST[0]}]({PIXABAY_ARTIST[1]}) from [Pixabay](https://pixabay.com/music/) (Pixabay Content License):', '']
    tracks = {}
    for n, (src, _) in MUSIC.items():
        if not isinstance(src, tuple):
            tracks.setdefault(src, []).append(n)
    for src, names in tracks.items():
        lines.append(f'- "{music_title(src)}" - {PIXABAY_ARTIST[0]} (`{", ".join(names)}`)')
    km_tracks = [(src[1], n) for n, (src, _) in MUSIC.items() if isinstance(src, tuple)]
    if km_tracks:
        lines += ['', 'Music by Kevin MacLeod ([incompetech.com](https://incompetech.com)), licensed under Creative Commons: By Attribution 4.0 (http://creativecommons.org/licenses/by/4.0/).', '']
        for t, n in km_tracks:
            lines.append(f'- "{t}" - Kevin MacLeod (incompetech.com) (`{n}`)')
    open(os.path.join(ROOT, 'CREDITS-audio.md'), 'w', encoding='utf8').write('\n'.join(lines) + '\n')


def main():
    filt = sys.argv[1:]
    want = lambda n: not filt or any(f in n for f in filt)
    manifest = {'steps': {}}
    for n, (srcs, keep) in STEPS.items():
        if want('steps_' + n):
            manifest['steps'][n] = build_steps(n, srcs, keep)
    for n, r in LOOPS.items():
        if want(n):
            build_loop(n, *r)
    for n, r in SHOTS.items():
        if want(n):
            build_shot(n, *r)
    for n, r in MUSIC.items():
        if want(n):
            build_music(n, *r)
    credits()
    if not filt:
        json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
