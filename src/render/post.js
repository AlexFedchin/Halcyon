// Post-processing: HDR scene (MSAA) -> ground-truth AO -> bloom -> final grade.
// The final pass does the filmic tone map and the look: the bright, saturated "aero" glow of the
// early days, and the drained, noisy, glitching image of the late nights.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uExposure: { value: 1 },
    uSat: { value: 1.12 },
    uContrast: { value: 1.04 },
    uWarm: { value: 0 },
    uVignette: { value: 0.28 },
    uGrain: { value: 0.025 },
    uCA: { value: 0.0015 },
    uGlitch: { value: 0 },
    uFear: { value: 0 },
    uDecay: { value: 0 },
    uDream: { value: 0.3 },
    uFade: { value: 0 },
    uNight: { value: 0 },
    uUnderwater: { value: 0 },
    uHurt: { value: 0 },
    uSunUV: { value: new THREE.Vector2(0.5, 0.5) },
    uSunOn: { value: 0 },
    uVibrance: { value: 0.3 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uTime; uniform float uExposure;
    uniform float uSat; uniform float uContrast; uniform float uWarm; uniform float uVignette;
    uniform float uGrain; uniform float uCA; uniform float uGlitch; uniform float uFear;
    uniform float uDecay; uniform float uDream; uniform float uFade; uniform float uNight;
    uniform float uUnderwater; uniform float uHurt; uniform vec2 uSunUV; uniform float uSunOn; uniform float uVibrance;
    // sun starburst, halo and lens ghosts (Vista-era lens flare); visibility from the scene itself
    vec3 sunFlare(vec2 uv, float vis) {
      vec2 asp = vec2(uRes.x / uRes.y, 1.0);
      vec2 d = (uv - uSunUV) * asp;
      float r = length(d);
      float a = atan(d.y, d.x);
      float rays = pow(max(0.0, cos(a * 4.0 + 0.3)), 90.0) * 1.0 + pow(max(0.0, cos(a * 6.0 + 1.1)), 160.0) * 0.6 + pow(max(0.0, cos(a * 18.0 + 0.7)), 40.0) * 0.12;
      vec3 c = vec3(1.0, 0.97, 0.9) * (rays * exp(-r * 4.5) * 1.6 + exp(-r * 16.0) * 1.6 + exp(-r * 3.5) * 0.25);
      // ghosts along the line through the centre
      vec2 axis = (vec2(0.5) - uSunUV);
      for (int k = 0; k < 5; k++) {
        float t = float(k) * 0.42 + 0.35;
        vec2 gp = uSunUV + axis * t * 1.4;
        float gr = (0.012 + float(k) * 0.011);
        float g = smoothstep(gr, gr * 0.55, length((uv - gp) * asp));
        vec3 tint = k == 0 ? vec3(0.5, 0.8, 1.0) : k == 1 ? vec3(0.6, 1.0, 0.7) : k == 2 ? vec3(0.8, 0.6, 1.0) : k == 3 ? vec3(1.0, 0.85, 0.5) : vec3(0.5, 0.9, 1.0);
        c += tint * g * 0.18;
      }
      // a soft ring
      float ring = exp(-pow((r - 0.28) * 30.0, 2.0)) * 0.05;
      c += vec3(0.6, 0.85, 1.0) * ring;
      return c * vis;
    }
    varying vec2 vUv;

    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

    // ACES fitted (Stephen Hill)
    vec3 RRTAndODTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c) {
      const mat3 ACESIn = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
      const mat3 ACESOut = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
      c = ACESIn * c; c = RRTAndODTFit(c); c = ACESOut * c; return clamp(c, 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

    void main() {
      vec2 uv = vUv;
      // glitch: horizontal tears and block offsets
      float g = uGlitch;
      if (g > 0.001) {
        float line = floor(uv.y * 90.0);
        float r = hash(vec2(line, floor(uTime * 24.0)));
        float tear = step(1.0 - g * 0.35, r) * (r - 0.5) * 0.08 * g;
        float blk = step(1.0 - g * 0.15, hash(floor(uv * vec2(14.0, 9.0)) + floor(uTime * 12.0)));
        uv.x += tear + blk * (hash(vec2(floor(uTime * 30.0))) - 0.5) * 0.05;
      }
      if (uUnderwater > 0.001) {
        uv += vec2(sin(uv.y * 28.0 + uTime * 2.0), cos(uv.x * 24.0 + uTime * 1.7)) * 0.003 * uUnderwater;
      }
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);
      float ca = uCA + uFear * 0.004 + g * 0.012;
      vec2 off = c * r2 * ca * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - off).b;

      // dreamy glow of the early days: lift highlights softly (cheap: from a blurred tap ring)
      if (uDream > 0.001) {
        vec3 b = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.785398;
          b += texture2D(tDiffuse, uv + vec2(cos(a), sin(a)) * 0.006).rgb;
        }
        b /= 8.0;
        col += max(b - 1.3, 0.0) * uDream * 0.5;
      }

      col *= uExposure;
      if (uSunOn > 0.001) {
        // occlusion: is the sun's own pixel (and a few around it) still the bright sky?
        vec2 o = vec2(4.0) / uRes;
        float lum = 0.0;
        for (int k = 0; k < 5; k++) {
          vec2 off = k == 0 ? vec2(0.0) : k == 1 ? vec2(o.x, 0.0) : k == 2 ? vec2(-o.x, 0.0) : k == 3 ? vec2(0.0, o.y) : vec2(0.0, -o.y);
          lum += dot(texture2D(tDiffuse, clamp(uSunUV + off, 0.001, 0.999)).rgb, vec3(0.3, 0.5, 0.2));
        }
        float vis = smoothstep(2.5, 6.0, lum / 5.0) * uSunOn;
        col += sunFlare(uv, vis);
      }
      col = aces(col);

      // grade
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float sat = uSat * (1.0 - uDecay * 0.55) * (1.0 - uFear * 0.25);
      col = mix(vec3(l), col, sat);
      {
        float mx = max(col.r, max(col.g, col.b)), mn = min(col.r, min(col.g, col.b));
        float v = uVibrance * (1.0 - (mx - mn));
        col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.0 + v);
      }
      col = (col - 0.5) * uContrast + 0.5;
      col *= mix(vec3(1.0), vec3(1.06, 1.0, 0.9), uWarm);
      // late days: sickly green-grey shadows
      col = mix(col, col * vec3(0.92, 1.0, 0.94), uDecay * (1.0 - l));
      // night: the eye loses colour in the dark (scotopic vision): desaturate toward a cool grey-blue
      // and lift the deepest shadows a touch, so the night reads soft rather than high-contrast
      {
        float ln = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(col, vec3(ln) * vec3(0.82, 0.92, 1.12), uNight * 0.45);
        col += vec3(0.006, 0.009, 0.016) * uNight * (1.0 - smoothstep(0.0, 0.2, ln));
      }
      if (uUnderwater > 0.001) col = mix(col, vec3(0.05, 0.35, 0.45) * (0.4 + l), uUnderwater * 0.55);

      // vignette (fear tightens it and pulses with the heartbeat)
      float pulse = uFear * (0.5 + 0.5 * sin(uTime * 7.5)) * 0.15;
      float vig = smoothstep(0.85, 0.2, length(c * vec2(1.0, 0.85)) * (1.0 + uFear * 0.35 + pulse));
      col *= mix(1.0, vig, clamp(uVignette + uFear * 0.4, 0.0, 1.0));
      col = mix(col, col * vec3(1.0, 0.25, 0.2), uHurt * smoothstep(0.2, 0.75, length(c)));

      // grain (stronger in the dark and when afraid)
      float n = hash(uv * uRes + fract(uTime * 7.31) * 100.0) - 0.5;
      col += n * (uGrain + uFear * 0.04 + uDecay * 0.015) * (1.0 - l) * 0.8;
      // 8-bit dither (half a code value) so dark gradients don't band: invisible, unlike grain
      col += (hash(uv * uRes + 17.0) - 0.5) / 255.0;
      if (g > 0.001) {
        float sl = sin(uv.y * uRes.y * 1.5 + uTime * 40.0) * 0.5 + 0.5;
        col = mix(col, col * (0.85 + 0.15 * sl), g);
        col += vec3(hash(uv + uTime), hash(uv - uTime), hash(uv.yx + uTime)) * g * 0.08;
      }
      col = clamp(col, 0.0, 1.0);
      col *= 1.0 - uFade;
      gl_FragColor = vec4(toSRGB(col), 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality.msaa });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.ao = null;
    if (quality.ao) {
      const ao = new GTAOPass(scene, camera, size.x, size.y);
      ao.output = GTAOPass.OUTPUT.Default;
      ao.blendIntensity = 0.85;
      ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: quality.ao >= 2 ? 16 : 10, distanceFallOff: 1.0, screenSpaceRadius: false });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1, rings: 2, samples: 12 });
      // keep grass, water, glass, particles and the sky out of the AO's depth/normal pass
      const orig = ao._overrideVisibility.bind(ao);
      ao._overrideVisibility = function () {
        orig();
        const cache = this._visibilityCache;
        this.scene.traverse((o) => { if (o.userData.noAO && o.visible) { o.visible = false; cache.push(o); } });
      };
      this.composer.addPass(ao);
      this.ao = ao;
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.26, 0.5, 1.1);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.u = this.grade.uniforms;
    const css = renderer.getSize(new THREE.Vector2());
    this.setSize(css.x, css.y);
  }

  /** w, h in CSS pixels; the renderer's pixel ratio (resolution scale) is applied. */
  setSize(w, h) {
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.u.uRes.value.set(w * pr, h * pr);
  }

  render(dt) {
    this.composer.render(dt);
  }
}
