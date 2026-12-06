// Liquid glass for the UI cards. A frosted card only blurs what is behind it; real glass bends it.
// Each card gets its own SVG filter, used as its backdrop-filter:
//  - a displacement map drawn for the card's exact size and corner radius: flat in the middle, a
//    lens-like bezel toward the rim that pulls the scene inward, so it looks magnified and curved,
//  - the red, green and blue channels displaced by slightly different amounts (dispersion),
//  - a little blur and a saturation lift.
// The rim highlight, inner glow and tint are CSS (style.css, .lg).
// Chromium (Electron) supports url() in backdrop-filter; anywhere else the CSS blur stays.

const NS = 'http://www.w3.org/2000/svg';
let svg = null, uid = 0;

function defs() {
  if (svg) return svg.firstChild;
  svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.style.position = 'absolute'; svg.style.pointerEvents = 'none';
  svg.appendChild(document.createElementNS(NS, 'defs'));
  document.body.appendChild(svg);
  return svg.firstChild;
}

/** Displacement map: R/G = 0.5 + inward direction * strength, strongest at the rim. */
function lensMap(w, h, radius, bezel) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const d = img.data;
  const hx = w / 2, hy = h / 2, R = Math.min(radius, hx, hy);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // signed distance to the rounded rectangle (negative inside) and its outward normal
      const px = x + 0.5 - hx, py = y + 0.5 - hy;
      const qx = Math.abs(px) - (hx - R), qy = Math.abs(py) - (hy - R);
      let dist, nx, ny;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); dist = l - R; nx = qx / l; ny = qy / l; }
      else if (qx > qy) { dist = qx - R; nx = 1; ny = 0; }
      else { dist = qy - R; nx = 0; ny = 1; }
      nx *= Math.sign(px) || 1; ny *= Math.sign(py) || 1;
      const inside = -dist;
      let k = 0;
      if (inside < bezel) {
        // a convex bezel: the surface's slope rises steeply toward the rim (squircle profile)
        const t = Math.max(0, 1 - Math.max(inside, 0) / bezel);
        k = Math.pow(t, 2.4);
      }
      const i = (y * w + x) * 4;
      d[i] = 128 - nx * k * 127;       // sample from further in: the edge magnifies
      d[i + 1] = 128 - ny * k * 127;
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

function filterFor(el, id) {
  const f = document.createElementNS(NS, 'filter');
  f.id = id;
  for (const [k, v] of Object.entries({ x: '0', y: '0', width: '100%', height: '100%', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
  f.innerHTML = `
    <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="soft"/>
    <feImage result="map" x="0" y="0" preserveAspectRatio="none"/>
    <feDisplacementMap in="soft" in2="map" scale="0" xChannelSelector="R" yChannelSelector="G" result="dR"/>
    <feDisplacementMap in="soft" in2="map" scale="0" xChannelSelector="R" yChannelSelector="G" result="dG"/>
    <feDisplacementMap in="soft" in2="map" scale="0" xChannelSelector="R" yChannelSelector="G" result="dB"/>
    <feColorMatrix in="dR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r"/>
    <feColorMatrix in="dG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g"/>
    <feColorMatrix in="dB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b"/>
    <feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/>
    <feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1" result="rgb"/>
    <feColorMatrix in="rgb" type="saturate" values="1.45"/>`;
  return f;
}

/** Make every element matching `selector` (now and later) liquid glass. */
export function liquidGlass(selector, { radius = 26, bezel = 34, strength = 58, dispersion = 0.07 } = {}) {
  const root = defs();
  const setup = (el) => {
    if (el.dataset.lg) return;
    const id = `lg${++uid}`;
    el.dataset.lg = id;
    el.classList.add('lg');
    const f = filterFor(el, id);
    root.appendChild(f);
    const img = f.querySelector('feImage');
    const maps = f.querySelectorAll('feDisplacementMap');
    let last = '';
    const update = () => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (w < 8 || h < 8) return;
      const key = `${w}x${h}`;
      if (key === last) return;
      last = key;
      const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || radius;
      const href = lensMap(w, h, r, Math.min(bezel, Math.min(w, h) / 3));
      img.setAttribute('href', href);
      img.setAttribute('width', w); img.setAttribute('height', h);
      maps.forEach((m, i) => m.setAttribute('scale', String(strength * (1 + dispersion * i))));
      el.style.backdropFilter = `url(#${id})`;
    };
    new ResizeObserver(update).observe(el);
    update();
  };
  document.querySelectorAll(selector).forEach(setup);
}
