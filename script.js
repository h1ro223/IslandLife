/* 無人島ぐらし（仮） ver0.3.5 */
'use strict';
(async function () {
const $ = s => document.querySelector(s);
let THREE;
try { THREE = await import('three'); }
catch (e) {
  $('#loadmsg').textContent = '読み込みに失敗しました。ネット接続を確認して、再読み込みしてください。';
  return;
}

/* ============================================================
   1. 小さな道具
   ============================================================ */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash2(x, y) { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return lerp(lerp(hash2(xi, yi), hash2(xi + 1, yi), u), lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
}
const fbm = (x, y, n = 4) => { let s = 0, a = .5, q = 0; for (let i = 0; i < n; i++) { s += noise2(x, y) * a; q += a; a *= .5; x = x * 2.03 + 17; y = y * 2.03 + 9; } return s / q; };
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const C = h => new THREE.Color(h);
const mix = (a, b, t) => a.clone().lerp(b, clamp(t, 0, 1));
const M4 = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V3(sx, sy, sz));

const W = 112, D = 96, OX = 16, OZ = 16, IW = 80, IH = 64;   // 全体のマス数／島の左上／島の大きさ（80×64）
const H = 1.7, WATER = -.6, BED = -1.35;                       // 崖1段の高さ／水面／川底

/* ============================================================
   3. レンダラーと共通シェーダー（世界の丸み・風・水面の映り込み）
   ============================================================ */
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.NoToneMapping;           // 色の仕上げは最後にまとめて行う
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xffffff, 20, 60);
const camera = new THREE.PerspectiveCamera(30, 1, 1, 90);
const touchDev = matchMedia('(pointer:coarse)').matches;

const U = {
  uTime: { value: 0 }, uBendZ: { value: 0 }, uBend: { value: .0078 }, uMir: { value: 0 }, uWy: { value: WATER },
  uPlayer: { value: V3(0, 0, 0) }, uRim: { value: C(0xffffff) }, uSplat: { value: null }, uSplat2: { value: null }, uSun: { value: V3(0, 1, 0) }, uSunC: { value: C(0xffffff) },
  uAmb: { value: V3(1, 1, 1) }, uWL: { value: V3(1, 1, 1) },   // キャラの明るさ／水の明るさ（夜は暗くする）
  uLn: { value: 0 }, uLp: { value: [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0, 1)) }, uLc: { value: [0, 1, 2].map(() => V3()) }   // たき火やランタンの灯り（近い3つまで）
};
const BEND = 'uniform float uBendZ,uBend,uMir,uWy;\nvec3 bendW(vec3 p){float d=p.z-uBendZ;p.y-=d*d*uBend;return p;}\n';

function patch(mat, o = {}) {
  mat.onBeforeCompile = s => {
    for (const k in U) s.uniforms[k] = U[k];
    if (o.uni) for (const k in o.uni) s.uniforms[k] = o.uni[k];
    let v = s.vertexShader
      .replace('#include <common>', '#include <common>\n' + BEND + 'uniform float uTime;uniform vec3 uPlayer;uniform sampler2D uSplat;varying vec3 vWp;varying vec3 vLp;\n' + (o.vhead || ''))
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined(USE_SHADOWMAP)||defined(USE_ENVMAP)\nif(uMir>.5)worldPosition.y=2.0*uWy-worldPosition.y;\n#endif\n')
      .replace('#include <project_vertex>', `
        vec4 wp=vec4(transformed,1.0);
        #ifdef USE_INSTANCING
          wp=instanceMatrix*wp;
        #endif
        wp=modelMatrix*wp;
        ${o.wind ? `
        vec3 org=modelMatrix[3].xyz;
        #ifdef USE_INSTANCING
          org+=instanceMatrix[3].xyz;
        #endif
        float amt=${o.wind.toFixed(3)}*max(0.0,transformed.y-${(o.windFrom || 0).toFixed(2)});
        wp.x+=(sin(uTime*1.3+org.x*.6+org.z*.4)+.5*sin(uTime*2.9+wp.x*1.7+wp.y*2.0))*amt;
        wp.z+=cos(uTime*1.1+org.x*.5)*amt*.4;` : ''}
        vWp=wp.xyz;vLp=transformed;
        vec4 mvPosition=viewMatrix*vec4(bendW(wp.xyz),1.0);
        gl_Position=projectionMatrix*mvPosition;`);
    if (o.normalV) v = v.replace('#include <beginnormal_vertex>', o.normalV);
    if (o.beginV) v = v.replace('#include <begin_vertex>', o.beginV);
    s.vertexShader = v;
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;varying vec3 vLp;\nuniform vec3 uRim,uPlayer,uSun,uSunC,uAmb,uLc[3];uniform vec4 uLp[3];uniform float uTime,uMir,uWy,uLn;uniform sampler2D uSplat,uSplat2;\n' + (o.fhead || ''))
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif(uMir>.5&&vWp.y>uWy+.01)discard;\n');
    f = f.replace('#include <color_fragment>', '#ifdef USE_COLOR\ndiffuseColor.rgb*=clamp(vColor,vec3(0.0),vec3(1.25));\n#endif');   // 物のふちで、頂点の色がはみ出して白く光る点を防ぐ
    if (o.softNormal) f = f.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal+vec3(1e-5));vec3 nonPerturbedNormal=normal;');
    if (o.color) f = f.replace('#include <map_fragment>', '#include <map_fragment>\n' + o.color);
    if (o.normalF) f = f.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + o.normalF);
    if (o.rough) f = f.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + o.rough);
    let tail = '';
    if (o.trans) tail += `{vec3 Lv=normalize((viewMatrix*vec4(uSun,0.0)).xyz);float bk=max(0.0,dot(-normal,Lv)*.6+.4);float th=pow(clamp(dot(normalize(vViewPosition),-Lv)*.5+.5,0.0,1.0),2.0);outgoingLight+=diffuseColor.rgb*vec3(1.05,1.15,.35)*uSunC*bk*(${o.trans.toFixed(3)}+th*${o.trans.toFixed(3)})*tSh;}`;
    if (o.rim) tail += `{float rimF=pow(1.0-clamp(dot(normalize(normal),normalize(vViewPosition)),0.0,1.0),3.0);outgoingLight+=uRim*rimF*${o.rim.toFixed(3)}*(.25+diffuseColor.rgb);}`;
    if (o.lit) tail += 'if(uLn>.5){for(int i=0;i<3;i++){vec3 dL=uLp[i].xyz-vWp;float d2=dot(dL,dL),q=d2/(uLp[i].w*uLp[i].w);if(q<1.0){vec3 nL=(viewMatrix*vec4(dL/sqrt(max(d2,1e-3)),0.0)).xyz;outgoingLight+=diffuseColor.rgb*uLc[i]*(1.0-q)*(1.0-q)*clamp(dot(normal,nL)*.62+.38,0.0,1.0);}}}';
    if (o.out) tail += o.out;
    if (o.trans) f = f.replace('#include <lights_fragment_begin>', `float tSh=1.0;
      #if defined(USE_SHADOWMAP)&&NUM_DIR_LIGHT_SHADOWS>0
        tSh=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
        tSh=.35+.65*tSh;
      #endif
      #include <lights_fragment_begin>`);
    tail += 'outgoingLight=clamp(outgoingLight,vec3(0.0),vec3(24.0));';   // 物のふちで色がマイナスや計算できない値になるのを防ぐ
    f = f.replace('#include <opaque_fragment>', tail + '\n#include <opaque_fragment>');
    s.fragmentShader = f;
  };
  const key = JSON.stringify(o, (k, v) => k === 'uni' ? Object.keys(v) : v);
  mat.customProgramCacheKey = () => key;
  return mat;
}
const lam = (p, o) => patch(new THREE.MeshLambertMaterial(p), Object.assign({ lit: 1 }, o));
const pbr = (p, o) => patch(new THREE.MeshStandardMaterial(Object.assign({ roughness: .8, metalness: 0 }, p)), o);

/* ============================================================
   4. テクスチャ（すべてその場で描く）
   ============================================================ */
const ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
function cnv(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: false })]; }
function tex(c, srgb = true, rep = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO; return t;
}
function wrapDraw(g, S, x, y, r, fn) { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) if (x + dx > -r && x + dx < S + r && y + dy > -r && y + dy < S + r) { g.save(); g.translate(x + dx, y + dy); fn(g); g.restore(); } }
/* つなぎ目のないノイズ */
function tnoise(S, cells, seed) { const n = cells, a = new Float32Array(n * n), r = rng(seed); for (let i = 0; i < n * n; i++) a[i] = r(); return (x, y) => { const u = x / S * n, v = y / S * n, i = Math.floor(u), j = Math.floor(v); let fx = u - i, fy = v - j; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); const q = (a0, b0) => a[((b0 % n + n) % n) * n + ((a0 % n + n) % n)]; return lerp(lerp(q(i, j), q(i + 1, j), fx), lerp(q(i, j + 1), q(i + 1, j + 1), fx), fy); }; }
/* 高さ→法線 */
function normalTex(S, hf, k) {
  const h = new Float32Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = hf(x, y);
  const [c, g] = cnv(S), im = g.createImageData(S, S), at = (x, y) => h[((y + S) % S) * S + (x + S) % S];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let dx = (at(x - 1, y) - at(x + 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k; const l = 1 / Math.hypot(dx, dy, 1), i = (y * S + x) * 4; im.data[i] = (dx * l * .5 + .5) * 255; im.data[i + 1] = (dy * l * .5 + .5) * 255; im.data[i + 2] = (l * .5 + .5) * 255; im.data[i + 3] = 255; }
  g.putImageData(im, 0, 0); return [tex(c, false), h];
}
/* 芝の小さな模様（R＝明るさ、G＝黄みのちらし） */
const texPat = (() => {
  const S = 1024, [c, g] = cnv(S), r = rng(11); g.fillStyle = 'rgb(128,0,0)'; g.fillRect(0, 0, S, S);
  const done = []; let n = 0;
  for (let k = 0; k < 9000 && n < 330; k++) {
    const x = r() * S, y = r() * S, s = 13 + r() * 12; if (done.some(d => { let dx = Math.abs(d[0] - x), dy = Math.abs(d[1] - y); dx = Math.min(dx, S - dx); dy = Math.min(dy, S - dy); return Math.hypot(dx, dy) < (d[2] + s) * .98; })) continue;
    done.push([x, y, s]); n++; const a = r() * 6.283, hot = r() < .2, l = r() < .84;
    wrapDraw(g, S, x, y, 40, g => { g.rotate(a); g.fillStyle = g.strokeStyle = hot ? 'rgba(205,215,0,.95)' : l ? `rgba(${200 + r() * 40 | 0},0,0,.9)` : 'rgba(70,0,0,.75)'; for (const q of r() < .4 ? [-.5, .5] : [0]) { g.save(); g.rotate(q * 1.5); g.beginPath(); g.moveTo(0, -s * 1.15); g.bezierCurveTo(s * .62, -s * .35, s * .62, s * .55, 0, s * .6); g.bezierCurveTo(-s * .62, s * .55, -s * .62, -s * .35, 0, -s * 1.15); g.fill(); g.restore(); } });
  }
  return tex(c, false);
})();
/* 葉（uv：横＝幅、縦＝付け根→先） */
function leafTex(o) {
  const S = 256, [c, g] = cnv(S); let q = g.createLinearGradient(0, 0, 0, S); q.addColorStop(0, o.base); q.addColorStop(.45, o.mid); q.addColorStop(1, o.tip); g.fillStyle = q; g.fillRect(0, 0, S, S);
  q = g.createRadialGradient(S / 2, S * .3, 10, S / 2, S * .36, S * .55); q.addColorStop(0, o.core); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(0, 0, S, S);
  g.lineCap = 'round'; const vein = (x0, y0, cx, cy, x1, y1, w, col) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke(); };
  for (const [w, col] of [[9, o.v0], [3, o.v1]]) { vein(S / 2, 0, S / 2, S / 2, S / 2, S * .96, w, col); for (const s of [-1, 1]) { vein(S / 2, S * .04, S / 2 + s * S * .2, S * .1, S / 2 + s * S * .44, S * .34, w * .8, col); vein(S / 2, S * .34, S / 2 + s * S * .12, S * .45, S / 2 + s * S * .28, S * .62, w * .6, col); } }
  const t = tex(c, true, false); t.flipY = false; return t;
}
const texLeafA = leafTex({ base: '#7fb058', mid: '#9bcb68', tip: '#c3e07c', core: 'rgba(92,158,92,.6)', v0: 'rgba(190,224,132,.14)', v1: 'rgba(200,230,146,.12)' });
/* 幹：塗りのある木肌 */
const texBarkA = (() => {
  const S = 512, [c, g] = cnv(S), r = rng(31); g.fillStyle = '#c99862'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 120; i++) { const x = r() * S, y = r() * S, w = 8 + r() * 26, h = 50 + r() * 150, l = r(); wrapDraw(g, S, x, y, 210, g => { g.rotate((r() - .5) * .12); const q = g.createRadialGradient(0, 0, 0, 0, 0, 1); const a = .1 + r() * .16; q.addColorStop(0, l < .5 ? `rgba(228,184,124,${a})` : `rgba(156,106,66,${a})`); q.addColorStop(.7, l < .5 ? `rgba(228,184,124,${a * .7})` : `rgba(156,106,66,${a * .7})`); q.addColorStop(1, 'rgba(190,140,90,0)'); g.scale(w, h); g.fillStyle = q; g.fillRect(-1, -1, 2, 2); }); }
  return tex(c);
})();
/* 土の岸：つるんとした土 */
const texBankA = (() => {
  const S = 512, [c, g] = cnv(S), r = rng(41); g.fillStyle = '#eeb27e'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 70; i++) { const x = r() * S, y = r() * S, R = 30 + r() * 80, l = r() < .5; wrapDraw(g, S, x, y, R * 1.6, g => { g.scale(.7, 1.6); const q = g.createRadialGradient(0, 0, 0, 0, 0, R); q.addColorStop(0, l ? 'rgba(255,206,150,.3)' : 'rgba(214,142,96,.26)'); q.addColorStop(1, 'rgba(236,176,120,0)'); g.fillStyle = q; g.fillRect(-R, -R, 2 * R, 2 * R); }); }
  return tex(c);
})();
/* 水面のゆらぎ（xy＝傾き、z＝高さ） */
const texRip = (() => {
  const S = 256, h = new Float32Array(S * S), r = rng(3), wv = [];
  for (let i = 0; i < 60; i++) { const a = i * 2.39996 + r() * .3, f = 2 + r() * 8; wv.push([Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), r() * 6.28, 1 / (f * .6 + 1)]); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let s = 0; for (const q of wv) s += Math.sin((q[0] * x + q[1] * y) / S * 6.2832 + q[2]) * q[3]; h[y * S + x] = s; }
  const [c, g] = cnv(S), im = g.createImageData(S, S), at = (x, y) => h[((y + S) % S) * S + (x + S) % S];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = (y * S + x) * 4; im.data[k] = clamp(128 + (at(x + 1, y) - at(x - 1, y)) * 200, 0, 255); im.data[k + 1] = clamp(128 + (at(x, y + 1) - at(x, y - 1)) * 200, 0, 255); im.data[k + 2] = clamp(128 + at(x, y) * 34, 0, 255); im.data[k + 3] = 255; }
  g.putImageData(im, 0, 0); return tex(c, false);
})();
/* 水面に浮かぶ、ほそい白い筋ときらめき（R＝筋、G＝粒、B＝現れる順番） */
const texStroke = (() => {
  const S = 1024, [c, g] = cnv(S), r = rng(81); g.fillStyle = '#000'; g.fillRect(0, 0, S, S); const phase = (g, R, v) => { g.fillStyle = `rgb(0,0,${v})`; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill(); };
  for (let i = 0; i < 9; i++) { const x = r() * S, y = r() * S, a = (r() - .5) * .9, ph = 40 + r() * 215 | 0; wrapDraw(g, S, x, y, 120, g => { phase(g, 105, ph); g.rotate(a); g.fillStyle = `rgb(255,0,${ph})`; for (let k = 0; k < 2; k++) { const L = 50 - k * 16, y0 = k * 13, w = 6.5 - k * 1.5; g.beginPath(); g.moveTo(-L, y0 + 9); g.quadraticCurveTo(0, y0 - 16 - w, L, y0 - 2); g.quadraticCurveTo(0, y0 - 16 + w, -L, y0 + 9); g.fill(); } }); }
  for (let i = 0; i < 13; i++) { const x = r() * S, y = r() * S, ph = 40 + r() * 215 | 0, L = []; for (let k = 0; k < 2 + r() * 3; k++) L.push([(r() - .5) * 64, (r() - .5) * 26, 3 + r() * 7, r() * 3]); wrapDraw(g, S, x, y, 90, g => { phase(g, 70, ph); g.fillStyle = `rgb(0,255,${ph})`; for (const q of L) { g.beginPath(); g.ellipse(q[0], q[1], q[2] * 1.25, q[2] * .72, q[3] * .3, 0, 7); g.fill(); } }); }
  return tex(c, false);
})();
/* ============================================================
   5. 形を組み立てる道具
   ============================================================ */
class Build {
  constructor() { this.p = []; this.n = []; this.c = []; this.uv = []; }
  tri(a, b, c, na, nb, nc, ca, cb, cc, ua, ub, uc) {
    this.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); this.n.push(na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z);
    cb = cb || ca; cc = cc || ca; this.c.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    ua ? this.uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]) : this.uv.push(0, 0, 0, 0, 0, 0);
  }
  add(geo, m, col, uvf) {
    const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position, N = g.attributes.normal, T = g.attributes.uv, nm = new THREE.Matrix3().getNormalMatrix(m), v = V3(), n = V3();
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m); n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      this.p.push(v.x, v.y, v.z); this.n.push(n.x, n.y, n.z);
      const c = typeof col === 'function' ? col(v, n) : col; this.c.push(c.r, c.g, c.b);
      if (uvf) { const q = uvf(v, n); this.uv.push(q[0], q[1]); } else T ? this.uv.push(T.getX(i), T.getY(i)) : this.uv.push(0, 0);
    }
    return this;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return bound(g);
  }
}
function bound(g) { g.computeBoundingSphere(); g.boundingSphere.radius += 3; return g; }
/* 格子状の面を作る（fnは [x,y,z,u,v] を返す） */
function surf(nu, nv, fn, closeU) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const q = fn(i / nu, j / nv); pos.push(q[0], q[1], q[2]); uv.push(q[3] === undefined ? i / nu : q[3], q[4] === undefined ? j / nv : q[4]); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));   if (closeU) { // 筒が裏返しにならないよう、向きをそろえる
    let mx = 0, my = 0, mz = 0, vol = 0; const n = pos.length / 3; for (let i = 0; i < n; i++) { mx += pos[i * 3] / n; my += pos[i * 3 + 1] / n; mz += pos[i * 3 + 2] / n; } const q = (k, o) => pos[idx[k] * 3 + o] - [mx, my, mz][o]; for (let k = 0; k < idx.length; k += 3) { const ax = q(k, 0), ay = q(k, 1), az = q(k, 2), bx = q(k + 1, 0), by = q(k + 1, 1), bz = q(k + 1, 2), cx = q(k + 2, 0), cy = q(k + 2, 1), cz = q(k + 2, 2); vol += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx); } if (vol < 0) for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }
  }
  g.setIndex(idx); g.computeVertexNormals();
  if (closeU) { const N = g.attributes.normal; for (let j = 0; j <= nv; j++) { const a = j * (nu + 1), b = a + nu, v = V3(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize(); N.setXYZ(a, v.x, v.y, v.z); N.setXYZ(b, v.x, v.y, v.z); } }
  return g;
}
const world = new THREE.Group(), gA = new THREE.Group(); scene.add(world); world.add(gA);
const LOCAL = 1, LOD = 2, HI = 3, SHA = 4;   // LOCAL＝水面に映さない細かいもの、LOD＝影と映り込みだけに使う軽い形、HI＝画面だけに出す細かい形
function put(par, geo, mat, cast = true, recv = true, layer = 0) { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; m.frustumCulled = false; m.layers.set(layer); par.add(m); return m; }
function resample(p, d) {
  const s = [0]; for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const T = s[s.length - 1], n = Math.max(4, Math.round(T / d)), out = []; let k = 0;
  for (let i = 0; i <= n; i++) { const t = T * i / n; while (k < p.length - 2 && s[k + 1] < t) k++; const f = (t - s[k]) / Math.max(1e-6, s[k + 1] - s[k]); out.push([lerp(p[k][0], p[k + 1][0], f), lerp(p[k][1], p[k + 1][1], f), t]); }
  return out;
}
const smoothL = (p, n) => { for (let q = 0; q < n; q++) p = p.map((a, i) => i && i < p.length - 1 ? [(p[i - 1][0] + a[0] * 2 + p[i + 1][0]) / 4, (p[i - 1][1] + a[1] * 2 + p[i + 1][1]) / 4, a[2]] : a); return p; };
/* 線の各点で、外側を向く向きを足す（inside＝内側の濃さを返す関数） */
function outward(p, inside) { const q = p.map((a, i) => { const b = p[Math.max(0, i - 1)], c = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1; return [a[0], a[1], (c[1] - b[1]) / l, -(c[0] - b[0]) / l, a[2]]; }); let s = 0; for (let i = 0; i < q.length; i += 7) s += inside(q[i][0] + q[i][2] * .4, q[i][1] + q[i][3] * .4) - inside(q[i][0] - q[i][2] * .4, q[i][1] - q[i][3] * .4); if (s > 0) q.forEach(a => { a[2] *= -1; a[3] *= -1; }); q.flip = s > 0; return q; }
/* 線に沿って断面を引きのばす */
function sweep(L, prof, uvS = 1) { // prof(i,L)→[[外へ,y],...]
  const pos = [], uv = [], idx = []; let n = 0; L.forEach((a, i) => { const pr = prof(i, a); n = pr.length; let v = 0; pr.forEach((q, k) => { if (k) v += Math.hypot(q[0] - pr[k - 1][0], q[1] - pr[k - 1][1]); pos.push(a[0] + a[2] * q[0], q[1], a[1] + a[3] * q[0]); uv.push(a[4] * uvS, -v * uvS); }); if (i) for (let k = 0; k < n - 1; k++) { const p = (i - 1) * n + k, c = i * n + k; L.flip ? idx.push(p, p + 1, c, c, p + 1, c + 1) : idx.push(p, c, p + 1, p + 1, c, c + 1); } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return bound(g);
}
/* ============================================================
   6. 島のテンプレート（20種類）
   座標は島の中のマス目。x：0〜80（西→東）、z：0〜64（北→南）
   in ＝ 海岸線のへこみ（n北 e東 s南 w西。並びは西→東／北→南）
   b  ＝ 砂浜の奥行き（e東 s南 w西。0は岩場）
   air＝空港のx、plz＝案内所広場の中心、r＝川（f があると、そのzで滝になる）
   pond＝池、h1・h2＝高台1段目・2段目（中心x,z と 半径x,z）
   ============================================================ */
const ISLES = [
  { n: 'ふたごの丘', in: { n: [4, 3, 5, 3, 4, 5], e: [5, 3, 4, 3, 5], s: [5, 4, 3, 3, 4, 6], w: [5, 4, 3, 4, 5] }, b: { e: [0, 3, 5, 5, 4], s: [4, 5, 5, 5, 5, 4], w: [0, 4, 5, 5, 5] }, air: 42, plz: [42, 43], r: [{ p: [[43, 8], [44, 20], [40, 28], [28, 32], [17, 38], [15, 50], [16, 66]] }, { p: [[44, 22], [56, 28], [68, 32], [82, 33]] }], pond: [[27, 48, 3, 2.4]], h1: [[21, 12, 16, 10], [65, 12, 13, 10]], h2: [[18, 9, 8, 5]] },
  { n: 'まんなか広場', in: { n: [5, 4, 3, 3, 4, 5], e: [6, 4, 3, 4, 6], s: [6, 5, 3, 3, 5, 6], w: [6, 4, 3, 4, 6] }, b: { e: [0, 0, 4, 5, 5], s: [5, 5, 4, 4, 5, 5], w: [0, 0, 4, 5, 5] }, air: 40, plz: [40, 40], r: [{ p: [[40, 6], [40, 21], [26, 25], [18, 34], [19, 48], [17, 66]], f: 15 }, { p: [[40, 21], [54, 25], [62, 34], [61, 48], [63, 66]] }], pond: [], h1: [[40, 7, 22, 9], [9, 20, 5, 8]], h2: [[56, 7, 7, 4]] },
  { n: '横ぎる川', in: { n: [3, 4, 5, 4, 3, 4], e: [4, 5, 3, 3, 5], s: [6, 4, 4, 3, 4, 5], w: [4, 3, 3, 5, 6] }, b: { e: [0, 4, 4, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 3, 4, 5, 5] }, air: 30, plz: [34, 44], r: [{ p: [[-2, 29], [12, 29], [26, 25], [42, 29], [58, 26], [70, 24], [82, 25]] }, { p: [[46, 5], [45, 16], [43, 29]], f: 16 }], pond: [[61, 42, 3.4, 2.6]], h1: [[46, 9, 24, 8]], h2: [[60, 7, 8, 4]] },
  { n: '西の段々', in: { n: [4, 5, 4, 3, 4, 6], e: [6, 3, 3, 4, 5], s: [5, 3, 4, 4, 3, 5], w: [4, 3, 4, 3, 5] }, b: { e: [3, 5, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 0, 0, 4, 5] }, air: 50, plz: [51, 42], r: [{ p: [[34, 10], [36, 22], [32, 34], [30, 48], [32, 66]] }, { p: [[36, 20], [50, 22], [64, 19], [82, 20]] }], pond: [[64, 32, 2.8, 3]], h1: [[14, 20, 14, 17], [58, 7, 14, 6]], h2: [[11, 14, 8, 8]] },
  { n: '三日月の入り江', in: { n: [4, 3, 3, 4, 5, 6], e: [6, 5, 4, 4, 6], s: [4, 5, 9, 10, 6, 4], w: [4, 3, 3, 4, 4] }, b: { e: [0, 4, 5, 5, 5], s: [5, 5, 6, 6, 5, 5], w: [0, 3, 5, 5, 5] }, air: 42, plz: [43, 38], r: [{ p: [[22, 7], [23, 22], [18, 32], [20, 44], [18, 66]], f: 17 }, { p: [[22, 25], [38, 23], [54, 25], [68, 30], [82, 30]] }], pond: [], h1: [[22, 8, 15, 10], [58, 10, 14, 8]], h2: [[60, 8, 8, 4]] },
  { n: '大きな池の島', in: { n: [5, 4, 4, 5, 3, 4], e: [5, 4, 5, 3, 5], s: [5, 4, 3, 4, 5, 5], w: [6, 4, 3, 3, 5] }, b: { e: [0, 3, 4, 5, 5], s: [5, 4, 5, 5, 5, 5], w: [0, 4, 5, 5, 5] }, air: 34, plz: [31, 44], r: [{ p: [[58, 8], [56, 20], [59, 32], [58, 46], [62, 66]] }, { p: [[56, 20], [40, 23], [24, 21], [10, 25], [-2, 25]] }], pond: [[43, 34, 5, 3.6]], h1: [[28, 10, 17, 8], [70, 12, 6, 9]], h2: [[24, 8, 9, 4]] },
  { n: '東の大崖', in: { n: [5, 4, 3, 4, 3, 4], e: [4, 4, 3, 5, 6], s: [5, 4, 4, 3, 4, 6], w: [5, 3, 4, 3, 5] }, b: { e: [0, 0, 0, 4, 5], s: [5, 5, 5, 5, 4, 5], w: [3, 5, 5, 5, 5] }, air: 28, plz: [27, 42], r: [{ p: [[46, 9], [44, 21], [48, 33], [47, 47], [49, 66]] }, { p: [[45, 20], [30, 24], [14, 22], [-2, 21]] }], pond: [[14, 36, 2.6, 2.6]], h1: [[65, 20, 14, 17], [22, 8, 14, 7]], h2: [[68, 14, 8, 8]] },
  { n: 'うずまき川', in: { n: [4, 4, 5, 4, 4, 4], e: [5, 4, 3, 3, 5], s: [5, 5, 4, 3, 4, 5], w: [5, 4, 4, 4, 5] }, b: { e: [0, 4, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 4, 5, 5, 4] }, air: 53, plz: [53, 44], r: [{ p: [[-2, 40], [12, 40], [26, 44], [36, 38], [35, 27], [24, 22], [28, 12]], }, { p: [[35, 28], [48, 28], [62, 26], [70, 31], [82, 32]] }], pond: [[18, 31, 2.4, 2]], h1: [[52, 11, 20, 8], [10, 14, 7, 9]], h2: [[56, 8, 10, 4]] },
  { n: '北の高原', in: { n: [3, 3, 4, 3, 3, 3], e: [4, 3, 4, 4, 5], s: [6, 5, 4, 4, 5, 6], w: [4, 3, 4, 4, 5] }, b: { e: [0, 0, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 0, 5, 5, 5] }, air: 36, plz: [40, 44], r: [{ p: [[22, 5], [22, 18], [20, 30], [10, 34], [-2, 35]], f: 22 }, { p: [[58, 5], [58, 18], [61, 32], [66, 44], [65, 66]], f: 22 }], pond: [], h1: [[40, 11, 37, 11]], h2: [[40, 8, 11, 6]] },
  { n: 'かぎの手川', in: { n: [6, 5, 4, 3, 4, 5], e: [5, 3, 4, 5, 6], s: [4, 3, 4, 5, 4, 5], w: [6, 5, 3, 3, 4] }, b: { e: [0, 3, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 3, 5, 5, 5] }, air: 26, plz: [27, 43], r: [{ p: [[52, 6], [52, 18], [38, 21], [34, 29], [46, 33], [52, 42], [50, 66]], f: 13 }, { p: [[36, 25], [22, 27], [10, 24], [-2, 24]] }], pond: [[67, 40, 3, 3.4]], h1: [[52, 7, 14, 7], [20, 9, 12, 8], [68, 20, 7, 9]], h2: [[19, 7, 6, 4]] },
  { n: '花かごの島', in: { n: [6, 4, 3, 3, 4, 6], e: [8, 5, 3, 5, 8], s: [8, 5, 3, 3, 5, 8], w: [8, 5, 3, 5, 8] }, b: { e: [0, 4, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 4, 5, 5, 5] }, air: 46, plz: [47, 43], r: [{ p: [[30, 9], [32, 20], [28, 31], [31, 44], [28, 66]] }, { p: [[31, 20], [46, 24], [60, 22], [70, 27], [82, 27]] }], pond: [[17, 40, 3, 2.2], [63, 36, 2.4, 2.4]], h1: [[52, 11, 17, 8], [18, 16, 9, 10]], h2: [[50, 8, 9, 4]] },
  { n: 'はなれ高台', in: { n: [4, 5, 4, 4, 3, 4], e: [4, 4, 5, 3, 4], s: [4, 4, 5, 4, 4, 4], w: [5, 3, 5, 3, 4] }, b: { e: [3, 4, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 4, 4, 5, 5] }, air: 40, plz: [38, 45], r: [{ p: [[14, 8], [16, 20], [30, 26], [46, 24], [60, 30], [64, 44], [62, 66]] }, { p: [[16, 20], [12, 32], [-2, 34]] }], pond: [], h1: [[40, 10, 19, 8], [72, 16, 5, 8], [21, 36, 6, 5]], h2: [[36, 8, 10, 4]] },
  { n: '滝つぼ谷', in: { n: [4, 3, 4, 5, 4, 4], e: [5, 5, 3, 3, 5], s: [5, 5, 4, 3, 3, 5], w: [4, 4, 3, 4, 6] }, b: { e: [0, 0, 4, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 0, 4, 5, 5] }, air: 48, plz: [46, 45], r: [{ p: [[38, 5], [38, 24], [26, 30], [20, 40], [22, 66]], f: 19 }, { p: [[38, 25], [54, 30], [68, 27], [82, 28]] }], pond: [[38, 24, 3.6, 3]], h1: [[34, 11, 20, 10], [66, 13, 10, 8]], h2: [[22, 9, 9, 5]] },
  { n: '南のみずうみ', in: { n: [5, 5, 3, 4, 4, 5], e: [5, 3, 3, 4, 6], s: [6, 4, 3, 5, 6, 6], w: [5, 4, 5, 4, 6] }, b: { e: [0, 4, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 5, 5, 5, 5] }, air: 30, plz: [30, 41], r: [{ p: [[60, 7], [62, 20], [56, 32], [54, 46], [57, 66]] }, { p: [[61, 18], [46, 22], [30, 20], [14, 24], [-2, 23]] }], pond: [[15, 42, 4.6, 3.6]], h1: [[36, 10, 20, 7], [71, 26, 5, 8]], h2: [[42, 8, 9, 4]] },
  { n: 'ななめの段々', in: { n: [3, 4, 4, 5, 5, 6], e: [6, 5, 4, 3, 4], s: [5, 4, 4, 4, 3, 4], w: [3, 3, 4, 5, 6] }, b: { e: [3, 5, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 0, 3, 5, 5] }, air: 56, plz: [54, 43], r: [{ p: [[34, 5], [35, 19], [40, 30], [36, 42], [38, 66]], f: 18 }, { p: [[37, 23], [52, 20], [66, 24], [82, 23]] }], pond: [[17, 44, 3, 2.6]], h1: [[18, 12, 15, 10], [38, 8, 12, 8], [12, 28, 8, 7]], h2: [[14, 10, 9, 5]] },
  { n: 'ほそなが岬', in: { n: [10, 7, 4, 3, 3, 4], e: [4, 3, 4, 6, 8], s: [4, 3, 4, 5, 7, 10], w: [9, 6, 4, 3, 4] }, b: { e: [0, 0, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [3, 5, 5, 5, 5] }, air: 33, plz: [33, 44], r: [{ p: [[-2, 28], [14, 30], [28, 28], [40, 23], [54, 27], [60, 40], [56, 66]] }, { p: [[42, 5], [41, 14], [40, 23]] }], pond: [[69, 38, 2.4, 2.8]], h1: [[60, 11, 15, 10], [25, 14, 11, 7]], h2: [[62, 9, 8, 5]] },
  { n: 'たまご山', in: { n: [7, 4, 3, 3, 4, 7], e: [7, 4, 4, 4, 7], s: [7, 4, 4, 4, 4, 7], w: [7, 4, 4, 4, 7] }, b: { e: [0, 4, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 4, 5, 5, 5] }, air: 40, plz: [40, 46], r: [{ p: [[26, 6], [20, 18], [20, 30], [14, 38], [-2, 40]] }, { p: [[54, 6], [60, 18], [60, 30], [66, 38], [82, 40]] }], pond: [[32, 36, 2.2, 1.8]], h1: [[40, 15, 15, 12]], h2: [[40, 11, 8, 6]] },
  { n: 'しましま海岸', in: { n: [4, 6, 3, 6, 3, 5], e: [5, 3, 6, 3, 6], s: [6, 3, 6, 3, 6, 4], w: [5, 6, 3, 6, 4] }, b: { e: [3, 5, 4, 5, 5], s: [5, 4, 5, 4, 5, 5], w: [0, 4, 5, 4, 5] }, air: 48, plz: [50, 43], r: [{ p: [[24, 6], [26, 18], [34, 27], [30, 40], [32, 66]], f: 14 }, { p: [[32, 24], [48, 26], [62, 21], [82, 22]] }], pond: [[14, 38, 2.8, 2.4], [66, 34, 2.6, 2]], h1: [[26, 8, 18, 7], [62, 9, 11, 7]], h2: [[14, 7, 5, 4]] },
  { n: '二段の滝口', in: { n: [4, 4, 3, 3, 4, 4], e: [3, 4, 5, 4, 5], s: [5, 5, 3, 4, 5, 5], w: [4, 5, 3, 4, 5] }, b: { e: [0, 3, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 0, 5, 5, 5] }, air: 24, plz: [27, 45], r: [{ p: [[56, 5], [56, 20], [48, 30], [46, 46], [44, 66]], f: 20 }, { p: [[24, 5], [24, 18], [34, 27], [48, 30]], f: 17 }], pond: [[66, 44, 3.6, 2.6]], h1: [[40, 10, 34, 9]], h2: [[40, 8, 9, 5], [68, 8, 6, 4]] },
  { n: 'こぶたの鼻', in: { n: [6, 3, 5, 5, 3, 6], e: [5, 4, 3, 5, 4], s: [4, 4, 5, 5, 4, 4], w: [5, 4, 3, 5, 4] }, b: { e: [0, 5, 5, 5, 5], s: [5, 5, 5, 5, 5, 5], w: [0, 5, 5, 5, 5] }, air: 38, plz: [38, 41], r: [{ p: [[-2, 24], [12, 25], [22, 20], [40, 20], [58, 21], [64, 32], [60, 46], [62, 66]] }], pond: [[24, 34, 3, 2.6], [50, 33, 3, 2.6]], h1: [[22, 9, 11, 7], [57, 9, 12, 7]], h2: [[21, 7, 6, 3.6], [58, 7, 6, 3.6]] }
];

/* ============================================================
   7. マスのデータを作る（見た目・当たり判定・地図がこれを使う）
   kind：0海 1砂浜 2草地 ／ lev：高さの段 ／ wat：川や池 ／ fix：編集できない場所
   ============================================================ */
const curve = (a, t) => { const u = clamp(t, 0, 1) * (a.length - 1), i = Math.min(a.length - 2, Math.floor(u)), f = u - i; return lerp(a[i], a[i + 1], f * f * (3 - 2 * f)); };
function segDist(p, x, z, zmax = 1e9, zmin = -1e9) { let d = 99; for (let k = 0; k < p.length - 1; k++) { let [ax, az] = p[k], [bx, bz] = p[k + 1]; const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / .5)); for (let i = 0; i <= n; i++) { const t = i / n, qx = lerp(ax, bx, t), qz = lerp(az, bz, t); if (qz > zmax || qz < zmin) continue; d = Math.min(d, Math.hypot(qx - x, qz - z)); } } return d; }
/* 川の折れ線をなめらかにする */
const smoothPath = p => { for (let q = 0; q < 2; q++) { const o = [p[0]]; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; if (i) o.push([lerp(a[0], b[0], .25), lerp(a[1], b[1], .25)]); if (i < p.length - 2) o.push([lerp(a[0], b[0], .75), lerp(a[1], b[1], .75)]); } o.push(p[p.length - 1]); p = o; } return p; };
const isleCache = new Map();
function makeIsle(id) {
  if (isleCache.has(id)) return isleCache.get(id);
  const t = ISLES[id], N = W * D, kind = new Uint8Array(N), lev = new Uint8Array(N), wat = new Uint8Array(N), fix = new Uint8Array(N), sd = id * 37 + 5, at = (i, j) => (j + OZ) * W + i + OX, inI = (i, j) => i >= 0 && j >= 0 && i < IW && j < IH;
  const wob = (a, s) => (noise2(a * .33 + s, sd) - .5) * 1.7;
  const each = fn => { for (let j = 0; j < IH; j++) for (let i = 0; i < IW; i++) fn(i, j, at(i, j), i + .5, j + .5); };
  // 海岸線
  each((i, j, k, x, z) => {
    const u = x / IW, v = z / IH, cv = (a, q) => 2.6 + (curve(a, q) - 3) * 1.45, e = { n: z - cv(t.in.n, u) - wob(x, 1), s: IH - z - cv(t.in.s, u) - wob(x, 2) * .7, w: x - cv(t.in.w, v) - wob(z, 3), e: IW - x - cv(t.in.e, v) - wob(z, 4) };
    const R = 9 + (hash2(sd, (x > 40) + (z > 32) * 2) * 4), ax = Math.min(e.w, e.e), az = Math.min(e.n, e.s); let d = Math.min(ax, az); if (ax < R && az < R) d = Math.min(d, R - Math.hypot(R - Math.max(ax, -9), R - Math.max(az, -9))); if (d <= 0) return;
    let b = 0; const wS = Math.exp(-Math.max(0, e.s) * .3), wE = Math.exp(-Math.max(0, e.e) * .3), wW = Math.exp(-Math.max(0, e.w) * .3), wN = Math.exp(-Math.max(0, e.n) * .3), sum = wS + wE + wW + wN;
    b = (wS * Math.max(curve(t.b.s, u), 5 * sstep(8, 5, Math.abs(x - t.air))) + wE * curve(t.b.e, v) + wW * curve(t.b.w, v)) / sum + (noise2(x * .4 + 9, z * .4 + sd) - .5) * 1.2; if (b < 2.2) b = 0;
    kind[k] = d < b ? 1 : 2;
  });
  // 高台
  const shape = (list, m, s) => each((i, j, k, x, z) => { if (kind[k] !== 2) return; const wx = x + (noise2(x * .22 + s, z * .22) - .5) * 5, wz = z + (noise2(x * .22, z * .22 + s) - .5) * 4; for (const [cx, cz, rx, rz] of list) if (Math.abs((wx - cx) / rx) ** 3 + Math.abs((wz - cz) / rz) ** 3 < 1) { m[k] = 1; return; } });
  const m1 = new Uint8Array(N), m2 = new Uint8Array(N); shape(t.h1, m1, 11); shape(t.h2, m2, 23);
  const rv = t.r.map(q => ({ p: smoothPath(q.p), f: q.f }));
  each((i, j, k, x, z) => {
    if (kind[k] === 2) for (const q of rv) if (q.f && z < q.f && segDist(q.p, x, z, q.f - .3) < 4.2) m1[k] = 1;
    for (const q of rv) { const lo = segDist(q.p, x, z, 1e9, q.f || -1e9); if (lo < 3.7 && !(q.f && z < q.f)) { m1[k] = 0; m2[k] = 0; } if (q.f && segDist(q.p, x, z, q.f) < 3.6) m2[k] = 0; if (q.f && z >= q.f && z < q.f + 6 && segDist(q.p, x, z, q.f + 5) < 5) m1[k] = 0; }
    for (const [cx, cz, rx, rz] of t.pond) if (Math.hypot((x - cx) / (rx + 2), (z - cz) / (rz + 2)) < 1) { m1[k] = 0; m2[k] = 0; }
    if (Math.abs(x - t.plz[0]) < 9 && Math.abs(z - t.plz[1]) < 8) m1[k] = m2[k] = 0;
  });
  const tidy = m => { // 細すぎる所をならす
    const get = (a, i, j) => inI(i, j) ? a[at(i, j)] : 0;
    const er = a => { const o = new Uint8Array(N); each((i, j, k) => { if (!a[k]) return; let ok = 1; for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-1, -1], [1, -1], [-1, 1]]) if (!get(a, i + u, j + v) && inI(i + u, j + v) && kind[at(i + u, j + v)] === 2) ok = 0; o[k] = ok; }); return o; }, di = a => { const o = new Uint8Array(N); each((i, j, k) => { for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) if (get(a, i + u, j + v)) { o[k] = 1; return; } }); return o; };
    const o = di(er(m)); each((i, j, k) => { m[k] = m[k] && o[k] ? 1 : 0; });
    const seen = new Uint8Array(N); each((i, j, k) => { if (!m[k] || seen[k]) return; const q = [[i, j]], L = [k]; seen[k] = 1; while (q.length) { const [a, b] = q.pop(); for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inI(a + u, b + v)) { const n = at(a + u, b + v); if (m[n] && !seen[n]) { seen[n] = 1; L.push(n); q.push([a + u, b + v]); } } } if (L.length < 20) L.forEach(n => { m[n] = 0; }); });
  };
  tidy(m1); each((i, j, k) => { let ok = m1[k]; for (let v = -2; v < 3 && ok; v++) for (let u = -2; u < 3; u++) { if (!inI(i + u, j + v)) continue; const n = at(i + u, j + v); if (kind[n] === 2 && !m1[n]) { ok = 0; break; } } m2[k] = m2[k] && ok ? 1 : 0; }); tidy(m2);
  each((i, j, k) => { lev[k] = m1[k] + m2[k]; });
  // 川と池
  each((i, j, k, x, z) => {
    if (!kind[k]) return; for (const q of rv) if (segDist(q.p, x, z) < 1.75) wat[k] = 1;
    for (const [cx, cz, rx, rz] of t.pond) if (Math.hypot((x - cx) / rx, (z - cz) / rz) < 1 + (noise2(x * .5, z * .5 + sd) - .5) * .25) wat[k] = 1;
    if (lev[k] > 1) wat[k] = 0;
  });
  // 広場・空港・固定の場所
  const px = t.plz[0], pz = t.plz[1], plaza = { x0: px - 6.5 + OX, x1: px + 6.5 + OX, z0: pz - 5 + OZ, z1: pz + 5 + OZ, x: px + OX, z: pz + OZ };
  let ac = pz; while (ac < IH && kind[at(Math.floor(t.air), ac)]) ac++;
  const air = { x: t.air + OX, z: ac + OZ };
  each((i, j, k, x, z) => { if (kind[k] !== 2 || Math.abs(x - px) < 7 && Math.abs(z - pz) < 5.5 || wat[k] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([u, v]) => !inI(i + u, j + v) || kind[at(i + u, j + v)] < 2)) fix[k] = 1; });
  // 形を作るための、段ごとの面（gr0〜2＝その段の草地）
  const S1 = new Uint8Array(N), S2 = new Uint8Array(N), sea = new Uint8Array(N), sand = new Uint8Array(N), g0 = new Uint8Array(N), g1 = new Uint8Array(N), g2 = new Uint8Array(N);
  for (let k = 0; k < N; k++) { S1[k] = lev[k] >= 1 ? 1 : 0; S2[k] = lev[k] >= 2 ? 1 : 0; sea[k] = kind[k] ? 0 : 1; sand[k] = kind[k] === 1 && !wat[k] ? 1 : 0; g1[k] = S1[k] && !wat[k] ? 1 : 0; g2[k] = S2[k]; g0[k] = kind[k] === 2 && !(wat[k] && !S1[k]) ? 1 : 0; }
  const falls = []; for (let j = 1; j < D; j++) for (let i = 0; i < W; i++) { const k = j * W + i, u = k - W; if (wat[k] && !lev[k] && wat[u] && lev[u] === 1) { const f = falls[falls.length - 1]; if (f && f.z === j && f.x1 === i) f.x1 = i + 1; else falls.push({ x0: i, x1: i + 1, z: j }); g0[u] = 0; g0[u - W] = 0; } }
  const T = { id, name: t.n, kind, lev, wat, fix, S1, S2, sea, sand, g0, g1, g2, plaza, air, falls }; isleCache.set(id, T); return T;
}
/* マスの角を自然な丸みにする場。0.5がさかい目 */
function fld(m, x, z) {
  let i = Math.floor(x), j = Math.floor(z); if (i < 2 || j < 2 || i > W - 4 || j > D - 4) return m[clamp(j, 0, D - 1) * W + clamp(i, 0, W - 1)];
  { const k = j * W + i, a = m[k]; if (m[k - 1] === a && m[k + 1] === a && m[k - W] === a && m[k + W] === a && m[k - W - 1] === a && m[k - W + 1] === a && m[k + W - 1] === a && m[k + W + 1] === a) { const fx = x - i, fz = z - j; if (fx > .16 && fx < .84 && fz > .16 && fz < .84) return a; } }
  const wx = x + (noise2(x * .8 + 7, z * .8) - .5) * .3, wz = z + (noise2(x * .8, z * .8 + 31) - .5) * .3; i = Math.floor(wx); j = Math.floor(wz);
  const fx = wx - i - .5, fz = wz - j - .5, a0 = .5 * (.5 - fx) ** 2, a1 = .75 - fx * fx, a2 = .5 * (.5 + fx) ** 2, b0 = .5 * (.5 - fz) ** 2, b1 = .75 - fz * fz, b2 = .5 * (.5 + fz) ** 2, k = j * W + i;
  return (m[k - W - 1] * a0 + m[k - W] * a1 + m[k - W + 1] * a2) * b0 + (m[k - 1] * a0 + m[k] * a1 + m[k + 1] * a2) * b1 + (m[k + W - 1] * a0 + m[k + W] * a1 + m[k + W + 1] * a2) * b2;
}
/* 20種類から4つを、かたよりなし・かさなりなしで選ぶ */
function drawFour() { const a = ISLES.map((_, i) => i), b = new Uint32Array(4); try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < 4; i++) b[i] = Math.random() * 4294967296; } for (let i = 0; i < 4; i++) { const j = i + Math.floor(b[i] / 4294967296 * (20 - i)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, 4); }
/* 島の地図（上から見た絵） */
function drawMap(cv, id, px) {
  const T = makeIsle(id), x0 = OX - 5, z0 = OZ - 5, w = 90, h = 77, c = cv; c.width = w * px; c.height = h * px; const g = c.getContext('2d'), im = g.createImageData(c.width, c.height), col = { sea: [104, 190, 196], sh: [150, 220, 214], sand: [243, 226, 172], g0: [128, 186, 92], g1: [96, 160, 78], g2: [70, 134, 68], wat: [96, 190, 222], line: [66, 110, 58] };
  const cls = (x, z) => fld(T.sea, x, z) > .5 ? 0 : fld(T.S2, x, z) > .5 ? 4 : fld(T.wat, x, z) > .5 ? 5 : fld(T.S1, x, z) > .5 ? 3 : fld(T.sand, x, z) > .5 ? 1 : 2, cw = c.width, ch = c.height, a = new Uint8Array(cw * ch); for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) a[j * cw + i] = cls(x0 + (i + .5) / px, z0 + (j + .5) / px);
  const lv = q => q === 4 ? 2 : q === 3 ? 1 : 0; for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) { const k = j * cw + i, q = a[k]; let p = [col.sea, col.sand, col.g0, col.g1, col.g2, col.wat][q]; const up = j ? a[k - cw] : q; const up2 = j > 1 ? a[k - cw * 2] : q; if (!q) { const r = Math.round(px * 1.6); if ((i > r && a[k - r]) || (i < cw - r && a[k + r]) || (j > r && a[k - r * cw]) || (j < ch - r && a[k + r * cw])) p = col.sh; } else if (q !== 5 && (lv(up) > lv(q) || lv(up2) > lv(q))) p = [150, 122, 84]; im.data[k * 4] = p[0]; im.data[k * 4 + 1] = p[1]; im.data[k * 4 + 2] = p[2]; im.data[k * 4 + 3] = 255; }
  g.putImageData(im, 0, 0); const X = x => (x - x0) * px, Z = z => (z - z0) * px, P = T.plaza, A = T.air;
  g.fillStyle = '#e8c795'; g.strokeStyle = '#b98d56'; g.lineWidth = px * .4; rr(g, X(P.x0), Z(P.z0), 13 * px, 10 * px, 2.4 * px); g.fill(); g.stroke();
  const pin = (x, z, bg, fn) => { g.save(); g.translate(X(x), Z(z)); g.scale(px, px); g.fillStyle = bg; g.beginPath(); g.arc(0, 0, 3.6, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = .6; g.stroke(); g.fillStyle = '#fff'; fn(g); g.restore(); };
  pin(P.x, P.z, '#e8843c', g => { g.beginPath(); g.moveTo(0, -2.1); g.lineTo(2.2, 1.6); g.lineTo(-2.2, 1.6); g.fill(); g.fillStyle = '#e8843c'; g.beginPath(); g.moveTo(0, -.2); g.lineTo(.7, 1.6); g.lineTo(-.7, 1.6); g.fill(); });
  pin(A.x, A.z + 2, '#3f86c4', g => { g.beginPath(); g.ellipse(0, 0, .5, 2.4, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(0, -.3, 2.5, .55, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(0, 1.7, 1.1, .35, 0, 0, 7); g.fill(); });
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
/* ============================================================
   8. 木・草花・岩の形
   ============================================================ */
/* 葉1枚の形：[縦位置, 半分の幅] */
const LEAF_A = [[0, .22], [.18, .50], [.36, .62], [.50, .74], [.55, .56], [.63, .44], [.72, .39], [.82, .30], [.92, .15], [1, 0]], LEAF_A2 = [[0, .3], [.50, .74], [.62, .44], [.80, .32], [1, 0]], LEAF_B = touchDev ? [[0, .05], [.3, .40], [.65, .32], [1, 0]] : [[0, .06], [.14, .30], [.34, .42], [.58, .37], [.80, .21], [1, 0]];
function leaf(b, shape, o, down, out, size, bn, col, bow, k) {
  const sd = V3().crossVectors(down, out).normalize(), rows = shape.map(([t, w]) => { const z = bow * (Math.sin(t * 2.7) - t * .25), mid = o.clone().addScaledVector(down, t * size).addScaledVector(out, z * size), e = s => mid.clone().addScaledVector(sd, s * w * size).addScaledVector(out, -w * w * .55 * size); const tl = Math.cos(t * 2.7) * bow * 2.4, ln = (s) => out.clone().addScaledVector(down, -tl).addScaledVector(sd, s * w * 1.1).normalize().lerp(bn, k).normalize(); return { t, w, m: mid, l: e(-1), r: e(1), nm: ln(0), nl: ln(-1), nr: ln(1) }; });
  const uv = (q, s) => [.5 + s * q.w * .8, q.t];
  for (let i = 0; i < rows.length - 1; i++) { const p = rows[i], q = rows[i + 1], last = q.w < .001; b.tri(p.l, p.m, q.m, p.nl, p.nm, q.nm, col, col, col, uv(p, -1), uv(p, 0), uv(q, 0)); b.tri(p.m, p.r, q.m, p.nm, p.nr, q.nm, col, col, col, uv(p, 0), uv(p, 1), uv(q, 0)); if (!last) { b.tri(p.l, q.m, q.l, p.nl, q.nm, q.nl, col, col, col, uv(p, -1), uv(q, 0), uv(q, -1)); b.tri(p.r, q.r, q.m, p.nr, q.nr, q.nm, col, col, col, uv(p, 1), uv(q, 1), uv(q, 0)); } }
}
const BLOBS = [
  [[.02, 2.74, .02, .74, .72], [-.62, 1.95, .24, .74, .68], [.64, 1.92, .22, .74, .68], [.0, 1.95, -.56, .78, .66], [.0, 1.86, .12, .72, .60]],
  [[-.04, 2.70, 0, .76, .72], [-.52, 1.90, .44, .72, .66], [.70, 1.98, .06, .72, .66], [-.30, 1.96, -.56, .76, .66], [.05, 1.88, .05, .72, .60]]
];
function canopy(kind, seed, o) {
  const b = new Build(), r = rng(seed), BL = BLOBS[kind], cen = V3(0, 2.15, 0);
  const inside = (p, i, k) => BL.some((q, j) => j !== i && ((p.x - q[0]) / q[3]) ** 2 + ((p.y - q[1]) / q[4]) ** 2 + ((p.z - q[2]) / q[3]) ** 2 < k);
  BL.forEach((q, i) => {
    const [cx, cy, cz, R, Ry] = q; b.add(new THREE.SphereGeometry(1, 20, 14), M4(cx, cy, cz, 0, 0, 0, R * o.core, Ry * o.core, R * o.core), (v, n) => mix(o.in0, o.in1, n.y * .5 + .5), () => [.5, .02]);
    const rows = Math.round(2.35 * Ry / (o.size * o.gv)); let odd = 0;
    for (let k = 0; k < rows; k++) { // 上から下へ、うろこのように重ねる
      const th0 = .12 + (k + .5) / rows * 2.25, n = Math.max(3, Math.round(6.283 * Math.sin(Math.min(th0, 2.6)) * R / (o.size * o.gu))); odd += .5;
      for (let a = 0; a < n; a++) {
        const th = th0 + (r() - .5) * o.jit * .16, ph = (a + odd % 1 + (r() - .5) * o.jit * .5) / n * 6.283 + i, sT = Math.sin(th), cT = Math.cos(th), nn = V3(sT * Math.sin(ph) / R, cT / Ry, sT * Math.cos(ph) / R).normalize(), p = V3(cx + sT * Math.sin(ph) * R, cy + cT * Ry, cz + sT * Math.cos(ph) * R); if (inside(p, i, .86)) continue;
        const dn = V3(cT * Math.sin(ph) * R, -sT * Ry, cT * Math.cos(ph) * R).normalize(), s = o.size * (.84 + r() * .34), tw = (r() - .5) * o.twist, sd = V3().crossVectors(dn, nn); const d2 = dn.clone().multiplyScalar(Math.cos(tw)).addScaledVector(sd, Math.sin(tw)).addScaledVector(nn, .24 + r() * o.tilt).normalize(), out = nn.clone().addScaledVector(d2, -nn.dot(d2)).normalize();
        const crease = inside(p.clone().addScaledVector(nn, .10), i, 1.08) ? 1 : 0, low = sstep(.35, -.75, cT) , hgt = sstep(1.2, 3.3, p.y), sN = p.clone().sub(cen).normalize();
        let c = mix(o.c1, o.c2, sstep(0, 1, cT * .55 + .35 + (r() - .5) * .35)); c = mix(c, o.c0, low * .85); c.multiplyScalar((1 - crease * .24) * (.90 + hgt * .14)); if (o.vary) c.lerp(o.vary, r() * r() * .5);
        const bn = nn.clone().lerp(sN, .35).normalize(); if (o.sub) p.addScaledVector(nn, (r() - .5) * o.sub); leaf(b, o.shape, p.addScaledVector(dn, -s * .4).addScaledVector(nn, -.02), d2, out, s, bn, c, o.bow, o.nk);
      }
    }
  });
  return b.geo();
}
function trunk(seed, real) {
  const r = rng(seed), b = new Build(), w = C(0xffffff);
  b.add(surf(real ? 88 : 60, real ? 40 : 22, (u, v) => {
    const a = -u * 6.283, h = lerp(-.1, 1.75, Math.pow(v, 1.3));
    let R = .30 + .19 * Math.exp(-Math.max(0, h) * 5.5) + .06 * sstep(.8, 1.7, h) + (noise2(Math.cos(a) * 1.6 + 5, Math.sin(a) * 1.6 + h * .9) - .5) * .05; if (real) R += (fbm(Math.cos(a) * 3 + 9, Math.sin(a) * 3 + h * 2.4, 3) - .5) * .06;
    return [Math.cos(a) * R + Math.sin(h * 1.3 + seed) * .025, h, Math.sin(a) * R, u * 2, h * .9];
  }, true), M4(), w);
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * 6.283 + .35 + (r() - .5) * .4, L = .66 + r() * .10, wd = .135 + r() * .03, cs = Math.cos(a), sn = Math.sin(a), bend = (r() - .5) * .16;
    b.add(surf(real ? 26 : 22, real ? 22 : 16, (u, v) => { const q = u * 6.283, t = v * v * (3 - 2 * v) * .3 + v * .7, d = lerp(.16, L, t), cap = Math.sqrt(Math.max(0, 1 - Math.pow(sstep(.62, 1, v), 2.2))), hh = lerp(.30, .02, Math.pow(t, .72)), rr = wd * lerp(1.15, .92, t) * cap * (real ? 1 + (fbm(u * 6, v * 4 + i * 9, 3) - .5) * .35 * Math.sin(u * 3.1416) : 1), s = Math.cos(q) * rr + bend * t * t, y = hh + Math.sin(q) * rr * .95; return [cs * d - sn * s, y - .02, sn * d + cs * s, u * .55 + i * .31, t * .6]; }, true), M4(), w);
  }
  return b.geo();
}
const oA = { size: .37, gu: .80, gv: .56, jit: 1.3, twist: .85, tilt: .42, core: .91, bow: .15, nk: .50, in0: C(0x7c8a50), in1: C(0xa3c078), c0: C(0xb4ad74), c1: C(0xe8eccb), c2: C(0xffffff) };
const treeG = [0, 1].map(k => ({ A: canopy(k, 3 + k, { ...oA, shape: LEAF_A }), A2: canopy(k, 3 + k, { ...oA, shape: LEAF_A2 }), tA: trunk(5 + k * 3) }));
const matLeafA = lam({ map: texLeafA, vertexColors: true, side: THREE.DoubleSide }, { softNormal: 1, out: 'outgoingLight*=vec3(1.16,1.14,1.02);', wind: .012, windFrom: 1.2, rim: .10 });
const matBarkA = lam({ map: texBarkA }, { color: 'diffuseColor.rgb*=vec3(1.20,1.08,.90)*mix(vec3(1.06),vec3(1.08,.94,.86),smoothstep(.32,.0,vLp.y)*.8)*mix(1.0,.72,smoothstep(1.05,1.5,vLp.y))*mix(.74,1.0,smoothstep(-.02,.07,vLp.y));', rim: .10 });
const matFruitA = lam({ vertexColors: true }, { rim: .3, wind: .012, windFrom: 1.2 });
/* 特産の果物5種。木には正面から見て∴の3個 */
const FRUITS = [
  { n: 'オレンジ', pr: [[0, -.142], [.06, -.138], [.115, -.10], [.14, -.03], [.132, .045], [.095, .10], [.04, .122], [0, .112]], c0: 0xf08a1c, c1: 0xffb63a, st: [.14, .012, .018, .09] },
  { n: 'りんご', pr: [[0, -.118], [.05, -.134], [.105, -.108], [.142, -.02], [.138, .055], [.095, .108], [.04, .108], [0, .086]], c0: 0xc42a22, c1: 0xf2604a, st: [.13, .010, .015, .10] },
  { n: 'もも', pr: [[0, -.150], [.05, -.130], [.112, -.085], [.146, -.01], [.136, .062], [.090, .108], [.036, .116], [0, .098]], c0: 0xffc2a2, c1: 0xff8496, st: [.13, .010, .015, .07], fold: 1 },
  { n: 'なし', pr: [[0, -.128], [.075, -.126], [.132, -.075], [.136, -.005], [.096, .068], [.062, .118], [.034, .150], [0, .154]], c0: 0xb3c43c, c1: 0xe6e070, st: [.18, .010, .014, .09] },
  { n: 'さくらんぼ', twin: 1, c0: 0xb01832, c1: 0xf25a68 }
];
function fruitAt(b, kind, x, y, z) { // 1個分の形を足す
  const f = FRUITS[kind], c0 = C(f.c0), c1 = C(f.c1), col = (v, n) => mix(c0, c1, n.y * .5 + .5);
  if (f.twin) { const top = V3(x, y + .17, z); for (const s of [-1, 1]) { b.add(new THREE.SphereGeometry(.082, 20, 15), M4(x + s * .082, y - .045 - (s > 0 ? .02 : 0), z), col); const p = V3(x + s * .078, y + .035 - (s > 0 ? .02 : 0), z), d = top.clone().sub(p), l = d.length(); b.add(new THREE.CylinderGeometry(.008, .010, l, 6), new THREE.Matrix4().compose(p.add(top).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize()), V3(1, 1, 1)), C(0x7d9a4a)); } leaf(b, LEAF_B, top, V3(1, .1, .2).normalize(), V3(0, 1, 0), .17, V3(0, 1, 0), C(0x5e9a3c), .1, .5); return; }
  const cv = new THREE.SplineCurve(f.pr.map(p => new THREE.Vector2(...p))).getPoints(28), lg = new THREE.LatheGeometry(cv, 28); if (f.fold) { const P = lg.attributes.position; for (let i = 0; i < P.count; i++) { const a = Math.atan2(P.getX(i), P.getZ(i)), k = 1 - .11 * Math.exp(-((a - .5) ** 2) * 14); P.setXYZ(i, P.getX(i) * k, P.getY(i), P.getZ(i) * k); } } lg.computeVertexNormals();
  const [sy, r0, r1, h] = f.st; b.add(lg, M4(x, y, z), col); b.add(new THREE.CylinderGeometry(r0, r1, h, 7), M4(x, y + sy, z, .1, 0, .2), C(0x6f4a2c)); for (const s of [0, 2.3]) leaf(b, LEAF_B, V3(x, y + sy - .01, z), V3(Math.cos(s), .15, Math.sin(s)).normalize(), V3(0, 1, 0), .15, V3(0, 1, 0), C(0x5e9a3c), .1, .5);
}
const HANG = [[0, 2.64, 1.02], [-.62, 1.92, 1.22], [.62, 1.92, 1.22]], fruitMemo = new Map();
function fruitGeo(kind, one) { const k = kind + (one ? 'a' : 'b'); if (!fruitMemo.has(k)) { const b = new Build(); if (one) fruitAt(b, kind, 0, 0, 0); else for (const q of HANG) fruitAt(b, kind, ...q); fruitMemo.set(k, b.geo()); } return fruitMemo.get(k); }
const up = V3(0, 1, 0);
function plant(kind, real, seed) {
  const b = new Build(), r = rng(seed), dir = (a, e) => V3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)), P = real ? { a: C(0x3f6a2c), b: C(0x6f9a42), c: C(0x8fb45a) } : { a: C(0x4f8c6c), b: C(0x7fb98a), c: C(0xaed6a4) };
  const lf = (o, d, l, w, c0, c1, bow = .1) => { const s = V3().crossVectors(d, up).normalize(), out = V3().crossVectors(s, d).normalize(); if (out.y < 0) out.negate(); const sh = [[0, .12], [.25, .75], [.55, 1], [.82, .62], [1, 0]]; let pv = null; for (const [t, k] of sh) { const m = o.clone().addScaledVector(d, l * t).addScaledVector(out, Math.sin(t * 3.0) * bow * l - t * t * bow * .8 * l), c = mix(c0, c1, t), q = { m, l: m.clone().addScaledVector(s, -w * k).addScaledVector(out, w * k * .35), r: m.clone().addScaledVector(s, w * k).addScaledVector(out, w * k * .35), c, e: mix(c, P.a, .25) }; if (pv) { const nl = out.clone().addScaledVector(s, .4).normalize(), nr = out.clone().addScaledVector(s, -.4).normalize(), n = V3(0, .5, 0).add(out).normalize(); nl.y += .5; nr.y += .5; nl.normalize(); nr.normalize(); b.tri(pv.l, pv.m, q.m, nl, n, n, pv.e, pv.c, q.c); b.tri(pv.l, q.m, q.l, nl, n, nl, pv.e, q.c, q.e); b.tri(pv.m, pv.r, q.m, n, nr, n, pv.c, pv.e, q.c); b.tri(pv.r, q.r, q.m, nr, nr, n, pv.e, q.e, q.c); } pv = q; } };
  const stem = (x, z, h, bx = 0, bz = 0) => { const n = 5; for (let i = 0; i < n; i++) { const p = V3(x + bx * (i / n) ** 2, h * i / n, z + bz * (i / n) ** 2), q = V3(x + bx * ((i + 1) / n) ** 2, h * (i + 1) / n, z + bz * ((i + 1) / n) ** 2), d = q.clone().sub(p); b.add(new THREE.CylinderGeometry(.0085, .0095, d.length() * 1.05, 6), new THREE.Matrix4().compose(p.clone().add(q).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(up, d.normalize()), V3(1, 1, 1)), P.b); } return V3(x + bx, h, z + bz); };
  const bloom = (c, n, l, w, c0, c1, eye, er, f) => { const q = new THREE.Quaternion().setFromUnitVectors(up, f.clone().normalize()); for (let i = 0; i < n; i++) { const a = i / n * 6.283 + r() * .1, d = dir(a, .22 + r() * .12).applyQuaternion(q); const s = V3().crossVectors(d, f).normalize(), nn = f.clone().normalize(), sh = [[0, .3], [.4, .85], [.75, 1], [1, real ? .3 : .45]]; let pv = null; for (const [t, k] of sh) { const m = c.clone().addScaledVector(d, l * t).addScaledVector(nn, -t * t * l * .22), g = { l: m.clone().addScaledVector(s, -w * k), r: m.clone().addScaledVector(s, w * k), c: mix(c0, c1, t) }; if (pv) { b.tri(pv.l, pv.r, g.r, nn, nn, nn, pv.c, pv.c, g.c); b.tri(pv.l, g.r, g.l, nn, nn, nn, pv.c, g.c, g.c); } pv = g; } } b.add(new THREE.SphereGeometry(1, 12, 8), M4(c.x + f.x * .006, c.y + .006, c.z + f.z * .006, 0, 0, 0, er, er * .62, er), eye); };
  if (kind === 0) { const n = 7; for (let i = 0; i < n; i++) lf(V3(0, .012, 0), dir(i / n * 6.283 + r() * .2, .13), .165 + r() * .03, .038, P.b, mix(P.b, P.a, .4)); for (let i = 0; i < 5; i++) lf(V3(0, .02, 0), dir(i / 5 * 6.283 + .4, .5), .11, .029, P.c, P.b); }
  if (kind === 1) for (const a of [0, 2.7, 4.6].slice(0, 2 + (seed & 1))) lf(V3(Math.cos(a) * .012, .01, Math.sin(a) * .012), dir(a, .42), .115 + r() * .03, .042, P.b, P.a);
  if (kind === 2) for (let i = 0; i < (real ? 9 : 5); i++) { const a = i * 2.4 + r(), d = dir(a, 1.12 + r() * .25); lf(V3(Math.cos(a) * .02, 0, Math.sin(a) * .02), d, (real ? .17 : .16) + r() * .09, real ? .0085 : .02, P.a, P.c, .06); }
  if (kind >= 3) {
    const K = [[real ? 13 : 7, .066, real ? .0115 : .021, C(0xf6f3e8), C(0xffffff), C(0xf4b72a), .026], [real ? 9 : 6, .05, real ? .021 : .026, C(0xf2b81c), C(0xffdc3c), C(0xe09a18), .021], [5, .058, .029, C(0x7f86e0), C(0xa3b2f6), C(0xfff2b0), .015]][kind - 3];
    for (let i = 0; i < 4; i++) lf(V3(0, .01, 0), dir(i * 1.6 + r(), .3 + r() * .3), .12 + r() * .03, .024, P.b, P.a);
    for (const [x, z, h] of [[0, 0, .23], [.085, .05, .17], [-.07, .075, .19]].slice(0, 2 + (seed & 1))) { const t = stem(x, z, h + r() * .03, (r() - .5) * .05, .02 + r() * .02); bloom(t, K[0], K[1], K[2], K[3], K[4], K[5], K[6], V3((r() - .5) * .3, 1, .42)); }
  }
  return b.geo();
}
function rock(seed, real) {
  const g = new THREE.SphereGeometry(1, real ? 80 : 48, real ? 56 : 34), P = g.attributes.position, r = rng(seed), pl = Array.from({ length: 11 }, () => [V3(r() - .5, (r() - .3) * .9, r() - .5).normalize(), .74 + r() * .2]), v = V3();
  for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).normalize(); let d = 1; const K = real ? 26 : 13; let s = Math.exp(-K); for (const [n, h] of pl) { const q = v.dot(n); if (q > .15) s += Math.exp(-K * h / q); } d = Math.min(1, -Math.log(s) / K); if (real) d += (fbm(v.x * 4 + 9 + v.y * 2, v.z * 4 + v.y * 3 + 9, 4) - .5) * .11; P.setXYZ(i, v.x * d * 1.1, Math.max(-.3, v.y * d * .8), v.z * d); }
  g.computeVertexNormals(); const N = g.attributes.normal, T = g.attributes.position, b = new Build(); const nu = real ? 81 : 49; for (let i = 0; i < P.count; i += nu) { N.setXYZ(i + nu - 1, N.getX(i), N.getY(i), N.getZ(i)); }
  const a = C(real ? 0x83817b : 0xb9b7ab), l = C(real ? 0xb5b2a8 : 0xe6e3d4), dk = C(real ? 0x4f4e4a : 0x8a897f), mo = C(0x66803a);
  b.add(g, M4(0, .26, 0), (p, n) => { let c = mix(dk, a, p.y * 1.7 + .3); c = mix(c, l, n.y * .85); if (real) { c.multiplyScalar(.82 + fbm(p.x * 9 + 3, p.z * 9 + p.y * 6, 3) * .4); c = mix(c, mo, sstep(.5, .85, n.y + (fbm(p.x * 5 + seed, p.z * 5, 3) - .55) * 1.6) * .8); } return c; }, p => [p.x * .8 + p.z * .5, p.y * .8 + p.z * .6]);
  return b.geo();
}
const matRockA = lam({ vertexColors: true }, { rim: .1 }), matPlantA = lam({ vertexColors: true, side: THREE.DoubleSide }, { softNormal: 1, wind: .22 });
/* ============================================================
   9. 島を組み立てる
   ============================================================ */
const texCliff = (() => { // 崖：角のまるい、大きさのばらばらな岩が積み重なった面
  const S = 1024, [c, g] = cnv(S), r = rng(29); g.fillStyle = '#8b7760'; g.fillRect(0, 0, S, S); const rows = 4, rh = S / rows;
  const stone = (cx, cy, w, hh, l) => wrapDraw(g, S, cx, cy, 420, g => { const a = w / 2 - 2, b = hh / 2 - 2, n = 14, pt = [], rr = rng(cx * 31 + cy * 7 | 0); for (let i = 0; i < n; i++) { const t = i / n * 6.283, k = 1 / Math.pow(Math.pow(Math.abs(Math.cos(t)), 4.2) + Math.pow(Math.abs(Math.sin(t)), 4.2), 1 / 4.2) * (.93 + rr() * .10); pt.push([Math.cos(t) * a * k, Math.sin(t) * b * k]); } const path = () => { g.beginPath(); for (let i = 0; i <= n; i++) { const p = pt[i % n], q = pt[(i + 1) % n], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; i ? g.quadraticCurveTo(p[0], p[1], m[0], m[1]) : g.moveTo(m[0], m[1]); } g.closePath(); }; const k = l * 18 - 6, q = g.createLinearGradient(-a * .3, -b, a * .25, b); q.addColorStop(0, `rgb(${226 + k},${207 + k},${178 + k})`); q.addColorStop(.35, `rgb(${206 + k},${184 + k},${153 + k})`); q.addColorStop(1, `rgb(${166 + k},${143 + k},${116 + k})`); g.fillStyle = q; path(); g.fill(); g.save(); g.clip(); for (let i = 0; i < 3; i++) { const x = (rr() - .5) * a * 1.4, y = (rr() - .5) * b * 1.3, R = 40 + rr() * 50, d = g.createRadialGradient(x, y, 0, x, y, R), u = rr() < .5; d.addColorStop(0, u ? 'rgba(255,240,214,.20)' : 'rgba(120,96,70,.15)'); d.addColorStop(1, 'rgba(180,150,120,0)'); g.fillStyle = d; g.fillRect(x - R, y - R, R * 2, R * 2); } g.restore(); });
  for (let j = 0; j < rows; j++) { let x = j * 97 + r() * 60; const end = x + S; while (x < end - 40) { let w = 170 + r() * 190; if (end - x - w < 130) w = end - x; const y = j * rh, cy = y + rh / 2; if (r() < .28 && w > 190) { const k = .42 + r() * .16; stone(x + w / 2, y + rh * k / 2, w, rh * k, r()); stone(x + w * .31, y + rh * (k + (1 - k) / 2), w * .62, rh * (1 - k) + 4, r()); stone(x + w * .81, y + rh * (k + (1 - k) / 2), w * .38, rh * (1 - k) + 4, r()); } else stone(x + w / 2, cy + (r() - .5) * 10, w, rh * (.98 + r() * .08), r()); x += w; } }
  return tex(c);
})();
const texSand = (() => { const S = 512, [c, g] = cnv(S), r = rng(19); g.fillStyle = '#808080'; g.fillRect(0, 0, S, S); for (let i = 0; i < 1500; i++) { const l = r() < .5; g.fillStyle = l ? 'rgba(255,255,255,.35)' : 'rgba(60,40,20,.2)'; g.beginPath(); g.arc(r() * S, r() * S, .8 + r() * 1.3, 0, 7); g.fill(); } for (let i = 0; i < 26; i++) { const x = r() * S, y = r() * S; wrapDraw(g, S, x, y, 90, g => { g.strokeStyle = 'rgba(70,45,20,.10)'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(-50, 0); g.quadraticCurveTo(-10, -16, 20, 0); g.quadraticCurveTo(40, 9, 60, -2); g.stroke(); }); } return tex(c, false); })();

let ISLE = null; const colliders = [], blocks = [], TREES = [], ROCKS = [], cullables = [], fadeables = [], allTrees = [], F = {}; let PIER = null;
const near = o => { cullables.push(o); return o; };
function putC(geo, mat, cast, recv, layer) { geo.computeBoundingBox(); const b = geo.boundingBox, m = put(gA, geo, mat, cast, recv, layer); near({ m, x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z }); return m; }
/* 同じ質感のものを、16マスごとに1つにまとめる */
const bucket = new Map(); function putB(geo, mat, cast, recv, layer) { geo.computeBoundingBox(); const b = geo.boundingBox, k = [mat.id, cast, recv, layer, Math.floor((b.min.x + b.max.x) / 32), Math.floor((b.min.z + b.max.z) / 32)].join(); if (!bucket.has(k)) bucket.set(k, { a: [mat, cast, recv, layer], L: [] }); bucket.get(k).L.push(geo); }
function flushB() { bucket.forEach(({ a, L }) => { let n = 0, m = 0; for (const g of L) { n += g.attributes.position.count; m += g.index ? g.index.count : g.attributes.position.count; } const p = new Float32Array(n * 3), q = new Float32Array(n * 3), u = new Float32Array(n * 2), ix = new Uint32Array(m); let v = 0, w = 0; for (const g of L) { const c = g.attributes.position.count; p.set(g.attributes.position.array, v * 3); q.set(g.attributes.normal.array, v * 3); u.set(g.attributes.uv.array, v * 2); if (g.index) for (let i = 0; i < g.index.count; i++) ix[w++] = g.index.array[i] + v; else for (let i = 0; i < c; i++) ix[w++] = i + v; v += c; } const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.BufferAttribute(p, 3)); o.setAttribute('normal', new THREE.BufferAttribute(q, 3)); o.setAttribute('uv', new THREE.BufferAttribute(u, 2)); o.setIndex(new THREE.BufferAttribute(ix, 1)); putC(o, ...a); }); bucket.clear(); }
/* その場所の種類：-1＝入れない、0〜2＝段 */
function zone(x, z) {
  if (ROOM) return ROOM.zone(x, z);
  for (const b of blocks) if (x > b[0] && x < b[2] && z > b[1] && z < b[3]) return -1;
  for (const p of PIER.decks) if (x > p[0] && x < p[2] && z > p[1] && z < p[3]) return 0;
  const T = ISLE; if (fld(T.S2, x, z) > .5) return 2; const w = fld(T.wat, x, z) > .5; if (fld(T.S1, x, z) > .5) return w ? -1 : 1; if (w || F.sea(x, z) < .15) return -1; return 0;
}
const sandY = (x, z) => { const s = F.sea(x, z); let y = s > 0 ? -.6 + Math.min(.50, s * .155) : -.6 + Math.max(-1.1, s * .2); const r = F.riv(x, z); if (r < 2) y = Math.min(y, -1.0 + Math.max(-.6, r * .45)); return y; };
function groundY(x, z) {
  if (ROOM) return ROOM.flat ? 0 : Math.hypot(x, z - .15) < 1.18 ? .028 : 0;
  for (const p of PIER.decks) if (x > p[0] - .02 && x < p[2] + .02 && z > p[1] - .02 && z < p[3] + .02) return PIER.y;
  const T = ISLE; if (fld(T.S2, x, z) > .5) return 2 * H; if (fld(T.S1, x, z) > .5) return H; return fld(T.g0, x, z) > .5 ? 0 : sandY(x, z);
}
/* 面のふちを追って、地面の板（16マスごと）と、ふちの線を作る */
function contour(mask, y, skip) {
  const step = .4, nx = Math.round(W / step), nz = Math.round(D / step), val = new Float32Array((nx + 1) * (nz + 1)), next = new Map(), pt = new Map(), CH = 40, chunks = new Map();
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) val[j * (nx + 1) + i] = fld(mask, i * step, j * step) - .5;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const A = j * (nx + 1) + i, B = A + 1, E = A + nx + 1, G = E + 1, v0 = val[A], v1 = val[B], v2 = val[G], v3 = val[E]; if (v0 <= 0 && v1 <= 0 && v2 <= 0 && v3 <= 0) continue; if (skip && fld(skip, (i + .5) * step, (j + .5) * step) > .97) { if (v0 > 0 && v1 > 0 && v2 > 0 && v3 > 0) continue; }
    const key = Math.floor(j / CH) * 100 + Math.floor(i / CH); let ch = chunks.get(key); if (!ch) chunks.set(key, ch = { p: [], idx: [], id: new Map() }); const vert = (k, x, z) => { let q = ch.id.get(k); if (q === undefined) { q = ch.p.length / 3; ch.id.set(k, q); ch.p.push(x, y, z); } return q; };
    const cs = [[i, j, A], [i + 1, j, B], [i + 1, j + 1, G], [i, j + 1, E]], vs = [v0, v1, v2, v3], poly = [];
    for (let k = 0; k < 4; k++) { const a = cs[k], b = cs[(k + 1) % 4], va = vs[k], vb = vs[(k + 1) % 4]; if (va > 0) poly.push([vert(a[2], a[0] * step, a[1] * step), 0]); if (va > 0 !== vb > 0) { const t = va / (va - vb), m = Math.min(a[2], b[2]), ek = 1e7 + m * 2 + (a[1] === b[1] ? 0 : 1), x = lerp(a[0], b[0], t) * step, z = lerp(a[1], b[1], t) * step; if (!pt.has(ek)) pt.set(ek, [x, z]); poly.push([vert(ek, x, z), va > 0 ? 1 : 2, ek]); } }
    for (let k = 1; k < poly.length - 1; k++) ch.idx.push(poly[0][0], poly[k + 1][0], poly[k][0]);
    for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length]; if (a[1] === 1 && b[1] === 2) next.set(a[2], b[2]); }
  }
  const loops = [], seen = new Set(); for (const s of next.keys()) { if (seen.has(s)) continue; const L = []; let k = s; while (k !== undefined && !seen.has(k)) { seen.add(k); L.push(pt.get(k)); k = next.get(k); } if (L.length > 8) { L.push(L[0]); loops.push(L); } }
  const geos = [...chunks.values()].map(ch => { const g = new THREE.BufferGeometry(), n = ch.p.length / 3, N = new Float32Array(n * 3), u = new Float32Array(n * 2); for (let i = 0; i < n; i++) N[i * 3 + 1] = 1; g.setAttribute('position', new THREE.Float32BufferAttribute(ch.p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(u, 2)); g.setIndex(ch.idx); return g; });
  return { geos, loops };
}
/* 閉じた線をなめらかに（始点と終点もつなげる） */
const smoothC = (p, n) => { const m = p.length - 1; for (let q = 0; q < n; q++) { const o = p.map((a, i) => { const b = p[(i - 1 + m) % m], c = p[(i + 1) % m]; return [(b[0] + a[0] * 2 + c[0]) / 4, (b[1] + a[1] * 2 + c[1]) / 4, a[2]]; }); o[m] = [o[0][0], o[0][1], p[m][2]]; p = o; } return p; };
/* 線を種類ごと・長さごとに切り分ける */
function runs(L, cls, max = 130) { const out = []; let s = 0; for (let i = 1; i < L.length; i++) if (cls[i] !== cls[s] || i - s >= max || i === L.length - 1) { const q = L.slice(Math.max(0, s), Math.min(L.length, i + 1)); q.flip = L.flip; q.c = cls[s]; q.i0 = s; if (q.length > 1) out.push(q); s = i; } return out; }

const GCOL = `vec4 sp=texture2D(uSplat,vWp.xz/vec2(${W}.0,${D}.0));vec4 sq=texture2D(uSplat2,vWp.xz/vec2(${W}.0,${D}.0));float bd=(sp.g-.5)*8.0;{vec2 fp=vWp.xz-uPlayer.xz;float fy=vWp.y-uPlayer.y;sp.r=1.0-(1.0-sp.r)*(1.0-.62*exp(-dot(fp,fp)*20.0-fy*fy*9.0));}`;
const matGrass = (() => { // 草地
  const col = GCOL + `
    vec2 p=vWp.xz;float vd=length(vViewPosition);
    vec3 gc=mix(vec3(.225,.400,.050),vec3(.365,.510,.085),smoothstep(.28,.72,sp.b));gc=mix(gc,gc*vec3(1.06,1.05,1.12),step(.8,vWp.y));
    gc=mix(gc,vec3(.44,.52,.13),smoothstep(12.0,34.0,vd)*.75);
    vec4 q=texture2D(uPat,p*.185);float am=sp.a*(1.0-smoothstep(16.0,27.0,vd));
    gc*=1.0+(q.r-.502)*.62*am;gc=mix(gc,vec3(.60,.43,.07),q.g*.62*am);
    float e=min(abs(bd),sq.r*2.0),rim=smoothstep(.34,.02,e);gc=mix(gc,gc*vec3(.70,.80,.62),rim*.75);
    float hy=vWp.y-floor(vWp.y/${H.toFixed(2)}+.5)*${H.toFixed(2)};float lip=smoothstep(-.015,-.11,hy);gc=mix(gc,gc*vec3(.60,.72,.46),lip);
    float dn=(q.r-.5)*.5+(texture2D(uPat,p*.41).r-.5)*.3;float dm=smoothstep(.42,.58,sq.a+dn*.18);
    vec3 dc=mix(vec3(.66,.47,.25),vec3(.76,.57,.33),smoothstep(.3,.7,sp.b))*(1.0+dn*.22);dc=mix(dc*.86,dc,smoothstep(.5,.75,sq.a));gc=mix(gc,dc,dm);
    gc*=1.0-sp.r*vec3(.50,.40,.46);diffuseColor.rgb=gc;`;
  const m = lam({}, { color: col, fhead: 'uniform sampler2D uPat;', uni: { uPat: { value: texPat } } }), l = lam({ side: THREE.DoubleSide }, { color: col + '/**/', fhead: 'uniform sampler2D uPat;', uni: { uPat: { value: texPat } } }); return [m, l];
})();
const matBank = lam({ map: texBankA }, { color: `
    float dn=clamp(-vLp.y/.6,0.0,1.3);{float b0=vWp.y>.8?vWp.y-${H.toFixed(2)}:vWp.y;dn=clamp(-b0/.6,0.0,1.3);diffuseColor.rgb*=mix(vec3(1.72,1.60,1.42),vec3(1.40,1.12,.92),dn*dn*.8);
    diffuseColor.rgb*=mix(vec3(.66,.56,.46),vec3(1.0),smoothstep(.12,.26,-b0));diffuseColor.rgb*=mix(1.0,.62,smoothstep(-.55,-.61,b0));}` });
const matCliff = lam({ map: texCliff }, { color: `
    diffuseColor.rgb*=vec3(1.06,.95,.80);float ch=vWp.y<.0?vWp.y+${H.toFixed(2)}:mod(vWp.y-.0005,${H.toFixed(2)});diffuseColor.rgb*=mix(vec3(.56,.52,.42),vec3(1.0),smoothstep(${H.toFixed(2)}-.10,${H.toFixed(2)}-.34,ch));if(vWp.y>.0)diffuseColor.rgb*=mix(vec3(.66,.70,.52),vec3(1.0),smoothstep(-.02,.30,ch));
    diffuseColor.rgb*=mix(vec3(1.0),vec3(.50,.52,.46),smoothstep(-.36,-.58,vWp.y));` });
const matSand = lam({}, { color: GCOL + `
    vec2 p=vWp.xz;vec4 q=texture2D(uSnd,p*.33);float ds=sq.b*12.0-4.0;vec3 sc=mix(vec3(.86,.70,.44),vec3(.95,.82,.56),smoothstep(.3,.7,sp.b));sc*=1.0+(q.r-.5)*.34;
    float wv=.55+.38*sin(uTime*.75+p.x*.13+p.y*.1)+(noiseS(p*.9)-.5)*.5;float wet=smoothstep(wv+.75,wv+.35,ds);sc=mix(sc,vec3(.56,.45,.30),wet*.72);sc=mix(sc,vec3(.35,.52,.45),smoothstep(-.0,-3.0,ds)*.7);
    sc*=mix(vec3(.80,.74,.62),vec3(1.0),smoothstep(.0,.28,sq.r*2.0));sc*=1.0-sp.r*vec3(.42,.42,.40);diffuseColor.rgb=sc;`, fhead: 'uniform sampler2D uSnd;float hs(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}float noiseS(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}\n', uni: { uSnd: { value: texSand } } });

/* 水面 */
const reflRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
const WU = { uRip: { value: texRip }, uStk: { value: texStroke }, uRef: { value: reflRT.texture }, uRes: { value: new THREE.Vector2(1, 1) }, uSkyA: { value: C(0x5fb2f0) }, uSkyB: { value: C(0xbfe6fa) }, fogColor: { value: C(0xffffff) }, uFog: { value: new THREE.Vector2(20, 60) }, uFar: { value: 0 } };
const wv = BEND + 'varying vec3 vWp,vV;void main(){vec4 w=modelMatrix*vec4(position,1.0);vWp=w.xyz;vec4 m=viewMatrix*vec4(bendW(w.xyz),1.0);vV=m.xyz;gl_Position=projectionMatrix*m;}';
const mkWater = hi => new THREE.ShaderMaterial({ uniforms: Object.assign({}, U, WU), vertexShader: wv, transparent: true, depthWrite: false, fragmentShader: `varying vec3 vWp,vV;uniform vec3 uPlayer;uniform sampler2D uRip,uStk,uRef,uSplat,uSplat2;uniform vec2 uRes,uFog;uniform vec3 uSkyA,uSkyB,uSun,uSunC,fogColor,uWL;uniform float uTime,uFar;
  vec4 refl(vec2 uv,float lod){${hi ? 'return vec4(0.0);' : 'vec4 q=texture2D(uRef,clamp(uv,vec2(.002),vec2(.998)),lod);return q.r>=0.0&&q.g>=0.0&&q.b>=0.0&&q.a>=0.0&&q.r<30.0&&q.g<30.0&&q.b<30.0?q:vec4(0.0);'}}
  void main(){` + GCOL + `float dp=-bd;vec2 p=vWp.xz;vec2 uv=gl_FragCoord.xy/uRes;float vd=length(vV);
  vec2 n1=texture2D(uRip,p*.085+vec2(uTime*.010,uTime*.017)).xy-.502,n2=texture2D(uRip,p*.21-vec2(uTime*.021,-uTime*.012)).xy-.502;
  vec2 n=n1+n2*.4;vec4 r=refl(uv+n*vec2(.075,.05),2.4)*.55+refl(uv+n*vec2(.09,.08)+vec2(0,.006),3.4)*.45;float sm=smoothstep(.15,.85,sq.g);float ds=4.0-sq.b*12.0;
  vec3 sky=mix(uSkyB,uSkyA,.55);vec3 deep=mix(vec3(.018,.056,.098),vec3(.026,.080,.125),smoothstep(.3,.7,sp.b+n1.x*.35));
  vec3 bankC=vec3(.20,.10,.05);float sh=smoothstep(.62,.02,dp+n1.y*.3);vec3 c=mix(deep,bankC*.8,sh*.62);
  vec3 rf=mix(sky*.30,r.rgb,min(1.0,r.a));float k=mix(.34,.62,smoothstep(14.0,30.0,vd));c=mix(c,vec3(.10,.24,.25),smoothstep(1.5,.55,dp)*smoothstep(.0,.6,dp)*.55);c=c*(1.0-k*.5)+rf*k;
  vec3 s=texture2D(uStk,p*.105+n1*.05+vec2(uTime*.004,0.0)).rgb;s.r*=1.0-smoothstep(26.0,46.0,vd);float ph=fract(uTime*.055+s.b*1.7);float on=smoothstep(0.0,.12,ph)*smoothstep(.62,.42,ph);
  c=mix(c,vec3(.93,.98,1.0),s.r*on*.72*smoothstep(3.0,.6,dp));
  float al=mix(.70,1.0,smoothstep(-.05,.7,dp));
  // 海
  vec3 sc=mix(vec3(.22,.62,.60),vec3(.035,.30,.42),smoothstep(.2,4.5,ds+n1.x*1.2));sc=mix(sc,vec3(.022,.20,.36),smoothstep(4.0,8.0,ds));sc+=(n1.x+n2.y*.6)*vec3(.05,.10,.10)*(1.0-smoothstep(24.0,50.0,vd));sc=mix(sc,sky*.75,mix(.10,.42,smoothstep(12.0,40.0,vd)));sc=mix(sc,sc*(1.0-k*.4)+r.rgb*k*.8,min(1.0,r.a)*.8*(1.0-smoothstep(18.0,32.0,vd)));
  sc=mix(sc,vec3(.80,.95,.96),s.r*on*.45);float fw=texture2D(uRip,p*.11+uTime*.006).b-.5;
  float t1=.55+.38*sin(uTime*.75+p.x*.13+p.y*.1);float f1=ds+t1*.55+fw*.55-.62;float fo=smoothstep(.20,.05,abs(f1))*.85+smoothstep(.0,-.3,f1)*.35;
  float w2=fract(uTime*.09+fw*.35);float f2=ds+fw*.55-(3.4-w2*2.5);fo+=smoothstep(.16,.03,abs(f2))*sin(w2*3.14)*.34*smoothstep(-.12,.16,texture2D(uRip,p*.05+.3).b-.5);sc=mix(sc,vec3(.97,1.0,.99),clamp(fo,0.0,1.0));
  float sa=mix(.30,1.0,smoothstep(-.2,3.4,ds));sa=max(sa,clamp(fo,0.0,1.0)*.95);c=mix(c,sc,sm);al=mix(al,sa,sm);
  vec3 s2=texture2D(uStk,p*.13+vec2(.37-uTime*.003,.21)+n2*.03).rgb;float p2=fract(uTime*.16+s2.b*3.1);c+=vec3(1.0)*s2.g*smoothstep(0.0,.08,p2)*smoothstep(.55,.3,p2)*.95*smoothstep(.25,.8,max(dp,sm*ds*.4))*(1.0-smoothstep(30.0,58.0,vd));
  c*=mix(mix(.80,1.0,smoothstep(-.05,.22,dp)),1.0,sm);{float wl=dp+n2.x*.10-.17;c=mix(c,vec3(.78,.88,.86),(1.0-sm)*smoothstep(.035,.010,abs(wl))*.30*smoothstep(.42,.62,texture2D(uRip,p*.06+uTime*.004).b));}
  c*=uWL;c=mix(c,mix(fogColor,sky,sm*.8),smoothstep(uFog.x,uFog.y,vd)*.8);gl_FragColor=vec4(clamp(c,vec3(0.0),vec3(24.0)),clamp(al,0.0,1.0));}` });
const matWater = mkWater(false), matWaterHi = mkWater(true);
const matFall = new THREE.ShaderMaterial({ uniforms: Object.assign({}, U, WU), side: THREE.DoubleSide, vertexShader: BEND + 'varying vec2 q;varying vec3 vV;void main(){vec4 w=modelMatrix*vec4(position,1.0);q=uv;if(uMir>.5&&w.y>uWy+.01)w.y=-99.0;vec4 m=viewMatrix*vec4(bendW(w.xyz),1.0);vV=m.xyz;gl_Position=projectionMatrix*m;}', fragmentShader: `varying vec2 q;varying vec3 vV;uniform sampler2D uRip;uniform float uTime;uniform vec3 uSkyB,uWL;
  void main(){float a=texture2D(uRip,vec2(q.x*.42,q.y*.05-uTime*.33)).b,b=texture2D(uRip,vec2(q.x*.9+.3,q.y*.09-uTime*.5)).b;float s=smoothstep(.46,.70,a*.6+b*.4);vec3 c=mix(vec3(.10,.34,.44),vec3(.42,.72,.80),smoothstep(.0,1.6,q.y)*.5+s*.35);c=mix(c,vec3(.93,.99,1.0),s*.75+smoothstep(1.75,2.15,q.y+a*.5)*.8+smoothstep(.22,.05,q.y)*.25);gl_FragColor=vec4(c*uWL,1.0);}` });
const matBed = lam({}, { color: 'diffuseColor.rgb=vec3(.10,.13,.14);' });
function quads(fn, y, x0, z0, x1, z1, step, mat, order) { // 16マスごとの平面
  for (let cz = z0; cz < z1; cz += 16 * step) for (let cx = x0; cx < x1; cx += 16 * step) { const pos = [], idx = [], id = new Map(), v = (i, j) => { const k = j * 40 + i; let q = id.get(k); if (q === undefined) { q = pos.length / 3; id.set(k, q); pos.push(cx + i * step, y, cz + j * step); } return q; }; for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) if (fn(cx + (i + .5) * step, cz + (j + .5) * step)) { const a = v(i, j), b = v(i + 1, j), c = v(i, j + 1), d = v(i + 1, j + 1); idx.push(a, c, b, b, c, d); } if (!idx.length) continue; const g = new THREE.BufferGeometry(), n = pos.length / 3, N = new Float32Array(n * 3); for (let i = 0; i < n; i++) N[i * 3 + 1] = 1; g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2)); g.setIndex(idx); const m = putC(g, mat, false, false, LOCAL); if (order) m.renderOrder = order; }
}
/* 海だけの状態（タイトル画面用） */
function blankSplat() { const a = new THREE.DataTexture(new Uint8Array([0, 0, 128, 255]), 1, 1), b = new THREE.DataTexture(new Uint8Array([255, 255, 0, 0]), 1, 1); a.needsUpdate = b.needsUpdate = true; U.uSplat.value = a; U.uSplat2.value = b; }

/* 島の土台（岸・崖・砂浜・水）を作る */
async function buildIsle(id, onStep = () => {}) {
  const T = ISLE = makeIsle(id), rest = async t => { onStep(t); await new Promise(r => setTimeout(r, 0)); };
  cullables.length = 0; gA.clear();
  // ---- 桟橋と建物の場所 ----
  const ax = T.air.x, az = T.air.z; PIER = { x: ax, y: .02, z0: az - 5.2, decks: [[ax - 1.3, az - 5.2, ax + 1.3, az + 4], [ax - 7.6, az + 3.6, ax + 3.2, az + 9.2]] }; blocks.length = 0; colliders.length = 0; TREES.length = 0; ROCKS.length = 0; fadeables.length = 0; allTrees.length = 0; PLANTS.length = 0; reachMap = null;
  blocks.push([ax - 7.2, az + 4.0, ax - 3.0, az + 7.2]); const P0 = T.plaza; blocks.push([P0.x - 3.4, P0.z - 4.2, P0.x + 3.4, P0.z - .2]);
  await rest('地面をならしています');
  // ---- 距離のデータ ----
  const s = 6, w = W * s, h = D * s, cls = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = (i + .5) / s, z = (j + .5) / s; const wt = fld(T.wat, x, z) > .5; cls[j * w + i] = fld(T.sea, x, z) > .5 ? 5 : wt ? 4 : fld(T.S2, x, z) > .5 ? 2 : fld(T.S1, x, z) > .5 ? 1 : fld(T.g0, x, z) > .5 ? 0 : 3; }
  await rest('海岸線をひいています');
  const dist = seed => { const q = new Float32Array(w * h); for (let k = 0; k < w * h; k++) q[k] = seed(k) ? 0 : 1e6; const a = 1 / s, b = 1.4142 / s; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; let v = q[k]; if (i) v = Math.min(v, q[k - 1] + a); if (j) { v = Math.min(v, q[k - w] + a); if (i) v = Math.min(v, q[k - w - 1] + b); if (i < w - 1) v = Math.min(v, q[k - w + 1] + b); } q[k] = v; } for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) { const k = j * w + i; let v = q[k]; if (i < w - 1) v = Math.min(v, q[k + 1] + a); if (j < h - 1) { v = Math.min(v, q[k + w] + a); if (i) v = Math.min(v, q[k + w - 1] + b); if (i < w - 1) v = Math.min(v, q[k + w + 1] + b); } q[k] = v; } return q; };
  const blur = (d, n) => { for (let p = 0; p < n; p++) { const o = d.slice(); for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; d[k] = (o[k] + o[k - 1] + o[k + 1] + o[k - w] + o[k + w] + o[k - w - 1] + o[k - w + 1] + o[k + w - 1] + o[k + w + 1]) / 9; } } return d; };
  const signed = f => { const a = dist(k => f(k)), b = dist(k => !f(k)), d = new Float32Array(w * h); for (let k = 0; k < w * h; k++) d[k] = f(k) ? -(b[k] - .5 / s) : a[k] - .5 / s; return d; };
  const dWat = blur(signed(k => cls[k] > 3), 2), dSea = blur(signed(k => cls[k] === 5), 5), dRiv = blur(signed(k => cls[k] === 4), 2);
  const dEdge = blur(dist(k => { const c = cls[k]; return c < 4 && ((k % w < w - 1 && cls[k + 1] < 4 && cls[k + 1] !== c) || (k + w < w * h && cls[k + w] < 4 && cls[k + w] !== c)); }), 1);
  const samp = d => (x, z) => { const u = clamp(x * s - .5, 0, w - 1.001), v = clamp(z * s - .5, 0, h - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * w + i; return lerp(lerp(d[k], d[k + 1], a), lerp(d[k + w], d[k + w + 1], a), b); };
  F.sea = samp(dSea); F.riv = samp(dRiv); F.edge = samp(dEdge); F.wat = samp(dWat);
  await rest('木と花を植えています');
  // ---- 置くもの ----
  const r = rng(id * 101 + 7), aoDots = [], LY = (x, z) => fld(T.S2, x, z) > .5 ? 2 : fld(T.S1, x, z) > .5 ? 1 : 0, grass = (x, z) => fld(T.g0, x, z) > .5 || fld(T.g1, x, z) > .5, clear = (x, z, m) => F.wat(x, z) > m && F.edge(x, z) > m, inPl = (x, z, m) => x > P0.x0 - m && x < P0.x1 + m && z > P0.z0 - m && z < P0.z1 + m, path = (x, z, m) => Math.abs(x - lerp(P0.x, ax, sstep(P0.z1, az - 5, z))) < m && z > P0.z && z < az;
  let fruit = 0; for (let k = 0; k < 9000 && TREES.length < 104; k++) { const x = OX + 3 + r() * (IW - 6), z = OZ + 3 + r() * (IH - 6); if (!grass(x, z) || !clear(x, z, 1.15) || inPl(x, z, 2.2) || path(x, z, 2.4) || TREES.some(t => Math.hypot(t[0] - x, (t[1] - z) * .9) < 4.0) || noise2(x * .13 + id, z * .13) < .30) continue; const y = LY(x, z), fr = y === 0 && fruit < 6 && Math.hypot(x - P0.x, z - P0.z) < 27; if (fr) fruit++; TREES.push([x, z, .95 + r() * .09, r() * 6.283, r() < .55 ? 0 : 1, y * H, fr ? 1 : 0]); }
  const palms = []; for (let k = 0; k < 4000 && palms.length < 15; k++) { const x = OX + r() * IW, z = OZ + r() * IH; if (fld(T.sand, x, z) < .9 || F.sea(x, z) < 2.4 || F.riv(x, z) < 2 || Math.abs(x - ax) < 4.5 || palms.some(t => Math.hypot(t[0] - x, t[1] - z) < 6.5)) continue; palms.push([x, z, .95 + r() * .15, r() * 6.283]); }
  const rocks = []; for (let k = 0; k < 2000 && rocks.length < 9; k++) { const x = OX + 3 + r() * (IW - 6), z = OZ + 3 + r() * (IH - 6); if (!grass(x, z) || !clear(x, z, 1.1) || inPl(x, z, 1.6) || path(x, z, 2) || TREES.some(t => Math.hypot(t[0] - x, t[1] - z) < 2) || rocks.some(t => Math.hypot(t[0] - x, t[1] - z) < 9)) continue; rocks.push([x, z, .5 + r() * .16, r() * 6, rocks.length % 2, LY(x, z) * H]); }
  TREES.forEach(t => { colliders.push([t[0], t[1], .46 * t[2]]); aoDots.push([t[0], t[1], 1.9 * t[2], .42], [t[0], t[1], .95 * t[2], .62]); }); palms.forEach(t => { colliders.push([t[0], t[1], .24]); aoDots.push([t[0], t[1], .7, .6]); }); rocks.forEach(t => { colliders.push([t[0], t[1], t[2] * .95]); aoDots.push([t[0], t[1], t[2] * 1.7, .7]); });
  ROCKS.push(...rocks);
  const tw = []; for (let k = 0; k < 900 && tw.length < 14; k++) { const x = OX + 3 + r() * (IW - 6), z = OZ + 3 + r() * (IH - 6); if (grass(x, z) && clear(x, z, .8) && !inPl(x, z, .5) && !colliders.some(c => Math.hypot(c[0] - x, c[1] - z) < c[2] + .5)) tw.push([x, LY(x, z) * H, z, r() * .8, 1]); }
  const PL = [], okP = (x, z, p) => grass(x, z) && clear(x, z, .32) && !inPl(x, z, .3) && !colliders.some(c => Math.hypot(c[0] - x, c[1] - z) < c[2] + .3) && !tw.some(c => Math.hypot(c[0] - x, c[2] - z) < .55) && !PL.some(q => Math.abs(q[0] - x) < p && Math.abs(q[1] - z) < p);
  for (let b = 0; b < 60; b++) { const cx = OX + r() * IW, cz = OZ + r() * IH, R = 1 + r() * 1.2, ks = [[0, 3, 3, 2, 5], [4, 5, 0, 2, 4], [0, 1, 2, 2], [5, 5, 2, 0], [3, 1, 0, 2]][b % 5]; if (!grass(cx, cz)) continue; for (let k = 0, i = 0; k < 40 && i < 7 + b % 5; k++) { const a = r() * 6.28, d = r() * R, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d * .8; if (!okP(x, z, .26)) continue; PL.push([x, z, ks[r() * ks.length | 0], r() * 6.28, .85 + r() * .35]); i++; } }
  for (let k = 0; k < 2600 && PL.length < 860; k++) { const x = OX + r() * IW, z = OZ + r() * IH; if (noise2(x * .3 + 5, z * .3) > .40 && okP(x, z, .8)) PL.push([x, z, [0, 1, 2, 2, 1][r() * 5 | 0], r() * 6.28, .8 + r() * .3]); }
  PL.forEach(p => aoDots.push([p[0], p[1], p[2] ? .2 : .32, .3]));
  // ---- 地面データ画像 ----
  { const A = new Float32Array(w * h), o1 = new Uint8Array(w * h * 4), o2 = new Uint8Array(w * h * 4);
    aoDots.forEach(([x, z, R, k]) => { for (let j = Math.max(0, (z - R) * s | 0); j < Math.min(h, (z + R) * s); j++) for (let i = Math.max(0, (x - R) * s | 0); i < Math.min(w, (x + R) * s); i++) { const q = Math.hypot((i + .5) / s - x, (j + .5) / s - z) / R; if (q < 1) { const n = j * w + i; A[n] = 1 - (1 - A[n]) * (1 - k * (1 - q) * (1 - q) * (1 + 2 * q)); } } });
    const B = blocks[1]; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, x = (i + .5) / s, z = (j + .5) / s; const qx = Math.max(Math.abs(x - P0.x) - 4.6, 0), qz = Math.max(Math.abs(z - P0.z) - 3.1, 0), pd = 1.9 - Math.hypot(qx, qz); let dirt = clamp(.5 + pd * .6, 0, 1); const bx = Math.max(B[0] - x, x - B[2], 0), bz = Math.max(B[1] - z, z - B[3], 0), bq = Math.hypot(bx, bz); if (bq < .8) A[k] = Math.max(A[k], .55 * (1 - bq / .8));
      if (pd > -3 || dSea[k] > 0) { o1[k * 4] = A[k] * 255; o1[k * 4 + 2] = fbm(x * .2, z * .2, 3) * 255; o1[k * 4 + 3] = sstep(.26, .54, noise2(x * .21 + 40, z * .21 + 3) * .75 + noise2(x * .7, z * .7) * .25) * 255 * (1 - dirt); } else { o1[k * 4 + 2] = noise2(x * .2, z * .2) * 255; }
      o1[k * 4 + 1] = clamp(.5 + dWat[k] / 8, 0, 1) * 255; o2[k * 4] = clamp(dEdge[k] / 2, 0, 1) * 255; o2[k * 4 + 1] = sstep(.6, -1.2, dSea[k]) * 255; o2[k * 4 + 2] = clamp((dSea[k] + 4) / 12, 0, 1) * 255; o2[k * 4 + 3] = dirt * 255; }
    const mk = o => { const t = new THREE.DataTexture(o, w, h); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }; U.uSplat.value = mk(o1); U.uSplat2.value = mk(o2); }
  await rest('崖と川を作っています');
  // ---- 草地と、そのふち ----
  const lipP = [[-.3, .003], [-.12, .006], [0, 0], [.055, -.018], [.095, -.058], [.108, -.115], [.092, -.17]];
  [[T.g0, 0, T.S1], [T.g1, H, T.S2], [T.g2, 2 * H, null]].forEach(([mask, y, skip], lv) => {
    const L0 = contour(mask, y, skip); L0.geos.forEach(g => putB(g, matGrass[0], false, true, 0)); const ins = (x, z) => fld(mask, x, z);
    for (const lp of L0.loops) {
      const L = outward(smoothC(resample(lp, .13), 4), ins); // 種類：0＝川の岸、1＝崖、2＝砂浜へ、3＝海の岩場、9＝上の段の下にかくれる所
      const kindAt = a => { const x = a[0] + a[2] * .62, z = a[1] + a[3] * .62; if (lv === 0 && fld(T.S1, a[0] - a[2] * .1, a[1] - a[3] * .1) > .72) return 9; if (fld(T.wat, x, z) > .5 && (!lv || fld(T.S1, x, z) > .5)) return 0; if (lv) return fld(T.sea, x, z) > .5 ? 3 : 1; return fld(T.sea, a[0] + a[2] * 1.2, a[1] + a[3] * 1.2) > .5 ? 3 : 2; };
      const cl = L.map(kindAt); for (let q = 0; q < 2; q++) for (let i = 2; i < cl.length - 2; i++) if (cl[i - 2] === cl[i + 2] && cl[i] !== cl[i - 2]) cl[i] = cl[i - 2];
      for (const R of runs(L, cl)) {
        if (R.c === 9) continue; const thin = R.c === 2 ? .6 : 1; const g = sweep(R, (i, a) => { const k = (1 + (noise2(a[4] * 1.7, 3) - .5) * .5) * thin; return lipP.map(q => [q[0] > 0 ? q[0] * k : q[0], q[1] * (q[1] < 0 ? thin : 1) + y]); }); putB(g, matGrass[1], R.c !== 2, true, 0);
        const b = new Build(), rn = rng(5 + R.i0); for (let i = 0; i < R.length - 1; i++) for (let q = 0; q < 2; q++) { const f = (q + rn()) / 2, a = R[i], c = R[i + 1], x = lerp(a[0], c[0], f), z = lerp(a[1], c[1], f), nx = a[2], nz = a[3], tx = -nz, tz = nx, wd = .03 + rn() * .022, l = (.045 + rn() * .075) * (R.c === 1 || R.c === 3 ? 1.5 : 1) * thin, sk = (rn() - .5) * .05, o = (.088 + rn() * .016) * thin, yy = y - .12 * thin, P = V3(x + nx * o - tx * wd, yy, z + nz * o - tz * wd), Q = V3(x + nx * o + tx * wd, yy, z + nz * o + tz * wd), K = V3(x + nx * (o + .012) + tx * sk, yy - .035 - l, z + nz * (o + .012) + tz * sk), n = V3(nx, .55, nz).normalize(); b.tri(P, Q, K, n, n, n, C(0xffffff)); } putB(b.geo(), matGrass[1], false, true, LOCAL);
      }
      // 壁
      const r2 = rng(9), base = resample(lp, 1.15); for (let i = 1; i < base.length - 1; i++) { base[i][0] += (r2() - .5) * .08; base[i][1] += (r2() - .5) * .08; } const wl = outward(smoothC(resample(base, .13), 4), ins), cw = wl.map(kindAt); for (let q = 0; q < 2; q++) for (let i = 2; i < cw.length - 2; i++) if (cw[i - 2] === cw[i + 2] && cw[i] !== cw[i - 2]) cw[i] = cw[i - 2];
      for (const R of runs(wl, cw)) {
        if (R.c === 9) continue;
        if (R.c === 0 || R.c === 2) { const dn = R.c === 2 ? -.42 : BED - .02; putB(sweep(R, (i, a) => { const o = (noise2(a[4] * .55, 8) - .5) * .07 - .03; return R.c === 2 ? [[-.2, y - .03], [o - .03, y - .07], [o + .01, y - .14], [o + .05, dn]] : [[-.22, y - .05], [o - .05, y - .10], [o + .012, y - .2], [o + .03, y - .36], [o + .055, y - .6], [o + .10, y - .8], [o + .2, y + dn]]; }, .32), matBank, R.c === 0, true, 0); }
        else { const bot = R.c === 3 ? -1.5 : y - H - .03, hh = y - bot, n = 13; putB(sweep(R, (i, a) => Array.from({ length: n + 1 }, (_, k) => { const t = k / n, yy = lerp(y - .04, bot, t), rh = 1 / (4 * .40), row = Math.floor((y - yy) / rh + .02), inr = ((y - yy) / rh) % 1, bump = Math.sin(clamp(inr, 0, 1) * Math.PI) * .07, u = a[4] * .85 + row * .5; return [-.05 + bump + (noise2(u, row * 3.1 + lv * 9) - .5) * .13 * sstep(0, .12, t) + t * .13 * hh / H, yy]; }), .40), matCliff, true, true, 0); }
      }
    }
  });
  flushB();
  await rest('水を流しています');
  // ---- 砂浜 ----
  for (let cz = 0; cz < D; cz += 16) for (let cx = 0; cx < W; cx += 16) { const st = .5, n = 32, pos = [], idx = [], idm = new Map(), vv = (i, j) => { const k = j * 40 + i; let q = idm.get(k); if (q === undefined) { q = pos.length / 3; idm.set(k, q); const x = cx + i * st, z = cz + j * st; pos.push(x, sandY(x, z), z); } return q; }; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = cx + (i + .5) * st, z = cz + (j + .5) * st, d = F.sea(x, z); if (d < -4.6 || d > 9) continue; let hit = false; for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = clamp(Math.floor(z + b), 0, D - 1) * W + clamp(Math.floor(x + a), 0, W - 1); if (T.kind[k] === 1) hit = true; } if (!hit && d < .6) for (const [a, b] of [[4.5, 0], [-4.5, 0], [0, 4.5], [0, -4.5], [3, 3], [-3, 3], [3, -3], [-3, -3]]) { const k = clamp(Math.floor(z + b), 0, D - 1) * W + clamp(Math.floor(x + a), 0, W - 1); if (T.kind[k] === 1) hit = true; } if (!hit && d > .1) continue; const a = vv(i, j), b = vv(i + 1, j), c = vv(i, j + 1), e = vv(i + 1, j + 1); idx.push(a, c, b, b, c, e); } if (!idx.length) continue; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.setIndex(idx); g.computeVertexNormals(); putC(g, matSand, false, true, LOCAL); }
  // ---- 水 ----
  const tile = (x, z) => { const i = clamp(Math.floor(x), 0, W - 1), j = clamp(Math.floor(z), 0, D - 1); return j * W + i; }, nb = fn => (x, z) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (fn(tile(x + a, z + b))) return true; return false; };
  quads(nb(k => T.sea[k] || (T.wat[k] && !T.lev[k])), WATER, 0, 0, W, D, 1, matWater, 3); quads(nb(k => T.wat[k] && !T.lev[k] || T.sea[k]), BED - .25, 0, 0, W, D, 1, matBed);
  for (const [a, b, c, d] of [[-64, -64, W + 64, 0], [-64, D, W + 64, D + 64], [-64, 0, 0, D], [W, 0, W + 64, D]]) quads(() => true, WATER, a, b, c, d, 4, matWater, 3);
  { const n = cullables.length; for (const [a, b, c, d] of [[-576, -576, W + 576, -64], [-576, D + 64, W + 576, D + 576], [-576, -64, -64, D + 64], [W + 64, -64, W + 576, D + 64]]) quads((x, z) => x > a && x < c && z > b && z < d, WATER, a, b, c, d, 16, matWater, 3); cullables.slice(n).forEach(c => { c.flyOnly = 1; }); }
  if (T.falls.length) {
    const hi = (x, z) => { const k0 = tile(x, z); if (!T.lev[k0]) return false; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const k = tile(x + a, z + b); if (T.wat[k] && T.lev[k] === 1) return true; } return false; }; quads(hi, H + WATER, 0, 0, W, D, 1, matWaterHi, 3); quads(hi, H + BED, 0, 0, W, D, 1, matBed);
    const rg = [0, 1].map(k => rock(k * 5 + 9, false));
    for (const f of T.falls) { const x0 = f.x0 - .35, x1 = f.x1 + .35, y0 = H + WATER, y1 = WATER - .15; const g = surf(18, 14, (u, v) => { const x = lerp(x0, x1, u), a = v < .2 ? v / .2 : 1, t = v < .2 ? 0 : (v - .2) / .8, bow = Math.sin(u * 3.14) * .10; return [x, lerp(y0 + .012, y1, t * t * .55 + t * .45) - (1 - a) * 0 , f.z - .45 + a * .72 + Math.sin(Math.min(1, t * 1.8) * 1.57) * .22 + bow, x, v < .2 ? v : .2 + t * 2]; }); putC(bound(g), matFall, false, false, LOCAL);
      const wall = new THREE.PlaneGeometry(f.x1 - f.x0 + 1.4, H + 1.2); wall.translate((f.x0 + f.x1) / 2, H + WATER - .1 - (H + 1.2) / 2, f.z + .02); putC(wall, matCliff, false, false, LOCAL);
      for (const q of [[f.x0 - .15, .42, H - .62, .1], [f.x1 + .15, .42, H - .62, .1], [f.x0 + .2, .36, WATER - .08, .55], [f.x1 - .35, .40, WATER - .08, .6], [f.x0 + 1.5, .24, WATER - .06, .75]]) { const m = put(gA, rg[(q[0] * 7 | 0) & 1], matRockA, true, true); m.position.set(q[0], q[2], f.z + q[3]); m.scale.setScalar(q[1]); m.rotation.y = q[0] * 3; near({ m, x0: q[0], x1: q[0], z0: f.z, z1: f.z }); } } }
  await rest('木を立てています');
  // ---- 木 ----
  TREES.forEach(t => { const [x, z, sc, ry, k, y, fr] = t, G = treeG[k], g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = fr ? 0 : ry; g.scale.setScalar(sc); gA.add(g); const l = put(g, G.A, matLeafA, false, false, HI), lo = put(g, G.A2, matLeafA, true, false, SHA), q = put(g, G.tA, matBarkA, true, true), F0 = { x, z, y, f: 1, parts: [l, q] }; const fm = fr ? put(g, fruitGeo(save ? save.fruit : 0), matFruitA, true, false) : null; if (fm) F0.parts.push(fm); const wtr = F.wat(x, z) < 6.5; if (wtr) lo.layers.set(LOD); fadeables.push(F0); allTrees.push({ g, x, z, l, lo, fruit: fm, base: wtr ? LOD : SHA }); });
  const palm = palmGeo(); palms.forEach(([x, z, sc, ry]) => { const g = new THREE.Group(), y = sandY(x, z) - .03; g.position.set(x, y, z); g.rotation.y = ry; g.scale.setScalar(sc); gA.add(g); put(g, palm[0], matBarkP, true, true); put(g, palm[1], matPalm, true, false); near({ palm: 1, zf: 25, m: g, x0: x - 1.5, x1: x + 1.5, z0: z - 1.5, z1: z + 1.5 }); });
  // ---- 草花・岩・枝：16マスごとにまとめる ----
  const scat = (geo, mat, list, cast, layer, reg) => { const by = new Map(); list.forEach(p => { const k = Math.floor(p[0] / 16) + Math.floor(p[2] / 16) * 100; if (!by.has(k)) by.set(k, []); by.get(k).push(p); }); by.forEach(L => { const m = new THREE.InstancedMesh(geo, mat, L.length); L.forEach((p, i) => { m.setMatrixAt(i, M4(p[0], p[1], p[2], 0, p[3], 0, p[4])); if (reg) PLANTS.push({ m, i, x: p[0], z: p[2] }); }); m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; m.layers.set(layer); gA.add(m); near({ m, x0: Math.min(...L.map(p => p[0])), x1: Math.max(...L.map(p => p[0])), z0: Math.min(...L.map(p => p[2])), z1: Math.max(...L.map(p => p[2])) }); }); };
  for (let k = 0; k < 6; k++) scat(plant(k, false, k * 2 + 2), matPlantA, PL.filter(p => p[2] === k).map(p => [p[0], LY(p[0], p[1]) * H, p[1], k > 2 ? (p[3] - 3.14) * .3 : p[3], p[4] * 1.18]), k > 2, LOCAL, true);
  scat(rootGrass(), matPlantA, TREES.map(t => [t[0], t[5], t[1], t[3], t[2]]), false, LOCAL); [0, 1].forEach(k => scat(rock(k * 5 + 9, false), matRockA, rocks.filter(t => t[4] === k).map(t => [t[0], t[5] - .03, t[1], t[3], t[2]]), true, 0));
  // 岩場の海に立つ岩
  { const L = []; for (let k = 0; k < 900 && L.length < 34; k++) { const x = OX - 1 + r() * (IW + 2), z = OZ - 1 + r() * (IH + 2), d = F.sea(x, z); if (d > -.5 || d < -1.6) continue; let sandy = false; for (const [a, b] of [[4, 0], [-4, 0], [0, 4], [0, -4], [2.5, 2.5], [-2.5, 2.5], [2.5, -2.5], [-2.5, -2.5]]) if (T.kind[tile(x + a, z + b)] === 1) sandy = true; if (sandy || L.some(q => Math.hypot(q[0] - x, q[2] - z) < 2.2)) continue; L.push([x, WATER - .16, z, r() * 6, .5 + r() * .6]); } scat(rock(9, false), matRockA, L, true, 0); }
  buildPort(); buildHall();
  // ひろえる枝：歩いて行ける所に、必ず16本以上あるようにたす
  { reachMap = null; const r3 = rng(id * 313 + 5); TWIGS = tw.map(t => t.slice()); let n = TWIGS.filter(t => canReach(t[0], t[2])).length; for (let k = 0; k < 6000 && n < 16; k++) { const x = OX + 3 + r3() * (IW - 6), z = OZ + 3 + r3() * (IH - 6); if (Math.hypot(x - P0.x, z - P0.z) > (k < 3000 ? 32 : 60) || zone(x, z) !== 0 || fld(T.g0, x, z) < .6 || !clear(x, z, .6) || inPl(x, z, .5) || colliders.some(c => Math.hypot(c[0] - x, c[1] - z) < c[2] + .5) || PL.some(q => Math.abs(q[0] - x) < .45 && Math.abs(q[1] - z) < .45) || TWIGS.some(t => Math.hypot(t[0] - x, t[2] - z) < 3) || !canReach(x, z)) continue; TWIGS.push([x, 0, z, r3() * .8, 1]); n++; } }
  await rest('できあがり！');
}
const matPalm = lam({ vertexColors: true, side: THREE.DoubleSide }, { softNormal: 1, wind: .02, windFrom: 1.5, rim: .12 }), matBarkP = lam({ vertexColors: true }, { rim: .1 });
function palmGeo() {
  const a = new Build(), b = new Build(), cx = y => .16 * y * y * .28, H0 = 3.1; a.add(surf(18, 44, (u, v) => { const q = -u * 6.283, y = v * H0 - .1, rg = (v * 11) % 1, R = lerp(.20, .115, v) + .07 * Math.exp(-v * 14) + rg * .022; return [cx(y) + Math.cos(q) * R, y, Math.sin(q) * R]; }, true), M4(), (v, n) => mix(C(0xa07a50), C(0xd3ab78), ((v.y / H0 * 11 + 11) % 1) * .8 + .1));
  const top = V3(cx(H0), H0 - .06, 0); for (let i = 0; i < 9; i++) { const an = i / 9 * 6.283 + .2, e = i % 2 ? .75 : .28, L = 1.45 + (i % 3) * .1, d = V3(Math.cos(an), 0, Math.sin(an)), sd = V3(-d.z, 0, d.x), P = t => top.clone().addScaledVector(d, L * t * (1 - t * .12)).add(V3(0, Math.sin(t * 2.5) * e * .8 - t * t * (1.05 - e * .4), 0)); let pv = null; const n = 16; for (let k = 0; k <= n; k++) { const t = k / n, m = P(t), wd = .30 * Math.pow(Math.sin(Math.min(1, t * 1.04) * 3.1416 * .94 + .12), .7), z = k % 2 ? 1 : .62, q = { m, l: m.clone().addScaledVector(sd, -wd * z).add(V3(0, -wd * .55, 0)), r: m.clone().addScaledVector(sd, wd * z).add(V3(0, -wd * .55, 0)), c: mix(C(0x4f9a4c), C(0x9fd163), t * .8 + .1) }; if (pv) { const nl = V3(-sd.x * .5, 1, -sd.z * .5).normalize(), nr = V3(sd.x * .5, 1, sd.z * .5).normalize(), e2 = mix(q.c, C(0x3f8a48), .35); b.tri(pv.l, pv.m, m, nl, nl, nl, e2, pv.c, q.c); b.tri(pv.l, m, q.l, nl, nl, nl, e2, q.c, e2); b.tri(pv.m, pv.r, m, nr, nr, nr, pv.c, e2, q.c); b.tri(pv.r, q.r, m, nr, nr, nr, e2, e2, q.c); } pv = q; } }
  for (const [x, z] of [[.17, .10], [-.12, .16], [.02, -.18]]) a.add(new THREE.SphereGeometry(.135, 18, 14), M4(top.x + x, top.y - .12, z), (v, n) => mix(C(0x6d4526), C(0xa9713f), n.y * .5 + .5)); return [a.geo(), b.geo()];
}
const rootGrass = () => { const b = new Build(), r = rng(6), n = V3(0, 1, 0), c0 = C(0x6f9434), c1 = C(0xa8c254); for (let i = 0; i < 46; i++) { const a = r() * 6.283, d = .42 + r() * .16, x = Math.cos(a) * d, z = Math.sin(a) * d, h = .05 + r() * .07, w = .017, sx = -Math.sin(a) * w, sz = Math.cos(a) * w; b.tri(V3(x - sx, 0, z - sz), V3(x + sx, 0, z + sz), V3(x + Math.cos(a) * .03, h, z + Math.sin(a) * .03), n, n, n, c0, c0, c1); } return b.geo(); };
const twigGeo = () => { const b = new Build(), c0 = C(0x8a5a3a), c1 = C(0xa8734a), f = (v, n) => mix(c0, c1, n.y * .5 + .5); b.add(new THREE.CylinderGeometry(.034, .042, .46, 12), M4(0, .042, 0, 0, 0, 1.5), f); b.add(new THREE.CylinderGeometry(.034, .042, .003, 12), M4(-.232, .04, 0, 0, 0, 1.5), C(0xe9c793)); b.add(new THREE.CylinderGeometry(.018, .026, .2, 9), M4(.07, .1, .02, .3, 0, -.65), f); leaf(b, LEAF_B, V3(.125, .165, .05), V3(.5, .8, .1).normalize(), V3(-.7, .5, .2).normalize(), .13, V3(0, 1, 0), C(0x6fb84e), .1, .4); return b.geo(); };

/* ============================================================
   10. 空港の桟橋・水上飛行機・案内所のテント
   ============================================================ */
const box = (b, x, y, z, sx, sy, sz, c, ry = 0, r = .04) => { const s = new THREE.Shape(), a = sx / 2 - r, d = sz / 2 - r; r = Math.min(r, sx / 2.2, sz / 2.2, sy / 2.2); const X = sx / 2, Z = sz / 2; s.moveTo(-X + r, -Z + r); s.lineTo(X - r, -Z + r); s.lineTo(X - r, Z - r); s.lineTo(-X + r, Z - r); s.closePath(); const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(.001, sy - 2 * r), bevelThickness: r, bevelSize: r, bevelSegments: 2, steps: 1 }); g.rotateX(-Math.PI / 2); g.translate(0, -sy / 2 + r, 0); return b.add(g, M4(x, y, z, 0, ry, 0), c, v => [v.x * .4 + v.y * .3, v.z * .4]); };
const cyl = (b, x, y, z, r0, r1, h, c, rx = 0, rz = 0, n = 20) => b.add(new THREE.CylinderGeometry(r0, r1, h, n), M4(x, y, z, rx, 0, rz), c);
const matProp = lam({ vertexColors: true }, { rim: .12 }), matProp2 = lam({ vertexColors: true, side: THREE.DoubleSide }, { rim: .1 });
/* こもれび開発のしるし：光の輪 */
function emblem(g, x, y, R, c1, c2) { g.save(); g.translate(x, y); g.fillStyle = c1; for (let i = 0; i < 8; i++) { g.save(); g.rotate(i * Math.PI / 4); g.beginPath(); g.ellipse(0, -R * .78, R * .13, R * .22, 0, 0, 7); g.fill(); g.restore(); } g.beginPath(); g.arc(0, 0, R * .46, 0, 7); g.fill(); g.fillStyle = c2; g.beginPath(); g.arc(-R * .15, -R * .04, R * .06, 0, 7); g.arc(R * .15, -R * .04, R * .06, 0, 7); g.fill(); g.strokeStyle = c2; g.lineWidth = R * .06; g.lineCap = 'round'; g.beginPath(); g.arc(0, R * .02, R * .17, .5, 2.64); g.stroke(); g.restore(); }
const FONT = '"M PLUS Rounded 1c","Hiragino Maru Gothic ProN","BIZ UDPGothic","Noto Sans CJK JP",sans-serif';
function signTex(w, h, fn) { const [c, g] = cnv(w, h); fn(g, w, h); return tex(c, true, false); }
let planeObj = null;
function makePlane() { // 水上飛行機
  const g = new THREE.Group(), b = new Build(), cr = C(0xfff3dc), rd = C(0xee7a55), tl = C(0x4fa8a4), gr = C(0xa9b4b8); const cv = new THREE.SplineCurve([[0, -2.0], [.16, -1.95], [.30, -1.3], [.50, -.4], [.60, .4], [.60, 1.0], [.50, 1.5], [.34, 1.74], [0, 1.78]].map(p => new THREE.Vector2(...p))).getPoints(40);
  b.add(new THREE.LatheGeometry(cv, 160), M4(0, 1.05, 0, Math.PI / 2, 0, 0, 1, 1, 1), v => Math.abs(v.y - 1.0) < .10 ? rd : v.y < .9 ? mix(cr, tl, .9) : cr);
  const wing = (y, z, sp, ch, c1) => { const s = new THREE.Shape(); s.moveTo(-sp + ch / 2, -ch / 2); s.lineTo(sp - ch / 2, -ch / 2); s.absarc(sp - ch / 2, 0, ch / 2, -Math.PI / 2, Math.PI / 2, false); s.lineTo(-sp + ch / 2, ch / 2); s.absarc(-sp + ch / 2, 0, ch / 2, Math.PI / 2, Math.PI * 1.5, false); const q = new THREE.ExtrudeGeometry(s, { depth: .05, bevelThickness: .04, bevelSize: .04, bevelSegments: 3, curveSegments: 14 }); b.add(q, M4(0, y, z, -Math.PI / 2), v => Math.abs(v.x) > sp - .75 ? c1 : cr); }; wing(1.86, .35, 2.7, .95, rd); wing(1.35, -1.75, .95, .5, rd);
  { const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(.75, 0); s.quadraticCurveTo(.72, .72, .42, .82); s.quadraticCurveTo(.2, .82, 0, 0); b.add(new THREE.ExtrudeGeometry(s, { depth: .05, bevelThickness: .03, bevelSize: .03, bevelSegments: 2 }), M4(.025, 1.15, -1.35, 0, Math.PI / 2, 0), rd); }
  for (const s of [-1, 1]) { b.add(new THREE.CapsuleGeometry(.24, 2.3, 8, 18), M4(s * .95, .14, .25, Math.PI / 2, 0, 0, 1, 1, .8), v => v.y > .2 ? cr : tl); for (const z of [-.45, .95]) cyl(b, s * .75, .62, z, .04, .04, .9, gr, 0, s * .45, 8); cyl(b, s * .75, 1.45, .35, .035, .035, .95, gr, 0, -s * .55, 8); }
  b.add(new THREE.SphereGeometry(.17, 18, 12), M4(0, 1.05, 1.80, 0, 0, 0, 1, 1, 1.2), rd); put(g, b.geo(), matProp, true, true);
  const gl = new Build(); gl.add(new THREE.SphereGeometry(1, 28, 18), M4(0, 1.40, .72, 0, 0, 0, .43, .36, .62), C(0x7fc4de)); for (const z of [-.05, -.5, -.92]) for (const s of [-1, 1]) gl.add(new THREE.SphereGeometry(1, 16, 12), M4(s * lerp(.50, .36, -z), 1.18, z, 0, 0, 0, .10, .13, .13), C(0x7fc4de)); put(g, gl.geo(), matProp, false, true);
  const pr = new Build(); for (let i = 0; i < 3; i++) pr.add(new THREE.SphereGeometry(1, 14, 10), M4(Math.sin(i * 2.094) * .42, Math.cos(i * 2.094) * .42, 0, 0, .35, -i * 2.094, .09, .42, .03), C(0xc98d55)); const pm = put(g, pr.geo(), matProp, true, false); pm.position.set(0, 1.05, 1.98); g.userData.prop = pm; return g;
}
function buildPort() {
  const { x: ax, z: az } = ISLE.air, b = new Build(), w1 = C(0xcf9f6a), w2 = C(0xe0b581), w3 = C(0xa87748), r = rng(33), y = PIER.y; PIER.decks.forEach(([x0, z0, x1, z1], di) => { for (let z = z0 + .2; z < z1 - .05; z += .4) box(b, (x0 + x1) / 2, y - .06 - di * .004, z, x1 - x0 + (r() - .5) * .08, .12, .37, mix(w1, w2, r()), 0, .025); for (let z = z0 + (di ? .3 : 3); z <= z1; z += di ? 2.5 : 2.6) for (const x of [x0 + .08, x1 - .08]) cyl(b, x, y - .7, z, .12, .13, 1.75, w3); });
  for (const x of [ax - 1.32, ax + 1.32]) for (const z of [az - 5.0, az - 1.5, az + 2]) { cyl(b, x, y + .28, z, .085, .095, .62, w3); b.add(new THREE.SphereGeometry(.105, 14, 10), M4(x, y + .6, z), C(0xfff1d8)); }
  box(b, ax, y - .13, az - 5.42, 2.5, .10, .5, w1, 0, .03);
  // 待合の小屋
  const hx = ax - 5.1, hz = az + 5.6, cr = C(0xfff4df), tl = C(0x57aaa6), rd = C(0xee7a55); box(b, hx, y + .95, hz, 3.8, 1.9, 2.8, cr, 0, .08); box(b, hx, y + .16, hz, 3.92, .3, 2.92, tl, 0, .05);
  { const s = new THREE.Shape(); s.moveTo(-2.35, 0); s.quadraticCurveTo(0, 1.5, 2.35, 0); s.lineTo(2.35, .16); s.quadraticCurveTo(0, 1.72, -2.35, .16); b.add(new THREE.ExtrudeGeometry(s, { depth: 3.4, bevelThickness: .05, bevelSize: .05, bevelSegments: 2, curveSegments: 20 }), M4(hx, y + 1.78, hz - 1.7), v => Math.floor((v.z - hz + 1.75) / .5) % 2 ? tl : C(0x6cc0ba)); s.curves.length = 0; const q = new THREE.Shape(); q.moveTo(-1.86, 0); q.quadraticCurveTo(0, 1.25, 1.86, 0); b.add(new THREE.ExtrudeGeometry(q, { depth: 2.7, bevelEnabled: false, curveSegments: 20 }), M4(hx, y + 1.8, hz - 1.35), cr); }
  box(b, hx - .75, y + .72, hz + 1.41, .86, 1.42, .08, C(0xb97c4a)); b.add(new THREE.SphereGeometry(.05, 10, 8), M4(hx - .47, y + .7, hz + 1.47), C(0xffd66b)); box(b, hx + .8, y + 1.05, hz + 1.41, 1.3, .9, .06, C(0xb97c4a)); box(b, hx + .8, y + 1.05, hz + 1.43, 1.12, .72, .06, C(0x9fdce8)); box(b, hx + .8, y + 1.05, hz + 1.46, .05, .72, .04, cr); box(b, hx + .8, y + .52, hz + 1.55, 1.36, .12, .3, C(0xb97c4a));
  // 吹き流し
  cyl(b, ax - 1.9, y + 1.3, az + 8.8, .05, .06, 2.6, C(0xfff1d8)); for (let i = 0; i < 5; i++) cyl(b, ax - 1.62 + i * .22, y + 2.5 - i * i * .012, az + 8.8, .17 - i * .018, .155 - i * .018, .22, i % 2 ? C(0xfff4df) : rd, 0, 1.52 - i * .05 + 0);
  // 荷物
  box(b, ax + 2.5, y + .28, az + 4.6, .8, .55, .6, C(0xd8a56a), .3); box(b, ax + 2.45, y + .72, az + 4.6, .56, .34, .44, C(0x7fbf9a), -.1); box(b, ax + 2.7, y + .22, az + 5.5, .5, .44, .5, C(0xe9b46f), -.4); blocks.push([ax + 2.0, az + 4.2, ax + 3.2, az + 5.9]);
  putC(b.geo(), matProp, true, true, 0);
  const st = signTex(512, 128, (g, w, h) => { g.fillStyle = '#ee7a55'; rr(g, 4, 4, w - 8, h - 8, 40); g.fill(); g.fillStyle = '#fff8e8'; g.font = '800 62px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ひこうき のりば', w / 2, h / 2 + 4); }); const sm = putC(new THREE.PlaneGeometry(2.5, .62).translate(hx, y + 2.15, hz + 1.78), lam({ map: st, transparent: true, alphaTest: .4 }, {}), false, false, LOCAL); void sm;
  planeObj = makePlane(); planeObj.position.set(ax + 5.0, WATER - .02, az + 6.6); planeObj.rotation.y = Math.PI; world.add(planeObj); planeObj.userData.home = planeObj.position.clone();
}
function buildHall() { // 案内所のテント（この版では外から見るだけ）
  const { x, z } = ISLE.plaza, b = new Build(), cz = z - 2.2, X = 3.2, Z = 1.9, cr = C(0xfff3d6), mn = C(0x8ccfae), w3 = C(0xa87748);
  b.add(surf(96, 20, (u, v) => { const a = -u * 6.283, k = 1 / Math.pow(Math.pow(Math.abs(Math.cos(a)), 6) + Math.pow(Math.abs(Math.sin(a)), 6), 1 / 6), t = v, rr0 = lerp(1.06, .05, Math.pow(t, .82)), y = 1.45 + 1.75 * Math.pow(t, 1.35) + Math.cos(u * 6.283 * 12) * .02 * (1 - t); return [x + Math.cos(a) * k * X * rr0, y, cz + Math.sin(a) * k * Z * rr0, u, v]; }, true), M4(), v => { const a = Math.atan2((v.z - cz) / Z, (v.x - x) / X); return Math.floor((a + 6.283) / 6.283 * 16) % 2 ? cr : mn; });
  b.add(surf(192, 3, (u, v) => { const a = -u * 6.283, k = 1 / Math.pow(Math.pow(Math.abs(Math.cos(a)), 6) + Math.pow(Math.abs(Math.sin(a)), 6), 1 / 6); return [x + Math.cos(a) * k * X * 1.065, 1.47 - v * (.16 + .13 * Math.abs(Math.sin(u * 6.283 * 16))), cz + Math.sin(a) * k * Z * 1.065, u, v]; }, true), M4(), v => { const a = Math.atan2((v.z - cz) / Z, (v.x - x) / X); return Math.floor((a + 6.283) / 6.283 * 16) % 2 ? mn : cr; });
  b.add(surf(96, 6, (u, v) => { const a = -u * 6.283, k = 1 / Math.pow(Math.pow(Math.abs(Math.cos(a)), 8) + Math.pow(Math.abs(Math.sin(a)), 8), 1 / 8); return [x + Math.cos(a) * k * X, lerp(-.02, 1.5, v), cz + Math.sin(a) * k * Z, u, v]; }, true), M4(), v => mix(C(0xe8d2a6), cr, v.y * .7 + .2));
  // 入口のたれ幕と、中の暗がり
  const f = cz + Z; b.add(surf(20, 8, (u, v) => { const w = .72; return [x + lerp(-w, w, u), v * 1.32, f + .03 + Math.sin(u * 3.14) * .02]; }), M4(), v => mix(C(0x5b4030), C(0x3f2c22), v.y)); for (const s of [-1, 1]) { b.add(surf(10, 14, (u, v) => { const w = lerp(.18, .62, Math.pow(v, 1.7)); return [x + s * lerp(.78, .78 - w, u), v * 1.36, f + .09 + Math.sin(u * 9) * .03]; }), M4(), cr); cyl(b, x + s * .84, .7, f + .10, .05, .055, 1.45, w3); b.add(new THREE.TorusGeometry(.09, .022, 8, 16), M4(x + s * .70, .52, f + .13), C(0xee7a55)); }
  cyl(b, x, 3.45, cz, .045, .05, .8, w3); { const s = new THREE.Shape(); s.moveTo(0, 0); s.quadraticCurveTo(.35, .1, .7, -.02); s.lineTo(.56, -.22); s.lineTo(.7, -.42); s.quadraticCurveTo(.35, -.3, 0, -.4); b.add(new THREE.ShapeGeometry(s, 8), M4(x + .04, 3.82, cz), C(0xf3b13c)); }
  for (const s of [-1, 1]) { box(b, x + s * 2.5, .2, f + .65, .9, .4, .5, C(0xc48f5c)); for (let i = 0; i < 5; i++) { const px = x + s * 2.5 + (i - 2) * .17, pz = f + .65 + (i % 2) * .12 - .06; b.add(new THREE.SphereGeometry(.13, 12, 9), M4(px, .47 + (i % 2) * .05, pz), C(0x78b765)); for (let k = 0; k < 5; k++) b.add(new THREE.SphereGeometry(.045, 9, 7), M4(px + Math.cos(k * 1.257) * .055, .60 + (i % 2) * .05, pz + .05 + Math.sin(k * 1.257) * .055), [C(0xffffff), C(0xffd34d), C(0xf79ab0)][i % 3]); } }
  putC(b.geo(), matProp2, true, true, 0); blocks.push([x - 3.0, f + .3, x - 2.0, f + .95], [x + 2.0, f + .3, x + 3.0, f + .95]);
  const st = signTex(640, 160, (g, w, h) => { g.fillStyle = '#c48f5c'; rr(g, 4, 4, w - 8, h - 8, 36); g.fill(); g.fillStyle = '#fff6e0'; rr(g, 16, 16, w - 32, h - 32, 26); g.fill(); emblem(g, 90, h / 2 + 2, 50, '#f0a03a', '#fff6e0'); g.fillStyle = '#6b4c30'; g.font = '800 70px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('島の案内所', w / 2 + 52, h / 2 + 5); }); putC(new THREE.PlaneGeometry(2.3, .575).translate(x, 1.72, f + .32), lam({ map: st, transparent: true, alphaTest: .4 }, {}), true, false, LOCAL);
}
/* ============================================================
   11. 主人公
   ============================================================ */
const player = new THREE.Group(), P = { x: 34, z: 33.6, y: 0, vx: 0, vz: 0, dir: Math.PI, t: 0, sp: 0, lv: 0 }, body = {}; world.add(player);
const uShade = { value: 0 };
// 肌：[色, 耳や鼻の色, 顔の明るい所]
const SKINS = [['#ffe0c8', '#f6b39a', 'rgba(255,238,222,.6)'], ['#ffd3b0', '#f5a886', 'rgba(255,224,196,.6)'], ['#f6bf92', '#e59770', 'rgba(255,214,176,.5)'], ['#dc9c6c', '#c67a50', 'rgba(236,180,136,.5)'], ['#b4754a', '#97573a', 'rgba(206,146,104,.45)'], ['#82503a', '#6a3b2c', 'rgba(158,106,80,.45)'], ['#fff0e4', '#f3bcae', 'rgba(255,250,244,.6)'], ['#c98556', '#ab663e', 'rgba(224,164,118,.5)']];
const SKIN_ORDER = [6, 0, 1, 2, 3, 7, 4, 5];   // 画面での並び（明るい順）。番号はセーブデータに残るので、後ろに足す
// 髪の色：[もと, 明るい所, まゆ]
const HCOL = [[0x5e3a26, 0x93603a, '#7a4a2e'], [0x33292a, 0x5b4a4c, '#3c3030'], [0x9a5a2c, 0xcd8a4c, '#8a5428'], [0xd9a245, 0xf5cf7c, '#a87830'], [0xc4553c, 0xe88a62, '#93432e'], [0xe08aa4, 0xf7bccb, '#b0667c'], [0x5d86b8, 0x93b8de, '#46678e'], [0xb9b2ac, 0xe4dfd8, '#8c857e']];
// 目：[横, 縦, 傾き, 高さ, まぶた, しるし]　しるし：s＝きらきら l＝まつげ c＝にっこり閉じ目 u＝下まぶた
const EYES = [[.142, .205, 0, 0, 0], [.150, .185, .24, -.01, 0], [.138, .188, -.26, 0, .12], [.150, .190, .06, -.01, .52], [.085, .115, 0, -.01, 0], [.108, .222, 0, .005, 0], [.156, .212, 0, 0, 0, 's'], [.140, .198, .06, 0, .10, 'l'], [.150, .150, 0, -.02, 0, 'c'], [.148, .170, -.16, -.01, .42], [.172, .140, 0, -.01, 0], [.146, .186, .10, -.01, 0, 'u']];
const EYE_N = ['まんまる', 'たれ目', 'つり目', 'ねむそう', 'てんてん', 'たてなが', 'きらきら', 'まつげ', 'にっこり', 'じと目', 'よこなが', 'ほほえみ'], NOSE_N = ['まる', 'よこなが', 'つん'], MOUTH_N = ['にっこり', 'きりっ', 'ネコぐち', 'わあっ'], CHEEK_N = ['ほんのり', 'まんまる', 'そばかす'];
const ECOL = [['#4c2b1e', '#9a5f34', '#d59a57'], ['#2a2a30', '#54545e', '#8b8b98'], ['#1c3f63', '#3f82b8', '#8fcbe8'], ['#1f4a30', '#4b9658', '#a9d88a'], ['#4a2c66', '#8a5cb4', '#cba6ea'], ['#6a3412', '#cc7a22', '#f6c45c']];
const L0 = [[-.98, .30, .50, .5], [-.60, .36, .47, .62], [-.14, .40, .40, .68], [.34, .38, .29, .55], [.80, .34, .47, -.35], [-1.36, .24, .62, .1], [1.36, .24, .62, -.1]];
const HSTY = [
  { n: 'マッシュ', base: [.94, 1.36, 1.60, 2.12], locks: L0, top: 1 },
  { n: 'ショート', base: [.84, 1.16, 1.42, 1.84], locks: [[-1.0, .34, .36, .4], [-.52, .44, .46, .75], [.02, .40, .20, .8], [.44, .36, .28, -.6], [.86, .34, .44, -.4], [-1.36, .22, .44, .1], [1.36, .22, .44, -.1]], top: 1 },
  { n: 'ボブ', base: [1.0, 1.95, 2.10, 2.22], locks: [[-.78, .30, .32, .1], [-.40, .28, .30, .1], [0, .28, .31, 0], [.40, .28, .30, -.1], [.78, .30, .32, -.1]], long: 1 },
  { n: 'ポニーテール', base: [.88, 1.30, 1.50, 1.86], locks: [[-1.06, .30, .72, .3], [-.62, .34, .44, .5], [-.18, .36, .34, .6], [.28, .36, .34, -.6], [.70, .34, .44, -.5], [1.06, .30, .72, -.3]], pony: 1 },
  { n: 'おだんご', base: [.92, 1.28, 1.52, 1.92], locks: [[-1.08, .26, .80, .2], [-.58, .42, .42, .75], [.0, .20, .12, 0], [.58, .42, .42, -.75], [1.08, .26, .80, -.2]], buns: 1 },
  { n: 'つんつん', base: [.80, 1.14, 1.40, 1.86], locks: [[-.94, .26, .46, -.3], [-.48, .30, .50, -.3], [0, .30, .44, .2], [.48, .30, .50, .3], [.94, .26, .46, .3], [-1.36, .22, .46, 0], [1.36, .22, .46, 0]], spike: 1 },
  { n: 'ツインテール', base: [.90, 1.30, 1.52, 1.90], locks: [[-1.04, .28, .66, .2], [-.62, .34, .46, .5], [-.16, .32, .36, .5], [.24, .32, .36, -.5], [.66, .34, .46, -.5], [1.04, .28, .66, -.2]], twin: 1 },
  { n: 'ロング', base: [.92, 1.70, 2.0, 2.2], locks: [[-1.02, .30, .60, .3], [-.56, .36, .42, .6], [-.08, .30, .30, .5], [.34, .36, .40, -.6], [.86, .32, .56, -.4]], back: 1 }
];
const LOOK0 = { style: 0, skin: 1, hair: 0, hc: 0, eye: 0, ec: 0, nose: 0, mouth: 0, cheek: 0 };
const faceTex = (shut, L) => { const [c, g] = cnv(1024); paintFace(g, 1024, shut, L); return tex(c, true, false); };
/* 主人公の顔をえがく（選ぶ画面の小さな絵も、これを使う） */
function paintFace(g, S, shut, L) { const SK = SKINS[L.skin], EY = EYES[L.eye], EC = ECOL[L.ec], HB = HCOL[L.hc];
  const X = x => S / 2 + x / 1.2 * S / 2, Y = y => S / 2 - y / 1.2 * S / 2, K = S / 2.4, EM = EY[5], CK = L.cheek || 0, MO = L.mouth || 0; g.fillStyle = SK[0]; g.fillRect(0, 0, S, S);
  let q = g.createRadialGradient(X(0), Y(-.1), K * .2, X(0), Y(-.1), K * 1.05); q.addColorStop(0, SK[2]); q.addColorStop(1, 'rgba(255,196,160,0)'); g.fillStyle = q; g.fillRect(0, 0, S, S);
  q = g.createLinearGradient(0, Y(.55), 0, Y(.12)); q.addColorStop(0, 'rgba(196,112,78,.55)'); q.addColorStop(1, 'rgba(230,150,110,0)'); g.fillStyle = q; g.fillRect(0, 0, S, S);
  for (const s of [-1, 1]) {
    if (CK === 1) { g.fillStyle = 'rgba(255,112,104,.62)'; g.beginPath(); g.ellipse(X(s * .67), Y(-.36), K * .115, K * .088, 0, 0, 7); g.fill(); }
    else { const w = CK === 2 ? .45 : 1; q = g.createRadialGradient(0, 0, 0, 0, 0, 1); q.addColorStop(0, `rgba(255,128,104,${.62 * w})`); q.addColorStop(.55, `rgba(255,136,112,${.38 * w})`); q.addColorStop(1, 'rgba(255,150,120,0)'); g.save(); g.translate(X(s * .66), Y(-.37)); g.scale(K * .19, K * .13); g.fillStyle = q; g.fillRect(-1, -1, 2, 2); g.restore(); if (CK === 2) { g.fillStyle = 'rgba(150,78,48,.72)'; for (const [a, b] of [[.56, -.30], [.68, -.27], [.62, -.38], [.76, -.35], [.70, -.44]]) { g.beginPath(); g.arc(X(s * a), Y(b), K * .0155, 0, 7); g.fill(); } } }
    const ex = X(s * .375), ey = Y(-.09 + EY[3]), rx = K * EY[0], ry = K * EY[1]; g.lineCap = 'round';
    if (EM === 'c') { g.strokeStyle = '#3a211a'; g.lineWidth = K * .046; g.beginPath(); g.ellipse(ex, ey + ry * .45, rx * 1.02, ry * (shut ? .62 : .84), 0, Math.PI + .22, -.22); g.stroke(); }
    else if (shut) { g.strokeStyle = '#4a2c22'; g.lineWidth = K * .042; g.beginPath(); g.ellipse(ex, ey + ry * .1, rx * 1.05, ry * .42, 0, .25, Math.PI - .25); g.stroke(); }
    else {
      g.save(); g.translate(ex, ey); g.rotate(s * EY[2]); g.translate(-ex, -ey); g.save(); g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, 0, 7); g.clip(); q = g.createLinearGradient(0, ey - ry, 0, ey + ry); q.addColorStop(0, '#2b1814'); q.addColorStop(.42, EC[0]); q.addColorStop(.78, EC[1]); q.addColorStop(1, EC[2]); g.fillStyle = q; g.fillRect(ex - rx, ey - ry, rx * 2, ry * 2);
      g.fillStyle = 'rgba(28,14,12,.85)'; g.beginPath(); g.ellipse(ex, ey + ry * .02, rx * .52, ry * .5, 0, 0, 7); g.fill(); g.restore();
      g.strokeStyle = '#2b1814'; g.lineWidth = K * .03; g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, Math.PI * 1.04, Math.PI * 1.96); g.stroke(); g.lineWidth = K * .012; g.strokeStyle = 'rgba(60,32,24,.7)'; g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, 0, 7); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.ellipse(ex - rx * .3, ey - ry * .4, rx * .36, ry * .27, -.2, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.ellipse(ex + rx * .36, ey + ry * .42, rx * .16, ry * .12, 0, 0, 7); g.fill(); if (EY[4]) { g.save(); g.beginPath(); g.ellipse(ex, ey, rx * 1.12, ry * 1.12, 0, 0, 7); g.clip(); g.fillStyle = SK[0]; g.fillRect(ex - rx * 1.3, ey - ry * 1.3, rx * 2.6, ry * (.3 + EY[4])); g.restore(); g.strokeStyle = '#2b1814'; g.lineWidth = K * .034; g.beginPath(); g.moveTo(ex - rx * 1.1, ey - ry * (1 - EY[4]) + ry * .06); g.quadraticCurveTo(ex, ey - ry * (1.06 - EY[4]), ex + rx * 1.1, ey - ry * (1 - EY[4]) + ry * .06); g.stroke(); }
      if (EM === 's') { g.fillStyle = '#fff'; const st = (x, y, r) => { g.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 - Math.PI / 2, k = i % 2 ? r * .36 : r; i ? g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k) : g.moveTo(x + Math.cos(a) * k, y + Math.sin(a) * k); } g.closePath(); g.fill(); }; st(ex + rx * .30, ey + ry * .34, rx * .46); st(ex - rx * .42, ey + ry * .52, rx * .24); }
      if (EM === 'l') { g.strokeStyle = '#2b1814'; g.lineWidth = K * .026; for (const [a, b, c2, d] of [[.82, -.62, 1.34, -.98], [1.0, -.30, 1.52, -.48]]) { g.beginPath(); g.moveTo(ex + s * rx * a, ey + ry * b); g.lineTo(ex + s * rx * c2, ey + ry * d); g.stroke(); } }
      if (EM === 'u') { g.save(); g.beginPath(); g.ellipse(ex, ey, rx * 1.12, ry * 1.12, 0, 0, 7); g.clip(); g.fillStyle = SK[0]; g.beginPath(); g.ellipse(ex, ey + ry * 1.38, rx * 1.5, ry * .86, 0, 0, 7); g.fill(); g.restore(); g.strokeStyle = 'rgba(90,48,36,.8)'; g.lineWidth = K * .018; g.beginPath(); g.ellipse(ex, ey + ry * 1.38, rx * 1.5, ry * .86, 0, Math.PI * 1.27, Math.PI * 1.73); g.stroke(); }
      g.restore();
    }
    g.strokeStyle = HB[2]; g.lineWidth = K * .036; g.beginPath(); g.moveTo(X(s * .29), Y(.225 - EY[2] * .3)); g.quadraticCurveTo(X(s * .40), Y(.27), X(s * .52), Y(.185 + EY[2] * -.0)); g.stroke();
  }
  g.strokeStyle = '#a34a3a'; g.lineWidth = K * .03; g.lineCap = g.lineJoin = 'round'; g.beginPath();
  if (MO === 1) { g.moveTo(X(-.10), Y(-.475)); g.lineTo(X(.10), Y(-.475)); g.stroke(); }
  else if (MO === 2) { g.moveTo(X(-.15), Y(-.44)); g.quadraticCurveTo(X(-.085), Y(-.545), X(0), Y(-.445)); g.quadraticCurveTo(X(.085), Y(-.545), X(.15), Y(-.44)); g.stroke(); }
  else if (MO === 3) { g.moveTo(X(-.135), Y(-.425)); g.quadraticCurveTo(X(0), Y(-.455), X(.135), Y(-.425)); g.quadraticCurveTo(X(.115), Y(-.60), X(0), Y(-.605)); g.quadraticCurveTo(X(-.115), Y(-.60), X(-.135), Y(-.425)); g.closePath(); g.fillStyle = '#93382f'; g.fill(); g.save(); g.clip(); g.fillStyle = '#f28a7c'; g.beginPath(); g.ellipse(X(0), Y(-.61), K * .085, K * .07, 0, 0, 7); g.fill(); g.restore(); g.lineWidth = K * .02; g.stroke(); }
  else { g.moveTo(X(-.13), Y(-.435)); g.quadraticCurveTo(X(0), Y(-.535), X(.13), Y(-.435)); g.stroke(); }
}
const CM = (() => { // 部位ごとの質感
  const sh = 'outgoingLight*=mix(vec3(1.0),vec3(.60,.64,.60),uShade);', un = { uShade }, o = { rim: .22, uni: un, fhead: 'uniform float uShade;', out: 'outgoingLight+=diffuseColor.rgb*vec3(.34,.29,.25)*uAmb;' + sh }, b = lam({ vertexColors: true }, o);
  return { skin: b, cloth: b, denim: b, shoe: b, face: lam({ map: texPat }, o), hair: lam({ vertexColors: true }, { rim: .16, uni: un, fhead: 'uniform float uShade;', out: 'outgoingLight+=diffuseColor.rgb*.15*uAmb;' + sh }) };
})();
let texFace = [];
/* 見た目の設定から、主人公を作り直す */
function dressPlayer(L) {
  player.traverse(m => { if (m.geometry) m.geometry.dispose(); }); player.clear(); toolG = null; toolK = ''; texFace.forEach(t => t.dispose()); texFace = [faceTex(false, L), faceTex(true, L)]; CM.face.map = texFace[0]; const HS = HSTY[L.hair];
  const skin = C(SKINS[L.skin][0]), hair = C(HCOL[L.hc][0]), hairL = C(HCOL[L.hc][1]), hairD = mix(hair, C(0x1c0f0a), .38), girl = L.style === 1, shirt = C(girl ? 0xf08a7c : 0xe8604a), band = C(0xfff1d8), pants = C(girl ? 0xfff1d8 : 0x46618f), shoe = C(0xfff4e2), sole = C(0xe08a4a);
  const mk = (b, par, key) => { const m = new THREE.Mesh(b.geo ? b.geo() : b, CM[key]); m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; par.add(m); return m; };
  const joint = (par, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); par.add(g); return g; }, sph = (b, x, y, z, r, c, ry = r, rz = r) => b.add(new THREE.SphereGeometry(1, 22, 16), M4(x, y, z, 0, 0, 0, r, ry, rz), c);
  const root = body.root = joint(player, 0, 0, 0), hip = body.hip = joint(root, 0, .27, 0);
  // 胴：すそが少し広がったTシャツ（おんなのこは、すその広いワンピース）
  let b = new Build(); const cv = new THREE.SplineCurve((girl ? [[0, -.06], [.15, -.066], [.222, -.074], [.228, -.060], [.205, .0], [.172, .07], [.144, .13], [.134, .19], [.114, .25], [.076, .292], [.05, .306], [0, .31]] : [[0, -.03], [.12, -.032], [.166, -.036], [.17, -.024], [.163, .04], [.150, .12], [.138, .19], [.115, .25], [.076, .292], [.05, .306], [0, .31]]).map(p => new THREE.Vector2(...p))).getPoints(90);
  b.add(new THREE.LatheGeometry(cv, 40), M4(0, 0, 0, 0, 0, 0, 1, 1, .86), v => girl ? (v.y < -.030 ? band : v.y > .105 && v.y < .132 ? mix(shirt, C(0xb03a3a), .45) : shirt) : (v.y > .095 && v.y < .15) ? band : v.y < -.026 ? mix(shirt, C(0x8a2c22), .3) : shirt); b.add(new THREE.TorusGeometry(.066, .014, 8, 26), M4(0, .294, .002, Math.PI / 2 - .08, 0, 0, 1.08, 1, 1), band); mk(b, hip, 'cloth');
  b = new Build(); sph(b, 0, -.02, 0, .142, pants, .085, .122); mk(b, hip, 'denim');
  // 脚
  for (const s of [-1, 1]) {
    const g = joint(root, s * .075, .25, 0), kn = joint(g, 0, -.105, 0);
    b = new Build(); b.add(new THREE.CylinderGeometry(.066, .073, .12, 20, 4), M4(0, -.045, 0), pants); b.add(new THREE.TorusGeometry(.068, .009, 8, 22), M4(0, -.103, 0, Math.PI / 2), mix(pants, C(0xffffff), .22)); mk(b, g, 'denim');
    b = new Build(); b.add(new THREE.CapsuleGeometry(.043, .07, 6, 16), M4(0, -.03, 0), skin); mk(b, kn, 'skin');
    b = new Build(); b.add(new THREE.CylinderGeometry(.049, .051, .035, 18), M4(0, -.075, 0), band); b.add(new THREE.SphereGeometry(1, 26, 18), M4(0, -.108, .022, 0, 0, 0, .062, .046, .098), v => v.y < -.126 ? sole : shoe); b.add(new THREE.CapsuleGeometry(.008, .05, 4, 8), M4(0, -.066, .05, 0, 0, Math.PI / 2), sole); mk(b, kn, 'shoe'); body[s < 0 ? 'legL' : 'legR'] = [g, kn];
  }
  // 腕
  for (const s of [-1, 1]) {
    const g = joint(hip, s * .118, .232, 0), el = joint(g, 0, -.105, 0);
    b = new Build(); b.add(new THREE.SphereGeometry(1, 18, 12), M4(0, .0, 0, 0, 0, 0, .054, .05, .054), shirt); b.add(new THREE.CylinderGeometry(.052, .06, .085, 20, 3), M4(0, -.04, 0), v => v.y < -.07 ? band : shirt); mk(b, g, 'cloth');
    b = new Build(); b.add(new THREE.CapsuleGeometry(.036, .1, 6, 16), M4(0, -.02, 0), skin); sph(b, 0, -.115, .004, .05, skin, .052, .05); b.add(new THREE.SphereGeometry(1, 12, 10), M4(-s * .026, -.108, .04, .5, 0, 0, .017, .028, .018), skin); mk(b, el, 'skin'); body[s < 0 ? 'armL' : 'armR'] = [g, el];
  }
  // 頭：横に広い、まるい形
  const hd = body.head = joint(hip, 0, .287, 0), HR = .36, HY = .305; const headF = (x, y, z) => { const ch = Math.exp(-(((y + .38) / .42) ** 2)); return [x * (1.05 + ch * .075), y * .93 - .0, z * (.95 + ch * .04)]; };
  b = new Build(); const hs = new THREE.SphereGeometry(1, 72, 52), HP = hs.attributes.position; for (let i = 0; i < HP.count; i++) HP.setXYZ(i, ...headF(HP.getX(i), HP.getY(i), HP.getZ(i))); hs.computeVertexNormals(); { const n = hs.attributes.normal; for (let j = 0; j <= 52; j++) { const a = j * 73, e = a + 72; const v = V3(n.getX(a) + n.getX(e), n.getY(a) + n.getY(e), n.getZ(a) + n.getZ(e)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(e, v.x, v.y, v.z); } }
  b.add(hs, M4(0, HY, 0, 0, 0, 0, HR), C(0xffffff), v => v.z > 0 ? [v.x / (HR * 1.2) * .5 + .5, (v.y - HY) / (HR * 1.2) * .5 + .5] : [.01, .5]); body.face = mk(b, hd, 'face');
  b = new Build(); for (const s of [-1, 1]) { sph(b, s * HR * 1.075, HY - .055, -.005, .034, skin, .062, .05); sph(b, s * (HR * 1.075 + .022), HY - .055, .012, .018, C(SKINS[L.skin][1]), .038, .03); }
  { const y = -.255, z = Math.sqrt(1 - y * y), q = headF(0, y, z), nc = C(SKINS[L.skin][1]), ny = HY + q[1] * HR, nz = q[2] * HR; if (L.nose === 1) sph(b, 0, ny, nz + .002, .052, nc, .019, .022); else if (L.nose === 2) b.add(new THREE.ConeGeometry(.032, .062, 20), M4(0, ny + .008, nz + .010, .42, 0, 0, .82, 1, .9), nc); else sph(b, 0, ny, nz + .004, .034, nc, .025, .024); } mk(b, hd, 'skin');
  // 髪：生えぎわで終わる一枚の形。先のとがった房をつくる
  const locks = HS.locks; for (let i = 0; i < 7; i++) locks.push([1.98 + i * .387, .25, .26, (i % 2 - .5) * .5]);
  const ang = d => Math.atan2(Math.sin(d), Math.cos(d)), line = a => { const q = Math.abs(ang(a)); const B = HS.base; let base = q < 1.0 ? B[0] : q < 1.36 ? lerp(B[0], B[1], sstep(1.0, 1.36, q)) : q < 1.85 ? lerp(B[1], B[2], sstep(1.36, 1.6, q)) : lerp(B[2], B[3], sstep(1.85, 2.2, q)), e = 0, gr = 1; for (const [c, h, l, k] of locks) { let u = ang(a - c) / h; if (Math.abs(u) >= 1) continue; const v = u < k ? (u + 1) / (k + 1) : (1 - u) / (1 - k); e = Math.max(e, l * Math.pow(v, .6)); gr = Math.min(gr, 1 - sstep(0, .34, 1 - Math.abs(u))); } return [base + e, gr]; };
  const NU = 320, NV = 34, NB = 4, hg = surf(NU, NV + NB, (u, v0) => {
    const a = u * 6.2832 - Math.PI, j = v0 * (NV + NB), back = j > NV, t = back ? 1 : j / NV, [ln, gr] = line(a), th = Math.max(.001, ln * t) * (back ? 1 - (j - NV) * .018 : 1), y = Math.cos(th), s = HS.long && th > 1.35 ? lerp(Math.sin(1.35), 1.0, sstep(1.35, 1.6, th)) * (1 - sstep(1.75, 2.3, th) * .10) : Math.sin(th), f = Math.cos(a) > 0 ? 1 : 0, sw = a + .10 * Math.sin(th * 1.4) * (f ? 1 : .3), q = headF(s * Math.sin(sw), y, s * Math.cos(sw));
    let R = 1.075 + .075 * Math.sin(Math.min(1, th / 1.5) * Math.PI * .5 + .5) - .055 * Math.pow(t, 7) - .034 * gr * sstep(.35, 1, t); if (Math.abs(ang(a)) > 1.8) R += .035 * sstep(1.0, 1.7, th); if (back) R = lerp(R, .99, (j - NV) / NB);
    return [q[0] * HR * R, HY + q[1] * HR * R, q[2] * HR * R, u * 6, t * 1.2];
  }, true);
  b = new Build(); const hc = (v, n) => { const a = Math.atan2(v.x, v.z), l = sstep(.2, .95, n.y) * .30 + (noise2(a * 9 + 40, v.y * 2) - .5) * .16; return mix(mix(hair, hairD, sstep(.05, -.35, (v.y - HY) / HR) * .45), hairL, l + .1); }; b.add(hg, M4(), hc);
  const tuft = (m, len, w, tl, st) => b.add(surf(14, 12, (u, v) => { const q = u * 6.283, R = w * Math.pow(Math.max(0, 1 - v), .8) * (1 + v * .5), x = Math.cos(q) * R + tl * v * v, y = st ? len * v : len * Math.sin(v * 1.9), z = Math.sin(q) * R * .75; return [x, y, z]; }, true), m, hc);
  if (HS.top) for (const [a, len, w, tl] of [[.6, .085, .05, .15], [-.5, .065, .044, .12], [2.4, .05, .04, .10]]) tuft(M4(0, HY + HR * .985, -.05, -.1, a, 0), len, w, tl);
  if (HS.spike) for (let i = 0; i < 15; i++) { const th = i < 1 ? .1 : i < 6 ? .55 : 1.02, ph = i < 1 ? 0 : i < 6 ? (i - 1) / 5 * 6.283 + .3 : 1.2 + (i - 6) / 8 * 3.9, d = V3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)), m = new THREE.Matrix4().compose(V3(d.x * HR * 1.0, HY + d.y * HR * .96, d.z * HR * .96), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(d.x + .1, d.y + .55, d.z * .9).normalize()), V3(1, 1, 1)); tuft(m, .20, .105, .03, 1); }
  const ball = (x, y, z, r, sy = 1) => b.add(new THREE.SphereGeometry(1, 26, 20), M4(x, y, z, 0, 0, 0, r, r * sy, r), hc), tie = (x, y, z, r, rx, rz) => b.add(new THREE.TorusGeometry(r, .02, 8, 22), M4(x, y, z, rx, 0, rz), C(0xf3b13c));
  if (HS.buns) for (const s of [-1, 1]) { ball(s * .25, HY + .335, -.04, .125); tie(s * .215, HY + .275, -.03, .075, 1.57, s * .65); }
  if (HS.pony) { b.add(surf(22, 22, (u, v) => { const q = -u * 6.283, w = .125 * Math.sin(Math.min(1, v * 1.02) * 2.9 + .22) * (1 - v * .25), cy = HY + .17 - v * .36 - Math.sin(v * 3) * -.03, cz = -.36 - Math.sin(v * 2.3) * .13; return [Math.cos(q) * w, cy + Math.sin(q) * w * .25, cz + Math.sin(q) * w * .9]; }, true), M4(), hc); ball(0, HY + .165, -.355, .07); tie(0, HY + .165, -.365, .062, .2, 0); }
  if (HS.twin) for (const s of [-1, 1]) { b.add(surf(22, 22, (u, v) => { const q = -u * 6.283, w = .098 * Math.sin(Math.min(1, v * 1.02) * 2.9 + .22) * (1 - v * .22), cx = s * (.355 + Math.sin(v * 2.4) * .115), cy = HY + .185 - v * .44; return [cx + Math.cos(q) * w * .9, cy + Math.sin(q) * w * .25, -.10 + Math.sin(q) * w - v * .05]; }, true), M4(), hc); ball(s * .345, HY + .185, -.09, .058); tie(s * .352, HY + .185, -.09, .054, 0, s * .2); }
  if (HS.back) b.add(surf(40, 26, (u, v) => { const q = -u * 6.283, k = Math.sqrt(Math.max(0, 1 - Math.pow(v, 7))), w = lerp(.30, .285, v) * k, wave = 1 + Math.sin(u * 6.283 * 7) * .018 * v; return [Math.cos(q) * w * wave, HY + .06 - v * .50, -.215 - Math.sin(v * 2.2) * .025 + Math.sin(q) * .105 * k * wave]; }, true), M4(), hc);
  mk(b, hd, 'hair'); hd.scale.setScalar(.93); root.scale.setScalar(1.07);
}
/* 走った時の土ぼこり */
const puffG = new THREE.PlaneGeometry(2.6, 2.6), puffT = (() => { const [c, g] = cnv(128); for (const [x, y, R] of [[46, 74, 34], [80, 72, 32], [62, 50, 32], [92, 88, 20], [34, 90, 20]]) { const q = g.createRadialGradient(x, y, R * .3, x, y, R); q.addColorStop(0, 'rgba(255,255,255,.8)'); q.addColorStop(.7, 'rgba(255,255,255,.6)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 128, 128); } return tex(c, true, false); })();
const puffs = Array.from({ length: 14 }, () => { const m = new THREE.Mesh(puffG, patch(new THREE.MeshBasicMaterial({ map: puffT, color: 0xfffbea, transparent: true, opacity: 0, depthWrite: false }), {})); m.rotation.x = -.5; m.renderOrder = 7; m.visible = false; m.frustumCulled = false; m.layers.set(LOCAL); scene.add(m); return { m, t: 9 }; });
let puffI = 0; function puff(x, y, z) { const p = puffs[puffI++ % puffs.length]; p.t = 0; p.m.visible = true; p.m.position.set(x + (Math.random() - .5) * .12, y + .06, z + (Math.random() - .5) * .12); }


/* ============================================================
   12. 案内役の双子（子ギツネのコムギとキナコ）
   ============================================================ */
function foxFace(k, shut, open) {
  const S = 768, [c, g] = cnv(S), X = x => S / 2 + x / 1.25 * S / 2, Y = y => S / 2 - y / 1.25 * S / 2, K = S / 2.5, fur = k.fur, cream = '#fff3df'; g.fillStyle = fur; g.fillRect(0, 0, S, S); g.lineCap = g.lineJoin = 'round';
  let q = g.createLinearGradient(0, Y(1), 0, Y(.1)); q.addColorStop(0, k.dark); q.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha = .28; g.fillStyle = q; g.fillRect(0, 0, S, Y(.1)); g.globalAlpha = 1;
  // ほっぺと口もとの白い毛。ふちは少しぎざぎざ
  g.fillStyle = cream; g.beginPath(); g.moveTo(X(0), Y(-.12)); g.bezierCurveTo(X(.12), Y(-.13), X(.20), Y(-.20), X(.33), Y(-.21)); g.bezierCurveTo(X(.56), Y(-.20), X(.74), Y(-.02), X(1.02), Y(.16)); g.lineTo(X(.95), Y(.02)); g.lineTo(X(1.2), Y(.02)); g.lineTo(X(1.2), Y(-1.2)); g.lineTo(X(-1.2), Y(-1.2)); g.lineTo(X(-1.2), Y(.02)); g.lineTo(X(-.95), Y(.02)); g.lineTo(X(-1.02), Y(.16)); g.bezierCurveTo(X(-.74), Y(-.02), X(-.56), Y(-.20), X(-.33), Y(-.21)); g.bezierCurveTo(X(-.20), Y(-.20), X(-.12), Y(-.13), X(0), Y(-.12)); g.fill();
  for (const s of [-1, 1]) {
    q = g.createRadialGradient(0, 0, 0, 0, 0, 1); q.addColorStop(0, 'rgba(255,138,120,.75)'); q.addColorStop(.6, 'rgba(255,150,130,.38)'); q.addColorStop(1, 'rgba(255,160,140,0)'); g.save(); g.translate(X(s * .64), Y(-.33)); g.scale(K * .17, K * .115); g.fillStyle = q; g.fillRect(-1, -1, 2, 2); g.restore();
    const ex = X(s * .42), ey = Y(-.02), rx = K * .135, ry = K * .185;
    if (shut) { g.strokeStyle = '#4b2c20'; g.lineWidth = K * .045; g.beginPath(); g.ellipse(ex, ey + ry * .35, rx * 1.05, ry * .62, 0, Math.PI + .3, -.3); g.stroke(); }
    else {
      g.fillStyle = '#2c1a17'; g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, 0, 7); g.fill(); g.save(); g.clip(); q = g.createLinearGradient(0, ey, 0, ey + ry); q.addColorStop(0, 'rgba(120,66,34,0)'); q.addColorStop(1, k.eye); g.fillStyle = q; g.fillRect(ex - rx, ey, rx * 2, ry); g.restore();
      g.fillStyle = '#fff'; g.beginPath(); g.ellipse(ex - rx * .28, ey - ry * .40, rx * .40, ry * .30, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(ex + rx * .38, ey + ry * .34, rx * .18, ry * .14, 0, 0, 7); g.fill();
    }
    g.fillStyle = cream; g.beginPath(); g.ellipse(X(s * .36), Y(.30), K * .075, K * .05, s * -.25, 0, 7); g.fill();
  }
  if (open) { g.fillStyle = '#8c3b34'; g.beginPath(); g.moveTo(X(-.12), Y(-.455)); g.quadraticCurveTo(X(0), Y(-.50), X(.12), Y(-.455)); g.quadraticCurveTo(X(.10), Y(-.66), X(0), Y(-.665)); g.quadraticCurveTo(X(-.10), Y(-.66), X(-.12), Y(-.455)); g.fill(); g.save(); g.clip(); g.fillStyle = '#f4897d'; g.beginPath(); g.ellipse(X(0), Y(-.66), K * .08, K * .07, 0, 0, 7); g.fill(); g.restore(); }
  g.strokeStyle = '#6b3d2c'; g.lineWidth = K * .028; g.beginPath(); g.moveTo(X(-.17), Y(-.43)); g.quadraticCurveTo(X(-.09), Y(-.52), X(0), Y(-.44)); g.quadraticCurveTo(X(.09), Y(-.52), X(.17), Y(-.43)); g.stroke(); g.beginPath(); g.moveTo(X(0), Y(-.36)); g.lineTo(X(0), Y(-.44)); g.stroke();
  return tex(c, true, false);
}
const FUR_O = { rim: .42, out: 'outgoingLight+=diffuseColor.rgb*vec3(.30,.26,.23)*uAmb;' };
function makeFox(k) {
  const o = FUR_O, mF = lam({ vertexColors: true, map: null }, o), G = new THREE.Group(), fur = C(k.fur), dark = C(k.dark), cream = C(0xfff3df), brown = C(0x6b4030), T = [foxFace(k, false, false), foxFace(k, true, false), foxFace(k, false, true), foxFace(k, true, true)], mH = lam({ map: T[0] }, o), B = {};
  const mk = (b, par, m = mF) => { const q = new THREE.Mesh(b.geo(), m); q.castShadow = true; q.receiveShadow = false; q.frustumCulled = false; par.add(q); return q; }, joint = (par, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); par.add(g); return g; };
  const hip = joint(G, 0, .22, 0);
  // からだ：しずく形
  let b = new Build(); const cv = new THREE.SplineCurve([[0, -.06], [.12, -.05], [.185, .02], [.19, .10], [.165, .19], [.125, .27], [.08, .32], [0, .33]].map(p => new THREE.Vector2(...p))).getPoints(48); b.add(new THREE.LatheGeometry(cv, 40), M4(0, 0, 0, 0, 0, 0, 1, 1, .9), (v, n) => v.y < .035 ? fur : n.z > .45 && Math.abs(v.x) < .055 ? cream : C(k.vest)); for (const y of [.09, .17]) b.add(new THREE.SphereGeometry(.014, 10, 8), M4(.066, y, lerp(.166, .148, (y - .09) / .08)), C(0xfff1d8));
  // スカーフ
  b.add(new THREE.TorusGeometry(.105, .040, 12, 36), M4(0, .285, .005, Math.PI / 2 - .12, 0, 0, 1.12, 1, 1), C(k.scarf)); b.add(new THREE.SphereGeometry(1, 16, 12), M4(0, .268, .135, 0, 0, 0, .040, .036, .030), C(k.scarf)); for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(.05, .12, 14), M4(s * .038, .205, .155, -.12, 0, s * .42, 1, 1, .4), mix(C(k.scarf), C(0xffffff), .12)); mk(b, hip);
  for (const s of [-1, 1]) { const l = joint(G, s * .085, .2, 0); b = new Build(); b.add(new THREE.CapsuleGeometry(.055, .09, 6, 16), M4(0, -.07, 0), v => v.y < -.08 ? brown : fur); b.add(new THREE.SphereGeometry(1, 18, 12), M4(0, -.155, .03, 0, 0, 0, .062, .045, .088), brown); mk(b, l); const a = joint(hip, s * .145, .235, 0); b = new Build(); b.add(new THREE.CapsuleGeometry(.046, .13, 6, 16), M4(0, -.075, 0), v => v.y < -.09 ? brown : fur); b.add(new THREE.SphereGeometry(.055, 16, 12), M4(0, -.155, .008), brown); mk(b, a); B[s < 0 ? 'aL' : 'aR'] = a; B[s < 0 ? 'lL' : 'lR'] = l; }
  // しっぽ：ふさふさ、先は白い
  const tl = B.tail = joint(hip, 0, .03, -.14); b = new Build(); b.add(surf(30, 34, (u, v) => { const a = -u * 6.283, w = (.028 + .155 * Math.pow(Math.max(0, Math.sin(Math.pow(v, .72) * 3.1416)), .85)) , cy = Math.sin(v * 1.9) * .34 + v * v * .16, cz = -.02 - Math.sin(v * 2.5) * .30, rg = 1 + Math.sin(u * 6.283 * 5 + v * 6) * .03; return [Math.cos(a) * w * rg, cy + Math.sin(a) * w * .75 * rg, cz + Math.sin(a) * w * .75]; }, true), M4(), v => mix(fur, cream, sstep(.30, .36, v.y + Math.sin(Math.atan2(v.x, v.z + .2) * 6) * .018))); mk(b, tl);
  // 頭：ほっぺがふっくらした、まるい顔
  const hd = B.head = joint(hip, 0, .30, 0), HR = .40, HY = .315; b = new Build(); const hs = new THREE.SphereGeometry(1, 80, 60), HP = hs.attributes.position; for (let i = 0; i < HP.count; i++) { const x = HP.getX(i), y = HP.getY(i), z = HP.getZ(i), ch = Math.exp(-(((y + .30) / .30) ** 2)), side = Math.pow(Math.abs(x), 3); let sx = x * (1.08 + ch * .16 * side), sy = y * .90 - ch * side * .05, sz = z * .92; if (z > 0) { const bp = Math.exp(-((x / .30) ** 2) - (((y + .36) / .21) ** 2)); sz += bp * .20; sy += bp * .015; } HP.setXYZ(i, sx, sy, sz); } hs.computeVertexNormals(); { const n = hs.attributes.normal; for (let j = 0; j <= 60; j++) { const a = j * 81, e = a + 80, v = V3(n.getX(a) + n.getX(e), n.getY(a) + n.getY(e), n.getZ(a) + n.getZ(e)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(e, v.x, v.y, v.z); } }
  b.add(hs, M4(0, HY, 0, 0, 0, 0, HR), C(0xffffff), v => v.z > -.06 ? [v.x / (HR * 1.25) * .5 + .5, (v.y - HY) / (HR * 1.25) * .5 + .5] : [.5, .80]); mk(b, hd, mH);
  b = new Build(); b.add(new THREE.SphereGeometry(1, 20, 16), M4(0, HY - .108, .433, .2, 0, 0, .040, .029, .026), C(0x3d2420)); b.add(new THREE.SphereGeometry(1, 10, 8), M4(-.010, HY - .094, .452, 0, 0, 0, .012, .007, .006), C(0xc9a49a));
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) b.add(surf(14, 12, (u, v) => { const q = u * 6.283, R = (.078 - i * .010) * Math.pow(Math.max(0, 1 - v), .62), L = .125 - i * .016; return [Math.cos(q) * R, L * v, Math.sin(q) * R * .8 - v * v * .02]; }, true), new THREE.Matrix4().compose(V3(s * (.405 - i * .026), HY - .070 - i * .070, .0), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), V3(s, -.18 - i * .34, .10).normalize()), V3(1, 1, 1)), cream);
  mk(b, hd);
  // 耳：大きくて、先がこげ茶
  for (const s of [-1, 1]) { const e = joint(hd, s * .225, HY + .275, -.02); e.rotation.set(-.06, s * .28, -s * .30); b = new Build(); const ear = (sc, dz, front) => surf(28, 24, (u, v) => { const a = -u * 6.283, w = .165 * sc * Math.pow(Math.max(0, Math.cos(Math.pow(v, 1.25) * 1.5708)), .62) * (1 + .12 * Math.sin(v * 3)), h = (.345 * v) * (front ? .84 : 1) + (front ? .02 : -.03), d = .075 * sc * Math.pow(Math.max(0, 1 - v), .6) + .012; const z = Math.sin(a) * d; return [Math.cos(a) * w, h, (z > 0 && !front ? z * .35 : z) + dz]; }, true); b.add(ear(1, 0), M4(), v => mix(fur, dark, sstep(.17, .25, v.y))); b.add(ear(.66, .034, 1), M4(0, 0, 0, 0, 0, 0, 1, 1, .42), v => mix(C(0xffd9c4), cream, v.y * 2)); mk(b, e); B[s < 0 ? 'eL' : 'eR'] = e; }
  // 前髪の毛束と、ひとりずつの目印
  b = new Build(); for (const [x, len, r, tl2] of [[-.05, .12, .045, -.05], [.0, .15, .05, .03], [.055, .11, .04, .07]]) b.add(surf(14, 12, (u, v) => { const q = u * 6.283, R = r * Math.pow(Math.max(0, 1 - v), .8) * (1 + v * .4); return [Math.cos(q) * R + tl2 * v * v, len * Math.sin(v * 1.9), Math.sin(q) * R * .8]; }, true), M4(x, HY + .335, .04, .35, 0, -x * 5), fur);
  if (k.mark === 'flower') { for (let i = 0; i < 5; i++) b.add(new THREE.SphereGeometry(1, 14, 10), M4(.33 + Math.cos(i * 1.257) * .042, HY + .245 + Math.sin(i * 1.257) * .042, .155, 0, .5, 0, .034, .034, .016), C(0xffffff)); b.add(new THREE.SphereGeometry(.024, 12, 10), M4(.338, HY + .245, .168), C(0xffc93d)); } else { leaf(b, LEAF_B, V3(-.30, HY + .22, .17), V3(-.35, .9, .1).normalize(), V3(-.2, .1, 1).normalize(), .15, V3(0, 0, 1), C(0x7cc05a), .1, .3); leaf(b, LEAF_B, V3(-.30, HY + .22, .175), V3(.6, .7, .1).normalize(), V3(0, .1, 1).normalize(), .12, V3(0, 0, 1), C(0x99d470), .1, .3); }
  const mk2 = mk(b, hd); mk2.material = lam({ vertexColors: true, side: THREE.DoubleSide }, o);
  G.userData = { B, T, mH, bl: 1 + Math.random() * 2, talk: 0, k, ph: k.ph, nod: 0 }; return G;
}
/* 双子の動き：息・まばたき・耳・口ぱく */
function stepFox(G, dt, t) {
  const u = G.userData, B = u.B, tk = u.talk > 0; u.bl -= dt; if (u.bl < 0) u.bl = 1.6 + Math.random() * 2.8; const shut = u.bl < .13 || u.smile > 0, op = tk && Math.sin(t * 21 + u.ph) > -.1; if (u.smile > 0) u.smile -= dt; const m = u.T[(shut ? 1 : 0) + (op ? 2 : 0)]; if (u.mH.map !== m) u.mH.map = m;
  u.ta = lerp(u.ta || 0, tk ? 1 : 0, 1 - Math.exp(-dt * 8)); const a = u.ta, s = Math.sin(t * 2 + u.ph); B.head.rotation.set(s * .02 + Math.sin(t * 6.2) * .035 * a + (u.look || 0) * .1, Math.sin(t * .6 + u.ph) * .06 + (u.turn || 0), Math.sin(t * .9 + u.ph) * .035 + Math.sin(t * 3.1) * .04 * a); B.head.position.y = .30 + Math.abs(Math.sin(t * 6.2)) * .014 * a + s * .004; const tw = Math.max(0, Math.sin(t * .7 + u.ph * 3) - .96) * 12; const ez = u.ez === undefined ? .30 : u.ez; B.eL.rotation.z = ez + tw * Math.sin(t * 40) * .2; B.eR.rotation.z = -ez + Math.sin(t * 6.2) * .03 * a; B.tail.rotation.y = Math.sin(t * (2 + a * 4) + u.ph) * (.16 + a * .16);
  B.aL.rotation.set(-.35 - a * .5 - Math.sin(t * 5) * .16 * a, 0, -.30); B.aR.rotation.set(-.35 - a * .5 + Math.sin(t * 5 + 1) * .16 * a, 0, .30); if (u.talk > 0) u.talk -= dt;
}

/* ============================================================
   13. 受付カウンター
   ============================================================ */
const recS = new THREE.Scene(), recCam = new THREE.PerspectiveCamera(28, 1, 1, 90), recSun = new THREE.DirectionalLight(0xfff0d2, 2.35), recHemi = new THREE.HemisphereLight(0xfff6ea, 0xd9b48c, 1.72); let foxes = null; const BOOTH = 14;
recSun.castShadow = true; recSun.shadow.mapSize.set(1536, 1536); Object.assign(recSun.shadow.camera, { left: -4.5, right: 4.5, top: 4, bottom: -4, near: 1, far: 20 }); recSun.shadow.bias = -.0006; recSun.shadow.normalBias = .025; recSun.shadow.radius = 3.2; recS.add(recSun, recSun.target, recHemi); recCam.layers.enable(LOCAL);
function lightRec(x) { recSun.position.set(x - 3.2, 6.2, 5.2); recSun.target.position.set(x, .7, 0); recSun.target.updateMatrixWorld(); }
function makeTwins() { if (!foxes) foxes = [makeFox({ fur: '#f2a94e', dark: '#7a4527', eye: '#a4602c', vest: 0x4fa39a, scarf: 0xee7048, mark: 'leaf', ph: 0 }), makeFox({ fur: '#e2b185', dark: '#80543a', eye: '#8a5a3a', vest: 0xee8f5c, scarf: 0x4c9fb8, mark: 'flower', ph: 2.1 })]; return foxes; }
let recReady = false;
function buildReception() {
  if (recReady) return; recReady = true;
  const rm = new THREE.Group(); recS.add(rm); const add = (geo, mat, c = true, r = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = c; m.receiveShadow = r; m.frustumCulled = false; rm.add(m); return m; }, wallT = signTex(1024, 512, (g, w, h) => { g.fillStyle = '#f6e6c8'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(232,196,140,.35)'; for (let i = 0; i < 16; i++) if (i % 2) g.fillRect(i * w / 16, 0, w / 16, h); g.fillStyle = '#8fc7b4'; g.fillRect(0, h * .60, w, h * .4); g.fillStyle = '#fff4de'; g.fillRect(0, h * .585, w, h * .03); g.strokeStyle = 'rgba(70,130,112,.35)'; g.lineWidth = 3; for (let i = 0; i <= 24; i++) { g.beginPath(); g.moveTo(i * w / 24, h * .62); g.lineTo(i * w / 24, h); g.stroke(); } });
  const pl = (w, h, x, y, z, m, ry = 0) => { const g = new THREE.PlaneGeometry(w, h, 8, 4); g.rotateY(ry); g.translate(x, y, z); return add(g, m, false, z > -1); }; pl(11, 4.4, 0, 1.7, -2.6, lam({ map: wallT }, {}));
  { const up = signTex(1024, 64, (g, w, h) => { g.fillStyle = '#f6e6c8'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(232,196,140,.35)'; for (let i = 0; i < 16; i++) if (i % 2) g.fillRect(i * w / 16, 0, w / 16, h); }); pl(11, 12, 0, 9.9, -2.6, lam({ map: up }, {})); }
  const flT = signTex(512, 512, (g, w) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#e9c48c' : '#f2d6a4'; g.fillRect(i * w / 4, j * w / 4, w / 4, w / 4); } }); flT.wrapS = flT.wrapT = THREE.RepeatWrapping; flT.repeat.set(6, 11); { const g = new THREE.PlaneGeometry(11, 20, 8, 20); g.rotateX(-Math.PI / 2); g.translate(0, -.4, 7.4); add(g, lam({ map: flT }, {}), false, true); }
  const b = new Build(), wd = C(0xd59a5f), wl = C(0xe9bd85), cr = C(0xfff5e2), tl = C(0x4fa39a), or = C(0xee8250), dk = C(0x8a5a38);
  // カウンター
  box(b, 0, .92, .15, 6.4, .10, 1.0, cr, 0, .05); box(b, 0, .28, .12, 6.1, 1.2, .8, wl, 0, .04); for (let i = 0; i < 13; i++) box(b, -2.88 + i * .48, .30, .54, .40, .94, .06, i % 2 ? wd : mix(wd, wl, .45), 0, .03); box(b, 0, .81, .56, 6.16, .08, .08, tl, 0, .03); box(b, 0, -.30, .55, 6.16, .16, .10, dk, 0, .03);
  // 机の上：呼び鈴・ペン立て・パンフレット立て・小さな島・鉢植え
  cyl(b, .02, .985, .42, .115, .125, .03, dk); b.add(new THREE.SphereGeometry(.10, 24, 12, 0, 6.283, 0, 1.57), M4(.02, 1.0, .42), C(0xffcf5a)); cyl(b, .02, 1.105, .42, .02, .02, .04, dk);
  box(b, -1.66, 1.16, .30, .50, .38, .20, C(0x5fb0c6), .18, .03); box(b, -1.645, 1.28, .37, .40, .44, .04, cr, .18, .01); cyl(b, -1.20, 1.09, .34, .085, .075, .23, or); for (const [x, z, c, rz] of [[-1.23, .33, 0xf3b13c, .12], [-1.17, .36, 0x4fa39a, -.1], [-1.20, .30, 0xe8604a, .02]]) { cyl(b, x, 1.27, z, .014, .014, .30, C(c), 0, rz, 8); b.add(new THREE.ConeGeometry(.014, .035, 8), M4(x - Math.sin(rz) * .165, 1.435, z, 0, 0, rz), wl); }
  cyl(b, 1.62, .99, .32, .30, .31, .05, C(0x62b8cc), 0, 0, 32); b.add(new THREE.SphereGeometry(1, 26, 16), M4(1.62, 1.005, .32, 0, 0, 0, .22, .055, .20), C(0xf6e0ac)); b.add(new THREE.SphereGeometry(1, 26, 16), M4(1.60, 1.03, .30, 0, 0, 0, .15, .065, .14), C(0x8dc865)); b.add(surf(10, 12, (u, v) => { const a = -u * 6.283; return [1.66 + v * v * .05 + Math.cos(a) * .016, 1.07 + v * .26, .30 + Math.sin(a) * .016]; }, true), M4(), wd); for (let i = 0; i < 7; i++) { const a = i / 7 * 6.283; leaf(b, LEAF_B, V3(1.71, 1.33, .30), V3(Math.cos(a), -.28, Math.sin(a)).normalize(), V3(0, 1, 0), .15, V3(0, 1, 0), C(0x64b25a), .2, .4); }
  cyl(b, 2.30, 1.08, .20, .15, .11, .24, C(0xe58a5e)); for (let i = 0; i < 26; i++) { const a = i * 2.4, e = .25 + (i % 5) * .25; leaf(b, LEAF_B, V3(2.30 + Math.cos(a) * .03, 1.18, .20 + Math.sin(a) * .03), V3(Math.cos(a) * Math.cos(e), Math.sin(e) * 1.2, Math.sin(a) * Math.cos(e)).normalize(), V3(-Math.cos(a) * Math.sin(e), Math.cos(e), -Math.sin(a) * Math.sin(e)).normalize(), .30, V3(0, 1, 0), mix(C(0x5aa35a), C(0x9bd077), (i % 4) / 3), .25, .3); }
  cyl(b, -2.45, 1.0, .25, .07, .09, .05, dk); cyl(b, -2.45, 1.30, .25, .013, .013, .62, cr, 0, 0, 8);
  // つり看板の鎖
  for (const x of [-1.15, 1.15]) cyl(b, x, 6, -1.5, .018, .018, 6.2, dk, 0, 0, 8); box(b, 0, 2.66, -1.5, 3.30, .74, .10, wd, 0, .05); add(b.geo(), matProp2);
  // 看板・ポスター・旗・パンフレット
  const T = (w, h, fn) => lam({ map: signTex(w, h, fn), transparent: true, alphaTest: .3 }, {}); pl(3.08, .56, 0, 2.66, -1.435, T(1320, 240, (g, w, h) => { g.fillStyle = '#fffaf0'; rr(g, 0, 0, w, h, 40); g.fill(); emblem(g, 130, h / 2 + 4, 92, '#f0a03a', '#fffaf0'); g.fillStyle = '#3f8f86'; g.textBaseline = 'middle'; g.font = '800 104px ' + FONT; g.fillText('こもれび開発', 250, h / 2 - 34, 640); g.fillStyle = '#8a6a4c'; g.font = '800 48px ' + FONT; g.fillText('はじめての島ぐらし おひっこしパック', 254, h / 2 + 62, 980); }));
  pl(1.55, 1.08, -2.25, 1.86, -2.55, T(620, 432, (g, w, h) => { const q = g.createLinearGradient(0, 0, 0, h); q.addColorStop(0, '#ffcf8a'); q.addColorStop(.55, '#ffe9c4'); g.fillStyle = q; rr(g, 0, 0, w, h, 14); g.fill(); g.save(); g.clip(); g.fillStyle = '#fff7e6'; g.beginPath(); g.arc(w * .70, h * .40, 62, 0, 7); g.fill(); g.fillStyle = '#4fb0b4'; g.fillRect(0, h * .60, w, h); g.fillStyle = '#7fd0cb'; for (let i = 0; i < 9; i++) g.fillRect((i * 97) % w, h * (.66 + (i % 4) * .08), 70, 5); g.fillStyle = '#f7e2ae'; g.beginPath(); g.ellipse(w * .36, h * .68, 160, 40, 0, 0, 7); g.fill(); g.fillStyle = '#82bf62'; g.beginPath(); g.ellipse(w * .34, h * .62, 118, 46, 0, 0, 7); g.fill(); g.strokeStyle = '#a8713f'; g.lineWidth = 13; g.lineCap = 'round'; g.beginPath(); g.moveTo(w * .36, h * .58); g.quadraticCurveTo(w * .38, h * .38, w * .45, h * .28); g.stroke(); g.strokeStyle = '#4f9a52'; g.lineWidth = 17; for (const a of [-2.8, -2.1, -1.2, -.4, .3, 2.9]) { g.beginPath(); g.moveTo(w * .45, h * .28); g.quadraticCurveTo(w * .45 + Math.cos(a) * 45, h * .28 + Math.sin(a) * 45 - 18, w * .45 + Math.cos(a) * 82, h * .28 + Math.sin(a) * 60 + 18); g.stroke(); } g.fillStyle = '#fffaf0'; g.font = '800 46px ' + FONT; g.textAlign = 'center'; g.fillText('きみだけの島へ', w / 2, h * .93); g.restore(); }));
  pl(1.55, 1.08, 2.25, 1.86, -2.55, T(620, 432, (g, w, h) => { const q = g.createLinearGradient(0, 0, 0, h); q.addColorStop(0, '#5fb6e2'); q.addColorStop(1, '#c4e9f3'); g.fillStyle = q; rr(g, 0, 0, w, h, 14); g.fill(); g.save(); g.clip(); g.fillStyle = '#fff'; for (const [x, y, s] of [[120, 330, 1], [500, 300, 1.2], [430, 90, .7]]) for (const [a, b2, r] of [[0, 0, 42], [46, -14, 50], [94, 2, 38]]) { g.beginPath(); g.arc(x + a * s - 40, y + b2 * s, r * s, 0, 7); g.fill(); } g.translate(w * .48, h * .42); g.rotate(-.22); g.fillStyle = '#fff3dc'; g.beginPath(); g.ellipse(0, 0, 130, 38, 0, 0, 7); g.fill(); g.fillStyle = '#ee7a55'; g.beginPath(); g.ellipse(-6, -30, 60, 13, .1, 0, 7); g.fill(); g.beginPath(); g.moveTo(-128, -4); g.lineTo(-150, -66); g.lineTo(-92, -22); g.fill(); g.fillStyle = '#4fa8a4'; g.beginPath(); g.ellipse(6, 62, 86, 15, 0, 0, 7); g.fill(); g.strokeStyle = '#9fb0b4'; g.lineWidth = 7; for (const x of [-34, 40]) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x, 54); g.stroke(); } g.fillStyle = '#7cc7df'; for (const x of [-40, -8, 24, 66]) { g.beginPath(); g.arc(x, -5, 12, 0, 7); g.fill(); } g.restore(); g.fillStyle = '#fff'; g.font = '800 44px ' + FONT; g.textAlign = 'center'; g.fillText('ひとっとび！', w * .5, h * .92); }));
  pl(.35, .37, -1.638, 1.29, .395, T(180, 190, (g, w, h) => { g.fillStyle = '#fffaf0'; g.fillRect(0, 0, w, h); g.fillStyle = '#4fa39a'; g.fillRect(0, 0, w, 40); emblem(g, w / 2, 100, 44, '#f0a03a', '#fff'); g.fillStyle = '#cdbb9c'; g.fillRect(30, 158, w - 60, 8); }), .18);
  { const g = new THREE.BufferGeometry().copy(surf(12, 6, (u, v) => [-2.44 + u * .42, 1.60 - v * .27 * (1 - u * .0) - Math.sin(u * 3) * .02, .25 + Math.sin(u * 6) * .025, u, 1 - v])); add(g, lam({ side: THREE.DoubleSide, map: signTex(256, 160, (g, w, h) => { g.fillStyle = '#ee8250'; g.fillRect(0, 0, w, h); emblem(g, w / 2, h / 2, 60, '#fff3dc', '#ee8250'); }) }, {}), true, false); }
  makeTwins(); foxes[0].position.set(-.64, .53, -.70); foxes[0].rotation.y = .13; foxes[1].position.set(.64, .53, -.70); foxes[1].rotation.y = -.13; foxes.forEach(f => { f.scale.setScalar(1.06); recS.add(f); });
  // 写真を撮る所
  const bt = signTex(512, 512, (g, w, h) => { const q = g.createRadialGradient(w / 2, h * .45, 40, w / 2, h / 2, w * .7); q.addColorStop(0, '#fdf0d2'); q.addColorStop(1, '#f2c98c'); g.fillStyle = q; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.4)'; for (let i = 0; i < 40; i++) { const x = (i * 137) % w, y = (i * 211) % h; g.beginPath(); g.arc(x, y, 6 + (i % 3) * 4, 0, 7); g.fill(); } }); bt.wrapT = THREE.MirroredRepeatWrapping; { const g = surf(10, 24, (u, v) => { const a = v < .5 ? v * 2 : 1, t = v < .5 ? 0 : (v - .5) * 2; return [BOOTH - 5 + u * 10, t * 12, 14 - a * 16, u, v < .5 ? lerp(-.6, .42, v * 2) : lerp(.42, 1.9, t)]; }); add(g, lam({ map: bt, side: THREE.DoubleSide }, {}), false, true); const c = new Build(); cyl(c, BOOTH, .03, 0, .62, .66, .10, C(0xfff5e2), 0, 0, 48); cyl(c, BOOTH, -.02, 0, .70, .72, .08, tl, 0, 0, 48); add(c.geo(), matProp, true, true); }
  { // かがみの枠：手前に立てて、中をのぞく形にする
    mirror = new THREE.Group(); rm.add(mirror); const c = new Build(), ox = BOOTH, oy = .80, oz = .62, A = .74, Bb = .80, sup = a => { const q = Math.cos(a), w = Math.sin(a), k = 1 / Math.pow(Math.pow(Math.abs(q), 3) + Math.pow(Math.abs(w), 3), 1 / 3); return [q * k, w * k]; };
    c.add(surf(96, 14, (u, v) => { const [x, y] = sup(u * 6.283), a = v * 6.283, t = .062; return [ox + x * (A + Math.cos(a) * t), oy + y * (Bb + Math.cos(a) * t), oz + Math.sin(a) * t]; }), M4(), (v, n) => mix(wd, wl, n.y * .4 + .5)); c.add(surf(96, 8, (u, v) => { const [x, y] = sup(u * 6.283), a = v * 6.283, t = .016; return [ox + x * (A - .068 + Math.cos(a) * t), oy + y * (Bb - .068 + Math.cos(a) * t), oz + .02 + Math.sin(a) * t]; }), M4(), C(0xffe3a0));
    for (let i = 0; i < 5; i++) c.add(new THREE.SphereGeometry(1, 14, 10), M4(ox + Math.cos(i * 1.257 + .3) * .058, oy + Bb + .045 + Math.sin(i * 1.257 + .3) * .058, oz + .055, 0, 0, 0, .042, .042, .022), C(0xffffff)); c.add(new THREE.SphereGeometry(.032, 12, 10), M4(ox, oy + Bb + .045, oz + .075), C(0xf3b13c)); for (const s of [-1, 1]) for (const q of [0, 1]) leaf(c, LEAF_B, V3(ox + s * .09, oy + Bb + .03 - q * .02, oz + .05), V3(s, .25 - q * .6, .1).normalize(), V3(0, .1, 1).normalize(), .15, V3(0, 0, 1), C(0x7cc05a), .1, .3);
    const m = new THREE.Mesh(c.geo(), matProp2); m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; mirror.add(m); const gm = patch(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .13, depthWrite: false, side: THREE.DoubleSide }), {}); for (const [x, w] of [[-.42, .13], [-.24, .05]]) { const s = new THREE.Shape(); s.moveTo(x - .22, .0); s.lineTo(x - .22 + w, .0); s.lineTo(x + w + .16, .56); s.lineTo(x + .16, .56); s.closePath(); const q = new THREE.Mesh(new THREE.ShapeGeometry(s), gm); q.position.set(ox, oy + .04, oz + .01); q.renderOrder = 5; q.frustumCulled = false; mirror.add(q); }
  }
}
/* ============================================================
   14. 光と空
   ============================================================ */
const S = { sun: 0xfff0cf, si: 2.10, hs: 0xe6f0ff, hg: 0xc9c98a, hi: 1.42, dir: [-.66, 1.0, .40], a: 0x5aaef6, b: 0xb2e4fb, fog: 0xd6e8bc, fn: 17, ff: 66, rad: 3.4, exp: 1.10, far: .42, blur: 5, bloom: .12, sat: 1.04, vig: .06 };
const sun = new THREE.DirectionalLight(0xffffff, 2), hemi = new THREE.HemisphereLight(0xffffff, 0x88aa66, 1.4), SH = 14.5, SM = 2048, sunDir = V3(0, 1, 0);
sun.castShadow = true; sun.shadow.mapSize.set(SM, SM); Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 70 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03; { const f = sun.shadow.updateMatrices; sun.shadow.updateMatrices = function (l) { f.call(this, l); camera.layers.enableAll(); camera.layers.disable(HI); }; } scene.add(sun, sun.target, hemi);
const skyF = `
  float h1(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}float fb(vec2 p){float s=0.0,a=.5;for(int i=0;i<5;i++){s+=ns(p)*a;p=p*2.03+7.1;a*=.5;}return s;}
  vec3 skyC(vec2 q,vec3 a,vec3 b,float real,float t){float y=clamp((q.y-.70)/.30,0.0,1.0);vec3 c=mix(b,a,real>.5?pow(y,.7):smoothstep(0.0,1.0,y));
    if(real>.5){float d=fb(vec2(q.x*1.5+t*.004,q.y*5.0));float m=smoothstep(.50,.78,d);c=mix(c,mix(vec3(.72,.78,.84),vec3(1.0,.985,.95),smoothstep(.45,.8,fb(vec2(q.x*1.5+.06+t*.004,q.y*5.0+.12)))),m*.85);}
    else{for(int i=0;i<5;i++){float f=float(i);vec2 o=vec2(mod(h1(vec2(f,1.0))*3.0+t*.003,3.0)-.5,.80+h1(vec2(f,2.0))*.17);vec2 p=(q-o)/vec2(.15+h1(vec2(f,3.0))*.13,.0085+h1(vec2(f,4.0))*.006);p.y+=p.x*.35;float m=smoothstep(1.0,.25,length(p)+.25*(ns(q*vec2(30.0,90.0)+f)-.5));c=mix(c,mix(vec3(.93,.90,.98),vec3(1.0),smoothstep(-.4,.4,p.y))*cl,m*.72);}}
    return c;}`;
const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { a: WU.uSkyA, b: WU.uSkyB, real: { value: 0 }, uTime: U.uTime, asp: { value: 1 }, cl: { value: V3(1, 1, 1) } }, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,1.0,1.0);}', fragmentShader: 'varying vec2 u;uniform vec3 a,b,cl;uniform float real,uTime,asp;' + skyF + 'void main(){vec3 c=skyC(vec2(u.x*asp,u.y),a,b,real,uTime);gl_FragColor=vec4(c,1.0);}' })); sky.frustumCulled = false; sky.renderOrder = -1000; sky.layers.set(LOCAL); sky.onBeforeRender = () => { camera.layers.enableAll(); camera.layers.disable(LOD); camera.layers.disable(SHA); }; scene.add(sky);
sun.color.set(S.sun); sun.intensity = S.si; hemi.color.set(S.hs); hemi.groundColor.set(S.hg); hemi.intensity = S.hi; sunDir.set(...S.dir).normalize(); sun.shadow.radius = S.rad; scene.fog.color.set(S.fog); scene.fog.near = S.fn; scene.fog.far = S.ff; U.uSun.value.copy(sunDir); U.uSunC.value.set(S.sun).multiplyScalar(S.si / Math.PI); WU.uSkyA.value.set(S.a); WU.uSkyB.value.set(S.b); WU.fogColor.value.set(S.fog); WU.uFog.value.set(S.fn, S.ff);

/* ============================================================
   15. 仕上げ（ぼかし・光のにじみ・色）
   ============================================================ */
const mainRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
const halfRT = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false })), quarRT = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), fsGeo = new THREE.BufferGeometry(); fsGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); const fsMesh = new THREE.Mesh(fsGeo); fsMesh.frustumCulled = false; const fsScene = new THREE.Scene(); fsScene.add(fsMesh);
const PU = { tC: { value: null }, tD: { value: null }, tB: { value: null }, tG: { value: null }, px: { value: new THREE.Vector2() }, foc: { value: 15 }, nr: { value: 0 }, fr: { value: 0 }, bl: { value: 8 }, gd: { value: new THREE.Vector2() }, exp_: { value: 1 }, tm: { value: 0 }, bloom: { value: .1 }, sat: { value: 1 }, vig: { value: 0 }, time: U.uTime, zf: { value: 90 }, zn: { value: 1 }, star: { value: 0 }, asp: sky.material.uniforms.asp };
const fs = f => new THREE.ShaderMaterial({ uniforms: PU, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u;void main(){u=position.xy*.5+.5;gl_Position=vec4(position.xy,0.0,1.0);}', fragmentShader: `varying vec2 u;uniform sampler2D tC,tD,tB,tG;uniform vec2 px,gd;uniform float foc,nr,fr,bl,exp_,tm,bloom,sat,vig,time,zf,zn,star,asp;
  float lz(vec2 p){float d=texture2D(tD,p).r;return zn*zf/(zf-d*(zf-zn));}
  vec3 ok(vec3 c){return c.r>=0.0&&c.g>=0.0&&c.b>=0.0&&c.r<1e4?min(c,vec3(12.0)):vec3(-1.0);}
  float coc(float z,float y){float n=nr*pow(smoothstep(.44,-.06,y),1.6)*.55;return n>.0?-n:fr*clamp((z-foc-2.0)/17.0,0.0,1.0);}\n` + f });
const mPre = fs(`void main(){vec3 c=vec3(0);float w=0.0,m=0.0;for(int i=0;i<4;i++){vec2 o=vec2(float(i-(i/2)*2)-.5,float(i/2)-.5)*px;vec3 q=ok(texture2D(tC,u+o).rgb);if(q.r>=0.0){c+=min(q,vec3(6.0));w+=1.0;}m+=coc(lz(u+o),u.y);}
  if(w<.5)for(int i=0;i<8;i++){float a=float(i)*.7854;vec3 q=ok(texture2D(tC,u+vec2(cos(a),sin(a))*px*6.0).rgb);if(q.r>=0.0){c+=min(q,vec3(6.0));w+=1.0;}}   // まわりの色でうめる（黒い穴にしない）
  gl_FragColor=vec4(c/max(w,1.0),m*.25);}`);
const mBlur = fs(`void main(){vec4 c0=texture2D(tC,u);vec3 s=c0.rgb;float w=1.0,a0=abs(c0.a),mx=a0;
  for(int i=1;i<${touchDev ? 20 : 30};i++){float r=sqrt(float(i)/${touchDev ? 19 : 29}.0),a=float(i)*2.39996;vec2 o=vec2(cos(a),sin(a))*r;vec4 q=texture2D(tC,u+o*bl*px);float k=q.a<0.0?-q.a:min(q.a,max(a0,q.a*.0+a0));float g=smoothstep(r-.07,r+.02,q.a<0.0?-q.a:k)*step(.02,k);s+=q.rgb*g;w+=g;if(q.a<0.0)mx=max(mx,-q.a*g);}
  gl_FragColor=vec4(s/w,mx);}`);
const mPost = fs('void main(){vec4 c=texture2D(tC,u);float r=1.6*clamp(c.a,0.0,1.0);vec4 s=c*2.0;for(int i=0;i<8;i++){float a=float(i)*.7854;s+=texture2D(tC,u+vec2(cos(a),sin(a))*px*r);}gl_FragColor=vec4(s.rgb*.1,c.a);}');
const mBright = fs('void main(){vec3 c=vec3(0);for(int i=0;i<4;i++)c+=texture2D(tC,u+(vec2(float(i-(i/2)*2),float(i/2))-.5)*2.0*px).rgb;c*=.25;float l=dot(c,vec3(.3,.6,.1));gl_FragColor=vec4(min(c,vec3(4.0))*smoothstep(.55,1.3,l),1.0);}');
const mGau = fs('void main(){vec3 c=vec3(0);float w=0.0;for(int i=-7;i<8;i++){float f=float(i),k=exp(-f*f/18.0);c+=texture2D(tC,u+gd*px*f*1.6).rgb*k;w+=k;}gl_FragColor=vec4(c/w,1.0);}');
const mFin = fs(`float h1(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
  vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.0,1.0);}
  void main(){vec4 b=texture2D(tB,u);vec3 c=ok(texture2D(tC,u).rgb);if(c.r<0.0)c=b.rgb;float k=max(b.a,abs(coc(lz(u),u.y)));c=mix(c,b.rgb,smoothstep(.05,.42,k));
  if(star>.01&&texture2D(tD,u).r>.99999){vec2 g=vec2(u.x*asp,u.y)*46.0,i=floor(g),f=fract(g)-.5;float h=h1(i),s=step(.86,h)*smoothstep(.15,.03,length(f-(vec2(h1(i+7.0),h1(i+3.0))-.5)*.6));c+=vec3(.8,.88,1.0)*s*star*(.3+.7*fract(h*77.0))*(.75+.25*sin(time*(1.0+h*2.0)+h*40.0));}   // 星（ぼかしの後に足すので、くっきりする）
  c+=texture2D(tG,u).rgb*bloom;c*=exp_;
  if(tm>.5)c=aces(c*.86);else{vec3 t=max(c-.72,0.0);c=min(c,vec3(.72))+t/(1.0+t/.30);}
  c=mix(c*12.92,1.055*pow(max(c,vec3(.0031308)),vec3(1.0/2.4))-.055,step(vec3(.0031308),c));
  float l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,sat);vec2 q=u-.5;c*=1.0-vig*smoothstep(.12,.55,dot(q,q)*1.15);
  c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.0;gl_FragColor=vec4(c,1.0);}`);
function pass(m, src, dst, w, h) { PU.tC.value = src; PU.px.value.set(1 / w, 1 / h); fsMesh.material = m; renderer.setRenderTarget(dst); renderer.render(fsScene, fsCam); }

PU.nr.value = 0; PU.fr.value = S.far; PU.exp_.value = S.exp; PU.tm.value = 0; PU.bloom.value = S.bloom; PU.sat.value = S.sat; PU.vig.value = S.vig;
/* ============================================================
   16. 操作
   ============================================================ */
const keys = new Set(), stick = { id: null, x0: 0, y0: 0, x: 0, y: 0 }, elS = $('#stick'), knob = $('#stick i'), help = $('#help');
let mode = 'title', flyOK = false, hop = null, uiLock = 0; const canMove = () => roaming() && !uiLock && !hop;
const KEY = { KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', ShiftLeft: 's', ShiftRight: 's' };
addEventListener('keydown', e => { if (e.target.matches && e.target.matches('input,select')) return; const k = KEY[e.code]; if (k && roaming() && !uiLock) { keys.add(k); e.preventDefault(); } }); addEventListener('keyup', e => { const k = KEY[e.code]; if (k) keys.delete(k); });
const release = () => { keys.clear(); stick.id = null; stick.x = stick.y = 0; elS.style.display = 'none'; }; addEventListener('blur', release); document.addEventListener('visibilitychange', release);
canvas.addEventListener('pointerdown', e => { if (stick.id !== null || !roaming() || uiLock) return; stick.id = e.pointerId; stick.x0 = e.clientX; stick.y0 = e.clientY; stick.x = stick.y = 0; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} elS.style.display = 'block'; elS.style.left = e.clientX + 'px'; elS.style.top = e.clientY + 'px'; knob.style.transform = ''; });
canvas.addEventListener('pointermove', e => { if (e.pointerId !== stick.id) return; let dx = (e.clientX - stick.x0) / 50, dy = (e.clientY - stick.y0) / 50; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; } stick.x = dx; stick.y = dy; knob.style.transform = `translate(${dx * 42}px,${dy * 42}px)`; });
for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, e => { if (e.pointerId === stick.id) { stick.id = null; stick.x = stick.y = 0; elS.style.display = 'none'; } });
for (const ev of ['contextmenu', 'selectstart', 'dblclick', 'gesturestart', 'dragstart']) document.addEventListener(ev, e => { if (!e.target.closest || !e.target.closest('input')) e.preventDefault(); });
document.addEventListener('touchmove', e => { if (!e.target.closest('.scroll,input[type=range]')) e.preventDefault(); }, { passive: false });
let lastTap = 0; document.addEventListener('touchend', e => { const n = performance.now(); if (n - lastTap < 320 && !e.target.closest('button,a,input,select,label,#talk')) e.preventDefault(); lastTap = n; }, { passive: false });

/* ============================================================
   16-2. コントローラー
   ボタンは位置で読む（右＝A、下＝B、上＝X、左＝Y）。ちがう時は、設定で入れかえる
   ============================================================ */
const PA_ = 'mujin_pad', pad = { on: false, id: '', lx: 0, ly: 0, mag: 0, ry: 0, run: false, old: [], dir: '', rep: 0, sel: null, ab: false, xy: false, pitch: 0 }, padH = { panel: {}, menu: {}, confirm: {}, ask: {}, title: {} };
try { const v = JSON.parse(localStorage.getItem(PA_)); if (v) { pad.ab = v.ab === true; pad.xy = v.xy === true; } } catch (_) {}
const padSave = () => { try { localStorage.setItem(PA_, JSON.stringify({ ab: pad.ab, xy: pad.xy })); } catch (_) {} };
/* いま使っている操作（pad・touch・key）と、その呼び方 */
const inp = () => pad.on ? 'pad' : touchDev ? 'touch' : 'key';
const HOW = { act: { pad: 'Aボタン', touch: '右下のボタン', key: 'Eキー' }, pick: { pad: 'Yボタン', touch: '右下のボタン', key: 'Eキー' }, bag: { pad: 'Xボタン', touch: '右上のかばんボタン', key: 'Iキー' }, phone: { pad: 'ZLボタン', touch: '右上のスマホボタン', key: 'Pキー' }, tool: { pad: '十字キーの左右', touch: '手のボタン', key: 'Rキー' }, move: { pad: 'Lスティック', touch: '画面のスライド', key: 'WASDか矢印キー' } }, how = k => HOW[k][inp()];
function helpText() { help.textContent = pad.on ? 'Lスティックで歩く　Bを押しながらで走る' : touchDev ? '画面をスライドして歩く（大きく動かすと走る）' : 'WASD / 矢印キーで歩く　Shiftで走る'; } helpText();
function setPad(on) {
  if (pad.on === on) return; pad.on = on; document.body.classList.toggle('pad', on); helpText(); hudDirty = true; hintKey = '';
  if (on) { release(); const a = document.activeElement; if (a && a !== document.body && !a.matches('input[type=text]')) a.blur(); } else { select(null); pad.mag = pad.ry = 0; pad.run = false; }
}
addEventListener('pointerdown', () => setPad(false), { capture: true, passive: true }); addEventListener('keydown', () => setPad(false), { capture: true });
/* いちばん手前の画面。会話だけの時や、歩いている時は null */
const vis = q => q.classList.contains('on');
function uiLayer() {
  for (const [id, h] of [['confirm', 'confirm'], ['menu', 'menu'], ['panel', 'panel'], ['ask', 'ask']]) { const e = $('#' + id); if (vis(e)) return { id, e, h: padH[h] }; }
  return mode === 'title' && vis($('#title')) ? { id: 'title', e: $('#go'), h: padH.title } : null;
}
const FOCUS = 'button:not(:disabled),input[type=range],input[type=checkbox],[data-nav]';
const choices = e => [...e.querySelectorAll(FOCUS)].filter(q => !q.hidden && q.offsetParent !== null && q.getClientRects().length);
function select(q) { if (pad.sel === q) return; if (pad.sel) pad.sel.classList.remove('sel'); pad.sel = q; if (q) { q.classList.add('sel'); if (q.scrollIntoView) q.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } }
function keepSel(L) { if (L.h.free) { select(null); return; } if (pad.sel && L.e.contains(pad.sel) && pad.sel.offsetParent !== null && !pad.sel.disabled) return; const c = choices(L.e); select(L.e.querySelector('[data-first]') || c.find(q => q.classList.contains('on')) || c[0] || null); }
/* 押した方向にある、いちばん近いものへ移る */
function moveSel(L, d) {
  keepSel(L); const a = pad.sel; if (!a) return; if (a.type === 'range' && (d === 'l' || d === 'r')) { a.value = +a.value + (d === 'r' ? 5 : -5); a.dispatchEvent(new Event('input')); sfx('move'); return; }
  const R = a.getBoundingClientRect(), ax = (R.left + R.right) / 2, ay = (R.top + R.bottom) / 2, v = d === 'u' || d === 'd', sg = d === 'd' || d === 'r' ? 1 : -1; let best = null, bs = 1e9;
  for (const q of choices(L.e)) { if (q === a) continue; const r = q.getBoundingClientRect(), dx = (r.left + r.right) / 2 - ax, dy = (r.top + r.bottom) / 2 - ay, f = (v ? dy : dx) * sg, gap = v ? Math.max(r.left - R.right, R.left - r.right, 0) : Math.max(r.top - R.bottom, R.top - r.bottom, 0), s = f + gap * 4 + Math.abs(v ? dx : dy) * .6; if (f < 4 || (!v && gap > 0)) continue; if (s < bs) { bs = s; best = q; } }
  if (best) { select(best); sfx('move'); }
}
/* ボタンを押した瞬間 */
function padPress(b) {
  if (vis($('#fade')) || !$('#loading').classList.contains('off')) return; const L = uiLayer();
  if (L) {
    if (L.h[b]) { L.h[b](); return; } if (b === 'plus') { if (L.id === 'title' || L.id === 'ask' || L.id === 'panel') openMenu(); return; }
    if (b === 'A') { keepSel(L); const q = pad.sel; if (q) q.click(); } else if (b === 'B' && L.id === 'ask') { const c = choices(L.e); if (c.length) { select(c[c.length - 1]); sfx('move'); } } return;
  }
  if (talkTap && (b === 'A' || b === 'B')) { talkTap(); return; } if (vis($('#skip'))) { if (b === 'Y') $('#skip').click(); return; } if (b === 'plus') { openMenu(); return; }
  if (!roaming() || uiLock) return; if (placing) { if (b === 'A') doAct(); else if (b === 'B') cancelPlace(); return; }
  if (b === 'A') runAct(acts.main); else if (b === 'Y') runAct(acts.pick); else if (b === 'X') openBag(); else if (b === 'ZL') openPhone(); else if (b === 'minus') askQuit();
}
function padDir(d) { if (vis($('#fade'))) return; const L = uiLayer(); if (!L) return; if (L.h.dir) L.h.dir(d); else moveSel(L, d); }
function stepPad(dt) {
  let g = null; try { for (const q of navigator.getGamepads ? navigator.getGamepads() : []) if (q && q.connected !== false && q.buttons.length > 9 && (!g || q.timestamp > g.timestamp)) g = q; } catch (_) {}
  if (!g) { if (pad.id) { pad.id = ''; pad.old = []; setPad(false); } return; } pad.id = g.id || 'pad';
  const dn = i => !!g.buttons[i] && (g.buttons[i].pressed || g.buttons[i].value > .5), ax = i => { const v = g.axes[i] || 0; return isFinite(v) ? v : 0; }, B = { A: pad.ab ? 0 : 1, B: pad.ab ? 1 : 0, X: pad.xy ? 2 : 3, Y: pad.xy ? 3 : 2, L: 4, R: 5, ZL: 6, minus: 8, plus: 9 }, now = g.buttons.map((_, i) => dn(i)), lx = ax(0), ly = ax(1), lm = Math.hypot(lx, ly), first = !pad.old.length && mode !== 'title';   // つないだ瞬間の1回は数えない（タイトルだけは、そのまま始まる）
 
  if (now.some(Boolean) || lm > .4 || Math.hypot(ax(2), ax(3)) > .4) { if (!pad.on) { setPad(true); unlockAudio(); if (!pad.told) setTimeout(() => { if (pad.on && !pad.told && (!AC || AC.state !== 'running')) { pad.told = true; toast('音が出ない時は、画面を1回タップしてね', 4600); } }, 1500); } }
  if (!pad.on) { pad.old = now; return; }
  pad.lx = lm > .2 ? lx / lm : 0; pad.ly = lm > .2 ? ly / lm : 0; pad.mag = lm > .2 ? clamp((lm - .15) / .7, .3, 1) : 0; pad.run = now[B.B]; pad.ry = Math.abs(ax(3)) > .22 ? ax(3) : 0;
  const was = pad.old; pad.old = now; if (!first && !uiLayer() && toolFree()) { for (const [i, f] of [[14, () => cycleTool(-1)], [15, () => cycleTool(1)], [13, () => setHold(-1)]]) if (now[i] && !was[i]) f(); } for (const k in B) if (now[B[k]] && !was[B[k]] && !first) padPress(k);
  const d = now[12] ? 'u' : now[13] ? 'd' : now[14] ? 'l' : now[15] ? 'r' : lm > .55 ? Math.abs(lx) > Math.abs(ly) ? lx > 0 ? 'r' : 'l' : ly > 0 ? 'd' : 'u' : ''; if (d !== pad.dir) { pad.dir = d; pad.rep = .36; if (d) padDir(d); } else if (d && (pad.rep -= dt) < 0) { pad.rep = .11; padDir(d); }
  const L = uiLayer(); if (L) keepSel(L); else select(null); padHints(L);
}
/* コントローラーの時だけ出す、ボタンの案内 */
let hintKey = ''; const pk = (b, t) => `<span><kbd class="k${b.length > 1 && b !== '＋' && b !== '−' ? ' w' : ''} k${b}">${b}</kbd>${t}</span>`;
function padHints(L) {
  const F = roaming() && !uiLock && !L, a = [], t = []; if (F) { if (placing) a.push(['A', placing.label], ['B', 'やめる']); else { if (acts.pick) a.push(['Y', acts.pick.label]); if (acts.main) a.push(['A', acts.main.label]); t.push(['X', 'もちもの']); if (hasPhone()) t.push(['ZL', 'スマホ']); if (axes().length && mode === 'play') t.push(['十字', '道具']); t.push(['＋', '設定']); } } else if (!L && vis($('#skip'))) a.push(['Y', 'とばす']);
  const k = JSON.stringify([a, t]); if (k === hintKey) return; hintKey = k; $('#padact').innerHTML = a.map(q => pk(...q)).join(''); $('#padtop').innerHTML = t.map(q => pk(...q)).join('');
}

/* ============================================================
   17. 動き（歩き方・走り方は見本と同じ）
   ============================================================ */
const RAD = .27, DIRS = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
function collide() {
  const cols = ROOM ? ROOM.cols : colliders;
  for (let it = 0; it < 3; it++) {
    if (!ROOM && !march && !P.auto) for (const n of npcs) if (n.on && Math.abs(n.y - P.y) < .8) { const dx = P.x - n.x, dz = P.z - n.z, d = Math.hypot(dx, dz), r = .30 + RAD; if (d < r && d > 1e-5) { P.x += dx / d * (r - d); P.z += dz / d * (r - d); } }
    for (const c of cols) { const dx = P.x - c[0], dz = P.z - c[1]; if (dx > 2 || dx < -2 || dz > 2 || dz < -2) continue; const r = c[2] + RAD - .06, d = Math.hypot(dx, dz); if (d < r && d > 1e-5) { P.x += dx / d * (r - d); P.z += dz / d * (r - d); } }
    let px = 0, pz = 0, n = 0; for (const [a, b] of DIRS) if (zone(P.x + a * RAD, P.z + b * RAD) !== P.lv) { px -= a; pz -= b; n++; }
    if (!n) break; const l = Math.hypot(px, pz); if (l < 1e-4) return false; const k = Math.min(.05, .012 * n + .008); P.x += px / l * k; P.z += pz / l * k;
  }
  return zone(P.x, P.z) === P.lv;
}
/* 確認用：川や崖に向かって歩き続けると、とびこえる */
const freeAt = (x, z) => { const q = zone(x, z); if (q < 0) return -1; for (const [a, b] of DIRS) if (zone(x + a * .36, z + b * .36) !== q) return -1; for (const c of colliders) if (Math.hypot(x - c[0], z - c[1]) < c[2] + RAD) return -1; return q; };
let stuck = 0; function tryHop(dt, mag, ix, iz, real) {
  if (!flyOK || ROOM || !mag || real > .9) { stuck = 0; return; } stuck += dt; if (stuck < .16) return; stuck = 0;
  for (let d = .9; d < 7.5; d += .2) { const x = P.x + ix * d, z = P.z + iz * d, q = freeAt(x, z); if (q < 0) continue; let same = q === P.lv; if (same) for (let e = .3; e < d; e += .2) if (zone(P.x + ix * e, P.z + iz * e) !== q) { same = false; break; } if (same) continue; hop = { x0: P.x, z0: P.z, y0: P.y, x, z, y: groundY(x, z), lv: q, t: 0, T: .42 + d * .055 }; P.vx = P.vz = 0; sfx('hop'); return; }
}
function stepHop(dt) { const h = hop; h.t += dt; const a = Math.min(1, h.t / h.T); P.x = lerp(h.x0, h.x, a); P.z = lerp(h.z0, h.z, a); P.y = lerp(h.y0, h.y, a) + Math.sin(a * Math.PI) * (.9 + Math.max(0, h.y - h.y0) * .35); player.position.set(P.x, P.y, P.z); const L = [body.legL, body.legR]; L[0][0].rotation.x = -.7; L[1][0].rotation.x = .5; L[0][1].rotation.x = .8; L[1][1].rotation.x = .9; body.armL[0].rotation.set(-.4, 0, -1.5); body.armR[0].rotation.set(-.4, 0, 1.5); if (a >= 1) { P.lv = h.lv; P.y = h.y; hop = null; sfx('land'); for (let i = 0; i < 4; i++) puff(P.x, P.y, P.z); } }
let blink = 2, stepSide = 0;
/* お話の中で、主人公を歩かせる */
const walkP = (x, z, v = .9) => new Promise(r => { if (P.auto) P.auto.done(); P.auto = { x, z, v, t: 9, done: r }; });
function stepPlayer(dt) {
  let ix = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0), iz = (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0), mag = Math.hypot(ix, iz), run = keys.has('s'); if (!canMove()) mag = 0;
  if (P.auto) { const o = P.auto; ix = o.x - P.x; iz = o.z - P.z; const l = Math.hypot(ix, iz); o.t -= dt; if (l < .10 || o.t < 0) { P.auto = null; ix = iz = mag = 0; o.done(); } else { ix /= l; iz /= l; mag = o.v * clamp(l / .35, .4, 1); run = false; } }
  else if (mag) { ix /= mag; iz /= mag; mag = 1; } else if (pad.on && pad.mag && canMove()) { ix = pad.lx; iz = pad.ly; mag = pad.mag; run = pad.run; if (run) mag = Math.max(mag, .8); } else if (stick.id !== null && canMove()) { mag = Math.hypot(stick.x, stick.y); if (mag > .18) { ix = stick.x / mag; iz = stick.y / mag; run = mag > .92; mag = clamp((mag - .1) / .7, .35, 1); } else mag = 0; }
  if (mag) help.classList.add('off');
  const sp = mag * (run ? 5.1 : 3.0), k = 1 - Math.exp(-dt * (mag ? 13 : 16)); P.vx = lerp(P.vx, ix * sp, k); P.vz = lerp(P.vz, iz * sp, k);
  const n = Math.max(1, Math.ceil(Math.hypot(P.vx, P.vz) * dt / .06)), sx0 = P.x, sz0 = P.z;
  for (let i = 0; i < n; i++) { const ox = P.x, oz = P.z; P.x += P.vx * dt / n; P.z += P.vz * dt / n; if (!collide()) { P.x = ox; P.z = oz; break; } }
  tryHop(dt, mag, ix, iz, Math.hypot(P.x - sx0, P.z - sz0) / Math.max(dt, 1e-4));
  const real = Math.hypot(P.x - sx0, P.z - sz0) / Math.max(dt, 1e-4); P.sp = lerp(P.sp, real, 1 - Math.exp(-dt * 14));
  if (mag) { const t = Math.atan2(ix, iz); let d = (t - P.dir) % 6.2832; if (d > Math.PI) d -= 6.2832; if (d < -Math.PI) d += 6.2832; P.dir += d * (1 - Math.exp(-dt * 13)); P.turn = lerp(P.turn || 0, clamp(d, -1, 1), .2); } else if (uiLock && P.face !== undefined) { let d = (P.face - P.dir) % 6.2832; if (d > Math.PI) d -= 6.2832; if (d < -Math.PI) d += 6.2832; P.dir += d * (1 - Math.exp(-dt * 9)); P.turn = 0; } else P.turn = lerp(P.turn || 0, 0, .15);
  const w = clamp(P.sp / 2.6, 0, 1), rr = clamp((P.sp - 3.2) / 1.7, 0, 1); P.t += dt * (P.sp > .15 ? 3.4 + P.sp * 2.15 : 0); const s = Math.sin(P.t), c = Math.cos(P.t), t = U.uTime.value, idle = 1 - w;
  { const gy = groundY(P.x, P.z); P.y = P.snap ? gy : lerp(P.y, gy, 1 - Math.exp(-dt * 18)); P.snap = false; } player.position.set(P.x, P.y, P.z); player.rotation.y = P.dir;
  const sw = lerp(.62, .98, rr) * w, leg = (L, q, qc) => { L[0].rotation.x = -q * sw; L[1].rotation.x = Math.max(0, qc) * lerp(.7, 1.35, rr) * w; }; leg(body.legL, s, -c); leg(body.legR, -s, c);
  const as = lerp(.6, 1.2, rr) * w; body.armL[0].rotation.set(s * as, 0, -.34 - .1 * rr + Math.sin(t * 1.9) * .02 * idle); body.armR[0].rotation.set(-s * as, 0, .34 + .1 * rr - Math.sin(t * 1.9) * .02 * idle); body.armL[1].rotation.x = body.armR[1].rotation.x = -.18 - rr * 1.15 - w * .22;
  body.root.position.y = Math.abs(c) * lerp(.028, .06, rr) * w - .012 * w; body.root.rotation.set(lerp(.05, .3, rr) * w, 0, -(P.turn || 0) * .16 * w); body.hip.rotation.y = s * .1 * w; body.hip.scale.set(1 + Math.sin(t * 1.9) * .006 * idle, 1 + Math.sin(t * 1.9) * .013 * idle, 1);
  body.head.rotation.set(-.1 * rr + Math.sin(t * 1.9 - .6) * .018 * idle + Math.abs(s) * .03 * w, -s * .07 * w + Math.sin(t * .5) * .16 * idle * sstep(.2, .8, Math.sin(t * .23)), Math.sin(P.t) * .035 * w);
  blink -= dt; if (blink < 0) blink = 1.8 + Math.random() * 3; const f = texFace[blink < .13 ? 1 : 0]; if (body.face.material.map !== f) body.face.material.map = f;
  const side = s > 0 ? 1 : 0; if (side !== stepSide) { stepSide = side; if (w > .25) footstep(rr); if (rr > .35) puff(P.x - Math.sin(P.dir) * .16, P.y, P.z - Math.cos(P.dir) * .16); }
}
/* 木かげに入ったら、キャラ全体をやわらかく暗くする */
function stepShade(dt) { let k = 0; for (const t of TREES) { if (Math.abs(t[0] - P.x) > 7 || Math.abs(t[1] - P.z) > 7) continue; for (const [y, R] of [[1.9, 1.35], [2.75, .85]]) { const h = (y - .7 + t[5] - P.y) / sunDir.y; if (h < 0) continue; const dx = P.x + sunDir.x * h - t[0], dz = P.z + sunDir.z * h - t[1]; k = Math.max(k, 1 - sstep(R - .35, R + .1, Math.hypot(dx, dz))); } } uShade.value = lerp(uShade.value, k, 1 - Math.exp(-dt * 12)); }
const camT = V3(P.x, .75, P.z - .7); let camInit = false, focus = 15, tilt = .5;
function aimSun(x, y, z) { // 影の中心を影画像のマス目にそろえる（影のちらつき防止）
  const zA = sunDir, xA = V3(0, 1, 0).cross(zA).normalize(), yA = zA.clone().cross(xA), tx = 2 * SH / SM, o = V3(x, y, z), a = Math.round(o.dot(xA) / tx) * tx, b = Math.round(o.dot(yA) / tx) * tx, c = o.dot(zA); o.set(0, 0, 0).addScaledVector(xA, a).addScaledVector(yA, b).addScaledVector(zA, c); sun.target.position.copy(o); sun.position.copy(o).addScaledVector(zA, 34); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
}
function stepCamera(dt) {
  // 手前の崖にかくれる時は、少し上から見る
  let hid = 0; for (const d of [.7, 1.4, 2.2, 3]) { const q = zone(P.x, P.z + d), h = fld(ISLE.S2, P.x, P.z + d) > .5 ? 2 * H : fld(ISLE.S1, P.x, P.z + d) > .5 ? H : 0; if (h - P.y > .8 && !hop) hid = 1; void q; }
  if (pad.ry && !uiLock) pad.pitch = clamp(pad.pitch - pad.ry * dt * .75, -.15, .32); const tl = hid ? 1.02 : .5 + pad.pitch;   // 右スティックの上下で、少しだけ見おろし・見あげができる
  tilt = lerp(tilt, tl, 1 - Math.exp(-dt * (hid ? 3.2 : 6)));
  const asp = camera.aspect, port = clamp((1.15 - asp) / .65, 0, 1), dist = lerp(15.2, 17.5, port), k = camInit ? 1 - Math.exp(-dt * 7) : 1; const ky = camInit ? 1 - Math.exp(-dt * 5) : 1; if (!camInit) { tilt = tl; camD = dist; } camInit = true;
  if (shot) { shotCamera(dt, asp); return; }
  camT.x = lerp(camT.x, P.x, k); camT.z = lerp(camT.z, P.z - .7, k); camT.y = lerp(camT.y, (hop ? lerp(hop.y0, hop.y, Math.min(1, hop.t / hop.T)) : P.y) + .85, ky);
  camD = Math.abs(camD - dist) < .02 ? dist : lerp(camD, dist, 1 - Math.exp(-dt * 5)); placeCamera(camD); }
/* 会話や演出の時のカメラ：話している人たちが、会話ボックスの上に収まるように */
function shotCamera(dt, asp) { const q = shot, d = Math.max(q.d, q.w / (Math.tan(camera.fov * Math.PI / 360) * asp)), k = q.cut ? 1 : 1 - Math.exp(-dt * 4.2); q.cut = 0; camD = lerp(camD, d, k); tilt = lerp(tilt, q.a, k); camT.x = lerp(camT.x, q.x, k); camT.z = lerp(camT.z, q.z, k); camT.y = lerp(camT.y, q.y - d * .09, k); placeCamera(camD); }
function placeCamera(dist) {
  camera.position.set(camT.x, camT.y + Math.sin(tilt) * dist, camT.z + Math.cos(tilt) * dist); camera.lookAt(camT); camera.updateMatrixWorld(); U.uBendZ.value = camT.z; U.uPlayer.value.set(P.x, P.y, P.z); focus = dist - .5; aimSun(camT.x, camT.y - .85, camT.z - 3.5);
}
/* 遠くのものをしまう。プレイヤーを隠す木は透かす */
const preM = [patch(new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }), { wind: .012, windFrom: 1.2 }), patch(new THREE.MeshBasicMaterial({ colorWrite: false }), {})]; let wide = 0;
function stepCull(cx, cz) {
  for (const c of cullables) c.m.visible = wide || (!c.flyOnly && c.x1 > cx - 24 && c.x0 < cx + 24 && c.z1 > cz - (c.zf || 38) && c.z0 < cz + 11 && !(shot && c.palm && c.z1 - 1.5 > shot.z + .3 && c.x1 > cx - 6 && c.x0 < cx + 6));   // 会話中は、手前のヤシの木をかくす
  for (const t of allTrees) { const dx = Math.abs(t.x - cx), dz = t.z - cz, far = wide || dz < -8.5 || dx > 12.5; t.g.visible = wide || (dx < 23 && dz > -30 && dz < 11); const st = far ? 1 : 0; if (st !== t.st) { t.st = st; t.l.visible = !far; t.lo.layers.set(far ? LOCAL : t.base); if (far && t.base === LOD) t.lo.layers.enable(LOD); } const c = !wide && dx < 18 && dz > -20; if (c !== t.c) { t.c = c; t.g.children.forEach(m => { if (m !== t.l) m.castShadow = c; }); } }
}
function stepFade(dt) {
  for (const q of fadeables) {
    const dx = Math.abs(q.x - P.x), dz = q.z - P.z, ev = shot && mode === 'play', near = ev ? q.z - shot.z > .9 && q.z - shot.z < camD && Math.abs(q.x - shot.x) < shot.w + 1.2 : mode === 'play' && dz > .35 && dz < 5.0 && dx < (q.w || 1.45) && q.y > P.y - .5, to = near ? ev ? .1 : .3 : 1; q.f = Math.abs(q.f - to) < .01 ? to : lerp(q.f, to, 1 - Math.exp(-dt * 9)); paintFade(q);
  }
}
function paintFade(q) {
    for (const m of q.parts) {
      if (q.f < 1) { if (!m.userData.fm) { const o = m.material, f = o.clone(); f.onBeforeCompile = o.onBeforeCompile; f.customProgramCacheKey = o.customProgramCacheKey; f.transparent = true; const p = new THREE.Mesh(m.geometry, o === matLeafA || o === matFruitA ? preM[0] : preM[1]); p.frustumCulled = false; p.renderOrder = 5; p.layers.set(LOCAL); m.add(p); m.userData = { o, fm: f, p }; } const u = m.userData; u.fm.opacity = q.f; m.material = u.fm; m.renderOrder = 6; u.p.visible = true; }
      else if (m.userData.p && m.userData.p.visible) { m.material = m.userData.o; m.renderOrder = 0; m.userData.p.visible = false; }
    }
}
/* 初めて出る時に引っかからないよう、島の全部と透かし用の質感を、まっ白な画面の裏で一度描いておく */
function warmUp() {
  const t = fadeables.find(q => q.parts.length > 2) || fadeables[0], w0 = wide; stepCamera(.016); wide = 1; stepCull(camT.x, camT.z); puffs.forEach(p => { p.m.visible = true; }); if (t) { t.f = .5; paintFade(t); } const tn = put(world, tentShape('me'), matProp2, true, true), tq = { f: .5, parts: [tn] }, fv = fire && fire.fg.visible; paintFade(tq); if (fire) fire.fg.visible = true; npcs.forEach(n => { n.g.visible = true; }); stepTents(0, 0, 0); drawDrops();
  draw(); wide = w0; puffs.forEach(p => { p.m.visible = p.t < .5; }); if (t) { t.f = 1; paintFade(t); } world.remove(tn); if (fire) fire.fg.visible = fv; stepNPC(0); stepTents(0, camT.x, camT.z); stepCull(camT.x, camT.z); draw();
}
function stepPuffs(dt) { puffs.forEach(p => { if (p.t < .5) { p.t += dt; const a = p.t / .5; p.m.scale.setScalar(.05 + a * .1); p.m.position.y += dt * .35; p.m.material.opacity = (1 - a) * .45; if (a >= 1) p.m.visible = false; } }); }

/* ============================================================
   18. 画面サイズと描画
   ============================================================ */
let quality = Math.min(devicePixelRatio || 1, touchDev ? 1.75 : 2), RW = 1, RH = 1;
let sizeKey = '', sizeDirty = false;
function resize() { // 画面の絵が消えるので、必ず描く直前に呼ぶ
  const w = innerWidth, h = innerHeight, sk = [w, h, quality].join(); sizeDirty = false; if (sk === sizeKey) return; sizeKey = sk; renderer.setPixelRatio(quality); renderer.setSize(w, h, false); RW = canvas.width; RH = canvas.height; camera.aspect = w / h; camera.fov = lerp(30, 38, clamp((1.15 - w / h) / .65, 0, 1)); camera.updateProjectionMatrix(); sky.material.uniforms.asp.value = w / h; recCam.aspect = w / h; recCam.updateProjectionMatrix(); cabCam.aspect = w / h; cabCam.fov = w > h ? 46 : 62; cabCam.updateProjectionMatrix();
  const s = (r, k) => r.setSize(Math.max(2, Math.round(RW / k)), Math.max(2, Math.round(RH / k))); s(mainRT, 1); halfRT.forEach(r => s(r, 2)); quarRT.forEach(r => s(r, 4)); s(reflRT, 2); WU.uRes.value.set(RW, RH);
}
addEventListener('resize', () => { sizeDirty = true; }); addEventListener('orientationchange', () => setTimeout(() => { sizeDirty = true; }, 250));
const clearC = C(0), INDOOR = new Set(['rec', 'look', 'room', 'dream', 'cabin', 'lobby']);
function finish() {
  const w2 = halfRT[0].width, h2 = halfRT[0].height, w4 = quarRT[0].width, h4 = quarRT[0].height;
  PU.tD.value = mainRT.depthTexture; PU.foc.value = focus; pass(mPre, mainRT.texture, halfRT[0], RW, RH); PU.bl.value = S.blur * h2 / 450; pass(mBlur, halfRT[0].texture, halfRT[1], w2, h2);
  pass(mBright, halfRT[0].texture, quarRT[0], w2, h2); PU.gd.value.set(1, 0); pass(mGau, quarRT[0].texture, quarRT[1], w4, h4); PU.gd.value.set(0, 1); pass(mGau, quarRT[1].texture, quarRT[0], w4, h4);
  pass(mPost, halfRT[1].texture, halfRT[0], w2, h2); PU.tB.value = halfRT[0].texture; PU.tG.value = quarRT[0].texture; pass(mFin, mainRT.texture, null, RW, RH);
}
function draw() {
  renderer.setClearColor(clearC, 0);
  if (INDOOR.has(mode)) { gradeIn(); U.uMir.value = 0; const b = U.uBend.value; U.uBend.value = 0; PU.zf.value = 90; PU.zn.value = mode === 'cabin' ? cabCam.near : 1; renderer.shadowMap.needsUpdate = true; renderer.setRenderTarget(mainRT); renderer.clear(); renderer.render(inner(), mode === 'cabin' ? cabCam : recCam); finish(); U.uBend.value = b; return; }
  gradeOut();  PU.zf.value = camera.far; PU.zn.value = 1; const flip = () => { sun.position.y = 2 * WATER - sun.position.y; sun.target.position.y = 2 * WATER - sun.target.position.y; };
  // 水面への映り込み：世界を水面で上下反転して、同じカメラで撮る
  flip(); hemi.position.set(0, -1, 0); world.scale.y = -1; world.position.y = 2 * WATER; U.uMir.value = 1; camera.layers.set(0); camera.layers.enable(LOD); renderer.shadowMap.needsUpdate = false; renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, camera);
  flip(); hemi.position.set(0, 1, 0); world.scale.y = 1; world.position.y = 0; U.uMir.value = 0; camera.layers.enableAll(); camera.layers.disable(LOD); camera.layers.disable(SHA); renderer.shadowMap.needsUpdate = true;
  renderer.setRenderTarget(mainRT); renderer.clear(); renderer.render(scene, camera); finish();
}

/* ============================================================
   19. 音（ファイルは使わず、すべてその場で作る）
   ============================================================ */
const vol = { bgm: .7, se: .8 }; let AC = null, bus = null, song = null, songT = 0, songI = 0, songTimer = 0, amb = null; const pluckBuf = new Map();
const hz = m => 440 * Math.pow(2, (m - 69) / 12);
function audioInit(ctx) {
  const A = ctx, B = { ctx: A, bgm: A.createGain(), se: A.createGain(), out: A.createDynamicsCompressor(), rev: A.createConvolver(), rs: A.createGain() };
  B.out.threshold.value = -14; B.out.ratio.value = 4; B.out.connect(A.destination); B.bgm.connect(B.out); B.se.connect(B.out); const n = Math.floor(A.sampleRate * 1.7), ir = A.createBuffer(2, n, A.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c), r = rng(90 + c); let lp = 0; for (let i = 0; i < n; i++) { lp += ((r() * 2 - 1) - lp) * .35; d[i] = lp * Math.pow(1 - i / n, 3.2) * (i < 300 ? i / 300 : 1); } } B.rev.buffer = ir; B.rs.gain.value = .55; B.rs.connect(B.rev); B.rev.connect(B.bgm);
  const nb = A.createBuffer(1, A.sampleRate * 2, A.sampleRate), q = nb.getChannelData(0), r = rng(4); for (let i = 0; i < q.length; i++) q[i] = r() * 2 - 1; B.noise = nb; B.bgm.gain.value = vol.bgm * .95; B.se.gain.value = vol.se * .8; return B;
}
function unlockAudio() { try { if (!AC) { const K = window.AudioContext || window.webkitAudioContext; if (!K) return; AC = new K(); bus = audioInit(AC); startAmb(); } if (AC.state !== 'running') AC.resume(); } catch (_) { AC = null; } }
for (const ev of ['pointerdown', 'touchend', 'keydown']) addEventListener(ev, () => unlockAudio(), { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (!AC) return; document.hidden ? AC.suspend() : AC.resume(); });
function setVol() { if (!bus) return; bus.bgm.gain.setTargetAtTime(vol.bgm * .95, AC.currentTime, .05); bus.se.gain.setTargetAtTime(vol.se * .8, AC.currentTime, .05); }
/* はじく弦の音（ウクレレ・ギター風） */
function pluckOf(B, m, bright) { const k = B.ctx.sampleRate + '|' + m + '|' + bright; if (pluckBuf.has(k)) return pluckBuf.get(k); const sr = B.ctx.sampleRate, f = hz(m), N = sr / f, L = Math.floor(sr * (m < 55 ? 2.2 : 1.6)), b = B.ctx.createBuffer(1, L, sr), d = b.getChannelData(0), n = Math.floor(N), fr = N - n, r = rng(m * 7 + 1), z = new Float32Array(n + 2); let lp = 0; for (let i = 0; i < n + 2; i++) { lp += ((r() * 2 - 1) - lp) * bright; z[i] = lp; } { let s = 0; for (const v of z) s += v; s /= z.length; for (let i = 0; i < z.length; i++) z[i] -= s; } let p = 0, y1 = 0; const dec = Math.pow(.001, 1 / (f * (m < 55 ? 2.0 : 1.35))); for (let i = 0; i < L; i++) { const a = z[p], c = z[(p + 1) % (n + 1)], v = (a * (1 - fr) + c * fr); const w = (v * .62 + y1 * .38) * dec; y1 = v; d[i] = a; z[p] = w; p = (p + 1) % (n + 1); } let mx = 0; for (let i = 0; i < L; i++) mx = Math.max(mx, Math.abs(d[i])); for (let i = 0; i < L; i++) d[i] *= .8 / mx * Math.min(1, (L - i) / 2000); pluckBuf.set(k, b); return b; }
function node(B, t, g, pan, wet, dest) { const a = B.ctx.createGain(); a.gain.value = g; let o = a; if (B.ctx.createStereoPanner) { const p = B.ctx.createStereoPanner(); p.pan.value = pan; a.connect(p); o = p; } o.connect(dest || B.bgm); if (wet) { const w = B.ctx.createGain(); w.gain.value = wet; o.connect(w); w.connect(B.rs); } return a; }
const INS = {
  uku(B, t, m, v, d, pan = -.2) { const s = B.ctx.createBufferSource(); s.buffer = pluckOf(B, m, .55); s.connect(node(B, t, v * .55, pan, .22)); s.start(t); },
  gtr(B, t, m, v, d, pan = .25) { const s = B.ctx.createBufferSource(); s.buffer = pluckOf(B, m, .34); s.connect(node(B, t, v * .55, pan, .25)); s.start(t); },
  mar(B, t, m, v, d, pan = .15) { const g = node(B, t, 1, pan, .4), f = hz(m); for (const [k, a, dc] of [[1, .42, .55], [3.93, .10, .10], [9.2, .035, .04]]) { const o = B.ctx.createOscillator(), e = B.ctx.createGain(); o.frequency.value = f * k; e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(a * v, t + .003); e.gain.exponentialRampToValueAtTime(.0004, t + dc * (m > 76 ? .8 : 1.15)); o.connect(e); e.connect(g); o.start(t); o.stop(t + 1.2); } },
  flu(B, t, m, v, d, pan = .05) { const g = node(B, t, 1, pan, .5), f = hz(m), o = B.ctx.createOscillator(), o2 = B.ctx.createOscillator(), e = B.ctx.createGain(), e2 = B.ctx.createGain(), l = B.ctx.createOscillator(), lg = B.ctx.createGain(); o.type = 'sine'; o2.type = 'triangle'; o.frequency.setValueAtTime(f * .985, t); o.frequency.linearRampToValueAtTime(f, t + .05); o2.frequency.value = f; l.frequency.value = 5.1; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * .007, t + Math.min(d, .35) + .05); l.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.21 * v, t + .045); e.gain.setTargetAtTime(.15 * v, t + .08, .15); e.gain.setTargetAtTime(0, t + Math.max(.08, d * .92), .06); e2.gain.value = .22; o.connect(e); o2.connect(e2); e2.connect(e); e.connect(g); for (const q of [o, o2, l]) { q.start(t); q.stop(t + d + .5); } },
  bas(B, t, m, v, d) { const g = node(B, t, 1, 0, 0), o = B.ctx.createOscillator(), e = B.ctx.createGain(), f = B.ctx.createBiquadFilter(); o.type = 'triangle'; o.frequency.value = hz(m); f.type = 'lowpass'; f.frequency.value = 620; e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.34 * v, t + .012); e.gain.setTargetAtTime(.20 * v, t + .03, .14); e.gain.setTargetAtTime(0, t + d * .85, .05); o.connect(f); f.connect(e); e.connect(g); o.start(t); o.stop(t + d + .4); },
  pad(B, t, m, v, d, pan = 0) { const g = node(B, t, 1, pan, .6), o = B.ctx.createOscillator(), e = B.ctx.createGain(); o.type = 'sine'; o.frequency.value = hz(m); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.045 * v, t + d * .35); e.gain.linearRampToValueAtTime(0, t + d * 1.15); o.connect(e); e.connect(g); o.start(t); o.stop(t + d * 1.2); },
  voc(B, t, m, v, d, pan = 0) { const g = node(B, t, v, pan, .55), f = hz(m), o = B.ctx.createOscillator(), o2 = B.ctx.createOscillator(), e = B.ctx.createGain(), l = B.ctx.createOscillator(), lg = B.ctx.createGain(), k = B.ctx.createGain(); o.type = 'sawtooth'; o2.type = 'triangle'; for (const q of [o, o2]) { q.frequency.setValueAtTime(f * .955, t); q.frequency.exponentialRampToValueAtTime(f, t + .07); } l.frequency.value = 5.4; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * .011, t + Math.min(d, .5) + .05); l.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); k.gain.value = .5; for (const [fr, q, a] of [[720, 5, .95], [1180, 7, .55], [2600, 8, .12]]) { const b = B.ctx.createBiquadFilter(), bg = B.ctx.createGain(); b.type = 'bandpass'; b.frequency.setValueAtTime(fr * .62, t); b.frequency.linearRampToValueAtTime(fr, t + .09); b.Q.value = q; bg.gain.value = a; o.connect(b); b.connect(bg); bg.connect(e); } o2.connect(k); k.connect(e); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.30, t + .05); e.gain.setTargetAtTime(.22, t + .1, .2); e.gain.setTargetAtTime(0, t + Math.max(.1, d * .90), .07); e.connect(g); for (const q of [o, o2, l]) { q.start(t); q.stop(t + d + .6); } },
  shk(B, t, m, v) { const s = B.ctx.createBufferSource(), f = B.ctx.createBiquadFilter(), e = B.ctx.createGain(); s.buffer = B.noise; f.type = 'highpass'; f.frequency.value = 6500; e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.055 * v, t + .012); e.gain.exponentialRampToValueAtTime(.0005, t + .07); s.connect(f); f.connect(e); e.connect(node(B, t, 1, .35, .1)); s.start(t, (t * .37) % 1.5); s.stop(t + .1); },
  rim(B, t, m, v) { const o = B.ctx.createOscillator(), e = B.ctx.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(m ? 880 : 1450, t); e.gain.setValueAtTime(.09 * v, t); e.gain.exponentialRampToValueAtTime(.0005, t + .05); o.connect(e); e.connect(node(B, t, 1, -.3, .3)); o.start(t); o.stop(t + .07); }
};
/* 曲：コードとメロディーから、音のならびを組み立てる。1拍＝1 */
const CH = { F: [53, 57, 60, 64], Dm: [50, 57, 60, 65], Gm: [55, 58, 62, 65], C7: [48, 58, 62, 64], Bb: [46, 58, 62, 65], Am: [45, 57, 60, 64], D7: [50, 57, 60, 66], C: [48, 60, 64, 67], G: [43, 59, 62, 67], Em: [52, 59, 62, 67], FM: [53, 60, 64, 69], Am7: [57, 60, 64, 67], Dm7: [50, 60, 62, 65], E7: [52, 59, 62, 68], Fm: [53, 60, 63, 68], G7: [43, 59, 62, 65] };
function mel(s, ins, v = 1) { const out = []; let t = 0; for (const w of s.trim().split(/\s+/)) { if (w === '|') continue; const [n, d] = w.split(':'), L = +d; if (n !== 'r') { const k = n.match(/^([a-g])(#|b)?(\d)$/); out.push([t, ins, { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[k[1]] + (k[2] === '#' ? 1 : k[2] === 'b' ? -1 : 0) + (+k[3] + 1) * 12, v, L]); } t += L; } return { out, t }; }
const SONGS = (() => {
  const recCh = 'F Dm Gm C7 F Dm Gm C7 Bb Am Gm F Bb Am:2 D7:2 Gm C7'.split(' '), isCh = 'C Em FM G C Em FM G Am7 Em FM C FM Em Dm7 G C Em FM G FM E7 Am7 D7 Dm7 G7 C C'.split(' ');
  const recM = mel('r:.5 c5:.5 a4:.5 c5:.5 f5:1 e5:.5 c5:.5 | d5:1.5 a4:.5 r:2 | r:.5 bb4:.5 a4:.5 bb4:.5 d5:1 c5:.5 bb4:.5 | g4:1.5 a4:.5 bb4:1 c5:1 | r:.5 c5:.5 a4:.5 c5:.5 f5:1 g5:.5 a5:.5 | f5:1.5 d5:.5 r:1 d5:.5 e5:.5 | f5:1 d5:.5 bb4:.5 g4:1 bb4:.5 d5:.5 | c5:2.5 r:1.5 | d5:1 f5:.5 d5:.5 a5:1.5 g5:.5 | e5:1 c5:.5 e5:.5 g5:1.5 f5:.5 | d5:1 bb4:.5 d5:.5 f5:1 e5:.5 d5:.5 | c5:2 r:2 | bb4:.5 d5:.5 f5:.5 a5:1.5 g5:1 | e5:1 c5:1 f#5:1 d5:1 | g5:1 f5:.5 d5:.5 bb4:1 a4:.5 bb4:.5 | c5:2 r:2', 'mar', .85);
  const isM = mel('r:4 | r:4 | r:4 | r:3 g4:.5 a4:.5 | c5:1.5 b4:.5 g4:2 | b4:1.5 a4:.5 e4:2 | a4:1 c5:1 e5:1.5 d5:.5 | d5:3 r:1 | e5:1.5 d5:.5 c5:1 a4:1 | b4:1.5 g4:.5 e4:2 | a4:1 g4:.5 a4:.5 c5:1 d5:1 | e5:3 r:1 | f5:1.5 e5:.5 c5:1 a4:1 | g5:1.5 e5:.5 b4:2 | a4:1 c5:1 d5:1 f5:1 | d5:3 r:1 | r:4 | r:2 g5:.5 e5:.5 d5:1 | c5:3 r:1 | r:4 | a5:1.5 g5:.5 e5:1 c5:1 | b4:1 d5:1 g#4:2 | a4:1 c5:1 e5:1 g5:1 | f#5:2 d5:2 | f5:1 e5:.5 d5:.5 c5:1 a4:1 | b4:1 d5:1 f5:1 g5:1 | e5:3 c5:1 | r:4', 'flu', .8);
  const comp = (chs, kind) => { const ev = []; let t = 0; for (const w of chs) { const [n, d] = w.split(':'), L = d ? +d : 4, c = CH[n], lo = c[0] < 48 ? c[0] : c[0] - 12; if (kind === 'rec') { ev.push([t, 'bas', lo, .9, 1.4]); if (L === 4) ev.push([t + 1.5, 'bas', lo + 7, .55, .45], [t + 2, 'bas', lo + 7, .8, 1.4], [t + 3.5, 'bas', lo, .5, .45]); for (const o of L === 4 ? [0, 1, 2.5, 3.5] : [0, 1]) [1, 2, 3].forEach((k, i) => ev.push([t + o + i * .012, 'gtr', c[k], o ? .42 : .5, 1])); for (let i = 0; i < L * 2; i++) ev.push([t + i * .5, 'shk', 0, i % 2 ? 1 : .55, .1]); for (const o of L === 4 ? [0, 1.5, 3] : [0]) ev.push([t + o, 'rim', 0, .55, .1]); } else if (kind === 'fire') { ev.push([t, 'bas', lo, .85, .9], [t + 2, 'bas', lo + 7, .7, .9]); for (const o of [0, 1, 1.5, 2.5, 3]) [1, 2, 3].forEach((k, i) => ev.push([t + o + i * .014, 'gtr', c[k], o ? .40 : .52, 1])); [1, 3].forEach(o => ev.push([t + o, 'rim', 0, .8, .1], [t + o, 'shk', 0, .9, .1])); } else if (kind === 'poron') { ev.push([t, 'gtr', c[0], .8, 2]); (L === 4 ? [1, 2, 3, 2, 1, 2, 3] : [1, 2, 3]).forEach((k, i) => ev.push([t + .5 + i * .5, 'gtr', c[k], i % 2 ? .42 : .52, 1])); [1, 2, 3].forEach((k, i) => ev.push([t, 'pad', c[k], .8, L, (i - 1) * .4])); } else { ev.push([t, 'bas', lo, .75, 2.4], [t + 2.5, 'bas', lo + (n === 'FM' ? 12 : 7), .4, 1.2]); const p = [0, 1, 2, 3, 1, 2, 3, 2]; p.forEach((k, i) => ev.push([t + i * .5 + (i % 2 ? .035 : 0), 'uku', c[k] + (k ? 0 : 12) + (c[0] < 50 && !k ? 0 : 0), i % 4 ? .48 : .68, 1])); [1, 2, 3].forEach((k, i) => ev.push([t, 'pad', c[k], 1, 4, (i - 1) * .4])); if (t % 8 === 0) ev.push([t + 1, 'shk', 0, .5, .1], [t + 3, 'shk', 0, .5, .1]); } t += L; } return { ev, t }; };
  const mk = (chs, k, m, bpm, sw) => { const c = comp(chs, k); return { bpm, sw, len: c.t, mlen: m.t, ev: c.ev.concat(m.out).sort((a, b) => a[0] - b[0]) }; }; return { rec: mk(recCh, 'rec', recM, 108), isle: mk(isCh, 'isle', isM, 84),
    night: mk('FM Em Am7 G FM Em Dm7 G FM Em Am7 D7 Dm7 G7 C C'.split(' '), 'isle', mel('c5:1.5 a4:.5 e5:2 | b4:3 r:1 | c5:1.5 e5:.5 g5:2 | d5:3 r:1 | a4:1 c5:1 e5:2 | g4:1 b4:3 | d5:1.5 c5:.5 a4:2 | b4:3 r:1 | c5:1.5 e5:.5 a5:2 | g5:1.5 e5:.5 b4:2 | a4:1 c5:1 e5:2 | f#5:1.5 d5:.5 a4:2 | f5:1 d5:1 a4:2 | b4:1 d5:1 f5:2 | e5:3 r:1 | r:4', 'mar', .8), 64),
    fire: mk('F Bb F C7 F Bb C7 F'.split(' '), 'fire', mel('c5:1 a4:.5 c5:.5 f5:1.5 r:.5 | d5:1 bb4:.5 d5:.5 f5:2 | a5:1 f5:1 c5:1.5 r:.5 | g4:.5 bb4:.5 c5:1 e5:2 | c5:1 f5:.5 g5:.5 a5:1.5 r:.5 | g5:.5 f5:.5 d5:1 bb4:2 | c5:1 e5:1 g5:1 bb4:1 | a4:1 c5:1 f5:2', 'flu', .85), 100),
    poron: mk('C G Am7 Em FM C Dm7:2 G7:2 C'.split(' '), 'poron', mel('g4:1 c5:1.5 d5:.5 e5:1 | d5:2 b4:1 g4:1 | a4:1 c5:1 e5:1.5 d5:.5 | b4:3 r:1 | a4:1 c5:1 f5:1 e5:1 | g4:1 e5:2 c5:1 | d5:1 f5:1 d5:1 b4:1 | c5:3 r:1', 'voc', .8), 76) };
})();
function schedule(B, sg, t0, from, to, i) { const q = 60 / sg.bpm; for (;;) { const lap = Math.floor(i / sg.ev.length), e = sg.ev[i % sg.ev.length], b = lap * sg.len + e[0]; if (b >= to) return i; if (b >= from) INS[e[1]](B, t0 + b * q, e[2], e[3], e[4] * q, e[5]); i++; } }
let songGate = null; function playSong(n) { if (song && song.n === n) return; stopSong(); if (!n) return; song = { n, t0: 0, i: 0 }; }
function stopSong() { song = null; if (bus && AC) { const g = bus.bgm.gain, t = AC.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(0, t, .22); clearTimeout(songGate); songGate = setTimeout(setVol, 1300); } }
function stepAudio() { if (!AC || AC.state !== 'running' || !song) return; if (!song.t0) { if (song.wait === undefined) song.wait = AC.currentTime + (songGate ? 1.4 : .1); if (AC.currentTime < song.wait) return; song.t0 = AC.currentTime + .08; } const sg = SONGS[song.n], q = 60 / sg.bpm, now = (AC.currentTime - song.t0) / q; song.i = schedule(bus, sg, song.t0, now - .1, now + .7 / q, song.i); }
/* 波と川の音 */
function startAmb() { const mk = (f, q) => { const s = AC.createBufferSource(), l = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = bus.noise; s.loop = true; l.type = q ? 'bandpass' : 'lowpass'; l.frequency.value = f; if (q) l.Q.value = q; g.gain.value = 0; s.connect(l); l.connect(g); g.connect(bus.se); s.start(); return g; }; amb = { sea: mk(520, 0), riv: mk(1500, .8), eng: mk(170, 1.6), fir: mk(420, .7) }; }
function stepAmb() { if (!amb || !AC) return; const t = AC.currentTime, set = (g, v) => g.gain.setTargetAtTime(v, t, .25); let s = 0, r = 0, e = 0, f = 0; if (mode === 'play') { if (fire && fire.lit > .05) { f = clamp(1 - Math.hypot(P.x - fire.x, P.z - fire.z) / 9, 0, 1) * fire.lit; if (Math.random() < f * .10) hiss(1800 + Math.random() * 2600, .03 + Math.random() * .04, .05 + Math.random() * .10 * f, 'bandpass', 2); f *= .16; } if (TOD.n > .7 && Math.random() < .012) { const q = 3600 + Math.random() * 900; for (let i = 0; i < 4; i++) tone(q, q * 1.01, .045, .012, 'sine', i * .07); } else if (TOD.n < .2 && TOD.h < 16 && Math.random() < .0022) sfx('bird'); const d = F.sea(P.x, P.z), w = F.riv(P.x, P.z); s = clamp(1 - d / 12, 0, 1) ** 2 * (.13 + .075 * Math.sin(U.uTime.value * .75)); r = clamp(1 - w / 5, 0, 1) * .045; } else if (mode === 'title') s = .08 + .045 * Math.sin(U.uTime.value * .75); else if (mode === 'fly') { e = .55; s = .03; } else if (mode === 'cabin') e = cab.eng; set(amb.sea, s); set(amb.riv, r); set(amb.eng, e); set(amb.fir, f); }
/* 効果音 */
function tone(f0, f1, d, v, type = 'sine', at = 0) { const t = AC.currentTime + at, o = AC.createOscillator(), e = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(v, t + .006); e.gain.exponentialRampToValueAtTime(.0005, t + d); o.connect(e); e.connect(bus.se); o.start(t); o.stop(t + d + .02); }
function hiss(f, d, v, type = 'bandpass', q = 1, at = 0) { const t = AC.currentTime + at, s = AC.createBufferSource(), l = AC.createBiquadFilter(), e = AC.createGain(); s.buffer = bus.noise; l.type = type; l.frequency.value = f; l.Q.value = q; e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(v, t + .008); e.gain.exponentialRampToValueAtTime(.0005, t + d); s.connect(l); l.connect(e); e.connect(bus.se); s.start(t, Math.random() * 1.5); s.stop(t + d + .02); }
function sfx(n) { if (!AC || AC.state !== 'running' || !bus) return; ({
  move: () => tone(760, 820, .05, .10), ok: () => { tone(660, 670, .09, .16); tone(990, 1000, .14, .15, 'sine', .06); }, back: () => { tone(520, 420, .10, .14); }, open: () => { tone(440, 700, .13, .12); hiss(2400, .09, .05); }, next: () => tone(900, 1150, .045, .09),
  done: () => [72, 76, 79, 84].forEach((m, i) => { tone(hz(m), hz(m), .34, .12, 'triangle', i * .085); }), stamp: () => { tone(190, 70, .13, .4); hiss(900, .07, .18); }, bell: () => { tone(2093, 2090, .8, .10); tone(4180, 4170, .4, .04); }, paper: () => { hiss(3800, .12, .09); hiss(5200, .10, .06, 'bandpass', 1, .07); }, hop: () => tone(330, 720, .20, .15), rustle: () => [0, .11, .22, .34].forEach(a => hiss(2600 + Math.random() * 1500, .13, .17, 'bandpass', .7, a)), drop: () => { tone(260, 130, .09, .20); hiss(700, .06, .10, 'lowpass'); }, pick: () => { tone(620, 940, .07, .14); tone(1240, 1250, .10, .08, 'sine', .07); }, zip: () => { for (let i = 0; i < 9; i++) hiss(1500 + i * 260, .04, .08, 'bandpass', 3, i * .028); }, build: () => { [0, .16, .32].forEach((a, i) => { tone(230 + i * 30, 120, .09, .26, 'triangle', a); hiss(1300, .05, .12, 'bandpass', 1, a); }); },
  fire: () => { hiss(500, 1.1, .34, 'bandpass', .5); hiss(240, .8, .3, 'lowpass', .5, .05); }, cheer: () => { [0, .09, .17, .30, .38, .47].forEach((a, i) => hiss(1500 + (i * 577) % 900, .05, .16, 'bandpass', 1.2, a)); [67, 72, 76, 79].forEach((m, i) => tone(hz(m), hz(m) * 1.01, .28, .07, 'triangle', .06 * i)); }, bird: () => { const q = 2600 + Math.random() * 900; [0, .12, .22].forEach((a, i) => tone(q * (1 + i * .06), q * (1.22 + i * .05), .07, .035, 'sine', a)); },
  chop: () => { tone(210, 90, .09, .34, 'triangle'); hiss(1300, .05, .26, 'bandpass', .9); }, rock: () => { tone(1500, 1180, .06, .14, 'square'); tone(2600, 2500, .16, .07); hiss(3200, .04, .22); }, snap: () => { hiss(1900, .10, .34, 'bandpass', .7); tone(420, 120, .16, .22, 'triangle', .02); }, weed: () => { hiss(1700, .10, .18, 'bandpass', .8); tone(300, 620, .08, .10, 'sine', .06); }, miles: () => [79, 83, 86, 91].forEach((m, i) => tone(hz(m), hz(m), .22, .10, 'triangle', i * .06)), make: () => { tone(330, 200, .07, .24, 'triangle'); hiss(2100, .04, .20); },
  land: () => { hiss(420, .10, .20, 'lowpass'); tone(150, 85, .08, .18); }, splash: () => { hiss(1200, .9, .28, 'bandpass', .5); hiss(500, 1.3, .22, 'lowpass', .5, .1); },
  key: () => { tone(1180, 1240, .035, .07); hiss(3000, .02, .05); }, del: () => tone(620, 480, .06, .09), shutter: () => { hiss(4200, .035, .30); hiss(2600, .05, .26, 'bandpass', 1, .075); tone(1800, 900, .03, .06, 'square', .075); }, chime: () => [76, 72, 79].forEach((m, i) => tone(hz(m), hz(m), .7, .09, 'sine', i * .24)), door: () => { hiss(900, .5, .16, 'bandpass', .6); tone(180, 240, .4, .06, 'triangle'); },
  kanpai: () => { [0, .05, .11, .16].forEach((a, i) => { tone(2300 + i * 310, 2280 + i * 300, .5, .07, 'sine', a); tone(4100 + i * 260, 4080 + i * 250, .22, .03, 'sine', a); }); }, phone: () => [84, 88, 91, 96].forEach((m, i) => tone(hz(m), hz(m), .13, .09, 'sine', i * .06))
}[n] || (() => {}))(); }
function footstep(run) { if (!AC || AC.state !== 'running') return; const v = .07 + run * .05, y = P.y, dk = !ROOM && PIER.decks.some(p => P.x > p[0] && P.x < p[2] && P.z > p[1] && P.z < p[3]); if (dk) { tone(210 + Math.random() * 40, 120, .07, v * 2.2, 'triangle'); hiss(900, .04, v * .5); } else if (P.lv === 0 && y < -.05) hiss(2100 + Math.random() * 500, .12, v * .8, 'bandpass', .7); else { hiss(1050 + Math.random() * 400, .075, v * 1.25, 'bandpass', .9); hiss(260, .05, v * 1.1, 'lowpass'); } }
/* 話し声：1文字ごとに「ポポポ」 */
function voice(base, ch) { if (!AC || AC.state !== 'running') return; const t = AC.currentTime, c = ch.charCodeAt(0), f = base * Math.pow(2, ((c * 7) % 9 - 4) / 24), o = AC.createOscillator(), o2 = AC.createOscillator(), e = AC.createGain(), l = AC.createBiquadFilter(); o.type = 'triangle'; o2.type = 'sine'; o.frequency.setValueAtTime(f * .92, t); o.frequency.linearRampToValueAtTime(f * 1.06, t + .05); o2.frequency.value = f * 2; l.type = 'bandpass'; l.frequency.value = [900, 1300, 1900, 700, 1100][c % 5]; l.Q.value = .8; e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(.20, t + .008); e.gain.exponentialRampToValueAtTime(.001, t + .075); o.connect(l); o2.connect(l); l.connect(e); e.connect(bus.se); o.start(t); o2.start(t); o.stop(t + .09); o2.stop(t + .09); }

/* ============================================================
   20. セーブ（1つだけ。こわれても起動できるよう、ひとつ前も残す）
   ============================================================ */
const SK_ = 'mujin_save', SB_ = 'mujin_save_prev', VO_ = 'mujin_volume'; let save = null;
const hashS = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
const int = (v, a, b, d) => Number.isInteger(v) && v >= a && v <= b ? v : d, num = (v, d) => typeof v === 'number' && isFinite(v) ? v : d, bool = v => v === true;
function checkSave(d) { // 足りない・おかしい所は、安全な値にもどす
  if (!d || typeof d !== 'object' || !Number.isInteger(d.isle) || d.isle < 0 || d.isle >= ISLES.length) return null; const p = d.player || {}, l = p.look || {}, f = d.flags || {}, q = d.pos || {}, o = d.opt || {};
  const m = int(p.bm, 1, 12, 1); return checkStory(d, { v: 4, isle: d.isle, isleName: typeof d.isleName === 'string' ? [...d.isleName].slice(0, 11).join('') : '', player: { name: (typeof p.name === 'string' ? [...p.name.trim()].slice(0, 8).join('') : '') || 'ななし', bm: m, bd: int(p.bd, 1, DAYS[m - 1], 1), south: bool(p.south), item: int(p.item, 0, ITEMS.length - 1, 0), look: { style: int(l.style, 0, 1, 0), nose: int(l.nose, 0, NOSE_N.length - 1, 0), mouth: int(l.mouth, 0, MOUTH_N.length - 1, 0), cheek: int(l.cheek, 0, CHEEK_N.length - 1, 0), skin: int(l.skin, 0, SKINS.length - 1, 1), hair: int(l.hair, 0, HSTY.length - 1, 0), hc: int(l.hc, 0, HCOL.length - 1, 0), eye: int(l.eye, 0, EYES.length - 1, 0), ec: int(l.ec, 0, ECOL.length - 1, 0) } }, edits: d.edits && typeof d.edits === 'object' && !Array.isArray(d.edits) ? d.edits : {}, flags: { intro_completed: true, tent_placed: bool(f.tent_placed), first_night_completed: bool(f.first_night_completed), real_time_unlocked: bool(f.real_time_unlocked) }, pos: { x: num(q.x, NaN), z: num(q.z, NaN), dir: num(q.dir, Math.PI) }, opt: { hop: bool(o.hop) }, made: num(d.made, 0) });
}
/* お話の進み具合・持ち物・テントなど（ver0.3から）。v1のデータは到着した所から、v2のデータは同じ所から続けられる */
function checkStory(d, s) {
  const pt = (v, a, b) => Array.isArray(v) && v.length === 2 && v.every(q => typeof q === 'number' && isFinite(q)) && v[0] >= a && v[0] <= b && v[1] >= a && v[1] <= b ? [v[0], v[1]] : null, r = rng(Math.floor(Math.abs(s.made)) % 4294967295 + 11), R = Array.isArray(d.res) ? d.res : [], obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, F1 = s.flags;
  s.story = int(d.story, 0, 5, 0); s.fruit = int(d.fruit, 0, FRUITS.length - 1, 0); s.tent = pt(d.tent, 1, W - 1); s.bed = pt(d.bed, -1, 1); s.shift = int(d.shift, 0, 36500, 0); s.day = int(d.day, -1e6, 1e6, 0);
  s.res = [0, 1].map(i => { const q = obj(R[i]), k = Math.floor(r() * 3), pos = pt(q.pos, 1, W - 1); const ok = !!pos && bool(q.placed); return { id: int(q.id, 0, 2, k), pos: ok ? pos : null, placed: ok, hold: !ok && bool(q.hold), try: int(q.try, 0, 1e6, 0) }; });
  s.items = {}; const it = obj(d.items); for (const k in ITEM) { const n = int(it[k], 1, 9999, 0); if (n) s.items[k] = n; } s.trees = {}; const tr = obj(d.trees); for (const k in tr) if (/^\d{1,3}$/.test(k) && Number.isInteger(tr[k])) s.trees[k] = tr[k];
  s.taken = Array.isArray(d.taken) ? [...new Set(d.taken.filter(v => Number.isInteger(v) && v >= 0 && v < 999))] : []; s.drops = Array.isArray(d.drops) ? d.drops.filter(q => Array.isArray(q) && ITEM[q[0]] && (MATS.includes(q[0]) || q[0] === 'f' + s.fruit) && pt([q[1], q[2]], 1, W - 1)).slice(0, 90).map(q => [q[0], q[1], q[2]]) : [];
  // つじつまの合わない所は、やり直せる段階までもどす
  if (s.story > 1 && !(s.tent && s.res[0].placed && s.res[1].placed)) s.story = 1; if (s.story > 3 && !s.isleName) s.story = 3; if (s.story > 4 && !s.bed) s.story = 4; if (s.story === 0) { s.tent = null; s.res.forEach(q => { q.pos = null; q.placed = q.hold = false; }); }
  // got＝テントと地図をもらった、morning＝二日目の朝の説明とスマホの受け取りが終わった
  F1.tent_placed = !!s.tent; F1.first_night_completed = F1.real_time_unlocked = s.story > 4; F1.got = s.story > 1 || (s.story === 1 && (!(d.v >= 3) || F1.tent_placed || bool(obj(d.flags).got))); F1.morning = F1.phone = s.story > 4 && d.v >= 3 && bool(obj(d.flags).morning); s.res.forEach((q, i) => { q.hold = q.hold && s.story === 1 && F1.tent_placed; const k = i ? 'tentA' : 'tentH'; if (q.hold) s.items[k] = 1; else delete s.items[k]; }); if (F1.got && !F1.phone) s.items.map = 1; else delete s.items.map;
  if (s.story === 1 && !s.tent && F1.got) s.items.tent = 1; else delete s.items.tent; if (s.story === 4 && !s.bed) s.items.bed = 1; else delete s.items.bed; checkLife(d, s, obj, pt); return s;
}
/* 道具・DIY・マイル（ver0.4から。前のデータは、ユズルにDIYを教わる所から始まる） */
function checkLife(d, s, obj, pt) {
  const cnt = v => { const o = {}, q = obj(v); for (const k in q) if (/^\d{1,3}$/.test(k) && Number.isInteger(q[k]) && q[k] > 0 && q[k] < 99) o[k] = q[k]; return o; }, ok = s.flags.morning;
  s.diy = ok ? int(d.diy, 0, 2, 0) : 0; const rc = Array.isArray(d.recipes) ? d.recipes : []; s.recipes = Object.keys(RECIPE).filter(k => s.diy && (rc.includes(k) || k === 'rod' || (s.diy > 1 && (k === 'net' || k === 'axe'))));
  s.tools = (Array.isArray(d.tools) ? d.tools : []).filter(t => t && TOOL[t.k] && Number.isInteger(t.u) && t.u > 0).slice(0, 60).map(t => ({ k: t.k, u: Math.min(t.u, TOOL[t.k].max) })); s.hold = int(d.hold, -1, s.tools.length - 1, -1); if (s.hold >= 0 && !TOOL[s.tools[s.hold].k].axe) s.hold = -1;
  s.wood = cnt(d.wood); s.rocks = cnt(d.rocks); s.weeds = Array.isArray(d.weeds) ? d.weeds.filter(q => pt(q, 1, W - 1)).slice(0, WEEDMAX).map(q => [q[0], q[1]]) : null; s.miles = int(d.miles, 0, 9999999, 0); s.flags.paid = ok && bool(obj(d.flags).paid);
  s.st = {}; const st = obj(d.st); for (const k of STATS) s.st[k] = int(st[k], 0, 1e7, 0); s.ach = {}; const ac = obj(d.ach); for (const a of ACH) s.ach[a.id] = int(ac[a.id], 0, a.at.length, 0); s.met = Array.isArray(d.met) ? d.met.filter(q => ['a', 'b', 'c', 'h', 's'].includes(q)) : [];
  const td = obj(d.today), L = Array.isArray(td.l) ? td.l.filter(q => q && TASKS[q.k] && Number.isInteger(q.b)).map(q => ({ k: q.k, b: q.b, c: bool(q.c) })) : []; s.today = Number.isInteger(td.d) && L.length === 3 ? { d: td.d, l: L } : null;
}
const unpack = s => { try { const o = JSON.parse(s); if (!o || o.h !== hashS(o.d)) return null; return checkSave(JSON.parse(o.d)); } catch (_) { return null; } };
const pack = d => { const s = JSON.stringify(d); return JSON.stringify({ app: 'mujin', h: hashS(s), d: s }); };
function loadSave() { try { return unpack(localStorage.getItem(SK_)) || unpack(localStorage.getItem(SB_)); } catch (_) { return null; } }
let noStore = false; function writeSave() { if (!save || resetting) return false; if (mode === 'play') { const h = hop; save.pos = h ? { x: h.x, z: h.z, dir: P.dir } : { x: +P.x.toFixed(2), z: +P.z.toFixed(2), dir: +P.dir.toFixed(2) }; } try { const old = localStorage.getItem(SK_), s = pack(save); if (old === s) return true; if (old && unpack(old)) localStorage.setItem(SB_, old); localStorage.setItem(SK_, s); return true; } catch (_) { if (!noStore) { noStore = true; toast('この端末ではセーブできませんでした。「書き出し」で残せます'); } return false; } }
let resetting = false; const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], ITEMS = ['ねぶくろ', 'あかり', 'しょく料', 'ヒマつぶし'];
try { const v = JSON.parse(localStorage.getItem(VO_)); if (v) { vol.bgm = clamp(num(v.bgm, .7), 0, 1); vol.se = clamp(num(v.se, .8), 0, 1); } } catch (_) {}
addEventListener('pagehide', writeSave); document.addEventListener('visibilitychange', () => { if (document.hidden) writeSave(); }); setInterval(() => { if (roaming() && !uiLock) writeSave(); }, 10000);

/* ============================================================
   21. 会話ボックスと画面の部品
   ============================================================ */
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h !== undefined) e.innerHTML = h; return e; }, wait = ms => new Promise(r => setTimeout(r, ms)), show = (q, on) => $(q).classList.toggle('on', on), btn = (t, c, fn) => { const b = el('button', c, t); b.type = 'button'; b.addEventListener('click', fn); return b; };
const WHO = { a: { n: 'コムギ', c: '#f0a040', f: 560, i: 0 }, b: { n: 'キナコ', c: '#e8876a', f: 690, i: 1 }, c: { n: 'ユズル', c: '#c9964a', f: 300 }, h: { n: '', c: '#5aa6d8', f: 460 }, s: { n: '', c: '#d8607e', f: 600 }, p: { n: 'ポロン', c: '#7f8fd0', f: 380 }, y: { n: 'ハヤテ', c: '#4f86c6', f: 430 }, z: { n: 'ソヨカ', c: '#e58a5e', f: 640 } };
const actorOf = w => w === 'a' ? foxes[0] : w === 'b' ? foxes[1] : w === 'p' ? poron : w === 'y' ? staff[0] : w === 'z' ? staff[1] : CAST[w] ? CAST[w].g : null; let talkTap = null;
$('#talk').addEventListener('click', () => { if (talkTap) talkTap(); }); addEventListener('keydown', e => { if ((e.code === 'Enter' || e.code === 'Space') && talkTap && !e.repeat && !vis($('#menu'))) { e.preventDefault(); talkTap(); } });
canvas.addEventListener('click', () => { if (talkTap) talkTap(); });
/* text の *…* は色つき。echo は、もうひとりが小さい声でくり返す分 */
async function say(w, text, echo, hold) {
  const W0 = WHO[w], box = $('#txt'), tag = $('#who'); box.innerHTML = ''; tag.style.display = W0 ? '' : 'none'; if (W0) { tag.textContent = W0.n; tag.style.background = W0.c; } show('#talk', true); $('#talk').classList.remove('wait'); const list = []; let hl = false, word = null;
  const put1 = (s, small, voiceW) => { for (const ch of s) { if (ch === '*') { hl = !hl; continue; } if (ch === '\n') { box.append(el('br')); word = null; continue; } const q = el('span', (small ? 'sm ' : '') + (hl ? 'hl' : '')); q.textContent = ch; q.style.opacity = 0; if (small) { if (!word || !word.small) { word = el('span', 'w'); word.small = true; box.append(word); } word.append(q); list.push([q, voiceW, ch]); continue; } if (!word || small !== word.small) { word = el('span', 'w'); word.small = small; box.append(word); } word.append(q); list.push([q, voiceW, ch]); if (/[、。！？… 　]/.test(ch)) word = null; else if (word.childNodes.length > 5) word = null; } }; put1(text, false, w); if (echo) { put1('　' + '…' + echo, true, w === 'a' ? 'b' : 'a'); }
  let fast = false; talkTap = () => { fast = true; }; let n = 0;
  for (const [q, vw, ch] of list) { q.style.opacity = 1; const v = WHO[vw]; if (!fast) { if (v && !/[、。！？…「」　 ]/.test(ch)) { if (n++ % 2 === 0) voice(v.f, ch); const m = actorOf(vw); if (m) m.userData.talk = .16; } await wait(/[。！？]/.test(ch) ? 190 : /[、…]/.test(ch) ? 110 : 36); } }
  if (hold) { talkTap = null; return; } $('#talk').classList.add('wait'); await new Promise(r => { talkTap = r; }); talkTap = null; $('#talk').classList.remove('wait'); sfx('next');
}
const hush = () => { show('#talk', false); talkTap = null; };
function ask(opts) { return new Promise(r => { const a = $('#ask'); a.innerHTML = ''; opts.forEach((t, i) => a.append(btn(t, '', () => { sfx('ok'); a.classList.remove('on'); r(i); }))); a.classList.add('on'); sfx('open'); if (!touchDev && !pad.on) a.firstChild.focus(); }); }
function panel(cls) { const p = $('#panel'); p.innerHTML = ''; p.className = 'on ' + (cls || ''); padH.panel = {}; return p; } const closePanel = () => { $('#panel').className = ''; padH.panel = {}; };
/* dark＝まっ暗にする（ふだんは、クリーム色） */
async function fade(on, txt, dark) { const f = $('#fade'); if (on) f.classList.toggle('dark', !!dark); $('#fade p').textContent = txt || ''; f.classList.toggle('on', on); await wait(on ? 620 : 100); }
/* 小さな選択メニュー。選んだ番号を返す（Bボタンは、いちばん下の「やめる」） */
function choose(title, opts) { return new Promise(r => { sfx('open'); const c = $('#confirm'), b = el('div', 'card pick'); c.innerHTML = ''; const end = i => { c.classList.remove('on'); padH.confirm = {}; r(i); }; b.append(el('h2', '', title)); opts.forEach((t, i) => b.append(btn(t, i === opts.length - 1 ? 'sub' : 'main', () => { sfx(i === opts.length - 1 ? 'back' : 'ok'); end(i); }))); c.append(b); c.classList.add('on'); padH.confirm = { B: () => { sfx('back'); end(opts.length - 1); } }; }); }
let toastT = 0; function toast(t, ms = 3600) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms); }

/* ============================================================
   22. 受付（情報登録と島えらび）
   ============================================================ */
const reg = { name: '', bm: 1, bd: 1, look: { ...LOOK0 }, south: false, item: 0, isle: -1 };
/* ---------- 50音キーボード ---------- */
const KEYS = { h: ['あかさたなはまやらわ', 'いきしちにひみ！りを', 'うくすつぬふむゆるん', 'えけせてねへめ？れー', 'おこそとのほもよろ・'], e: ['1234567890', 'qwertyuiop', 'asdfghjkl-', "zxcvbnm.'&", '!?・♪☆★+:()'] };
const toK = t => [...t].map(c => /[ぁ-ゖ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 96) : c).join(''), toH = c => /[ァ-ヶ]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 96) : c;
/* 同じ字の仲間（もとの字・゛・゜・小さい字） */
const KGRP = (() => { const m = {}; for (const g of 'かが きぎ くぐ けげ こご さざ しじ すず せぜ そぞ ただ ちぢ つづ_っ てで とど はばぱ ひびぴ ふぶぷ へべぺ ほぼぽ うゔ_ぅ あ_ぁ い_ぃ え_ぇ お_ぉ や_ゃ ゆ_ゅ よ_ょ わ_ゎ'.split(' ')) { const [q, sm] = g.split('_'), L = [...q], o = { b: L[0], d: L[1], p: L[2], s: sm }; [...L, sm].filter(Boolean).forEach(c => { m[c] = o; }); } return m; })();
/* how：'dk'＝゛→゜→もどる、'sm'＝小さい字、'all'＝ぜんぶを順に */
function kanaMod(ch, k) { const h = toH(ch), o = KGRP[h]; if (!o) return ch; const L = (k === 'dk' ? [o.b, o.d, o.p] : k === 'sm' ? [o.b, o.s] : [o.b, o.d, o.p, o.s]).filter(Boolean), i = L.indexOf(h), q = L[(i + 1) % L.length]; return h === ch ? q : toK(q); }
/* 文字を入力してもらう。PCのキーボードでも、そのまま打てる */
function kana({ title, max, value = '', suffix = '', note = '' }) {
  return new Promise(r => {
    const p = panel('kana'), f = el('div', 'kb'), i = el('input'), cnt = el('small', 'cnt'), keys = el('div', 'keys'), fn = el('div', 'fn'), row = el('div', 'kf'); let md = 'h', up = false, os = false; const cut = v => [...v].slice(0, max).join('');
    i.type = 'text'; i.value = value; i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('autocorrect', 'off'); i.setAttribute('autocapitalize', 'off'); i.inputMode = 'none'; i.enterKeyHint = 'done'; i.setAttribute('aria-label', title);
    const val = () => cut(i.value.replace(/[\u0000-\u001f]/g, '').trim()), done = () => { const v = val(); if (!v) { sfx('back'); return; } i.blur(); sfx('stamp'); closePanel(); scrollTo(0, 0); r(v); };
    const paint = () => { const n = [...i.value].length; cnt.textContent = `${Math.min(n, max)}/${max}`; ok.disabled = !val(); }, put = (v, at) => { i.value = v; if (document.activeElement === i) i.setSelectionRange(at, at); paint(); }, pos = () => document.activeElement === i ? [i.selectionStart, i.selectionEnd] : [i.value.length, i.value.length];
    const type = c => { const [a, b] = pos(), v = i.value.slice(0, a) + c + i.value.slice(b); if ([...v].length > max) { sfx('back'); return; } sfx('key'); put(v, a + c.length); }, del = () => { let [a, b] = pos(); if (a === b) { if (!a) { sfx('back'); return; } a -= [...i.value.slice(0, a)].pop().length; } sfx('del'); put(i.value.slice(0, a) + i.value.slice(b), a); };
    const mod = k => { const a = pos()[0], c = i.value[a - 1]; if (!c) { sfx('back'); return; } const q = md === 'e' ? c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase() : kanaMod(c, k); if (q === c) { sfx('back'); return; } sfx('key'); put(i.value.slice(0, a - 1) + q + i.value.slice(a), a); };
    const draw = () => { const at = [...keys.children].indexOf(pad.sel); keys.innerHTML = ''; KEYS[md === 'e' ? 'e' : 'h'].forEach(l => [...l].forEach(c => { const q = md === 'k' ? toK(c) : md === 'e' && up ? c.toUpperCase() : c, b = btn('', 'k', () => type(q)); b.textContent = q; keys.append(b); })); keys.firstChild.dataset.first = 1; if (at >= 0) select(keys.children[at]); [...md3.children].forEach((b, k) => { const on = 'hke'[k] === md; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); dk.disabled = md === 'e'; sm.textContent = md === 'e' ? 'A/a' : '小'; };
    const setMd = m => { md = m; sfx('move'); draw(); }, md3 = el('div', 'md'); ['かな', 'カナ', 'ABC'].forEach((t, k) => md3.append(btn(t, 'k', () => setMd('hke'[k]))));
    const dk = btn('゛゜', 'k dk', () => mod('dk')), sm = btn('小', 'k', () => { if (md === 'e') { up = !up; sfx('move'); draw(); } else mod('sm'); }), sp = btn('空白', 'k', () => type('　')), bs = btn('けす', 'k', del), ok = btn('けってい', 'k go', done); dk.setAttribute('aria-label', '濁点・半濁点'); sm.setAttribute('aria-label', '小さい字'); fn.append(md3, dk, sm, sp, bs, ok);
    i.addEventListener('input', e => { if (!e.isComposing) { const v = cut(i.value); if (v !== i.value) i.value = v; } paint(); }); i.addEventListener('compositionend', () => { i.value = cut(i.value); paint(); }); i.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); done(); } });
    f.addEventListener('mousedown', e => { if (e.target !== i) e.preventDefault(); });   // キーを押しても、入力の場所がなくならないように
    row.append(i); if (suffix) row.append(el('b', '', suffix)); row.append(cnt); if (touchDev) { const o = btn('漢字で入力', 'os', () => { os = !os; f.classList.toggle('osk', os); o.textContent = os ? '50音にもどす' : '漢字で入力'; i.blur(); i.inputMode = os ? 'text' : 'none'; if (os) i.focus(); sfx('move'); }); row.append(o); }
    f.append(el('h2', '', title), row, keys, fn, el('p', 'kn', note), el('p', 'kh', [['A', '打つ'], ['B', 'けす'], ['X', 'かな・カナ・ABC'], ['Y', md === 'h' ? '゛゜小' : ''], ['＋', 'けってい']].map(q => pk(...q)).join(''))); p.append(f); draw(); paint();
    Object.assign(padH.panel, { B: del, X: () => setMd('hke'['hke'.indexOf(md) + 1] || 'h'), Y: () => mod('all'), plus: done }); if (!touchDev) setTimeout(() => { if (!pad.on) i.focus(); }, 60);
  });
}
const askName = async () => { reg.name = await kana({ title: 'お名前', max: 8, value: reg.name, note: '8文字まで' }); };
/* 回して選ぶドラム */
function drum(label, n, v, fn) {
  const e = el('div', 'drum scroll'), HH = 46; let val = v, N = n, lock = 0; e.tabIndex = 0; e.setAttribute('role', 'spinbutton'); e.setAttribute('aria-label', label); const mark = () => { e.querySelectorAll('b').forEach((q, i) => q.classList.toggle('on', i + 1 === val)); e.setAttribute('aria-valuenow', val); };
  const go = (k, fast) => { val = clamp(k, 1, N); lock = performance.now() + 700; mark(); e.scrollTo({ top: (val - 1) * HH, behavior: fast ? 'instant' : 'smooth' }); if (!fast) sfx('move'); fn(val); }, fill = () => { e.innerHTML = ''; for (let i = 1; i <= N; i++) { const q = el('b', '', i); q.addEventListener('click', () => go(i)); e.append(q); } };
  e.addEventListener('scroll', () => { if (performance.now() < lock) return; const k = clamp(Math.round(e.scrollTop / HH) + 1, 1, N); if (k !== val) { val = k; mark(); sfx('move'); fn(val); } }); for (const ev of ['pointerdown', 'wheel']) e.addEventListener(ev, () => { lock = 0; }, { passive: true });
  e.addEventListener('keydown', q => { const k = { ArrowUp: -1, ArrowDown: 1 }[q.key]; if (k) { q.preventDefault(); q.stopPropagation(); step(k); } }); const step = d => go((val - 1 + d + N) % N + 1); fill(); return { e, go, step, size(m) { if (m === N) return; N = m; val = Math.min(val, N); fill(); go(val, true); } };
}
function askBirth() { return new Promise(r => {
  const p = panel('card'), f = el('div'), row = el('div', 'drums'), d = drum('日', DAYS[reg.bm - 1], reg.bd, v => { reg.bd = v; }), m = drum('月', 12, reg.bm, v => { reg.bm = v; d.size(DAYS[v - 1]); }), D = [m, d]; let k = 0; const pickD = q => { k = q; D.forEach((o, i) => o.e.classList.toggle('cur', i === k)); };
  row.append(m.e, el('span', '', '月'), d.e, el('span', '', '日')); const ok = () => { sfx('stamp'); closePanel(); r(); }; f.append(el('h2', '', 'お誕生日'), row, el('small', '', '※あとから変えられません'), btn('これでOK', 'main', ok)); p.append(f); m.go(reg.bm, true); d.go(reg.bd, true); pickD(0);
  Object.assign(padH.panel, { free: 1, A: ok, dir: q => { if (q === 'l' || q === 'r') { pickD(q === 'r' ? 1 : 0); sfx('move'); } else { pickD(k); D[k].step(q === 'd' ? 1 : -1); } } });
}); }
const lookYaw = { v: 0, to: .25 };
let lookShot = 'mirror', mirror = null;   // mirror＝かがみの前、photo＝写真をとる所
/* 選ぶ画面に出す、顔の部分の小さな絵 */
function faceThumb(key, i) {
  const L = { ...reg.look, [key]: i }, S = 300, [a, g] = cnv(S), [c, q] = cnv(104, 78); paintFace(g, S, false, L); const [cx, cy, w] = { eye: [.40, -.06, .62], nose: [0, -.24, .62], mouth: [0, -.49, .56], cheek: [.60, -.30, .72] }[key], X = x => S / 2 + x / 1.2 * S / 2, Y = y => S / 2 - y / 1.2 * S / 2, sw = w / 2.4 * S;
  if (key === 'nose') { const k = S / 2.4; g.fillStyle = SKINS[L.skin][1]; g.beginPath(); if (i === 2) { g.moveTo(X(0), Y(-.13)); g.quadraticCurveTo(X(.09), Y(-.32), X(0), Y(-.33)); g.quadraticCurveTo(X(-.09), Y(-.32), X(0), Y(-.13)); } else g.ellipse(X(0), Y(-.25), k * (i ? .15 : .095), k * (i ? .055 : .07), 0, 0, 7); g.fill(); }
  q.drawImage(a, X(cx) - sw / 2, Y(cy) - sw * .375, sw, sw * .75, 0, 0, 104, 78); return c;
}
const hex = c => '#' + C(c).getHexString();
const LOOKS = [
  { t: 'はだの色', key: 'skin', L: SKIN_ORDER, dot: i => SKINS[i][0] }, { t: 'かみがた', key: 'hair', L: HSTY.map((_, i) => i), txt: i => HSTY[i].n }, { t: 'かみの色', key: 'hc', L: HCOL.map((_, i) => i), dot: i => `linear-gradient(145deg,${hex(HCOL[i][1])},${hex(HCOL[i][0])})` }, { t: '目の形', key: 'eye', L: EYES.map((_, i) => i), th: EYE_N },
  { t: '目の色', key: 'ec', L: ECOL.map((_, i) => i), dot: i => `linear-gradient(180deg,${ECOL[i][0]},${ECOL[i][2]})` }, { t: 'はな', key: 'nose', L: [0, 1, 2], th: NOSE_N }, { t: '口', key: 'mouth', L: [0, 1, 2, 3], th: MOUTH_N }, { t: 'ほっぺ', key: 'cheek', L: [0, 1, 2], th: CHEEK_N }
];
/* かがみを見ながら、見た目をきめる */
function askLook() { return new Promise(async r => {
  await fade(true); hush(); mode = 'look'; lookShot = 'mirror'; if (mirror) mirror.visible = true; recS.add(player); player.position.set(BOOTH, .08, 0); player.visible = true; dressPlayer(reg.look); uShade.value = 0; lookYaw.v = 0; lookYaw.to = .25; lightRec(BOOTH); await fade(false); const p = panel('look'), L = reg.look, box = el('div', 'scroll'), tabs = el('div', 'tabs'); let cur = 0;
  const tab = k => { cur = (k + LOOKS.length) % LOOKS.length; const Q = LOOKS[cur]; [...tabs.children].forEach((b, i) => { b.classList.toggle('on', i === cur); b.setAttribute('aria-pressed', i === cur); }); box.innerHTML = ''; box.scrollTop = 0; const g = el('div', 'opts');
    Q.L.forEach((i, n) => { const b = btn('', '', () => { if (L[Q.key] === i) return; L[Q.key] = i; [...g.children].forEach((c, q) => { c.classList.toggle('on', Q.L[q] === i); c.setAttribute('aria-pressed', Q.L[q] === i); }); sfx('move'); dressPlayer(L); }); if (Q.dot) { b.className = 'dot'; b.style.background = Q.dot(i); b.setAttribute('aria-label', Q.t + (n + 1)); } else if (Q.txt) { b.className = 'pill'; b.textContent = Q.txt(i); } else { b.className = 'th'; b.append(faceThumb(Q.key, i), el('span', '', Q.th[i])); } b.classList.toggle('on', L[Q.key] === i); b.setAttribute('aria-pressed', L[Q.key] === i); g.append(b); }); box.append(g); };
  LOOKS.forEach((q, i) => tabs.append(btn(q.t, 'tab', () => { sfx('move'); tab(i); }))); const turn = () => { lookYaw.to = lookYaw.to > 1 ? .25 : Math.PI + .3; sfx('move'); };
  const ft = el('div', 'foot'); ft.append(btn('うしろを見る', 'sub', turn), btn('これでOK', 'main', async () => { sfx('done'); closePanel(); lookYaw.to = .0; r(); })); p.append(el('h2', '', 'かがみの前で、みだしなみ'), tabs, box, ft, el('p', 'kh', pk('L', '') + pk('R', 'えらぶ所をかえる') + pk('X', 'うしろを見る'))); tab(0);
  const mv = d => { sfx('move'); tab(cur + d); select(box.querySelector('.on')); }; Object.assign(padH.panel, { L: () => mv(-1), R: () => mv(1), X: turn });
}); }
/* 証明写真をとって、パスポートを作る */
function askPhoto() { return new Promise(async r => {
  await fade(true); lookShot = 'photo'; mirror.visible = false; lookYaw.v = lookYaw.to = 0; const p = panel('photo'), fr = el('div', 'frame', '<i></i><i></i><i></i><i></i>'), sh = btn('さつえい', 'main', () => shoot()); p.append(fr, el('p', 'pc', 'まっすぐ前を見て……'), sh); await fade(false); let busy = false;
  const shoot = async () => { if (busy) return; busy = true; blink = 9; sfx('shutter'); step(.001); draw(); const q = fr.getBoundingClientRect(), k = canvas.width / innerWidth, [c, g] = cnv(300, 400); g.drawImage(canvas, q.left * k, q.top * k, q.width * k, q.height * k, 0, 0, 300, 400); const fl = el('div', 'flash'); document.body.append(fl); setTimeout(() => fl.remove(), 700); await wait(650); closePanel(); r(c); }; padH.panel.A = shoot;
}); }
function showPassport(photo) { return new Promise(r => {
  const p = panel('passp'), c = el('div', 'pass'), t = new Date(), logo = el('canvas'), ds = v => `${v.getFullYear()}年${v.getMonth() + 1}月${v.getDate()}日`; logo.width = logo.height = 160; emblem(logo.getContext('2d'), 80, 84, 74, '#f0a03a', '#fffaf0'); const ph = el('div', 'ph'), inf = el('div', 'inf', `<p><small>おなまえ</small><b>${esc2(reg.name)}</b></p><p><small>おたんじょう日</small><b>${reg.bm}月${reg.bd}日</b></p><p><small>発行した日</small><b>${ds(t)}</b></p>`), st = el('div', 'stamp', '移住<br>許可'); ph.append(photo);
  const hd = el('div', 'ph1'); hd.append(logo, el('b', '', '移住パスポート'), el('small', '', 'こもれび開発')); const bd = el('div', 'pb'); bd.append(ph, inf, st); c.append(hd, bd); p.append(c, btn('うけとる', 'main', () => { sfx('ok'); closePanel(); r(); })); sfx('paper'); setTimeout(() => sfx('stamp'), 620);
}); }
function askIsle(ids) { return new Promise(r => {
  const list = () => { const p = panel('isles'), g = el('div', 'grid scroll'); p.append(el('h2', '', 'どの島にする？'), g); ids.forEach((id, i) => { const c = el('canvas'); drawMap(c, id, 3); const b = btn('', 'isle', () => { sfx('paper'); big(id, i); }); b.append(c, el('span', '', ISLES[id].n)); g.append(b); }); };
  const big = (id, i) => { const p = panel('isles big'), c = el('canvas'); drawMap(c, id, 8); c.setAttribute('role', 'img'); c.setAttribute('aria-label', ISLES[id].n + 'の地図'); const T = makeIsle(id), info = el('div', 'info'), n = f => { let s = 0; for (let k = 0; k < W * D; k++) if (f(k)) s++; return s; }; const hi = n(k => T.lev[k]), wt = [ISLES[id].r.filter(q => q.p[q.p.length - 1][0] < 0 || q.p[q.p.length - 1][0] > 80 || q.p[q.p.length - 1][1] > 64).length + ISLES[id].r.filter(q => q.p[0][0] < 0).length][0]; info.append(el('div', 'leg', '' + [['#e8843c', '案内所', ''], ['#3f86c4', '空港', ''], ['#80ba5c', '低い草地', 'q'], ['#60a04e', '高台', 'q'], ['#468644', 'もっと高い所', 'q'], ['#60bede', '川と池', 'q'], ['#f3e2ac', '砂浜', 'q']].map(([c1, n1, k]) => `<span><i class="${k}" style="background:${c1}"></i>${n1}</span>`).join('')), el('p', '', [`河口 ${wt}か所`, `池 ${ISLES[id].pond.length}つ`, `滝 ${T.falls.length}つ`, `高台 ${hi > 900 ? '広い' : hi > 650 ? 'ふつう' : 'せまい'}`].map(q => `<span>${q}</span>`).join(''))); const ft = el('div', 'foot'); padH.panel.B = () => { sfx('back'); list(); }; ft.append(btn('ほかの島を見る', 'sub', () => { sfx('back'); list(); }), btn('この島にする', 'main', () => { sfx('stamp'); closePanel(); reg.isle = id; r(); })); ft.lastChild.dataset.first = 1; const w = el('div', 'mapw'); w.append(c); p.append(el('h2', '', ISLES[id].n), w, info, ft); void i; };
  sfx('paper'); list();
}); }
async function reception() {
  await fade(true); await fontReady; buildReception(); lightRec(0); mode = 'rec'; resize(); document.body.classList.remove('titled'); show('#title', false); playSong('rec'); await wait(350); await fade(false); await wait(500); sfx('bell');
  const h = new Date().getHours(), hi = h >= 5 && h < 11 ? 'おはようございます！' : h < 18 && h >= 11 ? 'こんにちは！' : 'こんばんは！';
  await say('a', hi + '\nこもれび開発の *島ぐらし受付* へ、ようこそ！', 'ようこそ！'); await say('b', 'わたしはキナコ。こっちは、ふたごのコムギです。', 'コムギです！');
  await say('a', 'このたびは *はじめての島ぐらし おひっこしパック* に\nお申しこみいただき、ありがとうございます！', 'ございます！'); await say('b', '飛行機も、テントも、のんびりした毎日も、\nぜーんぶ入った、おとくなパックなんですよ。', 'おとくです！');
  for (;;) { await say('a', '今日はこれから、いくつか質問をして、\n移り住む島を決めていただきます。', '決めちゃいます！', true); const k = await ask(['さっそく始める', 'どんな島ぐらし？']); if (!k) break; await say('b', '行き先は、だれも住んでいない小さな島。\n海と川と、たくさんの木があるだけの場所です。', 'なんにもない！'); await say('a', 'だからこそ、何をするかは *ぜんぶ自由*！\n暮らしは、少しずつ自分の手で作っていくんです。', '作っていくんです！'); }
  for (;;) { await say('b', 'では最初に、お名前を教えてください！', 'ください！', true); hush(); await askName(); await say('a', `*${esc(reg.name)}* さん、でよろしいですか？`, 'よろしいですか？', true); if (!(await ask(['うん、そうだよ', '書き直す']))) break; }
  foxes.forEach(f => { f.userData.smile = 1.2; }); await say('a', `${esc(reg.name)}さん！ すてきなお名前ですね。`, 'すてき！');
  for (;;) { await say('b', 'お誕生日は、いつですか？\nこれは *あとから変えられない* ので、しんちょうに！', 'しんちょうに！', true); await askBirth(); await say('b', `*${reg.bm}月${reg.bd}日* ですね？`, '合ってます？', true); if (!(await ask(['合ってるよ', '直したい']))) break; }
  await say('a', '次は、*移住パスポート* にのせる写真です！\nまずは、スタイルをえらんでください。', 'えらんでください！', true); { const k = await ask(['おとこのこ', 'おんなのこ']); if (reg.look.style !== k) Object.assign(reg.look, k ? { style: 1, hair: 2, eye: 7 } : { style: 0, hair: 0, eye: 0 }); }
  await say('b', 'ではあちらのかがみで、身だしなみをどうぞ！\nスタイルも見た目も、あとから変えられますよ。', 'どうぞどうぞ！');
  for (;;) { await askLook(); const ph = await askPhoto(); await fade(true); mode = 'rec'; lookShot = 'mirror'; lightRec(0); await fade(false); await say('b', 'わあ、とってもいい写真！\nこれでパスポートを作りますね。', '作りますね！', true); if (await ask(['おねがい！', 'やり直す'])) continue; hush(); await showPassport(ph); break; }
  await say('a', 'なくさないように、持っていてくださいね。', 'くださいね！'); await say('a', 'お住まいは、*きたはんきゅう* と *みなみはんきゅう* の\nどちらですか？ 島の季節を、そちらに合わせます。', '合わせます！', true); reg.south = (await ask(['きたはんきゅう（日本など）', 'みなみはんきゅう'])) === 1;
  await say('b', 'さあ、いよいよ島えらびです！\n今日ご案内できるのは、*この4つ*。', 'この4つ！'); const ids = drawFour();
  for (;;) { hush(); await askIsle(ids); await say('a', `*${ISLES[reg.isle].n}* の地形ですね！\n一度決めると、あとから変えられません。いいですか？`, 'いいですか？', true); if (!(await ask(['ここに決めた！', 'もう一度見る']))) break; }
  foxes.forEach(f => { f.userData.smile = 1.4; }); sfx('done'); await say('b', 'いい島をえらびましたね！\n川も崖も、歩くのが楽しみです。', '楽しみです！'); await say('a', '最後の質問です。もしも無人島に、\n*ひとつだけ* 物を持っていくとしたら？', 'ひとつだけ！', true); reg.item = await ask(ITEMS);
  await say('b', `『${ITEMS[reg.item]}』！\n${['どこでもぐっすり、だいじですよね。', '夜もこわくない、かしこい選択です。', 'わけてもらえると、うれしいです。', 'たいくつは、つらいですもんね。'][reg.item]}`, reg.item === 2 ? 'ください！' : 'なるほど！'); await say('a', 'あ、これは *ただのアンケート* なので、\n実際の荷物にはなりません。', 'なりません！');
  await say('b', 'これで手続きは、すべて完了です！\n飛行機の準備も、ばっちりですよ。', 'ばっちり！'); foxes.forEach(f => { f.userData.smile = 1.6; }); await say('a', `それでは ${esc(reg.name)}さん、\nいってらっしゃいませ！`, 'いってらっしゃいませ！'); hush();
  save = checkSave({ v: 4, isle: reg.isle, player: { name: reg.name, bm: reg.bm, bd: reg.bd, south: reg.south, item: reg.item, look: reg.look }, fruit: Math.random() * FRUITS.length | 0, made: Date.now() }); stopSong(); await depart();
}
const esc = s => s.replace(/\*/g, '＊');

/* ============================================================
   23. 機内の案内映像・飛行機・空港のロビー・桟橋の出迎え
   ============================================================ */
const cabCam = new THREE.PerspectiveCamera(46, 1, .3, 90); cabCam.layers.enable(LOCAL); let cabS = null, lobS = null; const staff = [];
const cab = { on: false, t: 0, eng: .16, look: 0, pvT: -1, tex: null, g: null, win: null, wg: null, k: 0, last: 0 };
/* ---- 案内映像の絵 ---- */
const PV = { D: 5.6, W: 768, H: 432 };
function pvDraw(g, t) {
  const W = PV.W, H = PV.H, D = PV.D, n = 6, i = clamp(Math.floor(t / D), 0, n - 1), q = t - i * D; pvScene(g, i, q); if (i && q < .7) { g.save(); g.globalAlpha = 1 - q / .7; pvScene(g, i - 1, D + q); g.restore(); } if (t < .8) { g.fillStyle = `rgba(20,16,12,${1 - t / .8})`; g.fillRect(0, 0, W, H); }
  g.fillStyle = 'rgba(255,255,255,.035)'; for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 2);
}
function pvScene(g, i, t) {
  const W = PV.W, H = PV.H, sky = (a, b) => { const q = g.createLinearGradient(0, 0, 0, H); q.addColorStop(0, a); q.addColorStop(1, b); g.fillStyle = q; g.fillRect(0, 0, W, H); }, circ = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }, oval = (x, y, a, b, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, a, b, 0, 0, 7); g.fill(); };
  const cloud = (x, y, s, c = 'rgba(255,255,255,.92)') => { for (const [a, b, r] of [[-46, 6, 30], [-14, -12, 40], [28, -4, 34], [58, 9, 24]]) circ(x + a * s, y + b * s, r * s, c); }, text = (s, x, y, z, c, w = 0, wc = '#fff') => { g.font = `800 ${z}px ` + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; if (w) { g.lineWidth = w; g.lineJoin = 'round'; g.strokeStyle = wc; g.strokeText(s, x, y); } g.fillStyle = c; g.fillText(s, x, y); };
  const palm = (x, y, s, sw = 0) => { g.strokeStyle = '#a8713f'; g.lineWidth = 15 * s; g.lineCap = 'round'; const tx = x + 26 * s + sw * 5, ty = y - 128 * s; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 2 * s, y - 70 * s, tx, ty); g.stroke(); g.strokeStyle = '#4f9a52'; g.lineWidth = 15 * s; for (const a of [-2.9, -2.2, -1.3, -.5, .25]) { g.beginPath(); g.moveTo(tx, ty); g.quadraticCurveTo(tx + Math.cos(a) * 42 * s, ty + Math.sin(a) * 42 * s - 14 * s, tx + Math.cos(a) * 78 * s + sw * 3, ty + Math.sin(a) * 52 * s + 22 * s); g.stroke(); } circ(tx - 6 * s, ty + 8 * s, 9 * s, '#7a4a2a'); circ(tx + 9 * s, ty + 10 * s, 9 * s, '#8a5630'); };
  const tree = (x, y, s, sh = 0) => { g.fillStyle = '#9a6a42'; g.fillRect(x - 11 * s, y - 62 * s, 22 * s, 64 * s); for (const [a, b, r] of [[-40, -88, 42], [40, -88, 42], [0, -124, 52], [0, -82, 46]]) circ(x + a * s + sh * 2, y + b * s, r * s, '#5fae58'); for (const [a, b, r] of [[-34, -100, 24], [26, -138, 24]]) circ(x + a * s + sh * 2, y + b * s, r * s, '#84c76c'); for (const [a, b] of [[-32, -76], [4, -112], [36, -80]]) { circ(x + a * s + sh * 2, y + b * s, 12 * s, '#e8583f'); circ(x + a * s - 4 * s + sh * 2, y + b * s - 4 * s, 4 * s, '#ff9d84'); } };
  const tent = (x, y, s, c) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y - 128 * s); g.quadraticCurveTo(x + 64 * s, y - 40 * s, x + 104 * s, y); g.lineTo(x - 104 * s, y); g.quadraticCurveTo(x - 64 * s, y - 40 * s, x, y - 128 * s); g.fill(); g.fillStyle = '#fff1d8'; g.beginPath(); g.moveTo(x, y - 122 * s); g.lineTo(x + 54 * s, y); g.lineTo(x - 54 * s, y); g.fill(); g.fillStyle = '#5b4030'; g.beginPath(); g.moveTo(x, y - 92 * s); g.lineTo(x + 34 * s, y); g.lineTo(x - 34 * s, y); g.fill(); circ(x, y - 130 * s, 7 * s, '#f3b13c'); };
  const pal = (x, y, s, fur, sh, ear, j = 0) => { y -= Math.abs(Math.sin(t * 5 + x)) * j; g.fillStyle = sh; g.beginPath(); g.ellipse(x, y - 24 * s, 25 * s, 30 * s, 0, 0, 7); g.fill(); if (ear === 'long') for (const q of [-1, 1]) oval(x + q * 14 * s, y - 116 * s, 9 * s, 30 * s, fur); else if (ear === 'tri') for (const q of [-1, 1]) { g.fillStyle = fur; g.beginPath(); g.moveTo(x + q * 10 * s, y - 100 * s); g.lineTo(x + q * 36 * s, y - 118 * s); g.lineTo(x + q * 38 * s, y - 78 * s); g.fill(); } else for (const q of [-1, 1]) circ(x + q * 28 * s, y - 98 * s, 13 * s, fur); oval(x, y - 74 * s, 42 * s, 36 * s, fur); for (const q of [-1, 1]) { oval(x + q * 15 * s, y - 74 * s, 4.5 * s, 7 * s, '#2c1a17'); oval(x + q * 26 * s, y - 62 * s, 7 * s, 4.5 * s, 'rgba(255,130,115,.6)'); } oval(x, y - 63 * s, 5 * s, 3.5 * s, '#5b3828'); };
  if (i === 0 || i === 5) { // はじめと終わりの題字
    sky('#8fd2ee', '#fff0cc'); g.save(); g.translate(W / 2, H * (i ? .36 : .40)); g.rotate(t * .06); g.fillStyle = 'rgba(255,255,255,.28)'; for (let k = 0; k < 14; k++) { g.rotate(Math.PI / 7); g.beginPath(); g.moveTo(0, 0); g.lineTo(-46, -620); g.lineTo(46, -620); g.fill(); } g.restore(); const s = 1 + Math.max(0, .5 - t) * -.8; g.save(); g.translate(W / 2, H * (i ? .36 : .40)); g.scale(s, s); emblem(g, 0, 0, 92 + Math.sin(t * 2) * 3, '#f0a03a', '#fffaf0'); g.restore();
    text(i ? 'きみだけの島へ、いらっしゃい！' : 'こもれび開発', W / 2, H * (i ? .74 : .75), i ? 46 : 58, '#3f8f86', 12); text(i ? 'はじめての島ぐらし おひっこしパック' : 'presents', W / 2, H * .88, 27, '#8a6a4c', 8); return;
  }
  if (i === 1) { // 空から見た島
    sky('#58b4c4', '#7fd0cb'); g.fillStyle = 'rgba(255,255,255,.25)'; for (let k = 0; k < 26; k++) g.fillRect((k * 137 + t * 14) % (W + 90) - 90, (k * 71) % H, 60, 4); const z = 1 + t * .035; g.save(); g.translate(W * .52, H * .52); g.scale(z, z); oval(0, 6, 262, 150, 'rgba(190,240,230,.55)'); oval(0, 0, 230, 124, '#f3e2ac'); oval(-6, -8, 200, 100, '#86c266'); oval(-60, -42, 96, 44, '#62a552'); oval(-76, -54, 54, 24, '#4a8f48'); g.strokeStyle = '#5fbfe0'; g.lineWidth = 15; g.lineCap = 'round'; g.beginPath(); g.moveTo(10, -80); g.bezierCurveTo(50, -30, 0, 10, 60, 40); g.quadraticCurveTo(92, 60, 100, 108); g.stroke(); for (let k = 0; k < 15; k++) { const a = k * 2.4, r = 40 + (k * 37) % 130, x = Math.cos(a) * r - 8, y = Math.sin(a) * r * .48 - 6; circ(x, y, 12, '#3f8f4c'); circ(x - 3, y - 4, 7, '#6fb85e'); } oval(20, 22, 34, 20, '#e8c795'); g.fillStyle = '#8ccfae'; g.beginPath(); g.moveTo(20, -2); g.lineTo(42, 24); g.lineTo(-2, 24); g.fill(); g.restore();
    cloud((W + 240 - t * 46) % (W + 300) - 100, H * .20, 1.25); cloud((W * .5 + 300 - t * 60) % (W + 300) - 60, H * .86, 1.5); text('だれも知らない、小さな島', W / 2, H * .12, 40, '#2f7f8c', 10); return;
  }
  if (i === 2) { // 自然
    sky('#7fc8f0', '#dff4e6'); cloud(150 + t * 8, 84, 1); cloud(610 + t * 6, 120, .8); oval(W * .25, H * .92, 420, 150, '#9fd07c'); oval(W * .82, H * .98, 420, 170, '#86c266'); g.fillStyle = '#7dbb60'; g.fillRect(0, H * .80, W, H); const sh = Math.sin(t * 9) * Math.max(0, 1 - Math.abs(t - 2.6)); tree(210, H * .84, 1.45, sh); tree(560, H * .82, 1.15); if (t > 2.6) for (const [a, d] of [[150, 0], [214, .12], [268, .2]]) { const y = Math.min(H * .87, H * .5 + 420 * Math.pow(Math.max(0, t - 2.6 - d), 2)); circ(a, y, 17, '#e8583f'); circ(a - 6, y - 6, 5, '#ff9d84'); }
    for (let k = 0; k < 11; k++) { const x = 40 + k * 70, y = H * .92 + (k % 3) * 9; g.strokeStyle = '#4f9a52'; g.lineWidth = 4; g.beginPath(); g.moveTo(x, y + 20); g.lineTo(x, y); g.stroke(); for (let p = 0; p < 5; p++) circ(x + Math.cos(p * 1.257) * 8, y + Math.sin(p * 1.257) * 8, 6, ['#fff', '#ffd34d', '#f79ab0'][k % 3]); circ(x, y, 5, '#f3a03c'); } { const x = 380 + Math.sin(t * 1.3) * 120, y = 190 + Math.sin(t * 2.7) * 34, w = Math.abs(Math.sin(t * 13)) * 22 + 5; for (const q of [-1, 1]) { oval(x + q * w * .7, y - 6, w * .7, 17, '#ffb648'); oval(x + q * w * .55, y + 12, w * .5, 11, '#ff8f4a'); } g.fillStyle = '#4a2c1c'; g.fillRect(x - 2.5, y - 14, 5, 32); } text('海と、川と、木と花と', W / 2, H * .12, 40, '#3f7f52', 10); return;
  }
  if (i === 3) { // のんびりした暮らし
    sky('#ffd9a0', '#ffeecb'); circ(W * .74, H * .34, 54, '#fff6d8'); g.fillStyle = '#4fb0b4'; g.fillRect(0, H * .52, W, H); g.fillStyle = 'rgba(255,255,255,.5)'; for (let k = 0; k < 10; k++) g.fillRect((k * 97 + t * 10) % W, H * (.56 + (k % 4) * .035), 64, 4); oval(W * .4, H * .98, 620, 150, '#f3e2ac'); palm(110, H * .84, 1.35, Math.sin(t * 1.4)); palm(676, H * .82, 1.1, Math.sin(t * 1.4 + 1)); tent(330, H * .84, 1.25, '#f2b04a'); g.strokeStyle = '#fff'; g.lineWidth = 3; g.fillStyle = '#e8705a'; { const y = H * .86; g.strokeStyle = '#8a5f3a'; g.lineWidth = 7; g.beginPath(); g.moveTo(480, y); g.lineTo(526, y - 56); g.moveTo(560, y); g.lineTo(500, y - 40); g.stroke(); } pal(530, H * .88, 1.0, '#f3d9ae', '#3f86c4', 'round', 5); text('のんびり、すきなことを', W / 2, H * .12, 40, '#a8602f', 10); return;
  }
  // 夜のたき火と、なかま
  sky('#141c48', '#4a4a86'); for (let k = 0; k < 60; k++) circ((k * 131) % W, (k * 67) % (H * .55), 1.2 + (k % 3) * .7, `rgba(255,248,220,${.45 + .4 * Math.sin(t * 2 + k)})`); circ(W * .82, H * .20, 34, '#fff3c8'); circ(W * .835, H * .185, 30, '#1c2452'); oval(W * .5, H * 1.02, 620, 170, '#3d5a4c'); { const q = g.createRadialGradient(W / 2, H * .78, 10, W / 2, H * .78, 260); q.addColorStop(0, 'rgba(255,170,80,.75)'); q.addColorStop(1, 'rgba(255,150,60,0)'); g.fillStyle = q; g.fillRect(0, 0, W, H); } pal(210, H * .92, 1.15, '#f1c04e', '#2f8f88', 'round', 7); pal(320, H * .86, 1.0, '#5a5160', '#c8385a', 'tri', 7); pal(462, H * .86, 1.0, '#dfe3e8', '#4fae62', 'long', 7); pal(570, H * .92, 1.15, '#f2a94e', '#4fa39a', 'tri', 7);
  g.strokeStyle = '#7a4a2e'; g.lineWidth = 15; g.lineCap = 'round'; for (const q of [-1, 1]) { g.beginPath(); g.moveTo(W / 2 - q * 42, H * .93); g.lineTo(W / 2 + q * 30, H * .85); g.stroke(); } for (const [r, c, w] of [[62, '#ff7a2c', 0], [44, '#ffb13c', 1.7], [24, '#fff0a0', 3.1]]) { g.fillStyle = c; const f = 1 + Math.sin(t * 11 + w) * .08; g.beginPath(); g.moveTo(W / 2 - r * .62, H * .87); g.quadraticCurveTo(W / 2 - r * .9, H * .87 - r * 1.1, W / 2 + Math.sin(t * 7 + w) * 7, H * .87 - r * 2.2 * f); g.quadraticCurveTo(W / 2 + r * .9, H * .87 - r * 1.1, W / 2 + r * .62, H * .87); g.closePath(); g.fill(); } text('夜は、なかまと火をかこんで', W / 2, H * .12, 40, '#ffe9b8', 10, '#2a2c5c');
}
const NARR = ['こもれび開発が おとどけする、\n「はじめての島ぐらし おひっこしパック」。', '行き先は、だれも住んでいない 小さな島。\n地図にも、まだ名前がありません。', '木をゆらせば、果物がぽとり。\n海も川も花も、ぜんぶ あなたのごきんじょです。', '朝ねぼうしても、一日じゅう 海を見ていても。\n時間のつかい方は、あなたの自由。', '夜になったら、なかまと火をかこんで。\nひとりじゃないのも、島ぐらしの いいところ。', 'さあ、きみだけの島へ。\nワタシたちも、あちらで お待ちしていますよぉ。'];
/* 窓の外。k＝島までの近さ */
function winDraw(g, t, k) {
  const S = 384, q = g.createLinearGradient(0, 0, 0, S); q.addColorStop(0, '#4fa6ee'); q.addColorStop(.58, '#c4e9f7'); g.fillStyle = q; g.fillRect(0, 0, S, S); const hy = lerp(238, 214, k); g.fillStyle = '#3f9fb8'; g.fillRect(0, hy, S, S); const q2 = g.createLinearGradient(0, hy, 0, S); q2.addColorStop(0, 'rgba(190,232,236,.7)'); q2.addColorStop(.35, 'rgba(63,159,184,0)'); g.fillStyle = q2; g.fillRect(0, hy, S, S - hy);
  g.fillStyle = 'rgba(255,255,255,.35)'; for (let i = 0; i < 16; i++) g.fillRect((i * 83 - t * (16 + i % 5 * 9) + 9000) % (S + 60) - 60, hy + 14 + (i * 37) % 130, 26 + i % 4 * 9, 3); if (k > .01) { g.save(); g.translate(lerp(S * 1.02, S * .52, sstep(0, .7, k)), hy + 7 + k * 20); g.scale(k * 1.45 + .1, k * 1.45 + .1); const o = (x, y, a, b, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, a, b, 0, 0, 7); g.fill(); }; o(0, 7, 122, 16, 'rgba(210,245,240,.65)'); o(0, 2, 108, 13, '#f3e2ac'); g.fillStyle = '#6fb257'; g.beginPath(); g.moveTo(-98, 0); g.bezierCurveTo(-86, -28, -58, -26, -46, -30); g.bezierCurveTo(-30, -56, 4, -58, 22, -34); g.bezierCurveTo(46, -34, 82, -24, 96, 0); g.closePath(); g.fill(); g.fillStyle = '#5a9d4c'; g.beginPath(); g.moveTo(-48, -14); g.bezierCurveTo(-30, -56, 4, -58, 24, -14); g.fill(); for (let i = 0; i < 17; i++) o(-84 + i * 10.4, -8 - (i * 7) % 12 - (i > 4 && i < 11 ? 18 : 0), 8, 8, i % 2 ? '#3f8a4a' : '#5aa850'); g.restore(); }
  for (const [x, y, s, v] of [[60, 70, .8, 22], [300, 120, 1.1, 34], [180, 34, .6, 15]]) { const X = (x - t * v + 9000) % (S + 160) - 80; g.fillStyle = 'rgba(255,255,255,.92)'; for (const [a, b, r] of [[-30, 4, 18], [-6, -8, 25], [22, 2, 20]]) { g.beginPath(); g.arc(X + a * s, y + b * s, r * s, 0, 7); g.fill(); } }
}
function buildCabin() {
  if (cabS) return; cabS = new THREE.Scene(); const [l, h] = innerSun(cabS, 0xfff0d2, 1.25, 1.9); l.position.set(-3, 5.5, 3.6); h.groundColor.set(0xd9b48c); const add = (geo, mat, c = true, r = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = c; m.receiveShadow = r; m.frustumCulled = false; cabS.add(m); return m; }, cr = C(0xfff3dc), tl = C(0x5fb0a8), or = C(0xee8250), wd = C(0xc98f58), dk = C(0x5a4030), R = 1.62, ZF = -2.7;
  const wl = new Build(); wl.add(surf(64, 24, (u, v) => { const a = lerp(-.62, Math.PI + .62, u); return [Math.cos(a) * R, 1.02 + Math.sin(a) * 1.30, lerp(3.4, ZF, v)]; }), M4(), v => v.y < .74 ? tl : v.y < .80 ? cr : mix(cr, C(0xffe2b4), sstep(1.6, 2.4, v.y) * .5)); add(wl.geo(), matProp2, false, true);
  const b = new Build(); { const s = new THREE.Shape(); for (let i = 0; i <= 48; i++) { const a = lerp(-.62, Math.PI + .62, i / 48), x = Math.cos(a) * R * 1.01, y = 1.02 + Math.sin(a) * 1.31; i ? s.lineTo(x, y) : s.moveTo(x, y); } s.closePath(); b.add(new THREE.ShapeGeometry(s), M4(0, 0, ZF), v => v.y < .74 ? tl : v.y < .80 ? cr : C(0xffeccb)); } box(b, 0, .20, .2, 3.0, .10, 6.4, C(0xd9a86c), 0, .02); box(b, 0, .256, .2, .52, .014, 6.4, or, 0, .005);
  box(b, 0, 1.40, ZF + .05, 2.02, 1.18, .09, dk, 0, .05); box(b, 0, .755, ZF + .08, 1.1, .08, .12, wd, 0, .03); for (const s of [-1, 1]) cyl(b, s * .92, 2.16, ZF + .1, .05, .06, .10, or); for (let i = 0; i < 9; i++) b.add(new THREE.SphereGeometry(.034, 10, 8), M4(lerp(-1.05, 1.05, i / 8), 2.10 - Math.sin(i / 8 * 3.14) * .05 + .09, ZF + .10), C([0xffcf5a, 0xee8250, 0x5fb0a8][i % 3]));
  const seat = (x, z) => { box(b, x, .52, z + .34, .66, .20, .66, or, 0, .08); box(b, x, .92, z, .66, .84, .20, or, 0, .09); box(b, x, 1.25, z + .02, .44, .22, .215, cr, 0, .07); for (const s of [-1, 1]) box(b, x + s * .345, .72, z + .30, .09, .09, .56, wd, 0, .035); cyl(b, x, .34, z + .3, .10, .16, .26, dk); }; for (const z of [-1.32, .92]) for (const s of [-1, 1]) seat(s * .98, z);
  for (const s of [-1, 1]) { b.add(new THREE.CylinderGeometry(.035, .035, 6, 12), M4(s * 1.02, 2.02, .3, Math.PI / 2, 0, 0), wd); for (const z of [-1.5, -.45, .60]) b.add(new THREE.TorusGeometry(.325, .052, 14, 44), M4(s * 1.475, 1.24, z, 0, Math.PI / 2, 0), cr); } add(b.geo(), matProp2);
  const [c1, g1] = cnv(PV.W, PV.H), [c2, g2] = cnv(384, 384); cab.g = g1; cab.wg = g2; cab.tex = tex(c1, true, false); cab.win = tex(c2, true, false); g1.fillStyle = '#1b1712'; g1.fillRect(0, 0, PV.W, PV.H); winDraw(g2, 0, 0); cab.scr = add(new THREE.PlaneGeometry(1.86, 1.046).translate(0, 1.40, ZF + .105), patch(new THREE.MeshBasicMaterial({ map: cab.tex }), {}), false, false);
  const wm = patch(new THREE.MeshBasicMaterial({ map: cab.win }), {}); for (const s of [-1, 1]) for (const z of [-1.5, -.45, .60]) { const g = new THREE.CircleGeometry(.315, 40); g.rotateY(-s * Math.PI / 2); g.translate(s * 1.475, 1.24, z); add(g, wm, false, false); }
}
function dropScene(s) { s.traverse(m => { if (m.geometry) m.geometry.dispose(); }); if (cab.tex) { cab.tex.dispose(); cab.win.dispose(); cab.tex = null; } }
function stepCabin(dt) {
  cab.t += dt; const t = cab.t, asp = cabCam.aspect, por = clamp((1.25 - asp) / .7, 0, 1), k = sstep(0, 1, cab.look), bob = Math.sin(t * 1.7) * .006 + Math.sin(t * 13) * .0012 * (cab.eng * 4), a = V3(0, 1.36, lerp(.42, 1.75, por)), b = V3(lerp(-.42, .55, por), 1.27, -.40); cabCam.position.copy(a).lerp(b, k); cabCam.position.y += bob; const tg = V3(0, lerp(1.32, 1.18, por), -2.7).lerp(V3(-1.475, 1.24, -.45), k); cabCam.lookAt(tg); cabCam.updateMatrixWorld(); focus = lerp(3.1 + por, 1.6, k);
  if (cab.pvT >= 0) cab.pvT = Math.min(cab.pvT + dt, PV.D * 6 - .01); if (cab.goal !== undefined) cab.look = clamp(cab.look + dt / 1.7 * Math.sign(cab.goal - cab.look), 0, 1); cab.last -= dt; if (cab.last < 0) { cab.last = .05; if (cab.pvT >= 0 && cab.look < 1) { pvDraw(cab.g, cab.pvT); cab.tex.needsUpdate = true; } winDraw(cab.wg, t, cab.k); cab.win.needsUpdate = true; } if (cab.goal) cab.k = Math.min(1, cab.k + dt / 6.5);
}
/* とばせる待ち時間。とばしたら true */
function hold(ms) { return new Promise(r => { const t = setTimeout(() => { skipFn = null; r(false); }, ms); skipFn = () => { clearTimeout(t); r(true); }; }); }
async function narrate(w, tx, ms) { const e = $('#cap'), W0 = WHO[w]; e.innerHTML = `<b style="background:${W0.c}">${W0.n}</b>` + tx.replace('\n', '<br>'); show('#cap', true); let n = 0; const s = tx.replace(/[、。！「」\s]/g, ''), id = setInterval(() => { if (n >= s.length) { clearInterval(id); return; } voice(W0.f, s[n]); n += 2; }, 95), q = await hold(ms); clearInterval(id); show('#cap', false); return q; }
/* 客席で案内映像を見る → 窓の外に島が見える */
async function cabinScene() {
  buildCabin(); Object.assign(cab, { t: 0, pvT: -1, look: 0, goal: undefined, k: 0, eng: .13, last: 0 }); mode = 'cabin'; step(.016); draw(); show('#skip', true); await fade(false); let skip = await hold(900); if (!skip) { sfx('chime'); skip = await narrate('y', 'こもれび航空へ ようこそ。\nまずは、前のモニターを ごらんください！', 3600); }
  if (!skip) { cab.pvT = 0; playSong('isle'); for (let i = 0; i < NARR.length && !skip; i++) { cab.pvT = i * PV.D; skip = await narrate('c', NARR[i], PV.D * 1000 - 200); } } stopSong(); if (!skip) { cab.eng = .34; cab.goal = 1; await wait(1500); sfx('chime'); skip = await narrate('y', 'おっ、左手の窓を どうぞ！\nあれが、これから みなさんのくらす島です。', 5200); }
  show('#skip', false); show('#cap', false);
}
/* ---- 飛行機が島に着くまで ---- */
const fly = { t: 0, on: false, path: null, done: null }, T0 = 16.5;
function flyView(on) { wide = on ? 1 : 0; camera.far = on ? 640 : 90; U.uBend.value = on ? 0 : .0078; const a = on ? 80 : S.fn, b = on ? 420 : S.ff; scene.fog.near = a; scene.fog.far = b; WU.uFog.value.set(a, b); PU.fr.value = on ? 0 : S.far; camera.updateProjectionMatrix(); }
async function depart() {
  await fade(true, '飛行機にのっています…', true); world.add(player); if (titlePlane) { world.remove(titlePlane); titlePlane = null; } await wait(60); await buildIsle(save.isle, t => { $('#fade p').textContent = '飛行機にのっています…　' + t; }); dressIsle(); writeSave(); dressPlayer(save.player.look); player.visible = false;
  await cabinScene(); await fade(true); if (cabS) { dropScene(cabS); cabS = null; } await flight(); await fade(true); flyView(false); planeObj.position.copy(planeObj.userData.home); planeObj.rotation.set(0, Math.PI, 0); await lobbyScene(); await arriveIsle();
}
async function flight() {
  const h = planeObj.userData.home, { x: ax, z: az } = ISLE.air; fly.path = new THREE.CatmullRomCurve3([V3(ax - 62, 15, az + 78), V3(ax - 44, 15.5, az + 58), V3(ax - 22, 13, az + 44), V3(ax - 2, 8, az + 36), V3(h.x - .3, 2.6, h.z + 24), V3(h.x, WATER + .02, h.z + 11), V3(h.x, h.y, h.z)], false, 'centripetal'); fly.t = T0 * .30; fly.splash = false; flyView(true); mode = 'fly'; stepFly(0); draw(); $('#cap').textContent = ''; const fin = new Promise(r => { fly.done = r; }); show('#skip', true); await fade(false);
  await fin; show('#skip', false); show('#cap', false);
}
$('#skip').addEventListener('click', () => { if (skipFn) { sfx('ok'); const s = skipFn; skipFn = null; s(); return; } if (fly.done) { sfx('ok'); const d = fly.done; fly.done = null; d(); } });
function stepFly(dt) {
  fly.t += dt; const a = clamp(fly.t / T0, 0, 1), u = a < .75 ? a * 1.06 : .795 + (1 - Math.pow(1 - (a - .75) / .25, 1.7)) * .205, p = fly.path.getPointAt(Math.min(1, u)), d = fly.path.getTangentAt(Math.min(.999, u)), pl = planeObj, t = U.uTime.value; const yaw = a > .93 ? Math.PI : Math.atan2(d.x, d.z); let dy = (yaw - pl.rotation.y) % 6.2832; if (dy > Math.PI) dy -= 6.2832; if (dy < -Math.PI) dy += 6.2832; pl.rotation.order = 'YXZ'; pl.rotation.y = dt ? pl.rotation.y + dy * (1 - Math.exp(-dt * 3)) : yaw; pl.rotation.x = -Math.asin(clamp(d.y, -1, 1)) * .55 * (p.y > .5 ? 1 : 0); pl.rotation.z = lerp(pl.rotation.z, clamp(-dy * 2.2, -.5, .5), dt * 2); pl.position.copy(p); if (p.y > 2) pl.position.y += Math.sin(t * 1.3) * .12; pl.userData.prop.rotation.z += dt * lerp(26, 5, sstep(.85, 1, a));
  const { x: ax, z: az } = ISLE.air, tg = V3(), c = camera.position; if (a < .34) { const k = a / .34; c.set(p.x - 6.5 + k * 3, p.y + 1.6 + k * 1.2, p.z + 9 - k * 1); tg.set(p.x + 1.5, p.y + .6, p.z - 2); } else if (a < .68) { const k = (a - .34) / .34; c.set(p.x - d.x * 13 - 3, p.y + 6.5 - k * 1.5, p.z - d.z * 13 + 5); tg.set(lerp(p.x, 56, .35), p.y * .55, lerp(p.z, 50, .35)); } else { c.set(ax - 9, 2.6, az + 21.5); tg.set(p.x, p.y + 1.3, p.z); }
  if (camera.aspect < .9 && a < .68) c.sub(tg).multiplyScalar(1.55).add(tg);
  const v = c.distanceTo(tg); camera.lookAt(tg); camera.updateMatrixWorld(); U.uBendZ.value = c.z - 10; focus = v; U.uPlayer.value.set(-99, 0, -99); aimSun(p.x, p.y, p.z - 2); stepCull(p.x, p.z);
  if (a > .885 && !fly.splash) { fly.splash = true; sfx('splash'); } if (p.y < .1 && a < .985) { const q = Math.random(); if (q < dt * 26) puff(p.x + (Math.random() < .5 ? -.95 : .95), WATER + .02, p.z + 1.2); }
  const cp = a < .36 ? '' : a < .66 ? 'まもなく、左前方に島が見えてまいります' : a < .72 ? '' : a < .95 ? '着水します。ベルトをおしめください' : ''; const e = $('#cap'); if (cp) e.textContent = cp; e.classList.toggle('on', !!cp && !!fly.done); if (a >= 1 && fly.done) { const q = fly.done; fly.done = null; q(); }
}
/* ---- 空港のロビー ---- */
const CREW = [{ sp: 'gull', fur: '#f6f7f5', dark: '#5d6b78', belly: '#ffffff', eye: '#3f6f9a', look: 'brow', beak: 0xf2a02c, cup: 0x2f5f9a, shirt: 0x2f5f9a, shirt2: 0xf6d27a, pat: 'vest', scarf: 0xf3b13c, paw: '#9fadb8', cap: 0x2f5f9a, ph: .4, size: 1.10 }, { sp: 'gull', fur: '#dfe6ec', dark: '#7a8896', belly: '#ffffff', eye: '#8a5a4a', look: 'lash', lid: '#e58a5e', beak: 0xf4b850, cup: 0xe0704a, shirt: 0xe0704a, shirt2: 0xfff1d8, pat: 'vest', scarf: 0x4fa39a, paw: '#8f9eab', ph: 2.0, size: 1.04 }];
const lob = { door: 0, to: 0, L: null, R: null };
function buildLobby() {
  if (lobS) return; lobS = new THREE.Scene(); lobS.background = C(0xf6e6c8); const [l, h] = innerSun(lobS, 0xfff0d2, 2.0, 1.7); Object.assign(l.shadow.camera, { left: -6, right: 6, top: 5, bottom: -5 }); l.position.set(-3.4, 7, 5.6); h.groundColor.set(0xd9b48c);
  const add = (geo, mat, c = true, r = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = c; m.receiveShadow = r; m.frustumCulled = false; lobS.add(m); return m; }, wd = C(0xc48f5c), wl = C(0xe9bd85), cr = C(0xfff5e2), tl = C(0x57aaa6), or = C(0xee7a55), dk = C(0x8a5a38), ZB = -2.6, X = 5.4, DX = 2.75;
  const flT = signTex(512, 512, (g, w) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#dcb078' : '#e6bd87'; g.fillRect(0, i * w / 8, w, w / 8); g.fillStyle = 'rgba(120,80,44,.28)'; g.fillRect(0, i * w / 8, w, 3); g.fillRect((i * 171) % w, i * w / 8, 3, w / 8); } }); flT.wrapS = flT.wrapT = THREE.RepeatWrapping; flT.repeat.set(4, 6); { const g = new THREE.PlaneGeometry(X * 2 + 8, 16, 8, 8); g.rotateX(-Math.PI / 2); g.translate(0, 0, 5.4); add(g, lam({ map: flT }, {}), false, true); }
  // 奥の壁（出口の所はあける）
  const wT = signTex(1024, 512, (g, w, hh) => { g.fillStyle = '#fbeccb'; g.fillRect(0, 0, w, hh); g.fillStyle = 'rgba(140,200,196,.28)'; for (let i = 0; i < 24; i += 2) g.fillRect(i * w / 24, 0, w / 24, hh); g.fillStyle = '#7cc0ba'; g.fillRect(0, hh * .74, w, hh * .26); g.fillStyle = '#fff4de'; g.fillRect(0, hh * .72, w, hh * .025); }), wm = lam({ map: wT }, {}), wall = (x0, x1, y0, y1) => { const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0, 4, 2), uv = g.attributes.uv, q = g.attributes.position; g.translate((x0 + x1) / 2, (y0 + y1) / 2, ZB); for (let i = 0; i < uv.count; i++) uv.setXY(i, (q.getX(i) + X + 4) / (X * 2 + 8), clamp(q.getY(i) / 4.2, 0, 1)); add(g, wm, false, true); }; wall(-X - 4, DX - .78, 0, 4.2); wall(DX + .78, X + 4, 0, 4.2); wall(DX - .78, DX + .78, 2.2, 4.2); add(new THREE.PlaneGeometry(X * 2 + 8, 9).translate(0, 8.7, ZB), lam({ color: 0xfbeccb }, {}), false, false);
  { const st = signTex(256, 384, (g, w, hh) => { const q = g.createLinearGradient(0, 0, 0, hh); q.addColorStop(0, '#8fd4f6'); q.addColorStop(.48, '#e8f8fa'); g.fillStyle = q; g.fillRect(0, 0, w, hh); g.fillStyle = '#58b6c0'; g.fillRect(0, hh * .50, w, hh * .2); g.fillStyle = '#86c266'; g.beginPath(); g.ellipse(w * .5, hh * .50, w * .62, hh * .07, 0, Math.PI, 0); g.fill(); g.fillStyle = '#d9a86c'; g.beginPath(); g.moveTo(w * .30, hh); g.lineTo(w * .43, hh * .52); g.lineTo(w * .57, hh * .52); g.lineTo(w * .70, hh); g.fill(); g.strokeStyle = 'rgba(120,80,44,.5)'; g.lineWidth = 3; for (let i = 0; i < 9; i++) { const y = lerp(.55, 1, Math.pow(i / 9, 1.4)) * hh, k = lerp(.07, .20, (y / hh - .52) / .48); g.beginPath(); g.moveTo(w * (.5 - k), y); g.lineTo(w * (.5 + k), y); g.stroke(); } }); add(new THREE.PlaneGeometry(2.5, 3).translate(DX, 1.35, ZB - .9), patch(new THREE.MeshBasicMaterial({ map: st }), {}), false, false); }
  const b = new Build(); for (const s of [-1, 1]) box(b, DX + s * .86, 1.12, ZB + .04, .16, 2.24, .2, wd, 0, .04); box(b, DX, 2.30, ZB + .04, 1.88, .18, .2, wd, 0, .04); box(b, DX, .012, ZB + .62, 1.5, .02, .8, or, 0, .006);
  // カウンター
  box(b, -1.15, .46, -.95, 3.3, .92, .74, wl, 0, .05); box(b, -1.15, .95, -.93, 3.5, .10, .92, cr, 0, .05); for (let i = 0; i < 8; i++) box(b, -2.62 + i * .42, .46, -.565, .35, .74, .05, i % 2 ? wd : mix(wd, wl, .45), 0, .025); box(b, -1.15, .84, -.56, 3.32, .07, .07, tl, 0, .03);
  cyl(b, -2.45, 1.07, -.86, .13, .10, .16, C(0xe58a5e)); for (let i = 0; i < 20; i++) { const a = i * 2.4, e = .3 + (i % 4) * .28; leaf(b, LEAF_B, V3(-2.45, 1.13, -.86), V3(Math.cos(a) * Math.cos(e), Math.sin(e) * 1.2, Math.sin(a) * Math.cos(e)).normalize(), V3(-Math.cos(a) * Math.sin(e), Math.cos(e), -Math.sin(a) * Math.sin(e)).normalize(), .24, V3(0, 1, 0), mix(C(0x5aa35a), C(0x9bd077), (i % 4) / 3), .25, .3); } b.add(new THREE.SphereGeometry(.10, 24, 12, 0, 6.283, 0, 1.57), M4(-1.24, 1.01, -.72), C(0xffcf5a)); cyl(b, -1.24, 1.005, -.72, .115, .12, .025, dk); { b.add(new THREE.CylinderGeometry(.10, .12, .05, 18), M4(.24, 1.02, -.80), dk); b.add(new THREE.SphereGeometry(.17, 26, 18), M4(.24, 1.24, -.80), v => noise2(v.x * 14 + 9, v.y * 14) > .55 ? C(0x86c266) : C(0x58b6d0)); }
  // ベンチ・荷物・観葉植物・時計
  for (const x of [-4.3, 4.6]) { box(b, x, .44, -1.0, 1.3, .12, .56, or, 0, .05); box(b, x, .80, -1.27, 1.3, .60, .10, or, 0, .045); for (const s of [-1, 1]) box(b, x + s * .5, .19, -1.0, .09, .38, .46, dk, 0, .02); } box(b, 1.45, .30, -2.0, .74, .56, .42, C(0xd8a56a), .12); box(b, 1.42, .74, -2.0, .52, .32, .36, C(0x7fbf9a), -.1); cyl(b, 4.15, .24, -2.1, .24, .19, .46, tl); for (let i = 0; i < 24; i++) { const a = i * 2.4, e = .5 + (i % 5) * .22; leaf(b, LEAF_B, V3(4.15, .5 + (i % 3) * .16, -2.1), V3(Math.cos(a) * Math.cos(e), Math.sin(e) * 1.3, Math.sin(a) * Math.cos(e) * .7).normalize(), V3(-Math.cos(a) * Math.sin(e), Math.cos(e), -Math.sin(a) * Math.sin(e)).normalize(), .52, V3(0, 1, 0), mix(C(0x3f8f56), C(0x8ccb72), (i % 4) / 3), .25, .3); }
  box(b, -1.15, 3.02, ZB + .10, 3.3, .62, .10, wd, 0, .05); add(b.geo(), matProp2); const T = (w, hh, fn) => lam({ map: signTex(w, hh, fn), transparent: true, alphaTest: .3 }, {}); add(new THREE.PlaneGeometry(3.1, .46).translate(-1.15, 3.02, ZB + .165), T(1240, 184, (g, w, hh) => { g.fillStyle = '#fffaf0'; rr(g, 0, 0, w, hh, 40); g.fill(); emblem(g, 104, hh / 2 + 4, 74, '#f0a03a', '#fffaf0'); g.fillStyle = '#2f7f9a'; g.textBaseline = 'middle'; g.font = '800 88px ' + FONT; g.fillText('こもれび航空', 214, hh / 2 + 6); g.fillStyle = '#8a6a4c'; g.font = '800 46px ' + FONT; g.fillText('とうちゃくロビー', 800, hh / 2 + 6); }), false, false); add(new THREE.PlaneGeometry(1.2, .32).translate(DX, 2.62, ZB + .06), T(480, 128, (g, w, hh) => { g.fillStyle = '#4fa39a'; rr(g, 0, 0, w, hh, 40); g.fill(); g.fillStyle = '#fff'; g.font = '800 62px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('でぐち ↑', w / 2, hh / 2 + 5); }), false, false);
  for (const [x, t0, c1, c2, tx] of [[-3.85, 0, '#ffcf8a', '#ffe9c4', '島の空気、おいしい！'], [.95, 1, '#7cc8ea', '#d4f0f6', 'わすれもの ないですか？']]) add(new THREE.PlaneGeometry(1.0, 1.24).translate(x, 1.86, ZB + .012), T(400, 496, (g, w, hh) => { const q = g.createLinearGradient(0, 0, 0, hh); q.addColorStop(0, c1); q.addColorStop(1, c2); g.fillStyle = q; rr(g, 0, 0, w, hh, 16); g.fill(); g.save(); g.clip(); if (t0) { g.fillStyle = '#c98a4c'; rr(g, 90, 170, 220, 170, 26); g.fill(); g.strokeStyle = '#8a5a2c'; g.lineWidth = 16; g.beginPath(); g.arc(200, 170, 46, Math.PI, 0); g.stroke(); g.fillStyle = '#ffe3a0'; rr(g, 180, 236, 40, 34, 8); g.fill(); } else { g.fillStyle = '#58b6c0'; g.fillRect(0, 250, w, hh); g.fillStyle = '#f7e2ae'; g.beginPath(); g.ellipse(200, 300, 150, 40, 0, 0, 7); g.fill(); g.fillStyle = '#6fb257'; g.beginPath(); g.arc(200, 270, 82, Math.PI, 0); g.fill(); g.fillStyle = '#fff'; for (const [a, y, r] of [[90, 90, 26], [122, 78, 32], [156, 92, 24]]) { g.beginPath(); g.arc(a, y, r, 0, 7); g.fill(); } } g.fillStyle = 'rgba(255,250,240,.94)'; g.fillRect(0, hh - 96, w, 96); g.fillStyle = '#6b4c30'; g.font = '800 34px ' + FONT; g.textAlign = 'center'; g.fillText(tx, w / 2, hh - 38); g.restore(); }), false, true);
  const door = s => { const d = new Build(); box(d, 0, 1.08, 0, .76, 2.14, .07, C(0xf7e2ba), 0, .02); box(d, s * -.02, 1.42, .03, .50, .84, .035, C(0xa9deea), 0, .012); box(d, -s * .29, 1.0, .06, .045, .34, .05, or, 0, .015); const m = add(d.geo(), matProp2); m.position.set(DX + s * .385, 0, ZB - .06); return m; }; lob.L = door(-1); lob.R = door(1);
  if (!staff.length) CREW.forEach(k => staff.push(makePet(k))); staff[0].position.set(-1.90, .56, -1.66); staff[1].position.set(-.58, .56, -1.66); staff.forEach(f => { f.rotation.y = .12; lobS.add(f); });
}
function stepLobby(dt) {
  const t = U.uTime.value, asp = recCam.aspect, tf = Math.tan(14 * Math.PI / 180), VW = innerWidth, VH = innerHeight, por = clamp((1.2 - asp) / .7, 0, 1), d = Math.max(9.2, lerp(3.2, 1.9, por) / (tf * asp)); lob.cx = lerp(lob.cx, P.x * lerp(.35, .62, por) - .1, 1 - Math.exp(-dt * 3)); recCam.position.set(lob.cx, 1.35 + d * .17, d); recCam.lookAt(lob.cx, 1.25, -.9); recCam.setViewOffset(VW, VH, 0, VH * .09, VW, VH); recCam.updateMatrixWorld(); focus = d + .6;
  lob.door = lerp(lob.door, lob.to, 1 - Math.exp(-dt * 4)); lob.L.position.x = 2.75 - .385 - lob.door * .74; lob.R.position.x = 2.75 + .385 + lob.door * .74; staff.forEach(f => { stepFox(f, dt, t); f.userData.B.beak.rotation.x = f.userData.talk > 0 ? .10 + Math.max(0, Math.sin(t * 21 + f.userData.ph)) * .26 : 0; }); player.rotation.x = 0; stepPlayer(dt); stepAct(dt); uShade.value = 0;
}
async function lobbyScene() {
  buildLobby(); lobS.add(player); player.visible = true; mode = 'lobby'; ROOM = { zone: () => 0, cols: [], blk: [], flat: 1 }; uiLock = 1; Object.assign(P, { x: -4.6, z: 1.5, y: 0, lv: 0, dir: 1.57, vx: 0, vz: 0, sp: 0, snap: true, face: undefined }); lob.door = lob.to = 0; lob.cx = -1.5; hop = null; step(.016); draw(); playSong('rec'); await fade(false);
  await walkP(-1.24, .85); P.face = Math.PI; sfx('bell'); await wait(350);
  await say('y', `とうちゃーく！ 長旅 おつかれさま！\nこもれび航空の *ハヤテ* です。`); await say('z', 'わたしは *ソヨカ*。\n空港のことなら、なんでも聞いてくださいね〜。'); await say('y', `ええと、${me_()}さん……。\nうん、パスポートも ばっちり！ 入島オーケー！`); await say('z', 'お出口は、あちらです。\nみなさん、桟橋で 待っていますよ〜。'); staff[1].userData.smile = 1.5; await say('y', 'それじゃ、よい島ぐらしを！\nまた いつでも 飛びに来てくれよな！'); hush();
  await walkP(1.6, .55); lob.to = 1; sfx('door'); await walkP(2.75, -.6); await walkP(2.75, -2.5, .8); stopSong(); await fade(true); ROOM = null; if (P.auto) P.auto.done(); P.auto = null; staff.forEach(f => lobS.remove(f)); dropScene(lobS); lobS = null;
}
/* ---- 桟橋：出迎え → みんなで広場まで歩く ---- */
async function arriveIsle() { enterPlay(true); help.classList.add('off'); await talkScene(pierMeet); if (save.story === 0) startMarch(); }
async function pierMeet() {
  const { x: ax, z: az } = ISLE.air; makeCast(); npcs.forEach(n => { n.on = false; }); const face = [ax - 4.6, az + 9.6]; setNPC('a', ax - 1.25, az + 7.70, ...face); setNPC('b', ax - .50, az + 7.20, ...face); setNPC('h', ax + .42, az + 7.70, ...face); setNPC('s', ax + 1.30, az + 7.20, ...face);
  Object.assign(P, { x: ax - 5.85, z: az + 7.55, lv: 0, dir: 0, vx: 0, vz: 0, sp: 0, snap: true, face: undefined }); camInit = false; shotAt(ax - 1.05, az + 7.2, .85, 3.25, 10.4, .38); shot.cut = 1; step(.016); draw(); await fade(false); sfx('door'); npcs.forEach(n => { if (n.on) n.joy = 1.5; });
  await walkP(ax - 5.5, az + 8.15); await walkP(ax - 2.75, az + 8.0); P.face = Math.PI / 2 + .25; await say('a', `${me_()}さーん！ お待ちしていました。\n島へ、*ようこそ*！`, 'ようこそ！'); await say('b', '飛行機の旅は、いかがでしたか？\nこちらは、いっしょに くらすことになった おふたりです。', 'おふたりです！');
  await say('h', `よう！ オイラも、いま着いたところだ。\nくわしい あいさつは、広場でな、${H0().cp}！`); await say('s', `ふーん、アンタが もうひとりの仲間か。\nよろしく頼むよ、${A0().cp}。`); await say('a', 'それでは、まずは *広場まで* 移動しましょう！\nぼくたちが、ごあんないします。', 'ついてきてくださいね！'); hush();
}
/* 行進：広場までの道にそって、双子が先に、住人があとから歩く */
let march = null;
function startMarch() {
  const { x: ax, z: az } = ISLE.air, P0 = ISLE.plaza, L = [[ax - 1.9, az + 7.7], [ax - .5, az + 6.2], [ax, az + 4.2], [ax, az - 5.6]]; for (let z = az - 6.2; z > P0.z1 + .2; z -= .6) L.push([lerp(P0.x, ax, sstep(P0.z1, az - 5, z)), z]); L.push([P0.x, P0.z + 4.7]); const pts = resample(L, .4); march = { pts, len: pts[pts.length - 1][2], s: 0, i: 0, far: 0, said: 0, call: 0 };
  for (const [id, lead, side] of [['a', 3.1, -.42], ['b', 2.4, .42], ['h', -1.35, -.55], ['s', -1.75, .55]]) { const n = CAST[id]; Object.assign(n, { ms: 0, lead, side, ox: n.x - pts[0][0], oz: n.z - pts[0][1], px: 0, pz: 0, mvv: 0, go: null }); } hudDirty = true; help.classList.remove('off'); toast(`${how('move')}で 歩けるよ。みんなと 広場へ行こう！`, 4200);
}
const marchPt = s => { const p = march.pts, k = clamp(s / march.len * (p.length - 1), 0, p.length - 1.001), i = Math.floor(k), f = k - i, a = p[i], b = p[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), (b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const WALKTALK = [[.07, 'h', 'うおっ、すごい自然だな！'], [.22, 'a', '海に 落ちないように、\n気をつけてくださいね！'], [.38, 's', '海の色が ちがうねぇ。\n来てよかったよ'], [.54, 'h', 'これから、毎日 走れるぞー！'], [.68, 's', 'これから 楽しみだね'], [.82, 'b', 'もうすぐ 広場ですよ！']];
function stepMarch(dt) {
  const m = march; if (!m || uiLock || mode !== 'play') return; let bi = m.i, bd = 1e9; for (let i = Math.max(0, m.i - 14); i < Math.min(m.pts.length, m.i + 30); i++) { const d = Math.hypot(m.pts[i][0] - P.x, m.pts[i][1] - P.z); if (d < bd) { bd = d; bi = i; } } m.i = bi; m.s = m.pts[bi][2]; m.far = bd; const f = m.s / m.len;
  if (bd < 4.5) { const q = WALKTALK[m.said]; if (q && f > q[0]) { m.said++; bubble(q[1], q[2]); } } else if ((m.call -= dt) < 0) { m.call = 5; bubble('a', 'こっちですよー！', 2.6); }
  const P0 = ISLE.plaza; if (m.s > m.len - 1.5 || (Math.abs(P.x - P0.x) < 6 && P.z < P0.z1 - .4)) { march = null; clearBubs(); talkScene(orientation); }
}
/* 行進中の、ひとり分の動き。歩く速さを返す */
function marchNPC(n, dt) {
  const m = march, k = m.far > 4.5 ? 0 : 1, want = clamp(P.sp * .95 + (m.s + n.lead - n.ms) * 2.4, 0, 5.8) * k; n.mvv = lerp(n.mvv, n.ms < m.len + n.lead * .3 ? want : 0, 1 - Math.exp(-dt * 6)); if (n.mvv < .12) n.mvv = 0; n.ms = Math.min(m.len, n.ms + n.mvv * dt); const q = marchPt(n.ms), e = 1 - sstep(0, 3.2, n.ms), w = sstep(.4, 3.4, n.ms), x = q[0] - q[3] * n.side * w + n.ox * e, z = q[1] + q[2] * n.side * w + n.oz * e;
  const dx = x + n.px - P.x, dz = z + n.pz - P.z, d = Math.hypot(dx, dz) || 1, pu = Math.max(0, .66 - d); n.px = lerp(n.px, 0, 1 - Math.exp(-dt * 2)) + dx / d * pu; n.pz = lerp(n.pz, 0, 1 - Math.exp(-dt * 2)) + dz / d * pu; let nx = x + n.px, nz = z + n.pz; if (zone(nx, nz) < 0) { nx = x; nz = z; n.px = n.pz = 0; } const gx = nx - n.x, gz = nz - n.z; if (n.mvv > .2 && Math.hypot(gx, gz) > .002) n.to = Math.atan2(gx, gz); else if (n.lead > 0) turnTo(n, P.x, P.z); n.x = nx; n.z = nz; return n.mvv;
}
/* 頭の上の吹き出し */
const bubs = [];
function bubble(id, text, T = 3.6) { const n = CAST[id]; if (!n) return; for (let i = bubs.length - 1; i >= 0; i--) if (bubs[i].n === n) { bubs[i].e.remove(); bubs.splice(i, 1); } else bubs[i].t = Math.min(bubs[i].t, .25); const e = el('div', 'bub'); e.textContent = text; $('#bubs').append(e); bubs.push({ n, e, t: T }); n.g.userData.talk = .9; const s = text.replace(/[、。！\s]/g, ''); for (let i = 0; i < Math.min(8, s.length); i += 2) setTimeout(() => voice(WHO[id].f, s[i]), i * 55); }
function clearBubs() { bubs.forEach(b => b.e.remove()); bubs.length = 0; }
function stepBubs(dt) { for (let i = bubs.length - 1; i >= 0; i--) { const b = bubs[i], n = b.n; b.t -= dt; if (b.t < 0 || !n.on || mode !== 'play') { b.e.remove(); bubs.splice(i, 1); continue; } const v = V3(n.x, n.y + 1.42, n.z), d = v.z - U.uBendZ.value; v.y -= d * d * U.uBend.value; v.project(camera); const w = b.e.offsetWidth / 2 + 10, x = (v.x * .5 + .5) * innerWidth, y = (.5 - v.y * .5) * innerHeight; b.e.style.transform = `translate(${clamp(x, w, innerWidth - w)}px,${clamp(y, 90, innerHeight - 40)}px) translate(-50%,-100%)`; b.e.classList.toggle('on', b.t > .25); } }
function enterPlay(fresh) {
  const { x: ax, z: az } = ISLE.air; P.lv = 0; let ok = false; if (!fresh && isFinite(save.pos.x) && isFinite(save.pos.z)) { const X = save.pos.x, Z = save.pos.z, z0 = zone(X, Z); for (let r = 0; r < 1.35 && !ok; r += .1) for (const [a, b] of r ? DIRS : [[0, 0]]) { const x = X + a * r, z = Z + b * r, q = freeAt(x, z); if (q >= 0 && (z0 < 0 || q === z0)) { P.x = x; P.z = z; P.lv = q; P.dir = save.pos.dir; ok = true; break; } } }   // 水ぎわや木のそばでも、いちばん近い所から始める
  if (!ok) { P.x = ax - 5.4; P.z = az + 7.9; P.dir = 0; } P.vx = P.vz = 0; P.snap = true; flyOK = save.opt.hop; world.add(player); player.visible = true; mode = 'play'; camInit = false; flyView(false); show('#title', false); document.body.classList.remove('titled'); show('#menuBtn', true); warmUp(); if (!fresh) help.classList.remove('off'); hudDirty = true; playSong(songFor()); writeSave();
}

/* ============================================================
   24. 設定メニュー（＋ボタン・メニューボタン・Escキー）
   ============================================================ */
let menuEnd = null; const closeMenu = () => { if (menuEnd) menuEnd(); };
function openMenu() {
  const m = $('#menu'); if (vis(m) || mode === 'busy') return; const full = roaming() && !uiLock; if (full) { uiLock = 1; release(); writeSave(); } sfx('open'); m.innerHTML = ''; const f = el('div', 'scroll');
  menuEnd = () => { menuEnd = null; m.classList.remove('on'); padH.menu = {}; if (full) uiLock = 0; hintKey = ''; }; const close = () => { closeMenu(); sfx('back'); }; padH.menu = { B: close, plus: close };
  const sl = (t, k) => { const l = el('label', 'sl', `<span>${t}</span>`), i = el('input'); i.type = 'range'; i.min = 0; i.max = 100; i.value = Math.round(vol[k] * 100); i.addEventListener('input', () => { vol[k] = i.value / 100; setVol(); try { localStorage.setItem(VO_, JSON.stringify(vol)); } catch (_) {} }); i.addEventListener('change', () => sfx('ok')); l.append(i); return l; };
  const ck = (on, t, d, fn) => { const l = el('label', 'ck'), i = el('input'); i.type = 'checkbox'; i.checked = on; i.addEventListener('change', () => { sfx('ok'); fn(i.checked); }); l.append(i, el('span', '', `${t}<small>${d}</small>`)); return l; };
  f.append(el('h2', '', '設定メニュー')); if (save) f.append(el('p', 'me', `${esc2(save.player.name)}　／　${esc2(save.isleName || ISLES[save.isle].n)}`)); f.append(sl('音楽', 'bgm'), sl('効果音', 'se'), el('h3', '', `コントローラー（${pad.id ? 'つながっています' : 'つないで ボタンを押すと使えます'}）`),
    ck(pad.ab, 'AとBを入れかえる', 'オフの時は、右がA（決定）・下がB（もどる）', v => { pad.ab = v; padSave(); }), ck(pad.xy, 'XとYを入れかえる', 'オフの時は、上がX（もちもの）・左がY（ひろう・ぬく）', v => { pad.xy = v; padSave(); }));
  if (full) {
    const fi = el('input'); fi.type = 'file'; fi.accept = '.json,application/json'; fi.hidden = true; fi.addEventListener('change', async () => { const q = fi.files[0]; fi.value = ''; if (!q) return; let d = null; try { d = q.size < 5e6 ? unpack(await q.text()) : null; } catch (_) {} if (!d) { sfx('back'); toast('このファイルは読み込めませんでした。今のデータはそのままです'); return; } confirmBox(`『${esc2(d.player.name)}』さんの島（${esc2(d.isleName || ISLES[d.isle].n)}）を読み込みます。今の島は、この島に置きかわります。`, '読み込む', () => { save = d; mode = 'busy'; if (writeSave()) { resetting = true; location.reload(); } else { mode = 'play'; } }); });
    const io = el('div', 'two'); io.append(btn('書き出し', 'sub', () => { writeSave(); const a = el('a'), u = URL.createObjectURL(new Blob([pack(save)], { type: 'application/json' })), t = new Date(); a.href = u; a.download = `mujintou_${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000); sfx('ok'); toast('セーブデータを書き出しました'); }), btn('読み込み', 'sub', () => fi.click()));
    f.append(ck(flyOK, '川と崖をとびこえる', '確認用。橋や坂ができるまでの間、向かって歩き続けると向こう側へ行けます', v => { flyOK = save.opt.hop = v; writeSave(); }), el('h3', '', 'セーブデータ（自動で保存されます）'), io, ...(save.flags.real_time_unlocked ? [btn('次の日へ進む（開発用）', 'sub', nextDay)] : []), btn('最初からやり直す', 'danger', () => confirmBox('今の島とセーブデータを、すべて消します。もとにはもどせません。', '消してやり直す', () => { resetting = true; try { localStorage.removeItem(SK_); localStorage.removeItem(SB_); } catch (_) {} location.reload(); })), fi);
  }
  const cl = btn('とじる', 'main', close); f.append(cl); m.append(f); f.scrollTop = 0; m.classList.add('on');
}
const esc2 = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function confirmBox(t, yes, fn) { sfx('open'); const c = $('#confirm'); c.innerHTML = ''; const b = el('div', 'card'), ft = el('div', 'foot'), no = () => { sfx('back'); c.classList.remove('on'); padH.confirm = {}; }; ft.append(btn('やめる', 'sub', no), btn(yes, 'danger', () => { c.classList.remove('on'); padH.confirm = {}; fn(); })); b.append(el('p', '', t), ft); c.append(b); c.classList.add('on'); padH.confirm = { B: no }; }
/* −ボタン：セーブして、タイトルにもどる */
async function askQuit() { if (uiLock || !roaming()) return; uiLock = 1; release(); if (await choose('セーブして、タイトルに もどりますか？', ['もどる', 'やめる'])) { uiLock = 0; return; } writeSave(); stopSong(); await fade(true, 'おつかれさまでした'); await wait(500); resetting = true; location.reload(); }
$('#menuBtn').addEventListener('click', openMenu); addEventListener('keydown', e => { if (e.code !== 'Escape' || !roaming()) return; if (vis($('#confirm'))) { if (padH.confirm.B) padH.confirm.B(); } else if (vis($('#menu'))) { closeMenu(); sfx('back'); } else if (vis($('#panel'))) { if (vis($('#panel')) && $('#panel').classList.contains('menu') && padH.panel.B) padH.panel.B(); } else if (placing) cancelPlace(); else if (!uiLock) openMenu(); });

/* ============================================================
   25. 時間と、空・光の色
   初日は 昼→夕方→夜 で固定。最初に寝て起きた時から、端末の時計と連動する
   ============================================================ */
const DAYMS = 864e5, HOURMS = 36e5;
function nowDate() { let t = NaN; try { t = Date.now(); } catch (_) {} if (!isFinite(t)) t = (save && save.made) || 0; return new Date(t + (save ? save.shift : 0) * DAYMS); }   // shift＝開発用の「次の日へ進む」で進めた日数
/* 日付は朝5時に切りかわる */
function dayKey() { const d = nowDate(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 6e4 - 5 * HOURMS) / DAYMS); }
const FIRST_H = [13, 13, 17, 21, 21];   // 初日の各段階の時刻（到着・テント・材料あつめ・たき火・ねる前）
function gameHour() { if (save && save.flags.real_time_unlocked) { const d = nowDate(); return d.getHours() + d.getMinutes() / 60; } return FIRST_H[save ? Math.min(save.story, 4) : 0]; }
const TK_ = { // sun:日の色 si:強さ hs/hg:空と地面からの光 hi:その強さ a/b:空の上と下 fog:遠くの色 dir:光の向き amb:キャラの明るさ wl:水の明るさ n:夜の度合い
  day: { sun: S.sun, si: S.si, hs: S.hs, hg: S.hg, hi: S.hi, a: S.a, b: S.b, fog: S.fog, dir: S.dir, exp: S.exp, sat: S.sat, bloom: S.bloom, amb: [1, 1, 1], wl: [1, 1, 1], cl: [1, 1, 1], n: 0 },
  morn: { sun: 0xffdcae, si: 1.95, hs: 0xe8ecff, hg: 0xc9b98a, hi: 1.28, a: 0x74b6ee, b: 0xffe6cc, fog: 0xe9e0c2, dir: [.92, .82, .42], exp: 1.10, sat: 1.04, bloom: .13, amb: [1, .96, .9], wl: [1, .97, .92], cl: [1, .95, .88], n: 0 },
  dawn: { sun: 0xf2a98c, si: 1.0, hs: 0xa9b2e2, hg: 0x7f7a86, hi: 1.05, a: 0x4a68ae, b: 0xf2b6a0, fog: 0xb9a4ac, dir: [1.0, .60, .36], exp: 1.12, sat: 1.0, bloom: .16, amb: [.80, .74, .80], wl: [.70, .66, .76], cl: [.95, .74, .74], n: .25 },
  eve: { sun: 0xffa860, si: 2.05, hs: 0xffd6b4, hg: 0xb88c62, hi: 1.12, a: 0x7d92d2, b: 0xffb880, fog: 0xf2c08e, dir: [-1.0, .66, .36], exp: 1.08, sat: 1.08, bloom: .16, amb: [1, .86, .72], wl: [1, .84, .72], cl: [1, .80, .64], n: .12 },
  dusk: { sun: 0xd98494, si: .95, hs: 0x9c92d6, hg: 0x5f5470, hi: .98, a: 0x3a4590, b: 0xdf8f90, fog: 0x94779a, dir: [-.96, .70, .40], exp: 1.14, sat: 1.05, bloom: .20, amb: [.72, .62, .76], wl: [.58, .50, .66], cl: [.72, .50, .62], n: .6 },
  night: { sun: 0x9dbcff, si: .78, hs: 0x5f7ed2, hg: 0x33456c, hi: .86, a: 0x0c1840, b: 0x2c437f, fog: 0x2a3b66, dir: [-.45, 1.0, .46], exp: 1.24, sat: 1.02, bloom: .26, amb: [.40, .46, .66], wl: [.20, .29, .46], cl: [.16, .20, .34], n: 1 }
};
const TIMES = [[0, 'night'], [4.2, 'night'], [5.4, 'dawn'], [6.8, 'morn'], [9.2, 'day'], [15, 'day'], [17, 'eve'], [18.4, 'dusk'], [19.6, 'night'], [24, 'night']];
for (const k in TK_) { const q = TK_[k]; for (const c of ['sun', 'hs', 'hg', 'a', 'b', 'fog']) q[c] = C(q[c]); q.dir = V3(...q.dir).normalize(); for (const c of ['amb', 'wl', 'cl']) q[c] = V3(...q[c]); }
const TOD = { h: -1, n: 0, exp: S.exp, sat: S.sat, bloom: S.bloom, star: 0, amb: V3(1, 1, 1), wl: V3(1, 1, 1), rim: V3(1, 1, 1) };
function setTOD(h) {
  if (Math.abs(h - TOD.h) < .004) return; TOD.h = h; let i = 0; while (i < TIMES.length - 2 && TIMES[i + 1][0] <= h) i++; const A = TK_[TIMES[i][1]], B = TK_[TIMES[i + 1][1]], t = clamp((h - TIMES[i][0]) / (TIMES[i + 1][0] - TIMES[i][0]), 0, 1), L = k => lerp(A[k], B[k], t);
  sun.color.copy(A.sun).lerp(B.sun, t); sun.intensity = L('si'); hemi.color.copy(A.hs).lerp(B.hs, t); hemi.groundColor.copy(A.hg).lerp(B.hg, t); hemi.intensity = L('hi'); sunDir.copy(A.dir).lerp(B.dir, t).normalize(); scene.fog.color.copy(A.fog).lerp(B.fog, t); WU.fogColor.value.copy(scene.fog.color); WU.uSkyA.value.copy(A.a).lerp(B.a, t); WU.uSkyB.value.copy(A.b).lerp(B.b, t); U.uSun.value.copy(sunDir); U.uSunC.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI);
  sky.material.uniforms.cl.value.copy(A.cl).lerp(B.cl, t); TOD.n = L('n'); TOD.star = sstep(.45, 1, TOD.n); TOD.exp = L('exp'); TOD.sat = L('sat'); TOD.bloom = L('bloom'); TOD.amb.copy(A.amb).lerp(B.amb, t); TOD.wl.copy(A.wl).lerp(B.wl, t); TOD.rim.setScalar(lerp(1, .42, TOD.n));
}
/* 灯り：たき火・テントのランタンなど。カメラに近い3つを使う */
const lamps = [], lampOn = l => l.on ? l.on() : sstep(.15, .7, TOD.n);
function pickLamps(x, z) { const t = U.uTime.value, q = lamps.map(l => [l, lampOn(l), Math.hypot(l.x - x, l.z - z) - l.r]).filter(a => a[1] > .01 && a[2] < 14).sort((a, b) => a[2] - b[2]).slice(0, 3); for (let i = 0; i < 3; i++) { const a = q[i]; if (!a) { U.uLc.value[i].set(0, 0, 0); U.uLp.value[i].set(0, -99, 0, 1); continue; } const l = a[0], f = a[1] * (l.fire ? 1 + Math.sin(t * 11) * .06 + Math.sin(t * 17.3 + 1) * .05 + Math.sin(t * 5.1) * .05 : 1); U.uLc.value[i].set(l.c[0] * f, l.c[1] * f, l.c[2] * f); U.uLp.value[i].set(l.x, l.y, l.z, l.r); } U.uLn.value = q.length; }
/* 外と部屋の中で、仕上げの明るさを切りかえる */
function gradeOut() { PU.exp_.value = TOD.exp; PU.sat.value = TOD.sat; PU.bloom.value = TOD.bloom; PU.star.value = TOD.star; U.uAmb.value.copy(TOD.amb); U.uWL.value.copy(TOD.wl); U.uRim.value.setRGB(TOD.rim.x, TOD.rim.y, TOD.rim.z); }
function gradeIn() { PU.exp_.value = S.exp; PU.sat.value = S.sat; PU.bloom.value = S.bloom; PU.star.value = 0; U.uAmb.value.set(1, 1, 1); U.uRim.value.setRGB(1, 1, 1); U.uLn.value = 0; if (mode === 'room') roomLight(); if (mode === 'dream') dreamLight(); }

/* ============================================================
   26. 島のどうぶつたち（体は双子と同じ作り。顔・耳・しっぽ・服をかえる）
   ============================================================ */
function petFace(k, shut, open) {
  const S = 768, [c, g] = cnv(S), X = x => S / 2 + x / 1.25 * S / 2, Y = y => S / 2 - y / 1.25 * S / 2, K = S / 2.5, capy = k.sp === 'capy'; g.fillStyle = k.fur; g.fillRect(0, 0, S, S); g.lineCap = g.lineJoin = 'round';
  let q = g.createLinearGradient(0, Y(1), 0, Y(.1)); q.addColorStop(0, k.dark); q.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha = .22; g.fillStyle = q; g.fillRect(0, 0, S, Y(.1)); g.globalAlpha = 1;
  if (k.patch) { g.fillStyle = k.patch; g.beginPath(); g.ellipse(X(.46), Y(.10), K * .30, K * .36, .2, 0, 7); g.fill(); }   // 片目のぶち
  if (k.stripe) { g.strokeStyle = k.stripe; g.lineWidth = K * .07; for (const [x, l] of [[-.17, .20], [0, .27], [.17, .20]]) { g.beginPath(); g.moveTo(X(x), Y(.78)); g.lineTo(X(x * .8), Y(.78 - l)); g.stroke(); } }
  if (!capy) { g.fillStyle = k.belly; g.beginPath(); g.ellipse(X(0), Y(-.40), K * .36, K * .25, 0, 0, 7); g.fill(); } else { g.fillStyle = k.belly; g.beginPath(); g.moveTo(X(-.50), Y(-.34)); g.bezierCurveTo(X(-.50), Y(.02), X(-.26), Y(.10), X(0), Y(.10)); g.bezierCurveTo(X(.26), Y(.10), X(.50), Y(.02), X(.50), Y(-.34)); g.bezierCurveTo(X(.50), Y(-.80), X(-.50), Y(-.80), X(-.50), Y(-.34)); g.fill(); }
  const EXX = capy ? .50 : .42, EYY = capy ? .16 : -.02, rx = K * (capy ? .085 : .125), ry = K * (capy ? .10 : .175);
  for (const s of [-1, 1]) {
    q = g.createRadialGradient(0, 0, 0, 0, 0, 1); q.addColorStop(0, 'rgba(255,128,112,.68)'); q.addColorStop(.6, 'rgba(255,146,128,.34)'); q.addColorStop(1, 'rgba(255,160,140,0)'); g.save(); g.translate(X(s * (capy ? .74 : .66)), Y(capy ? -.18 : -.30)); g.scale(K * .165, K * .11); g.fillStyle = q; g.fillRect(-1, -1, 2, 2); g.restore();
    const ex = X(s * EXX), ey = Y(EYY);
    if (shut) { g.strokeStyle = '#3f2820'; g.lineWidth = K * .045; g.beginPath(); g.ellipse(ex, ey + ry * .35, rx * 1.05, ry * .6, 0, Math.PI + .3, -.3); g.stroke(); }
    else {
      g.fillStyle = '#2a1b18'; g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, 0, 7); g.fill(); g.save(); g.clip(); q = g.createLinearGradient(0, ey, 0, ey + ry); q.addColorStop(0, 'rgba(90,60,40,0)'); q.addColorStop(1, k.eye); g.fillStyle = q; g.fillRect(ex - rx, ey - ry * .1, rx * 2, ry * 1.1); g.restore();
      g.fillStyle = '#fff'; g.beginPath(); g.ellipse(ex - rx * .28, ey - ry * .40, rx * .38, ry * .28, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(ex + rx * .36, ey + ry * .34, rx * .17, ry * .13, 0, 0, 7); g.fill();
      if (k.look === 'lash' || k.look === 'calm') { g.save(); g.beginPath(); g.ellipse(ex, ey, rx * 1.14, ry * 1.10, 0, 0, 7); g.clip(); g.fillStyle = k.lid || k.fur; g.fillRect(ex - rx * 1.3, ey - ry * 1.3, rx * 2.6, ry * (k.look === 'calm' ? .80 : .66)); g.restore(); const ly = ey - ry * (k.look === 'calm' ? .50 : .64); g.strokeStyle = '#2f1d18'; g.lineWidth = K * .038; g.beginPath(); g.moveTo(ex - rx * 1.05, ly + ry * .06); g.quadraticCurveTo(ex, ly - ry * .10, ex + rx * 1.05, ly + ry * .06); g.stroke(); if (k.look === 'lash') { g.lineWidth = K * .028; for (const [a, b] of [[.95, -.16], [1.05, .05]]) { g.beginPath(); g.moveTo(ex + s * rx * a, ly + ry * (b + .05)); g.lineTo(ex + s * (rx * a + K * .075), ly + ry * b - K * .035); g.stroke(); } } }
    }
    if (k.look === 'brow') { g.strokeStyle = k.dark; g.lineWidth = K * .062; g.beginPath(); g.moveTo(X(s * .27), Y(.25)); g.quadraticCurveTo(X(s * .42), Y(.345), X(s * .58), Y(.27)); g.stroke(); }
    if (k.look === 'calm') { g.strokeStyle = k.dark; g.lineWidth = K * .034; g.beginPath(); g.moveTo(X(s * .42), Y(.35)); g.quadraticCurveTo(X(s * .52), Y(.39), X(s * .61), Y(.34)); g.stroke(); }
  }
  if (k.sp === 'gull') return tex(c, true, false);   // くちばしは立体で作る
  const my = capy ? -.60 : -.43, mw = capy ? .15 : .15;
  if (open) { g.fillStyle = '#84352f'; g.beginPath(); g.moveTo(X(-.11), Y(my - .025)); g.quadraticCurveTo(X(0), Y(my - .07), X(.11), Y(my - .025)); g.quadraticCurveTo(X(.10), Y(my - .21), X(0), Y(my - .215)); g.quadraticCurveTo(X(-.10), Y(my - .21), X(-.11), Y(my - .025)); g.fill(); g.save(); g.clip(); g.fillStyle = '#f0857a'; g.beginPath(); g.ellipse(X(0), Y(my - .21), K * .075, K * .065, 0, 0, 7); g.fill(); g.restore(); }
  g.strokeStyle = '#5d3a2c'; g.lineWidth = K * .028; g.beginPath(); g.moveTo(X(-mw), Y(my)); g.quadraticCurveTo(X(-mw / 2), Y(my - .09), X(0), Y(my - .01)); g.quadraticCurveTo(X(mw / 2), Y(my - .09), X(mw), Y(my)); g.stroke(); g.beginPath(); g.moveTo(X(0), Y(my + .09)); g.lineTo(X(0), Y(my - .01)); g.stroke();
  if (k.sp === 'cat') { g.strokeStyle = 'rgba(90,64,52,.55)'; g.lineWidth = K * .016; for (const s of [-1, 1]) for (const [a, b] of [[-.30, -.27], [-.38, -.40]]) { g.beginPath(); g.moveTo(X(s * .44), Y(a)); g.lineTo(X(s * .74), Y(b)); g.stroke(); } }
  return tex(c, true, false);
}
function makePet(k) {
  const mF = lam({ vertexColors: true }, FUR_O), G = new THREE.Group(), fur = C(k.fur), dark = C(k.dark), belly = C(k.belly), paw = C(k.paw || k.fur), T = [petFace(k, false, false), petFace(k, true, false), petFace(k, false, true), petFace(k, true, true)], mH = lam({ map: T[0] }, FUR_O), B = {}, sh = C(k.shirt), sh2 = C(k.shirt2 || k.shirt), sp = k.sp, capy = sp === 'capy';
  const mk = (b, par, m = mF) => { const q = new THREE.Mesh(b.geo(), m); q.castShadow = true; q.receiveShadow = false; q.frustumCulled = false; par.add(q); return q; }, joint = (par, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); par.add(g); return g; }, sph = (b, x, y, z, rx, ry, rz, c) => b.add(new THREE.SphereGeometry(1, 20, 15), M4(x, y, z, 0, 0, 0, rx, ry, rz), c);
  const hip = joint(G, 0, .22, 0); let b = new Build(); const cv = new THREE.SplineCurve([[0, -.07], [.12, -.06], [.19, .01], [.198, .10], [.170, .19], [.128, .27], [.08, .32], [0, .33]].map(p => new THREE.Vector2(...p))).getPoints(60);
  b.add(new THREE.LatheGeometry(cv, 44), M4(0, 0, 0, 0, 0, 0, k.fat || 1, 1, .92 * (k.fat || 1)), (v, n) => v.y < .02 ? (n.z > .3 ? belly : fur) : k.pat === 'stripe' ? (Math.floor(v.y / .052) % 2 ? sh : sh2) : k.pat === 'band' ? (v.y > .10 && v.y < .17 ? sh2 : sh) : k.pat === 'vest' ? (n.z > .4 && Math.abs(v.x) < .07 ? sh2 : sh) : sh);
  if (k.pat === 'vest') { for (const y of [.09, .17]) b.add(new THREE.SphereGeometry(.015, 10, 8), M4(.085 * (k.fat || 1), y, .165 * (k.fat || 1), 0, 0, 0), C(0xf6d27a)); }
  b.add(new THREE.TorusGeometry(.095, .024, 10, 32), M4(0, .292, .003, Math.PI / 2 - .1, 0, 0, 1.1, 1, 1), k.scarf ? C(k.scarf) : sh2); if (k.scarf) { sph(b, 0, .268, .135, .038, .034, .028, C(k.scarf)); for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(.045, .11, 14), M4(s * .036, .21, .155, -.12, 0, s * .42, 1, 1, .4), C(k.scarf)); } mk(b, hip);
  for (const s of [-1, 1]) {
    const l = joint(G, s * .092, .2, 0); b = new Build(); b.add(new THREE.CapsuleGeometry(sp === 'gull' ? .038 : .058, .09, 6, 16), M4(0, -.07, 0), sp === 'gull' ? C(k.beak) : fur); sph(b, 0, -.155, .03, .066, sp === 'gull' ? .034 : .046, .090, sp === 'gull' ? C(k.beak) : paw); mk(b, l); const a = joint(hip, s * .150, .235, 0); b = new Build(); b.add(new THREE.CapsuleGeometry(.047, .13, 6, 16), M4(0, -.075, 0), v => v.y > -.055 ? sh : fur); sph(b, 0, -.155, .008, .056, .056, .056, paw); mk(b, a); B[s < 0 ? 'aL' : 'aR'] = a; B[s < 0 ? 'lL' : 'lR'] = l;
  }
  // しっぽ
  const tl = B.tail = joint(hip, 0, .02, -.165); b = new Build(); if (sp === 'cat') b.add(surf(16, 26, (u, v) => { const a = -u * 6.283, w = .036 * Math.sqrt(Math.max(0, 1 - Math.pow(v, 9))), cy = v * .10 + v * v * .36, cz = -.24 * Math.sin(v * 2.0); return [Math.cos(a) * w + Math.sin(v * 3) * .05, cy + Math.sin(a) * w * .7, cz + Math.sin(a) * w * .7]; }, true), M4(), v => k.stripe && Math.floor(v.y * 14) % 2 ? C(k.stripe) : v.y > .34 ? belly : fur); else if (sp === 'dog') b.add(surf(16, 18, (u, v) => { const a = -u * 6.283, w = .046 * Math.sqrt(Math.max(0, 1 - Math.pow(v, 6))); return [Math.cos(a) * w, v * .20 + Math.sin(a) * w * .7, -.10 * Math.sin(v * 2.6) + Math.sin(a) * w * .7]; }, true), M4(), v => v.y > .13 ? belly : fur); else if (sp === 'rabbit') sph(b, 0, .02, -.03, .075, .075, .070, belly); else if (sp === 'bear') sph(b, 0, .02, -.02, .058, .055, .05, fur); else if (sp === 'gull') { for (const s of [-1, 0, 1]) sph(b, s * .055, .015, -.075, .034, .022, .105, s ? fur : paw); } else sph(b, 0, -.01, 0, .02, .02, .02, fur); mk(b, tl);
  // 頭
  const hd = B.head = joint(hip, 0, .30, 0), HR = .40, HY = .315, hs = new THREE.SphereGeometry(1, 72, 54), HP = hs.attributes.position; for (let i = 0; i < HP.count; i++) { const x = HP.getX(i), y = HP.getY(i), z = HP.getZ(i), ch = Math.exp(-(((y + .30) / .34) ** 2)); let sx = x * (1.06 + ch * .08 * Math.abs(x)), sy = y * .90, sz = z * .93; if (capy) { sx = x * 1.0; sy = y * .92; if (z > 0) { const bp = Math.exp(-((x / .62) ** 4) - (((y + .26) / .46) ** 4)); sz += bp * .34; } } else if (z > 0) { const m = sp === 'dog' ? [.36, .24, .20] : sp === 'bear' ? [.36, .24, .16] : [.32, .20, .11], bp = Math.exp(-((x / m[0]) ** 2) - (((y + .40) / m[1]) ** 2)); sz += bp * m[2]; } HP.setXYZ(i, sx, sy, sz); }
  hs.computeVertexNormals(); { const n = hs.attributes.normal; for (let j = 0; j <= 54; j++) { const a = j * 73, e = a + 72, v = V3(n.getX(a) + n.getX(e), n.getY(a) + n.getY(e), n.getZ(a) + n.getZ(e)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(e, v.x, v.y, v.z); } }
  b = new Build(); b.add(hs, M4(0, HY, 0, 0, 0, 0, HR), C(0xffffff), v => v.z > -.04 ? [v.x / (HR * 1.25) * .5 + .5, (v.y - HY) / (HR * 1.25) * .5 + .5] : [.5, .80]); mk(b, hd, mH);
  b = new Build(); { const nz = capy ? .500 : sp === 'dog' ? .437 : sp === 'bear' ? .424 : .404, ny = HY + (capy ? -.055 : -.115); if (capy) { sph(b, 0, ny, nz - .006, .098, .050, .030, dark); for (const s of [-1, 1]) sph(b, s * .038, ny + .004, nz + .019, .010, .013, .008, C(0x2b1a16)); } else if (sp === 'gull') { const bk = C(k.beak); sph(b, 0, ny - .005, .455, .082, .046, .135, bk); sph(b, 0, ny - .030, .560, .030, .026, .034, mix(bk, C(0xd8502c), .55)); const j = B.beak = joint(hd, 0, ny - .030, .38), q = new Build(); sph(q, 0, -.012, .065, .062, .026, .105, mix(bk, C(0xc86a1c), .35)); mk(q, j); } else { const w = sp === 'cat' || sp === 'rabbit' ? .030 : .046; b.add(new THREE.SphereGeometry(1, 20, 16), M4(0, ny, nz, .2, 0, 0, w, w * .72, w * .62), C(sp === 'cat' ? 0xe8808a : sp === 'rabbit' ? 0xe98f97 : 0x33211e)); b.add(new THREE.SphereGeometry(1, 10, 8), M4(-w * .25, ny + w * .38, nz + w * .42, 0, 0, 0, w * .30, w * .17, w * .15), C(0xe8d2cc)); } }
  if (capy) { sph(b, .03, HY + .43, -.02, .098, .086, .098, C(0xf6c63c)); sph(b, .03, HY + .512, -.02, .020, .010, .020, C(0x7f8a3a)); leaf(b, LEAF_B, V3(.04, HY + .512, -.02), V3(.8, .35, .3).normalize(), V3(-.2, 1, 0).normalize(), .13, V3(0, 1, 0), C(0x5f9f45), .1, .4); }
  if (k.tuft) for (const [x, len, r, tl2] of [[-.05, .11, .045, -.05], [.0, .15, .05, .03], [.055, .10, .04, .07]]) b.add(surf(14, 12, (u, v) => { const q = u * 6.283, R = r * Math.pow(Math.max(0, 1 - v), .8) * (1 + v * .4); return [Math.cos(q) * R + tl2 * v * v, len * Math.sin(v * 1.9), Math.sin(q) * R * .8]; }, true), M4(x, HY + .335, .04, .35, 0, -x * 5), k.tuft === 1 ? fur : C(k.tuft));
  if (k.hband) b.add(new THREE.TorusGeometry(.372, .030, 10, 60), M4(0, HY + .155, -.005, Math.PI / 2 - .12, 0, 0, 1.03, .92, 1.1), C(k.hband));
  if (k.flower) { for (let i = 0; i < 5; i++) b.add(new THREE.SphereGeometry(1, 14, 10), M4(.285 + Math.cos(i * 1.257) * .044, HY + .275 + Math.sin(i * 1.257) * .044, .165, 0, .5, 0, .036, .036, .017), C(k.flower)); sph(b, .294, HY + .275, .180, .023, .023, .02, C(0xffd34d)); }
  if (k.cap) { sph(b, 0, HY + .250, -.015, .335, .165, .325, C(k.cap)); cyl(b, 0, HY + .262, -.01, .343, .343, .055, C(0xf6d27a), 0, 0, 40); sph(b, 0, HY + .238, .265, .235, .022, .155, C(0x24364e)); sph(b, 0, HY + .335, .255, .040, .040, .018, C(0xf6d27a)); } else if (sp === 'gull') b.add(new THREE.TorusGeometry(.418, .024, 10, 44, Math.PI), M4(0, HY, -.02, 0, 0, 0, 1.03, .925, 1), C(k.cup));
  if (k.beret) { sph(b, -.03, HY + .335, -.03, .275, .095, .265, C(k.beret)); cyl(b, -.03, HY + .44, -.03, .012, .016, .06, C(k.beret), 0, .2, 8); } const hm = mk(b, hd); hm.material = lam({ vertexColors: true, side: THREE.DoubleSide }, FUR_O);
  // 耳
  const E = { cat: [.215, .275, .36], rabbit: [.120, .315, .16], bear: [.245, .255, .30], dog: [.315, .215, .12], capy: [.235, .285, .45], gull: [.425, -.01, 0] }[sp];
  for (const s of [-1, 1]) {
    const e = joint(hd, s * E[0], HY + E[1], -.02); b = new Build(); const ec = C(k.ear || k.fur), ic = C(k.earIn || 0xffc9bd);
    if (sp === 'cat') { const ear = (sc, dz, fr) => surf(24, 20, (u, v) => { const a = -u * 6.283, w = .135 * sc * Math.pow(Math.max(0, 1 - Math.pow(v, 1.25)), .8), d = .060 * sc * Math.pow(Math.max(0, 1 - v), .6) + .010, z = Math.sin(a) * d; return [Math.cos(a) * w, (.245 * v) * (fr ? .82 : 1) + (fr ? .015 : -.03), (z > 0 && !fr ? z * .35 : z) + dz]; }, true); b.add(ear(1, 0), M4(), ec); b.add(ear(.64, .030, 1), M4(0, 0, 0, 0, 0, 0, 1, 1, .42), ic); }
    else if (sp === 'rabbit') { const ear = (sc, dz) => surf(22, 26, (u, v) => { const a = -u * 6.283, w = .078 * sc * Math.pow(Math.max(0, Math.sin(Math.min(1, v * .93 + .07) * 3.1416)), .5) * (.72 + .28 * v), z = Math.sin(a) * w * .5; return [Math.cos(a) * w, -.04 + .47 * v * (sc < 1 ? .88 : 1) + (sc < 1 ? .03 : 0), (z > 0 && sc === 1 ? z * .4 : z) + dz - v * v * .05]; }, true); b.add(ear(1, 0), M4(), ec); b.add(ear(.60, .012), M4(), ic); }
    else if (sp === 'dog') b.add(surf(22, 22, (u, v) => { const a = -u * 6.283, w = .098 * Math.pow(Math.max(0, Math.sin(Math.min(1, v * .90 + .10) * 3.1416)), .5) * (.75 + .35 * v), th = v * 1.5; return [s * (Math.sin(th) * .085 + .02) + Math.sin(a) * .030, .05 - .33 * v * v - v * .02 + Math.cos(a) * .0, Math.cos(a) * w]; }, true), M4(), ec);
    else if (sp === 'gull') { sph(b, 0, 0, 0, .042, .098, .098, C(k.cup)); sph(b, s * .022, 0, 0, .034, .060, .060, C(0xfff1d8)); }
    else { const R = sp === 'bear' ? .108 : .058; sph(b, 0, R * .55, 0, R, R, R * .52, ec); sph(b, 0, R * .55, R * .30, R * .62, R * .62, R * .34, ic); }
    mk(b, e); B[s < 0 ? 'eL' : 'eR'] = e;
  }
  G.userData = { B, T, mH, bl: 1 + Math.random() * 2, talk: 0, k, ph: k.ph || 0, ez: E[2] }; G.scale.setScalar(k.size || 1.06); return G;
}
const BOSS = { sp: 'capy', fur: '#b98a5c', dark: '#6b4a32', belly: '#dcb68a', eye: '#7a5638', look: 'calm', shirt: 0x3f8f86, shirt2: 0xfff1d8, pat: 'vest', scarf: 0xf0a03a, fat: 1.14, size: 1.24, paw: '#7d5a3e', ph: 1.1 };
/* 最初の住人の候補：ハキハキ系3人・アネキ系3人から、1人ずつ選ばれる（名前は仮） */
const PALS = {
  h: [{ n: 'ワタル', cp: 'わふっ', c: '#5aa6d8', f: 470, k: { sp: 'dog', fur: '#f3d9ae', dark: '#8a5a34', belly: '#fff6e4', ear: '#a86c3e', eye: '#8a5a34', look: 'brow', shirt: 0x3f86c4, shirt2: 0xffffff, pat: 'stripe', patch: '#c98a54', ph: .7 } },
    { n: 'ドンペイ', cp: 'どすん', c: '#e08a4a', f: 420, k: { sp: 'bear', fur: '#9a6844', dark: '#5a3826', belly: '#e8c79c', earIn: '#d8a07c', eye: '#6b4226', look: 'brow', shirt: 0xe8604a, shirt2: 0xfff1d8, pat: 'band', fat: 1.10, ph: 1.6 } },
    { n: 'ハネマル', cp: 'ぴょい', c: '#58b368', f: 520, k: { sp: 'rabbit', fur: '#dfe3e8', dark: '#6f7c8c', belly: '#ffffff', eye: '#4a7a9a', look: 'brow', shirt: 0x4fae62, shirt2: 0xffe27a, pat: 'band', hband: 0xe8604a, tuft: 1, ph: 2.4 } }],
  a: [{ n: 'ツバキ', cp: 'にゃふ', c: '#d8607e', f: 600, k: { sp: 'cat', fur: '#5a5160', dark: '#2f2834', belly: '#efe6e4', eye: '#d8a030', look: 'lash', lid: '#d86a86', shirt: 0xc8385a, shirt2: 0xffe9d8, pat: 'band', flower: 0xe8506a, earIn: '#e8a0a8', ph: .3 } },
    { n: 'ミサヲ', cp: 'ふふん', c: '#9a78c8', f: 630, k: { sp: 'rabbit', fur: '#c98f74', dark: '#7a4a38', belly: '#ffeede', eye: '#8a4a5a', look: 'lash', lid: '#9a78c8', shirt: 0x7e5fb0, shirt2: 0xf6d27a, pat: 'stripe', tuft: 1, ph: 1.9 } },
    { n: 'アズサ', cp: 'がうっ', c: '#3f9f98', f: 570, k: { sp: 'bear', fur: '#f0c04e', dark: '#8a5c1e', belly: '#fff3cf', earIn: '#f0907a', eye: '#4f7a3a', look: 'lash', lid: '#4fa39a', shirt: 0x2f8f88, shirt2: 0xfff1d8, pat: 'vest', flower: 0xffffff, ph: 2.9 } }]
};
/* 弾き語りのネコ「ポロン」 */
const PORON = { sp: 'cat', fur: '#f1f2f4', dark: '#8c96a4', belly: '#f8f8fa', eye: '#3f78a8', look: 'calm', lid: '#cfd8e2', shirt: 0x35507e, shirt2: 0xf6d27a, pat: 'vest', beret: 0x2c4470, scarf: 0xe8604a, earIn: '#f0b0b4', ph: .2 };

/* ============================================================
   27. 持ち物・落とし物・木をゆらす
   ============================================================ */
/* アイテムの一覧。stack（1マスの最大数）と売値は、仕様が決まったら入れる */
const ITEM = { twig: { n: '木の枝', u: '本', cat: '素材', diy: true, sell: true, use: false, stack: null }, tent: { n: '自分のテント', u: '', cat: 'たいせつなもの', diy: false, sell: false, use: true, stack: 1 }, tentH: { n: 'なかまのテント', u: '', cat: 'あずかりもの', diy: false, sell: false, use: true, stack: 1 }, tentA: { n: 'なかまのテント', u: '', cat: 'あずかりもの', diy: false, sell: false, use: true, stack: 1 }, map: { n: '島の地図', u: '', cat: 'たいせつなもの', diy: false, sell: false, use: true, stack: 1 }, bed: { n: 'キャンプベッド', u: '', cat: '家具', diy: false, sell: false, use: true, stack: 1 } };
for (const [k, n, u] of [['weed', '雑草', '本'], ['stone', '石', 'こ'], ['clay', 'ねんど', 'こ'], ['iron', '鉄鉱石', 'こ'], ['wood', '木材', 'こ'], ['woodS', 'やわらかい木材', 'こ'], ['woodH', 'かたい木材', 'こ']]) ITEM[k] = { n, u, cat: '素材', diy: true, sell: true, use: false, stack: null };
const PRICE = { twig: 5, weed: 10, wood: 60, woodS: 60, woodH: 60, stone: 75, clay: 100, iron: 375 };   // 売値（ベル）。お店ができるまでは、使わない
const MATS = ['twig', 'stone', 'clay', 'iron', 'wood', 'woodS', 'woodH'];   // 地面に落ちる素材
FRUITS.forEach((f, i) => { ITEM['f' + i] = { n: f.n, u: 'こ', cat: '果物', diy: false, sell: true, use: false, stack: null }; });
const itemN = k => k === 'tentH' ? resSpec(0).n + 'のテント' : k === 'tentA' ? resSpec(1).n + 'のテント' : ITEM[k].n;
const have = k => save.items[k] || 0, gain = (k, n) => { save.items[k] = have(k) + n; if (save.items[k] <= 0) delete save.items[k]; hudDirty = true; };
const drops = [], shakes = [], DROPMAX = 96; let TWIGS = [], dropM = null, reachMap = null;
/* 歩いて行ける所（広場からたどれる1マスごとの表） */
function reachable() {
  if (reachMap) return reachMap; const m = new Uint8Array(W * D), P0 = ISLE.plaza, ok = new Int8Array(W * D).fill(-2), at = (i, j) => { const k = j * W + i; if (ok[k] === -2) ok[k] = freeAt(i + .5, j + .5) === 0 ? 1 : 0; return ok[k] === 1; }; let s = null; for (let r = 0; r < 6 && !s; r++) for (let a = -r; a <= r && !s; a++) for (const b of [r, -r]) if (at(Math.floor(P0.x) + a, Math.floor(P0.z + 2) + b)) { s = [Math.floor(P0.x) + a, Math.floor(P0.z + 2) + b]; break; }
  const q = s ? [s] : []; if (s) m[s[1] * W + s[0]] = 1; let n = q.length; while (q.length) { const [i, j] = q.pop(); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + a, z = j + b; if (x < 1 || z < 1 || x >= W - 1 || z >= D - 1 || m[z * W + x] || !at(x, z)) continue; m[z * W + x] = 1; n++; q.push([x, z]); } } m.count = n; return reachMap = m;
}
const canReach = (x, z) => { const m = reachable(); for (const [a, b] of [[0, 0], [.6, 0], [-.6, 0], [0, .6], [0, -.6]]) if (m[Math.floor(z + b) * W + Math.floor(x + a)]) return true; return false; };
function setDrops() { // 島の落とし物を、セーブデータから並べなおす
  drops.length = 0; const tk = new Set(save.taken); TWIGS.forEach((t, i) => { if (!tk.has(i)) drops.push({ k: 'twig', x: t[0], y: t[1], z: t[2], ry: t[3], src: i }); }); save.drops.forEach(q => drops.push({ k: q[0], x: q[1], z: q[2], y: groundY(q[1], q[2]), ry: q[1] * 7 })); drawDrops(); allTrees.forEach((t, i) => { if (t.fruit) t.fruit.visible = save.trees[i] === undefined; });
}
function drawDrops() {
  const mk = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, DROPMAX); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.layers.set(LOCAL); m.count = 0; world.add(m); return m; }; if (!dropM) dropM = {};
  const fk = save ? save.fruit : 0; if (dropM.fr && dropM.fk !== fk) { world.remove(dropM.fr); dropM.fr = null; } const n = {};
  for (const d of drops) { const f = d.k[0] === 'f', k = f ? 'fr' : d.k; if (!dropM[k]) { dropM[k] = f ? mk(fruitGeo(fk, true), matDropF) : mk(dropGeo(k), matRockA); if (f) dropM.fk = fk; } const i = n[k] = (n[k] || 0) + 1; if (i <= DROPMAX) dropM[k].setMatrixAt(i - 1, f ? M4(d.x, d.y + .135, d.z, d.rx || 0, d.ry, 0, 1.05) : M4(d.x, d.y, d.z, d.rx || 0, d.ry, 0, 1.12)); }
  for (const k in dropM) if (k !== 'fk' && dropM[k]) { dropM[k].count = Math.min(DROPMAX, n[k] || 0); dropM[k].instanceMatrix.needsUpdate = true; }
}
const matDropF = lam({ vertexColors: true }, { rim: .3 });
function saveDrops() { save.drops = drops.filter(d => d.src === undefined).map(d => [d.k, +(d.t === undefined ? d.x : d.x1).toFixed(2), +(d.t === undefined ? d.z : d.z1).toFixed(2)]); }
/* 物を落とせる、近くのあいた場所 */
function dropSpot(x, z, r0, r1, lv) { for (let k = 0; k < 60; k++) { const a = .3 + Math.random() * 2.54, r = r0 + Math.random() * (r1 - r0) + k * .012, u = x + Math.cos(a) * r, v = z + Math.sin(a) * r * .8; if (freeAt(u, v) !== lv) continue; if (drops.some(d => Math.hypot((d.x1 || d.x) - u, (d.z1 || d.z) - v) < .42)) continue; return [u, v]; } return [x, z + r0]; }
function shakeTree(i) {
  const t = TREES[i], T = allTrees[i]; count('shake'); act('shake', .75); shakes.push({ T, t: 0 }); sfx('rustle'); for (let k = 0; k < 3; k++) puff(t[0] + (Math.random() - .5) * 1.4, t[5] + 1.5 + Math.random() * .8, t[1] + .9);
  const lv = Math.round(t[5] / H), fall = (k, x, y, z) => { const [u, v] = dropSpot(t[0], t[1], 1.0, 1.45, lv); drops.push({ k, x, y, z, x0: x, y0: y, z0: z, x1: u, z1: v, y1: t[5], ry: Math.random() * 6, t: -.18 - Math.random() * .16 }); };
  if (T.fruit && save.trees[i] === undefined) { save.trees[i] = dayKey(); T.fruit.visible = false; for (const q of HANG) fall('f' + save.fruit, t[0] + q[0] * t[2], t[5] + (q[1] - .12) * t[2], t[1] + q[2] * t[2]); }
  else if (drops.length < DROPMAX - 8 && Math.random() < TWIG_RATE) fall('twig', t[0] + (Math.random() - .5), t[5] + 1.9, t[1] + 1.0);
  saveDrops(); writeSave();
}
const TWIG_RATE = .55;   // 木をゆらした時に枝が落ちる割合（仮の値。仕様が決まったら直す）
const FRUIT_DAYS = 3;    // 果物がまた実るまでの日数（原作にあわせて3日）
function stepDrops(dt) {
  for (let i = shakes.length - 1; i >= 0; i--) { const s = shakes[i]; s.t += dt; const k = Math.max(0, 1 - s.t / .8); s.T.g.rotation.z = Math.sin(s.t * 34) * .035 * k; s.T.g.rotation.x = Math.sin(s.t * 27) * .02 * k; if (!k) { s.T.g.rotation.z = s.T.g.rotation.x = 0; shakes.splice(i, 1); } }
  let mv = false; for (const d of drops) if (d.t !== undefined) { mv = true; d.t += dt; if (d.t < 0) continue; const T1 = .42, a = d.t / T1; if (a < 1) { d.x = lerp(d.x0, d.x1, a); d.z = lerp(d.z0, d.z1, a); d.y = lerp(d.y0, d.y1, a * a); d.rx = a * 2; } else { const b = (d.t - T1) / .26; if (!d.hit) { d.hit = 1; sfx('drop'); puff(d.x1, d.y1, d.z1); } d.x = d.x1; d.z = d.z1; d.y = d.y1 + Math.max(0, Math.sin(Math.min(1, b) * Math.PI)) * .16; d.rx = 0; if (b >= 1) { d.y = d.y1; delete d.t; } } } if (mv) drawDrops();
}
function pickDrop(d) { const i = drops.indexOf(d); if (i < 0) return; drops.splice(i, 1); if (d.src !== undefined) save.taken.push(d.src); gain(d.k, 1); saveDrops(); count('pick'); if (d.k[0] === 'f') count('fruit'); act('pick', .42); sfx('pick'); drawDrops(); const I = ITEM[d.k]; toast(`${I.n}をひろった（${have(d.k)}${I.u}）`, 1500); writeSave(); }
/* しぐさ（ひろう・ゆらす・よろこぶ） */
let acting = null; function act(n, T) { acting = { n, t: 0, T }; }
function stepAct(dt) {
  if (toolG && toolG.visible) poseTool(); if (!acting) return; const a = acting; a.t += dt; if (a.fn && a.t >= a.T * a.at) { const f = a.fn; a.fn = null; f(); }
  if (a.n === 'make') { const q = Math.max(0, Math.sin(a.t * 13)); body.armR[0].rotation.set(-1.0 - q * .9, 0, .05); body.armR[1].rotation.x = -.5; body.armL[0].rotation.set(-1.0, 0, -.02); body.root.rotation.x = .16; }
   const k = Math.sin(Math.min(1, a.t / a.T) * Math.PI); if (a.n === 'pick') { body.root.rotation.x = .55 * k; body.root.position.y = -.07 * k; body.legL[1].rotation.x = body.legR[1].rotation.x = .5 * k; body.armL[0].rotation.x = body.armR[0].rotation.x = -1.0 * k; } else if (a.n === 'shake') { const s = Math.sin(a.t * 34) * .12 * k; body.armL[0].rotation.set(-1.45 * k + s, 0, -.12); body.armR[0].rotation.set(-1.45 * k - s, 0, .12); body.root.rotation.x = .12 * k; } else if (a.n === 'joy') { body.armL[0].rotation.set(0, 0, -.34 - 2.3 * k); body.armR[0].rotation.set(0, 0, .34 + 2.3 * k); body.root.position.y = Math.abs(Math.sin(a.t * 7)) * .16 * k; } if (a.t >= a.T) acting = null; }
/* 日付が変わった時の処理（朝5時）。これから建設・引っ越しなどもここに足す */
function daily(force) {
  if (!save.flags.real_time_unlocked) return false; const k = dayKey(); if (k === save.day && !force) return false; const fwd = k > save.day; save.day = k; if (!fwd) return false;
  for (const i in save.trees) if (k - save.trees[i] >= FRUIT_DAYS) delete save.trees[i];
  save.taken = []; save.drops = save.drops.slice(-40); newDay(); setDrops(); clearTwigs(); writeSave(); return true;
}
function clearTwigs() { const n = drops.length; for (let i = n - 1; i >= 0; i--) { const d = drops[i]; if (d.src !== undefined && tents.some(t => Math.abs(d.x - t.x) < 1.7 && d.z - t.z > -1.6 && d.z - t.z < 2.7)) { drops.splice(i, 1); save.taken.push(d.src); } } if (drops.length !== n) drawDrops(); }

/* ============================================================
   27-2. 道具と採集（オノ・岩・木材・雑草）
   ============================================================ */
/* max＝こわれるまでの回数。axe＝手に持って使える（つりざおと あみは、生き物の回で使えるようになる） */
const TOOL = { axe: { n: 'ショボいオノ', max: 40, axe: 1 }, axe2: { n: '石のオノ', max: 100, axe: 1 }, rod: { n: 'ショボいつりざお', max: 10 }, rod2: { n: 'つりざお', max: 30 }, net: { n: 'ショボいあみ', max: 10 }, net2: { n: 'あみ', max: 30 } };
const RECIPE = { rod: { twig: 5 }, net: { twig: 5 }, axe: { twig: 5, stone: 1 }, axe2: { axe: 1, wood: 3 }, rod2: { rod: 1, iron: 1 }, net2: { net: 1, iron: 1 } };
const WOOD_DAY = 3, ROCK_DAY = 8;                    // 木1本・岩1つから、1日にとれる数
const ROCK_TABLE = [['stone', .55], ['clay', .25], ['iron', .20]];   // 岩から出る物の割合（仮の値）
const WEEDMAX = 45, WEED_DAY = 15, STONE_DAY = 3;    // 雑草の最大数・1日に生える数、地面に落ちている石の数（仮の値）
const axes = () => save && save.tools ? save.tools.map((t, i) => TOOL[t.k].axe ? i : -1).filter(i => i >= 0) : [], held = () => save && save.hold >= 0 ? save.tools[save.hold] : null, toolFree = () => mode === 'play' && !uiLock && !placing && !hop && !acting && axes().length > 0;
function setHold(i) { if (save.hold === i) return; save.hold = i; dressTool(); hudDirty = true; sfx(i < 0 ? 'back' : 'paper'); if (i >= 0) toast(`${TOOL[save.tools[i].k].n}を 手に持った`, 1300); }
/* d＝0 の時（画面のボタン・Rキー）は、「手ぶら」もふくめて順番に */
function cycleTool(d) { const L = axes(); if (!L.length) return; const i = L.indexOf(save.hold); if (!d) { setHold(i + 1 < L.length ? L[i + 1] : -1); return; } setHold(i < 0 ? L[d > 0 ? 0 : L.length - 1] : L[(i + d + L.length) % L.length]); }
let toolG = null, toolK = ''; const toolMemo = {};
function axeGeo(k) {
  if (toolMemo[k]) return toolMemo[k]; const b = new Build(), w0 = C(k === 'axe' ? 0x9a6a42 : 0x8a5a34), w1 = C(0xc4925e), st = C(k === 'axe' ? 0xa9a79c : 0x8b939c), sl = C(k === 'axe' ? 0xd9d6c8 : 0xd3dae0), rp = C(0xe9d9ae); b.add(new THREE.CylinderGeometry(.017, .021, .50, 12, 4), M4(0, .15, 0), (v, n) => mix(w0, w1, n.z * .5 + .5)); b.add(new THREE.SphereGeometry(.022, 10, 8), M4(0, .40, 0), w1);
  const g = new THREE.SphereGeometry(1, 20, 14), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const z = P.getZ(i), q = (z + 1) / 2; P.setXYZ(i, P.getX(i) * lerp(1, .22, q), P.getY(i) * lerp(.62, 1.15, q), z); } g.computeVertexNormals(); b.add(g, M4(0, .335, .062, 0, 0, 0, .040, .078, .118), v => mix(st, sl, sstep(.08, .17, v.z))); for (const [y, r] of [[.30, .26], [.335, -.24], [.37, .2]]) b.add(new THREE.TorusGeometry(.030, .008, 6, 16), M4(0, y, .004, Math.PI / 2 + r, 0, 0), rp); return toolMemo[k] = b.geo();
}
function dressTool() { const t = held(), k = t ? t.k : ''; if (k === toolK) return; toolK = k; if (toolG) { toolG.parent.remove(toolG); toolG = null; } if (!k) return; toolG = new THREE.Group(); toolG.position.set(0, -.118, .012); body.armL[1].add(toolG); put(toolG, axeGeo(k), matProp, true, true, LOCAL); }
/* 持ち方：うでの向き・柄の向き・刃の向き（顔や頭にあたらないように、横から ふる） */
const GRIP = [[[-.08, -.10, .18], [-.22, .50, .84], [0, -.86, .50]], [[-.21, .04, .02], [-.78, .60, -.20], [.10, .30, .95]], [[.05, -.05, .21], [.10, .12, .98], [.99, 0, -.10]]].map(([a, d, e]) => { const y = V3(...d).normalize(), x = V3().crossVectors(y, V3(...e)).normalize(), z = V3().crossVectors(x, y); return { a: V3(...a).normalize(), q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)) }; }), gripV = V3(), gripQ = new THREE.Quaternion(), gripD = V3(0, -1, 0);
function poseTool() {
  let i = 0, j = 0, k = 0, tw = 0; if (acting && acting.n === 'chop') { const q = Math.min(1, acting.t / acting.T); if (q < .40) { j = 1; k = sstep(0, .36, q); tw = -.45 * k; } else if (q < .54) { i = 1; j = 2; k = (q - .40) / .14; tw = lerp(-.45, .35, k); } else { i = 2; k = sstep(.64, 1, q); tw = .35 * (1 - k); } body.root.rotation.y = tw; body.root.rotation.x = .10 * sstep(.4, .54, q) * (1 - sstep(.64, 1, q)); body.armR[0].rotation.set(-.9 * Math.sin(q * Math.PI), 0, .22); }
  const A = GRIP[i], B = GRIP[j], [g, el] = body.armL, sw = g.rotation.x * .22; gripV.copy(A.a).lerp(B.a, k).normalize(); g.quaternion.setFromUnitVectors(gripD, gripV); if (!i && !j) g.rotateX(sw); el.rotation.set(-.12, 0, 0); gripQ.copy(A.q).slerp(B.q, k); toolG.quaternion.copy(g.quaternion).multiply(el.quaternion).invert().multiply(gripQ);
}
function stepTool() { dressTool(); if (toolG) toolG.visible = mode === 'play' && !hop && !cups && !march && !(acting && acting.n !== 'chop') && !uiLock; }
/* 1回使うごとに へって、なくなると こわれる */
function wear() { const t = held(); if (!t) return; if (--t.u > 0) return; const n = TOOL[t.k].n, k = t.k, x = P.x + Math.sin(P.dir) * .5, z = P.z + Math.cos(P.dir) * .5; save.tools.splice(save.hold, 1); save.hold = save.tools.findIndex(q => q.k === k); dressTool(); sfx('snap'); for (let i = 0; i < 6; i++) puff(x, P.y + .6, z); hudDirty = true; toast(save.hold >= 0 ? `${n}が こわれた…。つぎの ${n}に 持ちかえた` : `${n}が こわれてしまった…`, 2600); }
/* 物が、はねて地面に落ちる */
function toss(k, x, y, z, cx, cz, r0, r1, y1, lv) { let [u, v] = dropSpot(cx, cz, r0, r1, lv); if (freeAt(u, v) !== lv) { u = P.x; v = P.z; } drops.push({ k, x, y, z, x0: x, y0: y, z0: z, x1: u, z1: v, y1, ry: Math.random() * 6, t: 0 }); }
const fullDrops = () => { if (drops.length < DROPMAX - 8) return false; toast('まわりの 落とし物を、先に ひろおう', 1900); return true; };
function swing(fn) { act('chop', .62); acting.at = .52; acting.fn = fn; }
function chopTree(i) {
  swing(() => { const t = TREES[i], T = allTrees[i], c = save.wood[i] || 0, lv = Math.round(t[5] / H), dx = P.x - t[0], dz = P.z - t[1], l = Math.hypot(dx, dz) || 1; shakes.push({ T, t: .25 }); sfx('chop'); for (let k = 0; k < 3; k++) puff(t[0] + dx / l * .45, t[5] + .5, t[1] + dz / l * .45); if (c >= WOOD_DAY) { toast('この木は、今日は もう とれないみたい', 1700); return; } if (fullDrops()) return;
    toss(['wood', 'woodS', 'woodH'][Math.random() * 3 | 0], t[0] + dx / l * .4, t[5] + .8, t[1] + dz / l * .4, t[0], t[1], 1.0, 1.45, t[5], lv); save.wood[i] = c + 1; count('wood'); wear(); saveDrops(); writeSave(); });
}
function hitRock(i) {
  swing(() => { const t = ROCKS[i], c = save.rocks[i] || 0, lv = Math.round(t[5] / H), dx = P.x - t[0], dz = P.z - t[1], l = Math.hypot(dx, dz) || 1; sfx('rock'); for (let k = 0; k < 3; k++) puff(t[0] + dx / l * t[2], t[5] + .5, t[1] + dz / l * t[2]); if (c >= ROCK_DAY) { toast('この岩は、今日は もう 出ないみたい', 1700); return; } if (fullDrops()) return;
    let r = Math.random(), k = 'stone'; if (c) for (const [q, p] of ROCK_TABLE) { if (r < p) { k = q; break; } r -= p; } toss(k, t[0], t[5] + .7, t[1] + .2, t[0], t[1], t[2] + .55, t[2] + 1.05, t[5], lv); save.rocks[i] = c + 1; count('rock'); wear(); saveDrops(); writeSave(); });
}
/* 落ちている素材の形 */
function dropGeo(k) {
  if (k === 'twig') return twigGeo(); const b = new Build();
  if (k.startsWith('wood')) { const [a, c, e] = { wood: [0x9a663c, 0xc08a58, 0xf0cf9c], woodS: [0xb98a58, 0xdcb584, 0xfbe8c4], woodH: [0x6b432b, 0x8f6040, 0xd9a873] }[k].map(C); b.add(new THREE.CylinderGeometry(.085, .092, .34, 18, 3), M4(0, .088, 0, 0, 0, Math.PI / 2), (v, n) => mix(a, c, n.y * .5 + .5)); for (const q of [-1, 1]) { b.add(new THREE.CylinderGeometry(.076, .076, .006, 18), M4(q * .171, .088, 0, 0, 0, Math.PI / 2), e); b.add(new THREE.TorusGeometry(.042, .006, 6, 18), M4(q * .1745, .088, 0, 0, Math.PI / 2, 0), c); } return b.geo(); }
  const r = rng(k.length * 7 + 3), [d, l] = { stone: [0x8d8b82, 0xdedbcd], clay: [0xa9663f, 0xe2a272], iron: [0x5f6670, 0xb4bcc6] }[k].map(C), lump = (x, y, z, R, sd) => { const g = new THREE.IcosahedronGeometry(1, 3), P = g.attributes.position, v = V3(), q = rng(sd), pl = Array.from({ length: 9 }, () => [V3(q() - .5, q() - .4, q() - .5).normalize(), .72 + q() * .2]); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).normalize(); let m = 1; if (k !== 'clay') for (const [n, h] of pl) { const w = v.dot(n); if (w > .2) m = Math.min(m, h / w); } P.setXYZ(i, v.x * m, v.y * m, v.z * m); } g.computeVertexNormals(); b.add(g, M4(x, y, z, 0, sd, 0, R * 1.15, R * .82, R), (p, n) => mix(d, l, n.y * .5 + .45)); };
  if (k === 'clay') { lump(0, .085, 0, .125, 2); lump(.09, .065, .05, .085, 5); lump(-.08, .06, .045, .08, 8); } else { lump(0, .095, 0, .135, 4); if (k === 'iron') { const o = C(0xe0a050); for (let i = 0; i < 9; i++) { const a = r() * 6.283, e = .15 + r() * .9; b.add(new THREE.IcosahedronGeometry(.022 + r() * .012, 1), M4(Math.cos(a) * Math.cos(e) * .125, .095 + Math.sin(e) * .088, Math.sin(a) * Math.cos(e) * .108), o); } } } return b.geo();
}
/* 雑草：毎日少しずつ生える。Yボタンでぬける */
let weedM = null;
const weedGeo = () => { const b = new Build(), r = rng(21), n = 11, d = C(0x4e8a34), m = C(0x86bd4a), l = C(0xc6e27a); for (let i = 0; i < n; i++) { const a = i / n * 6.283 + r() * .3, o = i % 3 === 0 ? .03 : .06, h = (i % 3 === 0 ? .40 : .27) + r() * .06, out = i % 3 === 0 ? .08 : .20 + r() * .05, w = .034, sx = -Math.sin(a), sz = Math.cos(a), N = V3(Math.cos(a) * .35, .9, Math.sin(a) * .35).normalize(); let p = null; for (let j = 0; j <= 4; j++) { const t = j / 4, R = o + out * t * t, y = h * (t * 1.25 - t * t * .25 * (1 + out * 3)), k = w * (1 - t * t) * (.55 + t * .9), c = t < .5 ? mix(d, m, t * 2) : mix(m, l, t * 2 - 1), q = { l: V3(Math.cos(a) * R - sx * k, y, Math.sin(a) * R - sz * k), r: V3(Math.cos(a) * R + sx * k, y, Math.sin(a) * R + sz * k), c }; if (p) { b.tri(p.l, p.r, q.r, N, N, N, p.c, p.c, q.c); b.tri(p.l, q.r, q.l, N, N, N, p.c, q.c, q.c); } p = q; } } return b.geo(); };
function drawWeeds() { const L = save.weeds || []; if (!weedM) { if (!L.length) return; weedM = new THREE.InstancedMesh(weedGeo(), matPlantA, WEEDMAX); weedM.castShadow = weedM.receiveShadow = true; weedM.frustumCulled = false; weedM.layers.set(LOCAL); world.add(weedM); } L.forEach((q, i) => weedM.setMatrixAt(i, M4(q[0], groundY(q[0], q[1]) - .01, q[1], 0, q[0] * 9, 0, 1 + (q[1] * 7 % 1) * .2))); weedM.count = L.length; weedM.instanceMatrix.needsUpdate = true; }
/* 草地の、歩いて行けて ほかの物と重ならない所 */
function openSpot() {
  const T = ISLE, P0 = T.plaza; for (let k = 0; k < 400; k++) { const a = Math.random() * 6.283, d = 7 + Math.random() * (k > 200 ? 50 : 30), x = +(P0.x + Math.cos(a) * d).toFixed(2), z = +(P0.z + Math.sin(a) * d).toFixed(2); if (x < 5 || z < 5 || x > W - 5 || z > D - 5 || freeAt(x, z) !== 0 || fld(T.g0, x, z) < .7 || F.wat(x, z) < .6 || F.edge(x, z) < .5 || !canReach(x, z)) continue; if (x > P0.x0 - .5 && x < P0.x1 + .5 && z > P0.z0 - .5 && z < P0.z1 + .5) continue;
    if (tents.some(t => Math.abs(x - t.x) < 2 && z - t.z > -1.9 && z - t.z < 3.2) || drops.some(q => Math.hypot(q.x - x, q.z - z) < .6) || save.drops.some(q => Math.hypot(q[1] - x, q[2] - z) < .6) || (save.weeds || []).some(q => Math.hypot(q[0] - x, q[1] - z) < .9) || PLANTS.some(q => Math.abs(q.x - x) < .32 && Math.abs(q.z - z) < .32) || Math.hypot(P.x - x, P.z - z) < 1) continue; return [x, z]; } return null;
}
const addWeeds = n => { for (let i = 0; i < n && save.weeds.length < WEEDMAX; i++) { const q = openSpot(); if (q) save.weeds.push(q); } }, addStones = () => { for (let i = save.drops.filter(q => q[0] === 'stone').length; i < STONE_DAY; i++) { const q = openSpot(); if (q) save.drops.push(['stone', q[0], q[1]]); } };
function pullWeed(i) { save.weeds.splice(i, 1); gain('weed', 1); count('weed'); act('pick', .42); sfx('weed'); puff(P.x + Math.sin(P.dir) * .5, P.y, P.z + Math.cos(P.dir) * .5); drawWeeds(); toast(`雑草をぬいた（${have('weed')}本）`, 1500); writeSave(); }
/* 朝5時の、島のようす */
function newDay() { save.wood = {}; save.rocks = {}; save.met = []; if (!save.flags.morning) return; if (save.weeds) { addWeeds(WEED_DAY); addStones(); } newTasks(); drawWeeds(); }
/* 二日目の朝の説明のあと（前のバージョンのデータは、つづきから始めた時）に、一度だけ */
function openLife() { if (save.story >= 5) makeBench(); if (!save.flags.morning) { if (weedM) weedM.count = 0; return; } if (!save.weeds) { save.weeds = []; addWeeds(30); addStones(); setDrops(); clearTwigs(); } if (!save.today) newTasks(); drawWeeds(); hudDirty = true; }
/* DIY作業台：広場の左がわ */
let bench = null;
function makeBench() {
  if (bench) return; const P0 = ISLE.plaza, x = P0.x - 4.75, z = P0.z + .35, y = groundY(x, z), g = new THREE.Group(), b = new Build(), wd = C(0xb98352), dk = C(0x8a5a36), lt = C(0xe2b57e), mt = C(0x9aa3ab); g.position.set(x, y, z); world.add(g);
  for (const a of [-1, 1]) for (const c of [-1, 1]) box(b, a * .60, .27, c * .25, .11, .54, .11, dk); box(b, 0, .20, 0, 1.18, .06, .46, wd); for (let i = 0; i < 4; i++) box(b, 0, .585, -.285 + i * .19, 1.50, .09, .178, i % 2 ? lt : mix(lt, wd, .3), 0, .02); box(b, -.42, .80, -.33, .06, .36, .05, dk); box(b, .42, .80, -.33, .06, .36, .05, dk); box(b, 0, .93, -.33, 1.10, .20, .04, wd, 0, .015);
  cyl(b, -.30, .845, -.285, .013, .015, .24, lt, 0, .5, 10); box(b, -.355, .945, -.285, .13, .06, .05, mt, 0, .012); b.add(new THREE.TorusGeometry(.055, .012, 8, 20), M4(.22, .90, -.292), mt); box(b, .50, .665, .02, .17, .075, .11, C(0xee8250), .3, .012); cyl(b, .46, .30, .02, .055, .055, .80, wd, 0, Math.PI / 2, 14); cyl(b, .42, .32, .13, .05, .05, .72, lt, 0, Math.PI / 2, 14);
  { const m = M4(-.36, .65, .10, 0, .5, 0); b.add(new THREE.CylinderGeometry(.016, .018, .30, 10), m.clone().multiply(M4(0, .035, 0, 0, 0, Math.PI / 2)), lt); b.add(new THREE.CylinderGeometry(.036, .036, .13, 14), m.clone().multiply(M4(.14, .035, 0, Math.PI / 2, 0, 0)), mt); } put(g, b.geo(), matProp, true, true); bench = { g, x, z, y }; for (const a of [-.52, 0, .52]) colliders.push([x + a, z, .34]); reachMap = null;
}

/* ============================================================
   28. テントとたき火
   ============================================================ */
const tents = [], PLANTS = []; const TENTC = { me: [0xf2b04a, 0xfff1d8], h: [0x5a9fcb, 0xeaf4f4], a: [0xe07f8e, 0xfff0e6] };
function tentGeo(cs) {
  const b = new Build(), c1 = C(cs[0]), c2 = C(cs[1]), wd = C(0xa87748), dk = C(0x4a3428), X = 1.36, Z = 1.28, HH = 1.98, prof = a => { const q = Math.abs(a); return HH * (1 - q) * (1 - .13 * Math.sin(q * Math.PI)); };
  b.add(surf(80, 40, (u, v) => { const a = 1 - u * 2; return [a * X, prof(a) + .05 - Math.sin(v * Math.PI) * .05 * (1 - Math.abs(a)), lerp(Z, -Z, v), u, v]; }), M4(), v => Math.floor((Math.abs(v.x) / X) * 5 + .51) % 2 ? c2 : c1);
  for (const s of [1, -1]) b.add(surf(30, 14, (u, v) => { const a = (1 - u * 2) * s; return [a * X * .985, .02 + (prof(a) + .02) * v, s * (Z - .045)]; }), M4(), v => mix(c2, c1, v.y < .22 ? .85 : .12));
  // 入口：暗がり、左右にひらいた幕
  b.add(surf(16, 10, (u, v) => { const a = 1 - u * 2, h = 1.38 * (1 - Math.pow(Math.abs(a), 1.8)); return [a * .50, .03 + h * v, Z - .025]; }), M4(), v => mix(dk, C(0x6b4a36), clamp(1 - v.y, 0, 1) * .5));
  for (const s of [-1, 1]) b.add(surf(8, 14, (u, v) => { if (s > 0) u = 1 - u; const o = lerp(.50, .20, Math.pow(v, .9)), w = lerp(.27, .05, v); return [s * (o + w * u), .03 + 1.36 * v * (1 - .05 * u), Z + .015 + Math.sin(u * 7) * .022 * (1 - v)]; }), M4(), c1);
  for (const s of [1, -1]) { cyl(b, 0, 1.03, s * (Z + .03), .035, .04, 2.1, wd, 0, 0, 12); b.add(new THREE.SphereGeometry(.055, 14, 10), M4(0, 2.12, s * (Z + .03)), C(0xf3b13c)); } b.add(new THREE.CylinderGeometry(.03, .03, Z * 2 + .1, 10), M4(0, 2.045, 0, Math.PI / 2, 0, 0), wd);
  for (const s of [-1, 1]) for (const z of [-Z + .15, Z - .15]) { cyl(b, s * (X + .20), .07, z, .022, .028, .2, wd, 0, s * .3, 8); const p = V3(s * (X + .19), .13, z), q = V3(s * .92, .56, z), d = q.clone().sub(p), l = d.length(); b.add(new THREE.CylinderGeometry(.008, .008, l, 5), new THREE.Matrix4().compose(p.add(q).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize()), V3(1, 1, 1)), c2); }
  box(b, 0, .025, Z + .42, 1.0, .04, .62, C(0xd9b483), 0, .015); for (let i = 0; i < 4; i++) box(b, -.375 + i * .25, .047, Z + .42, .10, .012, .56, mix(c1, c2, .3), 0, .004);
  // ランタンと名札の台
  cyl(b, .98, .52, Z + .20, .024, .03, 1.04, wd, 0, 0, 8); b.add(new THREE.CylinderGeometry(.018, .018, .24, 8), M4(.90, 1.02, Z + .20, 0, 0, Math.PI / 2), wd); cyl(b, .80, .80, Z + .20, .062, .062, .15, C(0xffe39a), 0, 0, 14); cyl(b, .80, .885, Z + .20, .03, .075, .04, dk, 0, 0, 14); cyl(b, .80, .715, Z + .20, .078, .078, .03, dk, 0, 0, 14); cyl(b, .80, .955, Z + .20, .007, .007, .12, dk, 0, 0, 6);
  cyl(b, -.98, .26, Z + .22, .026, .03, .52, wd, 0, 0, 8); box(b, -.98, .52, Z + .24, .56, .24, .05, C(0xe2b57e), 0, .02);
  return b.geo();
}
const tentMemo = new Map(), tentShape = k => { if (!tentMemo.has(k)) tentMemo.set(k, tentGeo(TENTC[k])); return tentMemo.get(k); };
const plateMat = t => lam({ map: signTex(256, 104, (g, w, h) => { g.fillStyle = '#fff6e0'; rr(g, 2, 2, w - 4, h - 4, 18); g.fill(); g.fillStyle = '#6b4c30'; g.textAlign = 'center'; g.textBaseline = 'middle'; let s = 62; do { g.font = `800 ${s}px ` + FONT; s -= 4; } while (g.measureText(t).width > w - 30 && s > 20); g.fillText(t, w / 2, h / 2 + 4); }), alphaTest: .4 }, {});
/* テントを島に立てる（kind＝だれのテントか） */
function putTent(kind, x, z, name, grow) {
  const g = new THREE.Group(), y = groundY(x, z); g.position.set(x, y, z); world.add(g); const m = put(g, tentShape(kind), matProp2, true, true), pl = put(g, new THREE.PlaneGeometry(.50, .20).translate(-.98, .52, 1.28 + .24 + .032), plateMat(name), false, true, LOCAL); const t = { kind, g, x, z, y, grow: grow ? 0 : 1 };
  blocks.push(t.block = [x - 1.42, z - 1.36, x + 1.42, z + 1.24]); colliders.push([x + .98, z + 1.48, .10], [x - .98, z + 1.50, .24]); fadeables.push({ x, z: z + .5, y, f: 1, w: 1.9, parts: [m, pl] }); lamps.push({ x: x + .80, y: y + .85, z: z + 1.62, r: 4.6, c: [.95, .56, .22], tent: 1 }); tents.push(t); hidePlants(x - 1.75, z - 1.6, x + 1.75, z + 2.3); reachMap = null; if (grow) { g.scale.setScalar(.01); for (let i = 0; i < 12; i++) puff(x + Math.cos(i * .52) * 1.7, y, z + Math.sin(i * .52) * 1.5); } return t;
}
/* その場所の草花をかくす。もとにもどす関数を返す */
function hidePlants(x0, z0, x1, z1) { const z = M4(0, -50, 0, 0, 0, 0, .001), L = []; PLANTS.forEach(p => { if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1) { const m = new THREE.Matrix4(); p.m.getMatrixAt(p.i, m); L.push([p, m]); p.m.setMatrixAt(p.i, z); p.m.instanceMatrix.needsUpdate = true; } }); return () => L.forEach(([p, m]) => { p.m.setMatrixAt(p.i, m); p.m.instanceMatrix.needsUpdate = true; }); }
function stepTents(dt, cx, cz) { for (const t of tents) { t.g.visible = wide || (Math.abs(t.x - cx) < 26 && t.z > cz - 34 && t.z < cz + 12); if (t.grow < 1) { t.grow = Math.min(1, t.grow + dt / .55); const a = t.grow, s = 1 + 2.4 * Math.pow(a - 1, 3) + 1.4 * Math.pow(a - 1, 2); t.g.scale.set(lerp(1, s, .7), Math.max(.01, s), lerp(1, s, .7)); } } }
/* そこに立てられるか（たて4マス×よこ4マスと、入り口の前）。理由の文も返す（''＝OK） */
function tentBad(x, z) {
  const T = ISLE, P0 = T.plaza; if (x < 6 || z < 6 || x > W - 6 || z > D - 6) return 'そこには立てられないよ'; if (Math.abs(x - P0.x) < 6.5 + 2.2 && z > P0.z - 5 - 2.6 && z < P0.z + 5 + 2.2) return '広場は、みんなの場所だから あけておこう';
  for (let v = -1.9; v <= 2.91; v += .40) for (let u = -1.95; u <= 1.96; u += .39) { const a = x + u, b = z + v; if (fld(T.S1, a, b) > .35 || fld(T.g0, a, b) < .9) return '平らな草地を えらぼう'; if (F.wat(a, b) < .35 || F.edge(a, b) < .30) return '水やがけに 近すぎるよ'; if (zone(a, b) !== 0) return 'ほかの物と ぶつかっているよ'; }
  for (const c of colliders) { const dx = Math.max(Math.abs(c[0] - x) - 1.85, 0), dz = Math.max(Math.abs(c[1] - z - .45) - 2.25, 0); if (Math.hypot(dx, dz) < c[2] + .06) return '木や岩に ぶつかっているよ'; } if (drops.some(d => d.src === undefined && Math.abs(d.x - x) < 1.6 && Math.abs(d.z - z) < 1.7)) return '落ちている物を 先にひろおう'; for (const t of tents) if (Math.abs(t.x - x) < 4 && Math.abs(t.z - z) < 4.9) return 'ほかのテントに 近すぎるよ';
  return '';
}
/* 立てた時に、道や、ほかの人のテントまで行けなくなったりしないか */
function tentBlocks(x, z) { const n0 = reachable().count, A = ISLE.air, b = [x - 1.42, z - 1.36, x + 1.42, z + 1.24]; blocks.push(b); reachMap = null; const m = reachable(), ok = m.count > n0 - 60 && canReach(A.x, A.z - 5.9) && canReach(x, z + 2) && tents.every(t => canReach(t.x, t.z + 2)); blocks.pop(); reachMap = null; return !ok; }
/* 住人が自分でテントを張る時の場所をさがす */
function findSite(seed, avoid) { const P0 = ISLE.plaza, r = rng(seed), L = []; for (let k = 0; k < 2600 && L.length < 6; k++) { const a = r() * 6.283, d = 10 + r() * (k > 1400 ? 34 : 17), x = Math.round(P0.x + Math.cos(a) * d), z = Math.round(P0.z + Math.sin(a) * d * .85); if (avoid.some(q => Math.hypot(q[0] - x, q[1] - z) < 7)) continue; if (tentBad(x, z) || !canReach(x, z + 2.2) || tentBlocks(x, z)) continue; return [x, z]; } return null; }

/* たき火 */
let fire = null; const flameMat = new THREE.ShaderMaterial({ uniforms: Object.assign({ k: { value: 1 } }, U), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexShader: BEND + 'varying vec2 q;void main(){q=uv;vec4 w=modelMatrix*vec4(position,1.0);gl_Position=projectionMatrix*viewMatrix*vec4(bendW(w.xyz),1.0);}', fragmentShader: `varying vec2 q;uniform float uTime,k;
  float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  void main(){float t=mod(uTime,600.0),y=q.y,x=(q.x-.5)*2.0;x+=(n(vec2(y*3.2-t*2.6,t*.7))-.5)*.85*y;float a=n(vec2(x*2.4+7.0,y*2.6-t*2.9))*.62+n(vec2(x*5.0,y*5.2-t*4.3))*.38;float w=mix(.74,.10,pow(y,.75))*(.62+a*.75);float e=smoothstep(w,w*.35,abs(x))*smoothstep(1.0,.55,y+a*.32)*smoothstep(.0,.07,y);
    vec3 c=mix(vec3(1.5,.26,.03),vec3(2.4,1.15,.20),smoothstep(.25,.85,e));c=mix(c,vec3(2.8,2.2,.95),smoothstep(.72,1.0,e)*smoothstep(.62,.1,y));vec2 g=vec2(q.x*9.0,y*7.0-t*1.7),i=floor(g),f=fract(g)-.5;float s=step(.90,h(i))*smoothstep(.13,.02,length(f+(h(i+3.0)-.5)*.5))*smoothstep(1.0,.4,y)*step(.25,y)*smoothstep(.5,.2,abs(q.x-.5));
    gl_FragColor=vec4(clamp(c*e*.72+vec3(2.6,1.1,.25)*s,0.0,6.0)*k,1.0);}` });
function makeFire(x, z) {
  const g = new THREE.Group(), y = groundY(x, z), b = new Build(), bk = C(0x6b4630), bl = C(0x93663f), end = C(0xe6c08c), ch = C(0x3a2a24); g.position.set(x, y, z); world.add(g); const r = rng(12); b.add(new THREE.CylinderGeometry(.50, .54, .03, 28), M4(0, .012, 0), C(0x6e5a48));
  for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283 + r() * .1; b.add(new THREE.SphereGeometry(1, 14, 10), M4(Math.cos(a) * .56, .06, Math.sin(a) * .56, r(), a, 0, .135 + r() * .03, .10, .115), (v, n) => mix(C(0x8f8d86), C(0xd8d5c8), n.y * .6 + .3)); }
  for (let i = 0; i < 6; i++) { const a = i / 6 * 6.283 + .3; const p = V3(Math.cos(a) * .36, .06, Math.sin(a) * .36), q = V3(Math.cos(a) * .03, .62, Math.sin(a) * .03), d = q.clone().sub(p), l = d.length(); b.add(new THREE.CylinderGeometry(.045, .058, l, 10, 5), new THREE.Matrix4().compose(p.clone().add(q).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize()), V3(1, 1, 1)), v => mix(i % 2 ? bk : bl, ch, sstep(.2, .55, v.y))); b.add(new THREE.CylinderGeometry(.047, .047, .012, 10), M4(q.x, q.y, q.z, 0, 0, 0), ch); }
  for (const s of [-1, 1]) { const m = M4(s * 2.35, .16, -.75, 0, s * .45, 0); const lg = new THREE.CylinderGeometry(.17, .17, 1.25, 20, 6); lg.rotateX(Math.PI / 2); b.add(lg, m, (v, n) => mix(bk, bl, n.y * .5 + .5)); for (const e of [-1, 1]) b.add(new THREE.CylinderGeometry(.135, .135, .012, 18), m.clone().multiply(M4(0, 0, e * .628, Math.PI / 2)), end); colliders.push([x + s * 2.35 - .15 * s, z - .75 - .35, .24], [x + s * 2.35 + .15 * s, z - .75 + .35, .24]); }
  put(g, b.geo(), matProp, true, true); const fg = new THREE.Group(); g.add(fg); for (const a of [0, 1.05, 2.09]) { const m = put(fg, new THREE.PlaneGeometry(1.35, 2.0, 1, 6).translate(0, 1.0, 0), flameMat, false, false, LOCAL); m.rotation.y = a; m.renderOrder = 8; m.position.y = .06; } colliders.push([x, z, .72]); reachMap = null;
  fire = { g, fg, x, z, y, lit: 0, to: 0 }; lamps.push({ x, y: y + .95, z, r: 8.6, c: [1.55, .68, .20], fire: 1, on: () => fire.lit * lerp(.35, 1, TOD.n) }); return fire;
}
function stepFire(dt) { if (!fire) return; const s = save ? save.story : 0; fire.to = s === 3 && !fire.cold || s === 4 || (s >= 5 && TOD.n > .3) ? 1 : 0; fire.lit = lerp(fire.lit, fire.to, 1 - Math.exp(-dt * 2.2)); if (fire.lit < .01) fire.lit = 0; fire.fg.visible = fire.lit > 0; flameMat.uniforms.k.value = fire.lit; fire.fg.scale.set(lerp(.5, 1, fire.lit), Math.max(.01, fire.lit), lerp(.5, 1, fire.lit)); fire.g.visible = wide || Math.hypot(fire.x - camT.x, fire.z - camT.z) < 34; }

/* ============================================================
   29. テントの中と、ゆめの中
   ============================================================ */
let ROOM = null, roomS = null, dreamS = null, bedM = null, poron = null, roomSun = null, roomHemi = null, dreamParts = null; const RW2 = 1.6;
const inner = () => mode === 'room' ? roomS : mode === 'dream' ? dreamS : mode === 'cabin' ? cabS : mode === 'lobby' ? lobS : recS;
function bedGeo() { const b = new Build(), wd = C(0xb98552), cl = C(0x6fae9c), cl2 = C(0xfff1d8), dk = C(0x8a5f3a); for (const s of [-1, 1]) { b.add(new THREE.CylinderGeometry(.032, .032, 1.92, 12), M4(s * .46, .34, 0, Math.PI / 2, 0, 0), wd); for (const z of [-.72, 0, .72]) { b.add(new THREE.CylinderGeometry(.024, .024, .46, 8), M4(s * .32, .17, z, 0, 0, s * .82), dk); } }
  b.add(surf(20, 30, (u, v) => { const a = u * 2 - 1; return [a * .455, .355 - (1 - a * a) * .045, lerp(-.92, .92, v)]; }), M4(), C(0xf3e4c4)); b.add(surf(24, 22, (u, v) => { const a = u * 2 - 1, q = Math.abs(a), z = lerp(-.22, .90, v); return [a * .50, .43 - Math.pow(q, 5) * .16 + Math.sin(v * 9 + a * 2) * .008, z]; }), M4(), v => v.z < -.06 ? cl2 : Math.floor((v.z + .06) / .16) % 2 ? cl : mix(cl, cl2, .22)); b.add(surf(24, 2, (u, v) => { const a = u * 2 - 1; return [a * .50, .43 - Math.pow(Math.abs(a), 5) * .16 - v * .09, -.22 - v * .02]; }), M4(), cl2); b.add(surf(24, 2, (u, v) => { const a = u * 2 - 1; return [a * .50, .43 - Math.pow(Math.abs(a), 5) * .16 - v * .14, .90 + v * .02]; }), M4(), cl);
  b.add(new THREE.SphereGeometry(1, 26, 18), M4(0, .42, -.68, 0, 0, 0, .36, .085, .19), C(0xffffff)); return b.geo(); }
const innerSun = (s, x, si, hi) => { const l = new THREE.DirectionalLight(x, si), h = new THREE.HemisphereLight(0xfff6ea, 0xb98f64, hi); l.castShadow = true; l.shadow.mapSize.set(1536, 1536); Object.assign(l.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20 }); l.shadow.bias = -.0006; l.shadow.normalBias = .025; l.shadow.radius = 3.2; s.add(l, l.target, h); return [l, h]; };
function buildRoom() {
  if (roomS) return; roomS = new THREE.Scene(); roomS.background = C(0x3a2a22);[roomSun, roomHemi] = innerSun(roomS, 0xfff0d2, 1.9, 1.5); roomSun.position.set(-2.4, 6.5, 5.0); const X = 2.35, Z = 2.0, HH = 3.15, b = new Build(), c1 = C(TENTC.me[0]), c2 = C(TENTC.me[1]), wd = C(0xa87748), dk = C(0x8a5a38), add = (geo, mat, c = true, r = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = c; m.receiveShadow = r; m.frustumCulled = false; roomS.add(m); return m; };
  const flT = signTex(512, 512, (g, w) => { g.fillStyle = '#d8b98a'; g.fillRect(0, 0, w, w); for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? 'rgba(255,240,205,.30)' : 'rgba(150,110,66,.13)'; g.fillRect(0, i * w / 16, w, w / 16); g.fillStyle = 'rgba(120,84,50,.20)'; g.fillRect(0, i * w / 16, w, 3); } for (let i = 0; i < 500; i++) { g.fillStyle = i % 2 ? 'rgba(255,248,225,.16)' : 'rgba(110,76,44,.10)'; g.fillRect((i * 97) % w, (i * 53) % w, 26, 2); } });
  { const g = new THREE.PlaneGeometry(X * 2 + .1, Z * 2 + 1.0, 8, 8); g.rotateX(-Math.PI / 2); g.translate(0, 0, .4); add(g, lam({ map: flT }, {}), false, true); }
  // 布の壁：外と同じしま模様を、内側から見たやわらかい色で
  const inC = mix(c1, C(0xfff0d0), .52), inD = mix(c2, C(0xf6dfb4), .35), pr = a => HH * (1 - Math.abs(a)) * (1 - .10 * Math.sin(Math.abs(a) * Math.PI)); { const w = new Build(); const cut = z => .86 * sstep(-1.55, 1.1, z); for (const s of [-1, 1]) { w.add(surf(60, 60, (u, v) => { const z = lerp(Z, -Z, v), a = lerp(cut(z), 1, s > 0 ? u : 1 - u); return [s * a * X, pr(a), z]; }), M4(), v => Math.floor(Math.abs(v.x) / X * 6 + .5) % 2 ? inD : inC); w.add(surf(8, 60, (u, v) => { const z = lerp(Z, -Z, v), a = cut(z), q = u * 6.283; return [s * a * X + Math.cos(q) * .028, pr(a) + Math.sin(q) * .028, z]; }), M4(), c1); } w.add(surf(112, 18, (u, v) => { const a = 1 - u * 2; return [a * X, pr(a) * v, -Z + .01]; }), M4(), v => Math.floor((v.x + 9) / .42) % 2 ? inC : inD); add(w.geo(), matProp2, false, true); }
  cyl(b, 0, 1.56, -Z + .10, .045, .05, 3.12, wd, 0, 0, 14);
  // 窓、箱、ラジオ、かばん、敷物
  b.add(new THREE.CylinderGeometry(.34, .34, .03, 40), M4(.82, 1.15, -Z + .045, Math.PI / 2, 0, 0), wd); box(b, -1.38, .26, -1.32, .74, .52, .58, C(0xcf9a62), .08); for (const y of [.12, .40]) box(b, -1.38, y, -1.025, .70, .06, .035, dk, .08, .012); cyl(b, -1.30, .54, -1.30, .10, .11, .04, dk, 0, 0, 18); cyl(b, -1.30, .85, -1.30, .10, .10, .035, dk, 0, 0, 18); for (let i = 0; i < 4; i++) cyl(b, -1.30 + Math.cos(i * 1.571 + .8) * .09, .69, -1.30 + Math.sin(i * 1.571 + .8) * .09, .008, .008, .30, dk, 0, 0, 6); b.add(new THREE.TorusGeometry(.075, .009, 8, 20), M4(-1.30, .92, -1.30), dk);
  box(b, 1.42, .20, -1.42, .58, .40, .36, C(0x7a9a6a), -.2, .09); box(b, 1.40, .36, -1.36, .60, .12, .40, C(0x5f7f52), -.2, .05); box(b, 1.385, .22, -1.215, .22, .18, .05, C(0x8fb07c), -.2, .02); for (const s of [-1, 1]) box(b, 1.39 + s * .17, .30, -1.21 + s * -.035, .045, .20, .03, C(0xd9b06a), -.2, .01);
  cyl(b, 0, .012, .15, 1.18, 1.18, .012, C(0xe58a6a), 0, 0, 56); cyl(b, 0, .017, .15, 1.02, 1.02, .012, C(0xfff1d8), 0, 0, 56); cyl(b, 0, .022, .15, .86, .86, .012, C(0x5fae9f), 0, 0, 56); add(b.geo(), matProp2);
  roomS.userData.win = add(new THREE.CircleGeometry(.29, 40).translate(.82, 1.15, -Z + .068), patch(new THREE.MeshBasicMaterial({ color: 0xbfe6fa }), {}), false, false); { const w = new Build(); box(w, .82, 1.15, -Z + .085, .035, .60, .02, wd, 0, .006); box(w, .82, 1.15, -Z + .085, .60, .035, .02, wd, 0, .006); add(w.geo(), matProp2, false, true); } roomS.userData.lan = add(new THREE.CylinderGeometry(.072, .072, .25, 18).translate(-1.30, .695, -1.30), patch(new THREE.MeshBasicMaterial({ color: 0xffd98a }), {}), false, false);
  bedM = add(bedGeo(), matProp2); bedM.visible = false; bedM.position.y = .026;
}
function roomLight() { const n = TOD.n, w = roomS.userData; roomSun.color.set(0xfff0d2).lerp(C(0xffb877), n * .8); roomSun.intensity = lerp(1.9, .55, n); roomHemi.intensity = lerp(1.5, .62, n); w.win.material.color.copy(WU.uSkyB.value).multiplyScalar(lerp(1.15, .8, n)); w.lan.material.color.set(0xffd98a).multiplyScalar(lerp(.9, 2.6, n)); U.uLn.value = 1; const f = 1 + Math.sin(U.uTime.value * 7) * .02; for (let i = 0; i < 3; i++) { U.uLc.value[i].set(0, 0, 0); U.uLp.value[i].set(0, -99, 0, 1); } U.uLp.value[0].set(-1.30, .95, -1.05, 6.5); U.uLc.value[0].set(1.0, .62, .28).multiplyScalar(lerp(.12, 1, n) * f); }
const bedBox = (x, z) => [x - .56, z - 1.02, x + .56, z + 1.02];
function roomSolid() { ROOM.cols = [[-1.36, -1.30, .46], [1.42, -1.42, .36]]; ROOM.blk = save.bed ? [bedBox(save.bed[0], save.bed[1])] : []; bedM.visible = !!save.bed; if (save.bed) bedM.position.set(save.bed[0], .026, save.bed[1]); }
async function enterTent() {
  uiLock = 1; release(); sfx('zip'); const me = tents.find(t => t.kind === 'me'); save.pos = { x: me.x, z: me.z + 2.2, dir: 0 }; await fade(true); buildRoom(); writeSave(); ROOM = { out: [me.x, me.z + 2.2], cols: [], blk: [], zone: (x, z) => Math.abs(x) < (z > 1.45 ? .70 : RW2) && z > -1.72 && z < 1.95 && !ROOM.blk.some(b => x > b[0] && x < b[2] && z > b[1] && z < b[3]) ? 0 : -1 }; roomSolid();
  roomS.add(player); mode = 'room'; P.x = 0; P.z = 1.36; P.y = 0; P.lv = 0; P.dir = Math.PI; P.vx = P.vz = P.sp = 0; P.snap = true; hop = null; uShade.value = 0; step(.016); draw(); await fade(false); uiLock = 0; hudDirty = true;
}
async function leaveTent() {
  uiLock = 1; release(); placing = null; sfx('zip'); await fade(true); const o = ROOM.out; ROOM = null; world.add(player); mode = 'play'; P.x = o[0]; P.z = o[1]; P.lv = 0; P.dir = 0; P.vx = P.vz = P.sp = 0; P.snap = true; camInit = false; if (save.story >= 5 && !save.flags.morning) placeCast(); step(.016); draw(); await fade(false); uiLock = 0; hudDirty = true; writeSave(); if (save.story >= 5 && !save.flags.morning) await talkScene(morningTalk);
}
function stepRoom(dt) {
  const asp = recCam.aspect, tf = Math.tan(14 * Math.PI / 180), VW = innerWidth, VH = innerHeight, d = Math.max(8.0, 2.75 / (tf * asp)); recCam.position.set(P.x * .06, .95 + d * .46, d * .87); recCam.lookAt(P.x * .06, 1.0, -.1); const tk = $('#talk').classList.contains('on') ? 1 : 0; ROOM.sh = lerp(ROOM.sh || 0, tk, 1 - Math.exp(-dt * 6)); recCam.setViewOffset(VW, VH, 0, VH * .16 * ROOM.sh, VW, VH); recCam.updateMatrixWorld(); focus = d;
  if (P.lie) { idlePose(U.uTime.value, dt); const [x, z] = save.bed; player.position.set(x, .50, z + .44); player.rotation.set(-Math.PI / 2, 0, 0); body.face.material.map = texFace[1]; } else { player.rotation.x = 0; stepPlayer(dt); stepAct(dt); if (!uiLock && P.z > 1.50 && P.vz > .1) leaveTent(); }
}
/* ゆめの中：星空の下で、ポロンが弾き語りをする */
function buildDream() {
  if (dreamS) return; dreamS = new THREE.Scene(); const [l, h] = innerSun(dreamS, 0xffe7bd, 2.3, .95); l.position.set(-1.6, 6.5, 4.6); h.color.set(0x8fa8f0); h.groundColor.set(0x4a4478); const add = (geo, mat, c = true, r = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = c; m.receiveShadow = r; m.frustumCulled = false; dreamS.add(m); return m; };
  const bt = signTex(1024, 1024, (g, w) => { const q = g.createLinearGradient(0, 0, 0, w); q.addColorStop(0, '#141a4a'); q.addColorStop(.55, '#39407f'); q.addColorStop(1, '#8a6aa8'); g.fillStyle = q; g.fillRect(0, 0, w, w); const r = rng(8); for (let i = 0; i < 260; i++) { const x = r() * w, y = r() * w * .8, s = 1 + r() * r() * 4; g.fillStyle = `rgba(255,250,225,${.35 + r() * .6})`; g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); } g.fillStyle = '#fff3c8'; g.beginPath(); g.arc(w * .74, w * .30, 58, 0, 7); g.fill(); g.fillStyle = '#262c66'; g.beginPath(); g.arc(w * .765, w * .285, 50, 0, 7); g.fill(); }); { const g = new THREE.PlaneGeometry(26, 26); g.translate(0, 3.2, -8); add(g, patch(new THREE.MeshBasicMaterial({ map: bt }), {}), false, false); }
  const b = new Build(); cyl(b, 0, -.10, 0, 2.3, 2.5, .2, C(0x5a4f94), 0, 0, 72); cyl(b, 0, .004, 0, 2.12, 2.12, .02, C(0x7468b4), 0, 0, 72); cyl(b, 0, -1.4, 0, 2.5, 1.2, 2.4, C(0x3f3a78), 0, 0, 48); const wd = C(0x8a5f3c), wl = C(0xe6c08c); b.add(new THREE.CylinderGeometry(.30, .34, .34, 26), M4(0, .18, 0), wd); cyl(b, 0, .355, 0, .27, .27, .014, wl, 0, 0, 26); for (const [x, z, s] of [[-1.55, .5, 1], [1.62, .2, .8], [-1.2, -1.2, .7], [1.1, -1.35, .9], [-1.75, -.4, .6]]) { for (let i = 0; i < 5; i++) b.add(new THREE.SphereGeometry(1, 12, 9), M4(x + Math.cos(i * 1.257) * .075 * s, .26 * s, z + Math.sin(i * 1.257) * .075 * s, 0, 0, 0, .062 * s, .03 * s, .062 * s), C([0xffe08a, 0xffb0c8, 0xb8e0ff][i % 1 + (x > 0 ? 1 : 0)])); b.add(new THREE.SphereGeometry(.04 * s, 12, 9), M4(x, .275 * s, z), C(0xfff6da)); cyl(b, x, .13 * s, z, .012, .014, .26 * s, C(0x6fae8a), 0, 0, 6); } add(b.geo(), matProp2);
  const st = new Build(); const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283 + Math.PI / 2, r = i % 2 ? .055 : .125; i ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(Math.cos(a) * r, Math.sin(a) * r); } star.closePath(); const sg = new THREE.ExtrudeGeometry(star, { depth: .03, bevelThickness: .02, bevelSize: .02, bevelSegments: 2 }); const hang = [[-1.7, 2.35, -1.3], [-.95, 2.8, -1.8], [1.05, 2.7, -1.7], [1.8, 2.2, -1.2], [2.2, 3.0, -2.2], [-2.3, 3.0, -2.2]]; hang.forEach(([x, y, z], i) => { st.add(sg, M4(x, y, z, 0, 0, i * .4, 1.1 + (i % 2) * .4), C(0xffdf8a)); cyl(st, x, y + 2.6, z, .005, .005, 5, C(0x9a92d8), 0, 0, 5); }); dreamParts = add(st.geo(), lam({ vertexColors: true, side: THREE.DoubleSide }, { out: 'outgoingLight+=diffuseColor.rgb*.75;' }), false, false);
  { const sp = new THREE.SpotLight(0xffe6b8, 0, 0, .27, .55, 0); sp.position.set(0, 8, 2.2); sp.target.position.set(0, .3, .1); dreamS.add(sp, sp.target); dreamS.userData = { l, h, sp, bg: dreamS.children.find(m => m.isMesh), k: 0, on: 1 }; const cg = new THREE.CylinderGeometry(.10, 1.75, 7.6, 48, 1, true); cg.translate(0, 3.9, 0); const cn = add(cg, new THREE.ShaderMaterial({ uniforms: { k: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: 'varying vec3 n,v;varying float y;void main(){y=uv.y;n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.0);v=normalize(-q.xyz);gl_Position=projectionMatrix*q;}', fragmentShader: 'varying vec3 n,v;varying float y;uniform float k;void main(){float f=pow(abs(dot(normalize(n),normalize(v))),2.2);gl_FragColor=vec4(vec3(1.0,.86,.62)*f*(.05+.10*y)*k,1.0);}' }), false, false); cn.renderOrder = 9; dreamS.userData.cn = cn; }
  poron = makePet(PORON); poron.scale.setScalar(1.12); poron.position.set(0, .22, .06); poron.userData.B.lL.rotation.x = poron.userData.B.lR.rotation.x = -1.35; dreamS.add(poron);
  // ギター
  const g = new Build(), gb = C(0xd98c42), gd = C(0x7a4526), ne = C(0x5a3826); const body2 = new THREE.Shape(); for (let i = 0; i <= 40; i++) { const a = i / 40 * 6.283, r = .150 + .030 * Math.cos(a * 2) + .022 * Math.cos(a); const x = Math.cos(a) * r * 1.12, y = Math.sin(a) * r; i ? body2.lineTo(x, y) : body2.moveTo(x, y); } g.add(new THREE.ExtrudeGeometry(body2, { depth: .055, bevelThickness: .012, bevelSize: .012, bevelSegments: 2 }), M4(0, 0, 0), (v, n) => n.z > .7 ? gb : gd); cyl(g, -.03, 0, .069, .045, .045, .006, C(0x2e1c16), Math.PI / 2, 0, 22); box(g, .115, 0, .072, .026, .095, .014, ne, 0, .004); box(g, -.30, 0, .062, .34, .040, .024, ne, 0, .006); box(g, -.50, 0, .056, .10, .058, .022, gd, 0, .006); for (let i = 0; i < 4; i++) box(g, -.19, -.014 + i * .0093, .078, .60, .0022, .0022, C(0xfff4dc), 0, .0005); const gm = new THREE.Mesh(g.geo(), matProp2); gm.castShadow = gm.receiveShadow = true; gm.frustumCulled = false; gm.position.set(.045, .115, .215); gm.rotation.set(-.12, 0, -.26); poron.userData.B.head.parent.add(gm);
}
/* はじめは、まっ暗な中にスポットライトだけ。歌が始まると、星空がゆっくりうかびあがる */
function dreamLight() { U.uLn.value = 0; const u = dreamS.userData, k = sstep(0, 1, u.k), o = u.on; u.l.intensity = lerp(.10, 2.1, k) * lerp(.2, 1, o); u.h.intensity = lerp(.10, .95, k) * lerp(.3, 1, o); u.sp.intensity = lerp(3.4, .9, k) * o; u.bg.material.color.setScalar(k * .98 * o + .012); dreamParts.material.color.setScalar(k * o); u.cn.material.uniforms.k.value = lerp(1, .35, k) * o; }
function stepDream(dt) {
  const t = U.uTime.value, asp = recCam.aspect, tf = Math.tan(14 * Math.PI / 180), VW = innerWidth, VH = innerHeight, d = Math.max(6.2, 1.35 / (tf * asp)); recCam.position.set(Math.sin(t * .15) * .35, 1.35 + d * .10, d); recCam.lookAt(0, .95, 0); recCam.setViewOffset(VW, VH, 0, VH * ($('#talk').classList.contains('on') ? .13 : .02), VW, VH); recCam.updateMatrixWorld(); focus = d; dreamParts.position.y = Math.sin(t * .8) * .05;
  { const u = dreamS.userData; if (poron.userData.play) u.k = Math.min(1, u.k + dt / 9); u.on = lerp(u.on, u.off ? 0 : 1, 1 - Math.exp(-dt * 2.4)); poron.visible = u.on > .03; }
  stepFox(poron, dt, t); const B = poron.userData.B, q = poron.userData.play ? 1 : 0, bt = t * 76 / 60 * Math.PI; B.head.rotation.z += Math.sin(bt * .5) * .07 * q; B.aL.rotation.set(-1.15, 0, .30 + Math.sin(t * 1.4) * .06 * q); B.aR.rotation.set(-1.02 + Math.sin(bt * 2) * .16 * q, 0, -.42); B.lL.rotation.x = -1.35; B.lR.rotation.x = -1.35 + Math.max(0, Math.sin(bt)) * .14 * q;
}

/* ============================================================
   30. 島の人たち（立つ・歩く・ふりむく・よろこぶ）
   ============================================================ */
const npcs = [], CAST = {}; let castFor = '';
function resSpec(i) { return PALS[i ? 'a' : 'h'][save.res[i].id]; }
function addNPC(id, g) { g.traverse(m => { m.layers.set(LOCAL); }); world.add(g); const n = { id, g, x: 0, z: 0, y: 0, dir: 0, to: 0, on: false, w: 0, ph: 0, tm: 2 + Math.random() * 3, joy: 0, roam: null }; npcs.push(n); CAST[id] = n; return n; }
/* 登場人物を用意する（セーブデータの住人にあわせる） */
function makeCast() {
  const key = save.res.map(r => r.id).join(); if (castFor === key) { npcs.forEach(n => { if (n.g.parent !== world) world.add(n.g); }); return; } castFor = key; npcs.forEach(n => world.remove(n.g)); npcs.length = 0; const tw = makeTwins(); tw.forEach(f => { f.scale.setScalar(1.0); f.rotation.set(0, 0, 0); }); addNPC('a', tw[0]); addNPC('b', tw[1]); addNPC('c', makePet(BOSS)); addNPC('h', makePet(resSpec(0).k)); addNPC('s', makePet(resSpec(1).k));
  WHO.h.n = resSpec(0).n; WHO.h.c = resSpec(0).c; WHO.h.f = resSpec(0).f; WHO.s.n = resSpec(1).n; WHO.s.c = resSpec(1).c; WHO.s.f = resSpec(1).f;
}
function setNPC(id, x, z, tx, tz, roam) { const n = CAST[id]; if (n.walk) { const w = n.walk; n.walk = null; w.done(); } n.on = true; n.x = x; n.z = z; n.y = groundY(x, z); n.go = null; n.w = 0; n.joy = 0; n.dir = n.to = tx === undefined ? 0 : Math.atan2(tx - x, tz - z); n.home = [x, z]; n.base = n.dir; n.roam = roam || null; return n; }
/* 決まった所まで歩いてもらう。pts＝通る点のならび */
function walkNPC(id, pts, v = 1.9) { const n = CAST[id]; return new Promise(r => { if (n.walk) n.walk.done(); n.go = null; n.walk = { pts: pts.map(q => [...q]), v, done: r }; }); }
const turnTo = (n, x, z) => { n.to = Math.atan2(x - n.x, z - n.z); };
function stepNPC(dt) {
  const t = U.uTime.value, talking = $('#talk').classList.contains('on');
  for (const n of npcs) {
    const near = n.on && (wide || (Math.abs(n.x - camT.x) < 22 && n.z > camT.z - 30 && n.z < camT.z + 10)); n.g.visible = !!near; if (!n.on) continue; const u = n.g.userData, dp = Math.hypot(P.x - n.x, P.z - n.z); let mv = 0, sp = .95;
    if (n.walk) { const w = n.walk, q = w.pts[0], dx = q[0] - n.x, dz = q[1] - n.z, l = Math.hypot(dx, dz), s = w.v * dt; mv = 1; sp = w.v; if (l > .05) n.to = Math.atan2(dx, dz); if (l <= s + .01) { n.x = q[0]; n.z = q[1]; w.pts.shift(); if (!w.pts.length) { n.walk = null; if (n.base !== undefined && !uiLock) n.to = n.base; w.done(); } } else { n.x += dx / l * s; n.z += dz / l * s; } }
    else if (march && n.lead) { if (!uiLock && mode === 'play') { sp = marchNPC(n, dt); mv = sp > .15 ? 1 : 0; } }
    else if (n.roam && !uiLock && mode === 'play') { // 自分のテントのまわりを、のんびり歩く
      if (n.go) { const dx = n.go[0] - n.x, dz = n.go[1] - n.z, l = Math.hypot(dx, dz); n.tm -= dt; if (l < .12 || n.tm < -6) { n.go = null; n.tm = 1.5 + Math.random() * 4; } else { const s = Math.min(l, .95 * dt), nx = n.x + dx / l * s, nz = n.z + dz / l * s, ax = n.x + dx / l * .3, az = n.z + dz / l * .3; if (freeAt(ax, az) !== 0 || Math.hypot(P.x - ax, P.z - az) < .62 || npcs.some(o => o !== n && o.on && Math.hypot(o.x - ax, o.z - az) < .62)) { n.go = null; n.tm = 1 + Math.random() * 2; } else { n.x = nx; n.z = nz; n.to = Math.atan2(dx, dz); mv = 1; } } }
      else { n.tm -= dt; if (dp < 2.2) turnTo(n, P.x, P.z); else if (n.tm < 0) { const a = Math.random() * 6.283, r = 1 + Math.random() * 3, x = n.roam[0] + Math.cos(a) * r, z = n.roam[1] + Math.sin(a) * r * .8; n.tm = 1; if (freeAt(x, z) === 0) { n.go = [x, z]; n.tm = 0; } } }
    } else if (!uiLock && mode === 'play' && n.on) { if (dp < 2.4) turnTo(n, P.x, P.z); else n.to = n.base; }
    n.w = lerp(n.w, mv, 1 - Math.exp(-dt * 9)); n.ph += dt * (6.2 + sp * 2.1) * mv; let d = (n.to - n.dir) % 6.2832; if (d > Math.PI) d -= 6.2832; if (d < -Math.PI) d += 6.2832; n.dir += d * (1 - Math.exp(-dt * 7)); if (!near) continue;
    const gy = groundY(n.x, n.z); n.y = lerp(n.y, gy, 1 - Math.exp(-dt * 14)); let jy = 0; const lk = clamp(((Math.atan2(P.x - n.x, P.z - n.z) - n.dir + 9.4248) % 6.2832) - Math.PI, -.6, .6); u.turn = lerp(u.turn || 0, dp < 3.4 && !talking ? lk : 0, 1 - Math.exp(-dt * 4)); stepFox(n.g, dt, t); const B = u.B, s = Math.sin(n.ph) * n.w;
    B.lL.rotation.x = -s * .7; B.lR.rotation.x = s * .7; if (n.w > .05) { B.aL.rotation.x = lerp(B.aL.rotation.x, s * .8, n.w); B.aR.rotation.x = lerp(B.aR.rotation.x, -s * .8, n.w); jy = Math.abs(Math.cos(n.ph)) * .025 * n.w; }
    if (n.joy > 0) { n.joy -= dt; const q = Math.min(1, n.joy * 3); jy += Math.abs(Math.sin(t * 7.2 + u.ph)) * .20 * q; B.aL.rotation.z = -.30 - 2.0 * q; B.aR.rotation.z = .30 + 2.0 * q; if (u.smile === undefined || u.smile <= 0) u.smile = .1; }
    n.g.position.set(n.x, n.y + jy, n.z); n.g.rotation.y = n.dir;
  }
}
const cheer = (T = 2.2) => { npcs.forEach(n => { if (n.on) n.joy = T; }); act('joy', T); sfx('cheer'); };

/* 広場の近くの、あいている所 */
function spotNear(x, z) { for (let r = 0; r < 5; r += .5) for (let a = 0; a < 8; a++) { const u = x + Math.cos(a * .785) * r, v = z + Math.sin(a * .785) * r; if (freeAt(u, v) === 0) return [u, v]; } return [x, z]; }
/* 今の段階で、だれがどこに立つか：[id, x, z, 向く先x, 向く先z, 歩きまわる中心] */
function castSpots() {
  const P0 = ISLE.plaza, st = save.story, fz = P0.z + 2.9, L = [], mt = tents.find(t => t.kind === 'me'); if (st >= 5 && !save.flags.morning && mt) { let q = [mt.x + 1.5, mt.z + 2.25]; if (freeAt(...q) !== 0) q = [mt.x - 1.5, mt.z + 2.3]; if (freeAt(...q) !== 0) q = [mt.x, mt.z + 3.7]; L.push(['c', q[0], q[1], mt.x, mt.z + 2.2]); } else L.push(['c', P0.x, P0.z + 1.15, P0.x, fz + 3]);
  L.push(['a', P0.x - 1.32, P0.z + .55, P0.x - 1.32, fz + 4], ['b', P0.x + 1.32, P0.z + .55, P0.x + 1.32, fz + 4]);
  ['h', 's'].forEach((id, i) => { const q = save.res[i]; if (q.placed && q.pos) { const [x, z] = q.pos; L.push([id, x + (i ? -.2 : .3), z + 2.6, x, z + 6, [x, z + 3.0]]); } else { const o = spotNear(P0.x + (i ? 3.1 : -3.1), P0.z + 3.2); L.push([id, o[0], o[1], o[0], o[1] + 4, o]); } }); return L;   // テントがまだの間は、広場の近くを歩いている
}
/* 今の段階にあわせて、みんなの立つ場所を決める */
function placeCast() {
  makeCast(); npcs.forEach(n => { n.on = false; }); const st = save.story;
  if (st === 3 || st === 4) { ring(); if (st === 4) npcs.forEach(n => { n.base = n.dir; }); return; }
  castSpots().forEach(q => setNPC(...q));
}
function ring() { const P0 = ISLE.plaza, x = P0.x, z = P0.z + 2.9; setNPC('c', x, z - 1.75, x, z); setNPC('a', x - 1.12, z - 1.42, x, z); setNPC('b', x + 1.12, z - 1.42, x, z); setNPC('h', x - 1.82, z + .35, x, z); setNPC('s', x + 1.82, z + .35, x, z); }
/* かんぱい用のコップ。うでの向きが変わっても、コップはまっすぐ */
let cups = null, cupK = 0, cupUp = 0; const cupQ = new THREE.Quaternion();
function setCups(on) {
  if (cups) { cups.forEach(q => q.g.parent.remove(q.g)); cups[0].m.geometry.dispose(); cups = null; } if (!on) return; cupK = cupUp = 0; const b = new Build(), w = C(0xfffaf0), o = C(0xee8250), j = C(FRUITS[save.fruit].c1); b.add(new THREE.CylinderGeometry(.062, .048, .13, 26, 6, true), M4(0, .045, 0), v => v.y > .062 ? w : v.y > .02 ? o : w); b.add(new THREE.CylinderGeometry(.048, .048, .006, 24), M4(0, -.019, 0), w); b.add(new THREE.TorusGeometry(.061, .007, 8, 28), M4(0, .110, 0, Math.PI / 2, 0, 0), w); b.add(new THREE.CylinderGeometry(.056, .056, .004, 24), M4(0, .088, 0), j); const geo = b.geo();
  const mk = (par, y, z) => { const g = new THREE.Group(); g.position.set(0, y, z); par.add(g); const m = put(g, geo, matProp2, true, false, LOCAL); m.position.z = .045; m.scale.setScalar(1.25); return { g, m }; }; cups = npcs.filter(n => n.on).map(n => Object.assign(mk(n.g.userData.B.aR, -.160, .008), { a: n.g.userData.B.aR })); cups.push(Object.assign(mk(body.armR[1], -.115, .004), { me: 1 }));
}
function stepCups(dt) { if (!cups) return; cupK = lerp(cupK, cupUp, 1 - Math.exp(-dt * 7)); for (const q of cups) { if (q.me) { body.armR[0].rotation.set(lerp(-.62, -2.05, cupK), 0, lerp(.16, .85, cupK)); body.armR[1].rotation.x = lerp(-.95, -.10, cupK); cupQ.copy(body.armR[0].quaternion).multiply(body.armR[1].quaternion); } else { q.a.rotation.set(lerp(-1.15, -1.95, cupK), 0, lerp(.26, .85, cupK)); cupQ.copy(q.a.quaternion); } q.g.quaternion.copy(cupQ.invert()); } }

/* ============================================================
   31. 画面の部品：やること・行動ボタン・持ち物・地図・時計
   ============================================================ */
let hudDirty = true, actNow = null, acts = { main: null, pick: null }, actKey = '', placing = null, ghost = null, ghostBad = '', hudT = 0;
const roaming = () => mode === 'play' || mode === 'room', hasPhone = () => !!(save && save.flags.phone);
function hud() {
  const on = roaming() && !uiLock; $('#hud').classList.toggle('on', on); if (!on) help.classList.add('off'); $('#menuBtn').classList.toggle('on', roaming()); if (!hudDirty) return; hudDirty = false; const s = save.story, L = []; let t = ''; $('#mapBtn').hidden = !save.flags.got; $('#phoneBtn').hidden = !hasPhone();
  if (s === 0 && march) t = 'みんなと 広場へ 行こう';
  if (s === 1 && !save.flags.got) t = 'コムギに 話しかけよう'; else if (s === 1) { t = save.flags.tent_placed ? 'なかまの テントも きめよう' : '自分のテントを 張ろう'; const r = save.res, me = save.flags.tent_placed; L.push(['自分のテント', me], [resSpec(0).n + 'のテント', r[0].placed], [resSpec(1).n + 'のテント', r[1].placed]); if (me && r[0].placed && r[1].placed) { t = 'ユズルに 話しかけよう'; L.length = 0; } }
  else if (s === 2) { const f = 'f' + save.fruit, a = have('twig'), b = have(f); t = 'たき火の じゅんび'; L.push([`木の枝　${Math.min(a, NEED.twig)}/${NEED.twig}`, a >= NEED.twig], [`${ITEM[f].n}　${Math.min(b, NEED.fruit)}/${NEED.fruit}`, b >= NEED.fruit]); if (a >= NEED.twig && b >= NEED.fruit) { t = 'ユズルに とどけよう'; L.length = 0; } }
  else if (s === 4) { t = '自分のテントで 休もう'; if (save.bed) t = 'ベッドで ねよう'; else if (mode === 'room') t = 'もちものから ベッドを 置こう'; }
  else if (s >= 5 && save.flags.morning) { if (!save.diy) t = '広場のユズルに DIYを ならおう'; else if (save.diy === 1) { if (save.st.craft) t = 'ユズルに 見せにいこう'; else { const a = have('twig'); t = 'ショボいつりざおを つくろう'; L.push([`木の枝　${Math.min(a, 5)}/5`, a >= 5], ['広場の 作業台で つくる', false]); } } else if (!save.flags.paid) { if (save.miles >= DEBT) t = 'ユズルに マイルを 返そう'; else { t = '移住費用を ためよう'; L.push([`${save.miles.toLocaleString()} / ${DEBT.toLocaleString()} マイル`, false]); } } }
  const tb = $('#toolBtn'), hd = held(); tb.hidden = !axes().length || mode !== 'play'; tb.classList.toggle('on', !!hd); tb.firstChild.innerHTML = icon(hd ? hd.k : 'hand'); tb.setAttribute('aria-label', hd ? TOOL[hd.k].n + 'を持っている' : '道具を持つ'); $('#phoneBtn').classList.toggle('new', claims() > 0);
  const q = $('#todo'); q.innerHTML = ''; q.classList.toggle('on', !!t); if (t) { q.append(el('b', '', t)); L.forEach(([a, ok]) => q.append(el('span', ok ? 'ok' : '', a))); }
}
function stepHud(dt) {
  hud(); const on = roaming() && !uiLock; acts = on && !hop ? placing ? { main: { k: 'put', label: placing.label, bad: !!ghostBad, fn: confirmPlace }, pick: null } : findActs() : { main: null, pick: null };
  const a = actOne(acts); actNow = a; const key = a ? a.label + (a.bad ? '!' : '') : ''; if (key !== actKey) { actKey = key; const b = $('#act'); b.classList.toggle('on', !!a); b.classList.toggle('bad', !!(a && a.bad)); if (a) b.firstChild.textContent = a.label; } $('#act2').classList.toggle('on', on && !!placing);
  hudT -= dt; if (hudT < 0) { hudT = 1; const c = $('#clock'), rt = save && save.flags.real_time_unlocked && roaming(); c.classList.toggle('on', !!rt); if (rt) { const d = nowDate(); c.innerHTML = `<b>${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}</b><span>${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）</span>`; } }
}
/* 目の前にあるものから、今できることを選ぶ：main＝話す・はいる・ゆらす、pick＝ひろう */
function findActs() {
  const fx = P.x + Math.sin(P.dir) * .55, fz = P.z + Math.cos(P.dir) * .55, R = { main: null, pick: null };
  if (mode === 'room') { if (save.bed) { const b = bedBox(...save.bed), d = Math.hypot(Math.max(b[0] - P.x, P.x - b[2], 0), Math.max(b[1] - P.z, P.z - b[3], 0)); if (d < .62) R.main = { label: 'ねる', fn: () => talkScene(goSleep) }; } return R; }
  let best = null, bd = 1.12; for (const n of npcs) { if (!n.on) continue; const d = Math.hypot(n.x - fx, n.z - fz); if (d < bd && Math.abs(n.y - P.y) < .8) { bd = d; best = n; } } if (best) R.main = { k: 'talk', label: 'はなす', fn: () => talkScene(() => talkTo(best)) }; if (march) return R;   // みんなで歩いている間は、話すだけ
  if (!R.main && P.lv === 0) for (const t of tents) if (Math.abs(P.x - t.x) < .85 && P.z - t.z > 1.2 && P.z - t.z < 2.5 && Math.cos(P.dir) < .2) { if (t.kind === 'me') R.main = { label: 'はいる', fn: enterTent }; else R.main = { label: 'のぞく', fn: () => talkScene(async () => { const i = t.kind === 'h' ? 0 : 1; await say('', `${resSpec(i).n}のテントだ。\nかってに入るのは、やめておこう。`); }) }; }
  let dd = null; bd = .95; for (const d of drops) { if (d.t !== undefined) continue; const q = Math.hypot(d.x - fx, d.z - fz); if (q < bd && Math.abs(d.y - P.y) < .8) { bd = q; dd = d; } } if (dd) R.pick = { label: 'ひろう', fn: () => pickDrop(dd) }; if (P.lv === 0 && save.weeds) { let w = -1; save.weeds.forEach((q, i) => { const e = Math.hypot(q[0] - fx, q[1] - fz); if (e < bd) { bd = e; w = i; } }); if (w >= 0) R.pick = { label: 'ぬく', fn: () => pullWeed(w) }; } if (acting) R.pick = null;
  if (!R.main && bench && save.flags.morning && P.lv === 0 && Math.abs(P.x - bench.x) < .95 && P.z - bench.z > .3 && P.z - bench.z < 1.5 && Math.cos(P.dir) < .2) R.main = { label: 'DIY', fn: useBench };
  if (!R.main && held()) { if (acting) return R; let k = -1; ROCKS.forEach((t, i) => { if (Math.hypot(t[0] - fx, t[1] - fz) < t[2] + .42 && Math.abs(t[5] - P.y) < .8) k = i; }); if (k >= 0) { R.main = { k: 'tool', label: 'たたく', fn: () => hitRock(k) }; return R; } }
  if (!R.main) { let ti = -1; bd = 1.02; TREES.forEach((t, i) => { const q = Math.hypot(t[0] - fx, t[1] - fz); if (q < bd && Math.abs(t[5] - P.y) < .8) { bd = q; ti = i; } }); if (ti >= 0 && !acting && !shakes.some(s => s.T === allTrees[ti])) R.main = held() ? { k: 'tool', label: 'たたく', fn: () => chopTree(ti) } : { k: 'shake', label: 'ゆらす', fn: () => shakeTree(ti) }; } return R;
}
/* ボタンが1つの時（タッチ・Eキー）は、ひろう方を先に */
const actOne = a => a.main && (!(a.main.k === 'shake' || a.main.k === 'tool') || !a.pick) ? a.main : a.pick, findAct = () => actOne(findActs());
function runAct(a) { if (!roaming() || uiLock || !a) return; if (a.k !== 'put' && a.k !== 'tool') sfx('ok'); a.fn(); }
function doAct() { runAct(actNow); }
/* 置く場所を選ぶ：目の前に、すけた形を出す */
// 透けた木（先に奥行きだけ描く）より前に描いて、木の向こうでも見えるようにする
const ghostM = patch(new THREE.MeshBasicMaterial({ color: 0x6fdc8c, blending: THREE.CustomBlending, opacity: .38, depthWrite: false, side: THREE.DoubleSide }), {}), ghostP = patch(new THREE.MeshBasicMaterial({ color: 0x6fdc8c, blending: THREE.CustomBlending, opacity: .5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), {});
function setGhost(kind) { if (ghost && ghost.parent) ghost.parent.remove(ghost); ghost = new THREE.Group(); const bed = kind === 'bed', w = bed ? 1.12 : 4.0, d = bed ? 2.04 : 4.0, m = put(ghost, bed ? bedGeo() : tentShape(kind), ghostM, false, false, LOCAL), pl = put(ghost, new THREE.PlaneGeometry(w, d, 6, 6).rotateX(-Math.PI / 2).translate(0, bed ? .04 : .035, 0), ghostP, false, false, LOCAL); m.renderOrder = 4; pl.renderOrder = 3; if (!bed) { const e = put(ghost, new THREE.PlaneGeometry(1.5, .9).rotateX(-Math.PI / 2).translate(0, .035, 2.46), ghostP, false, false, LOCAL); e.renderOrder = 3; } (bed ? roomS : world).add(ghost); }
const ghostC = bad => { const c = bad ? 0xf0705c : 0x6fdc8c; ghostM.color.set(c); ghostP.color.set(c); };
function startPlace(kind) { placing = { kind, label: 'ここに置く' }; setGhost(kind); sfx('paper'); toast('歩いて場所を決めたら「ここに置く」', 2600); stepPlace(); }
function endPlace() { placing = null; if (ghost && ghost.parent) ghost.parent.remove(ghost); ghost = null; }
function cancelPlace() { if (!placing) return; endPlace(); sfx('back'); }
function stepPlace() {
  if (!placing || !ghost) return; const sx = Math.sin(P.dir), sz = Math.cos(P.dir), x = clamp(Math.round((P.x + sx * 1.0) * 4) / 4, -1, 1), z = clamp(Math.round((P.z + sz * 1.45) * 4) / 4, -.5, .5), b = bedBox(x, z), hit = (px, pz, r) => Math.hypot(Math.max(b[0] - px, px - b[2], 0), Math.max(b[1] - pz, pz - b[3], 0)) < r; ghostBad = hit(P.x, P.z, RAD - .02) ? '自分が 立っている所だよ' : hit(0, 1.40, RAD + .02) ? '出入り口は あけておこう' : ROOM.cols.some(c => hit(c[0], c[1], c[2] - .12)) ? '荷物に ぶつかっているよ' : ''; ghost.position.set(x, .03, z);
  placing.x = x; placing.z = z; ghostC(ghostBad);
}
function confirmPlace() {
  const { x, z } = placing; if (ghostBad) { sfx('back'); toast(ghostBad, 1900); return; } save.bed = [x, z]; endPlace(); roomSolid(); sfx('build'); hudDirty = true; toast('ベッドを置いた！ 近くで「ねる」', 2600); delete save.items.bed; writeSave();
}
/* テントを張る：持ち物から選んで、目の前の場所に張る（自分のも、あずかったのも同じ手順） */
const TENTK = { tent: ['me', -1], tentH: ['h', 0], tentA: ['a', 1] };
const tentSpot = () => [Math.round(P.x + Math.sin(P.dir) * 3.1), Math.round(P.z + Math.cos(P.dir) * 3.4)], tentErr = (x, z) => P.lv ? '低い草地に 張ろう' : tentBad(x, z) || (tentBlocks(x, z) ? 'ここに張ると 通れなくなる所があるよ' : '');
let imagin = null; function endImagine() { if (!imagin) return; world.remove(imagin.g); imagin.back(); drops.length = 0; drops.push(...imagin.dr); drawDrops(); imagin.e.remove(); imagin = null; }
/* 「想像してみる」：張った後のようすを、本物の見た目で映す */
function imagine(kind, x, z, name) {
  endPlace(); const g = new THREE.Group(); g.position.set(x, groundY(x, z), z); world.add(g); put(g, tentShape(kind), matProp2, true, true); put(g, new THREE.PlaneGeometry(.50, .20).translate(-.98, .52, 1.552), plateMat(name), false, true, LOCAL); const dr = drops.slice(), keep = drops.filter(d => !(Math.abs(d.x - x) < 1.9 && d.z - z > -1.8 && d.z - z < 2.9)); drops.length = 0; drops.push(...keep); drawDrops(); const e = el('div', '', '<b>想像中…</b>'); e.id = 'imag'; document.body.append(e); imagin = { g, dr, e, back: hidePlants(x - 1.75, z - 1.6, x + 1.75, z + 2.3) }; shotAt(x, z + .6, 1.0, 3.7, 13.0, .42);
}
async function useTent(k) {
  const [kind, i] = TENTK[k], name = i < 0 ? save.player.name : resSpec(i).n, tt = itemN(k); release(); let [x, z] = tentSpot(), er = tentErr(x, z); setGhost(kind); ghost.position.set(x, groundY(x, z), z); ghostC(er); P.face = P.dir; shotAt((P.x * .4 + x * .6), (P.z * .4 + z * .6) + .4, 1.0, 3.4, 13.2, .5);
  try {
    if (er) { sfx('back'); await say('', `ここには 張れない…。\n*${er}*。`); return; }
    const c = await choose(tt, ['ここに張る', '想像してみる', 'やめる']); if (c === 2) return; if (c === 1) { imagine(kind, x, z, name); sfx('paper'); await wait(500); await say('', `*${esc(tt)}* を張ると、こんな感じ。\nここに 決めますか？`, null, true); } else await say('', `ここに *${esc(tt)}* を 張りますか？\n一度張ると、しばらく動かせません。`, null, true);
    if (await ask(['ここに張る！', 'もう少し考える'])) return; hush(); await raiseTent(kind, x, z);
    if (i < 0) { act('joy', 1.4); await wait(900); toast('自分のテントが 完成した！', 2600); await wait(700); } else { const n = CAST[i ? 's' : 'h'], p = resSpec(i); n.joy = 1.6; await say(n.id, i ? `へえ、いい場所じゃない！\n気に入ったよ。ありがとね、${me_()}、${p.cp}。` : `うおお、最高の場所だ！\nありがとな、${me_()}！ ${p.cp}！`); }
    allTents();
  } finally { endPlace(); endImagine(); }
}
/* 暗転して、テントができあがる。auto＝住人が自分で張った時（主人公は動かない） */
async function raiseTent(kind, x, z, auto) {
  const i = kind === 'h' ? 0 : kind === 'a' ? 1 : -1; await fade(true); endPlace(); endImagine(); if (i < 0) { save.tent = [x, z]; save.flags.tent_placed = true; delete save.items.tent; } else { const r = save.res[i]; r.pos = [x, z]; r.placed = true; r.hold = false; delete save.items[i ? 'tentA' : 'tentH']; }
  const t = putTent(kind, x, z, i < 0 ? save.player.name : resSpec(i).n, true); clearTwigs(); t.grow = 0; t.g.scale.setScalar(.01); if (!auto) { for (const [a, b] of [[.85, 3.4], [-.85, 3.4], [0, 3.7], [0, 2.9], [1.4, 3.0], [-1.4, 3.0], [0, 2.2]]) if (freeAt(x + a, z + b) === 0) { P.x = x + a; P.z = z + b; break; } P.lv = 0; P.vx = P.vz = P.sp = 0; P.snap = true; P.face = P.dir = Math.atan2(x - P.x, z + 1.2 - P.z); }
  if (i >= 0) { const sd = auto || P.x <= x ? 1 : -1; let q = [x + sd * .75, z + 2.55]; if (freeAt(...q) !== 0) q = [x, z + 2.4]; setNPC(i ? 's' : 'h', q[0], q[1], auto ? x : P.x, auto ? z + 6 : P.z, [x, z + 3.0]); if (!auto) P.face = P.dir = Math.atan2(q[0] - P.x, q[1] - P.z); }
  hudDirty = true; writeSave(); camInit = false; shotAt(x, z + 1.2, .9, 2.8, 10.8, .42); shot.cut = 1; step(.016); draw(); await fade(false); sfx('build'); await wait(900); sfx('done');
}
const allTents = () => { if (save.story === 1 && save.flags.tent_placed && save.res[0].placed && save.res[1].placed) toast('みんなのテントが そろった！ 広場のユズルに 話しかけよう', 4200); };
$('#act').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); doAct(); }); $('#act2').addEventListener('pointerdown', e => { e.preventDefault(); cancelPlace(); });
addEventListener('keydown', e => { if (e.repeat || !roaming() || uiLock || talkTap || (e.target.matches && e.target.matches('input,select,button'))) return; if (e.code === 'Space' || e.code === 'KeyE' || e.code === 'Enter') { e.preventDefault(); doAct(); } else if (e.code === 'KeyM') openMap(); else if (e.code === 'KeyI') openBag(); else if (e.code === 'KeyP') openPhone(); else if (e.code === 'KeyQ') cancelPlace(); else if (e.code === 'KeyR' && toolFree()) cycleTool(0); });
$('#toolBtn').addEventListener('click', () => { if (toolFree()) cycleTool(0); });
function sheet(cls, title, back) { uiLock = 1; release(); sfx('paper'); const p = panel('menu ' + cls), f = el('div', 'scroll'), out = () => shut(back); f.append(el('h2', '', title)); p.append(f); padH.panel = { B: out }; f.out = btn(back ? 'もどる' : 'とじる', 'main', out); return f; }
const shut = back => { closePanel(); uiLock = 0; sfx('back'); if (back) back(true); };
/* 持ち物。使えるものは、えらぶと使える */
function openBag(back) {
  if (uiLock || !roaming()) return; if (placing) cancelPlace(); const f = sheet('card bag', 'もちもの', back), g = el('div', 'items'), L = Object.keys(save.items).filter(k => ITEM[k] && have(k) > 0).sort((a, b) => ITEM[b].use - ITEM[a].use || (a === 'map') - (b === 'map')); padH.panel.X = () => shut();
  L.forEach(k => { const I = ITEM[k], q = btn(`${icon(k)}<b>${I.use ? esc2(itemN(k)) : I.n}</b><span>${I.u ? have(k) + I.u : I.cat}</span>`, 'it' + (I.use ? ' use' : ''), () => { closePanel(); uiLock = 0; useItem(k); }); q.disabled = !I.use; g.append(q); }); save.tools.forEach((t, i) => { const h = save.hold === i; g.append(btn(`${icon(t.k)}<b>${TOOL[t.k].n}</b><span>${h ? 'つかい中' : '道具'}</span>`, 'it use' + (h ? ' hd' : ''), () => { closePanel(); uiLock = 0; if (!TOOL[t.k].axe) { sfx('back'); toast('つりと 虫とりは、もう少し先の バージョンで！', 2600); return; } if (mode !== 'play') { sfx('back'); toast('道具は 外で 使おう'); return; } setHold(h ? -1 : i); })); });
  f.append(L.length || save.tools.length ? g : el('p', 'me', 'まだ なにも持っていません')); if (save.tools.length || L.some(k => ITEM[k].use)) f.append(el('p', 'tip', '光っているものは、えらぶと使えます')); f.append(f.out);
}
function useItem(k) {
  if (k === 'map') { openMap(); return; } if (k === 'bed') { if (mode !== 'room') { sfx('back'); toast('自分のテントの中で 使おう'); return; } startPlace('bed'); return; }
  if (mode !== 'play') { sfx('back'); toast('テントは 外で 使おう'); return; } if (hop) return; talkScene(() => useTent(k));
}
/* スマホ：マイル・DIYレシピ・地図・持ち物 */
function openPhone(back) {
  if (uiLock || !roaming() || !hasPhone()) return; if (placing) cancelPlace(); uiLock = 1; release(); sfx(back === true ? 'back' : 'phone'); if (!save.st.phone) count('phone'); const p = panel('menu phone'), f = el('div', 'ph0'), d = nowDate(), again = () => openPhone(true), go = fn => { closePanel(); uiLock = 0; fn(again); }; const g = el('div', 'apps'); g.append(btn(`<i class="ap mi${claims() ? ' new' : ''}"><i class="coin">M</i></i><span>マイル</span>`, 'app', () => go(openMiles)), btn(`<i class="ap di">${icon('hammer')}</i><span>DIYレシピ</span>`, 'app', () => go(b => openDiy(b))), btn('<i class="ap m"><i class="ic map"></i></i><span>地図</span>', 'app', () => go(openMap)), btn('<i class="ap b"><i class="bagi"></i></i><span>もちもの</span>', 'app', () => go(openBag)));
  f.append(el('p', 'pt', `<b>${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}</b><span>${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）</span>`), g, el('p', 'pn', esc2(save.isleName)), btn('とじる', 'sub', () => shut())); p.append(f); padH.panel = { B: () => shut(), ZL: () => shut() };
}
function openMap(back) {
  if (uiLock || !roaming() || !save.flags.got) return; if (placing) cancelPlace(); const f = sheet('card mapp', esc2(save.isleName || ISLES[save.isle].n), back), c = el('canvas'), px = 6; drawMap(c, save.isle, px); const g = c.getContext('2d'), X = x => (x - OX + 5) * px, Z = z => (z - OZ + 5) * px; const pin = (x, z, col, t) => { g.save(); g.translate(X(x), Z(z)); g.scale(px, px); g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = .6; g.beginPath(); g.moveTo(0, -2.6); g.lineTo(2.7, 2); g.lineTo(-2.7, 2); g.closePath(); g.lineJoin = 'round'; g.stroke(); g.fill(); g.restore(); if (t) { lab(t, x, z, 30); } }, used = [], lab = (t, x, z, dy) => { let ty = Z(z) + dy; g.font = '800 17px ' + FONT; const w = g.measureText(t).width / 2 + 3; for (const q of [dy, -22, dy + 19, -41]) { ty = Z(z) + q; if (!used.some(r => Math.abs(r[0] - X(x)) < r[2] + w && Math.abs(r[1] - ty) < 18)) break; } used.push([X(x), ty, w]); { g.textAlign = 'center'; g.lineWidth = 5; g.strokeStyle = '#fff'; g.strokeText(t, X(x), ty); g.fillStyle = '#5a4a36'; g.fillText(t, X(x), ty); } };
  tents.forEach(t => pin(t.x, t.z, t.kind === 'me' ? '#f0a040' : resSpec(t.kind === 'h' ? 0 : 1).c, t.kind === 'me' ? save.player.name : resSpec(t.kind === 'h' ? 0 : 1).n));
  if (save.story === 2) TREES.forEach((t, i) => { if (t[6] && save.trees[i] === undefined) { g.fillStyle = '#' + C(FRUITS[save.fruit].c1).getHexString(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(X(t[0]), Z(t[1]), 6, 0, 7); g.fill(); g.stroke(); } });
  const me = mode === 'room' ? ROOM.out : [P.x, P.z]; g.save(); g.translate(X(me[0]), Z(me[1])); g.rotate(mode === 'room' ? Math.PI : Math.PI - P.dir); g.fillStyle = '#e8483c'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.stroke(); g.fill(); g.restore(); c.setAttribute('role', 'img'); c.setAttribute('aria-label', '島の地図');
  const lg = [['#e8483c', '今いる所'], ['#e8843c', '案内所'], ['#3f86c4', '空港']]; if (save.story === 2) lg.push(['#' + C(FRUITS[save.fruit].c1).getHexString(), `${FRUITS[save.fruit].n}の木`]); f.append(c, el('div', 'info leg', lg.map(([a, b]) => `<span><i style="background:${a}"></i>${b}</span>`).join('')), f.out);
}
$('#mapBtn').addEventListener('click', () => openMap()); $('#bagBtn').addEventListener('click', () => openBag()); $('#phoneBtn').addEventListener('click', () => openPhone());

/* ============================================================
   31-2. マイルとDIY
   ============================================================ */
const svg = (t, v = '0 0 44 40') => `<svg viewBox="${v}" aria-hidden="true">${t}</svg>`, LOG_ = (a, b, c) => svg(`<path d="M9 9h22a8 11 0 0 1 0 22H9z" fill="${a}"/><path d="M12 14h18M13 25h17" stroke="${b}" stroke-width="2.4" stroke-linecap="round"/><ellipse cx="10" cy="20" rx="7" ry="11" fill="${c}"/><ellipse cx="10" cy="20" rx="3.4" ry="5.6" fill="none" stroke="${b}" stroke-width="2"/>`), AXE_ = (h, a, b) => svg(`<path d="M11 36 28 9" stroke="${h}" stroke-width="5" stroke-linecap="round"/><path d="M20 8c6-6 15-5 20 3-2 6-5 9-9 11-1-6-5-10-11-14z" fill="${a}"/><path d="M40 11c-2 6-5 9-9 11l-1-4c4-2 6-5 7-9z" fill="${b}"/>`), ROD_ = (a, b) => svg(`<path d="M6 36 34 5" stroke="${a}" stroke-width="4" stroke-linecap="round"/><path d="M34 5c5 6 5 14 3 20" stroke="#8b9aa5" stroke-width="1.6" fill="none"/><circle cx="37" cy="28" r="4" fill="${b}"/><path d="M33 28a4 4 0 0 0 8 0z" fill="#fff"/><circle cx="14" cy="29" r="4" fill="${b}"/>`), NET_ = (a, b) => svg(`<path d="M7 36 22 20" stroke="${a}" stroke-width="4.4" stroke-linecap="round"/><path d="M19 13c-1 14 8 20 19 13z" fill="#f4f8f2"/><path d="M22 16l12 11M20 21l9 8M29 14l-3 15M35 19l-6 10" stroke="#b9cdbd" stroke-width="1.3"/><ellipse cx="29" cy="15" rx="12" ry="8" transform="rotate(35 29 15)" fill="none" stroke="${b}" stroke-width="3.4"/>`);
const ICON = { weed: svg('<path d="M22 36C12 32 6 24 6 14c8 3 13 10 16 20-2-12 0-22 3-29 5 8 4 19-1 29 3-9 8-14 15-16 0 9-6 16-17 18z" fill="#7db548"/><path d="M22 34c1-9 1-17 3-25" stroke="#c6e27a" stroke-width="1.8" fill="none"/>'), stone: svg('<path d="M6 27 11 13l12-6 12 7 4 13-7 7H12z" fill="#a5a399"/><path d="M11 13l12-6 12 7-10 5z" fill="#dcd9cb"/><path d="M6 27l5-14 14 6-3 15H12z" fill="#bab8ac"/>'), clay: svg('<path d="M4 29c0-6 5-9 8-9 0-7 6-12 12-10 6 1 8 6 8 10 5 0 9 4 8 9-1 5-8 6-18 6S4 34 4 29z" fill="#c98050"/><path d="M15 18c1-4 5-6 8-5" stroke="#eebc92" stroke-width="3" fill="none" stroke-linecap="round"/>'), iron: svg('<path d="M6 27 11 13l12-6 12 7 4 13-7 7H12z" fill="#737b86"/><path d="M11 13l12-6 12 7-10 5z" fill="#b9c1cb"/><g fill="#eaa94e"><circle cx="16" cy="23" r="3.2"/><circle cx="27" cy="26" r="3.8"/><circle cx="24" cy="13" r="2.4"/><circle cx="33" cy="20" r="2.2"/></g>'), wood: LOG_('#b57d4c', '#8a5a34', '#f0cf9c'), woodS: LOG_('#dcb584', '#b98a58', '#fbe8c4'), woodH: LOG_('#805236', '#59361f', '#d9a873'), axe: AXE_('#a8734a', '#a9a79c', '#e2dfd2'), axe2: AXE_('#8a5a34', '#7f8993', '#dfe6ec'), rod: ROD_('#b98352', '#ee8250'), rod2: ROD_('#4f86c6', '#e8483c'), net: NET_('#b98352', '#cf9a62'), net2: NET_('#4fa39a', '#3f8f86'), hammer: svg('<path d="M12 35 26 16" stroke="#b98352" stroke-width="5" stroke-linecap="round"/><path d="m18 8 6-4 13 9-3 5-3 1-9-6-4 0z" fill="#7f8993"/>'), hand: svg('<path d="M13 21V11a3 3 0 0 1 6 0V8a3 3 0 0 1 6 0v3a3 3 0 0 1 6 0v12c0 8-4 13-11 13-6 0-9-4-13-12-1-3 3-5 6-3z" fill="#f3c9a0" stroke="#c98f62" stroke-width="1.6"/>') };
const icon = k => { if (/^f\d$/.test(k)) { const f = FRUITS[+k[1]]; return `<i class="ic fr" style="background:radial-gradient(circle at 38% 30%,#${C(f.c1).getHexString()},#${C(f.c0).getHexString()})"></i>`; } return `<i class="ic ${ICON[k] ? 'sv' : k}">${ICON[k] || ''}</i>`; };
const DEBT = 5000, STATS = ['phone', 'craft', 'shake', 'pick', 'fruit', 'weed', 'wood', 'rock', 'talk'];
/* たっせい：at＝回数、mi＝もらえるマイル（仮の値。2〜3日で5,000マイルたまるくらい） */
const ACH = [{ id: 'phone', k: 'phone', n: 'はじめての スマホ', t: 'スマホを ひらく', at: [1], mi: [300] }, { id: 'craft', k: 'craft', n: 'はじめての DIY', t: 'DIYで 1つ つくる', at: [1], mi: [200] }, { id: 'shake', k: 'shake', n: '木と あくしゅ', t: '木を ゆらす', at: [10, 50, 120], mi: [100, 200, 300] }, { id: 'pick', k: 'pick', n: '島の ひろいもの', t: '落ちている物を ひろう', at: [20, 100, 250], mi: [100, 200, 300] }, { id: 'weed', k: 'weed', n: '草むしり名人', t: '雑草を ぬく', at: [10, 30, 60], mi: [100, 200, 300] }, { id: 'craft2', k: 'craft', n: '手づくり ぐらし', t: 'DIYで つくる', at: [3, 8, 15], mi: [100, 200, 300] }, { id: 'wood', k: 'wood', n: '木こりの たまご', t: 'オノで 木材を とる', at: [10, 40, 90], mi: [100, 200, 300] }, { id: 'rock', k: 'rock', n: '石と にらめっこ', t: '岩を たたく', at: [5, 20, 50], mi: [100, 200, 300] }];
/* きょうのおだい：毎日3つ */
const TASKS = { shake: { t: '木を 10回 ゆらそう', n: 10, mi: 100 }, pick: { t: '落ちている物を 15こ ひろおう', n: 15, mi: 100 }, weed: { t: '雑草を 5本 ぬこう', n: 5, mi: 100 }, talk: { t: '島の 3人と 話そう', n: 3, mi: 100 }, fruit: { t: '果物を 3こ ひろおう', n: 3, mi: 120 }, craft: { t: 'DIYで 1つ つくろう', n: 1, mi: 120 }, wood: { t: 'オノで 木材を 5こ とろう', n: 5, mi: 150, axe: 1 }, rock: { t: '岩を 8回 たたこう', n: 8, mi: 150, axe: 1 } };
/* こうかん */
const SHOP = [{ id: 'good', ic: 'axe2', n: 'いい道具の レシピ', t: '石のオノなど 3つ', mi: 3000, once: () => save.recipes.includes('axe2'), fn: () => { save.recipes.push('axe2', 'rod2', 'net2'); } }, { id: 'axe', ic: 'axe', n: 'ショボいオノ', t: 'すぐに 使える オノ 1本', mi: 500, fn: () => { save.tools.push({ k: 'axe', u: TOOL.axe.max }); } }];
function newTasks() { save.met = []; const fr = drops.filter(d => d.k[0] === 'f').length >= 3 || TREES.some((t, i) => t[6] && save.trees[i] === undefined), L = Object.keys(TASKS).filter(k => (!TASKS[k].axe || save.diy > 1) && (k !== 'fruit' || fr)), l = []; while (l.length < 3) { const k = L.splice(Math.random() * L.length | 0, 1)[0]; l.push({ k, b: save.st[k], c: false }); } save.today = { d: dayKey(), l }; hudDirty = true; }
const achGo = a => save.ach[a.id] < a.at.length && save.st[a.k] >= a.at[save.ach[a.id]], taskN = q => clamp(save.st[q.k] - q.b, 0, TASKS[q.k].n), taskGo = q => !q.c && taskN(q) >= TASKS[q.k].n;
const claims = () => save && save.flags.phone && save.st ? ACH.filter(achGo).length + (save.today ? save.today.l.filter(taskGo).length : 0) : 0;
let tellT = 0; function count(k, n = 1) { if (!save.flags.phone) return; const a = claims(); save.st[k] += n; hudDirty = true; if (claims() > a) { clearTimeout(tellT); tellT = setTimeout(() => { if (roaming() && !uiLock) { sfx('miles'); toast(`マイルが もらえるよ！ スマホの「マイル」を 見てみよう`, 3200); } }, 1500); } }
const milesT = n => n.toLocaleString();
function openMiles(back, tab = 0) {
  const f = sheet('card miles', 'マイル', back), bal = el('p', 'bal'), tabs = el('div', 'tabs'), box = el('div', 'rows'); f.append(bal, tabs, box, el('p', 'kh', pk('L', '') + pk('R', 'きりかえ')), f.out); let cur = tab;
  const row = (nm, tx, now, max, mi, go, done, fn, lab) => { const r = el('div', 'mr' + (done ? ' done' : go ? ' go' : '')); r.append(el('div', 'mt', `<b>${nm}</b><small>${tx}</small>${max ? `<i class="bar"><i style="width:${Math.min(1, now / max) * 100}%"></i></i>` : ''}`)); if (go) { const b = btn(lab || `+${milesT(mi)}<small>うけとる</small>`, 'main cl', fn); r.append(b); } else r.append(el('span', 'mv', done ? '✓' : `${max ? `${milesT(now)}/${milesT(max)}<br>` : ''}${milesT(mi)}マイル`)); if (!go) r.dataset.nav = 1; box.append(r); return r; };
  const take = (n, fn) => () => { fn(); save.miles += n; sfx('miles'); hudDirty = true; writeSave(); draw1(true); };
  const draw1 = keep => {
    bal.innerHTML = `<i class="coin">M</i><b>${milesT(save.miles)}</b><small>${save.flags.paid ? '移住費用は 返済ずみ' : save.miles >= DEBT ? 'ユズルに 話しかけて 返済しよう' : `返済まで あと ${milesT(DEBT - save.miles)}`}</small>`; const sc = f.scrollTop; box.innerHTML = ''; [...tabs.children].forEach((b, i) => { b.classList.toggle('on', i === cur); b.setAttribute('aria-pressed', i === cur); });
    if (cur === 0) { (save.today ? save.today.l : []).forEach(q => { const T = TASKS[q.k], n = q.c ? T.n : taskN(q); row(T.t, q.c ? 'おつかれさま！' : '朝5時に 新しくなります', n, T.n, T.mi, taskGo(q), q.c, take(T.mi, () => { q.c = true; })); }); }
    else if (cur === 1) ACH.forEach(a => { const g = save.ach[a.id], end = g >= a.at.length, i = Math.min(g, a.at.length - 1); row(a.n, a.t + (a.at.length > 1 ? `　${end ? a.at.length : g}/${a.at.length}` : ''), Math.min(save.st[a.k], a.at[i]), a.at[i], a.mi[i], achGo(a), end, take(a.mi[i], () => { save.ach[a.id]++; })); });
    else if (save.diy < 2) box.append(el('p', 'me', 'DIYを ならうと、使えるようになります'));
    else SHOP.forEach(q => { const own = q.once && q.once(), can = !own && save.miles >= q.mi; const r = row(q.n, q.t, 0, 0, q.mi, can, own, () => confirmBox(`『${q.n}』と ${milesT(q.mi)}マイルを こうかんしますか？${save.flags.paid ? '' : '<br><small>（移住費用の 返済にも マイルが いります）</small>'}`, 'こうかんする', () => { save.miles -= q.mi; q.fn(); sfx('done'); toast(`『${q.n}』を 手に入れた！`, 2400); hudDirty = true; writeSave(); draw1(true); }), `${milesT(q.mi)}<small>こうかん</small>`); r.prepend(el('span', 'mi', icon(q.ic))); });
    f.scrollTop = keep ? sc : 0; if (pad.on) select(box.querySelector('.cl') || tabs.children[cur]);
  };
  ['きょうのおだい', 'たっせい', 'こうかん'].forEach((t, i) => tabs.append(btn(t, 'tab', () => { sfx('move'); cur = i; draw1(); }))); const mv = d => { sfx('move'); cur = (cur + d + 3) % 3; draw1(); }; Object.assign(padH.panel, { L: () => mv(-1), R: () => mv(1) }); if (tab === 0 && save.today && !save.today.l.some(taskGo) && ACH.some(achGo)) cur = 1; draw1();
}
/* DIY：レシピの一覧。at＝作業台で開いた時（つくれる） */
const nameOf = k => TOOL[k] ? TOOL[k].n : ITEM[k].n, haveOf = k => TOOL[k] ? save.tools.filter(t => t.k === k).length : have(k), canMake = k => Object.entries(RECIPE[k]).every(([q, n]) => haveOf(q) >= n);
function openDiy(back, at) {
  const f = sheet('card diy', at ? 'DIY作業台' : 'DIYレシピ', back), box = el('div', 'rows'); save.recipes.forEach(k => { const ok = canMake(k), r = el('div', 'mr' + (ok && at ? ' go' : '')); r.append(el('span', 'mi', icon(k)), el('div', 'mt', `<b>${TOOL[k].n}</b><small>${Object.entries(RECIPE[k]).map(([q, n]) => `<span class="nd${haveOf(q) >= n ? ' ok' : ''}">${nameOf(q)} ${haveOf(q)}/${n}</span>`).join('')}</small>`)); if (at && ok) r.append(btn('つくる', 'main cl', () => { closePanel(); uiLock = 0; talkScene(() => make(k)); })); else r.dataset.nav = 1; box.append(r); });
  f.append(save.recipes.length ? box : el('p', 'me', 'まだ レシピが ありません。<br>ユズルに 教えてもらおう')); if (save.recipes.length) f.append(el('p', 'tip', at ? '材料が そろうと、つくれます' : '広場の 作業台で つくれます')); f.append(f.out); if (pad.on) { const c = box.querySelector('.cl'); if (c) select(c); }
}
function useBench() { if (!save.diy) { sfx('back'); toast('DIYの 作業台だ。使い方を ユズルに 聞いてみよう', 2600); return; } openDiy(null, true); }
async function make(k) {
  if (!canMake(k)) return; const hk = held(); for (const [q, n] of Object.entries(RECIPE[k])) for (let i = 0; i < n; i++) if (TOOL[q]) { let b = -1; save.tools.forEach((t, j) => { if (t.k === q && (b < 0 || t.u < save.tools[b].u)) b = j; }); save.tools.splice(b, 1); } else gain(q, -1);
  save.tools.push({ k, u: TOOL[k].max }); save.hold = save.tools.indexOf(hk); count('craft'); hudDirty = true; writeSave(); P.face = Math.atan2(bench.x - P.x, bench.z - P.z); shotAt(bench.x, bench.z + .5, .75, 1.6, 7.0, .36); act('make', 1.65); for (let i = 0; i < 4; i++) { sfx('make'); puff(bench.x + (Math.random() - .5) * .6, bench.y + .65, bench.z + .1); await wait(410); } sfx('done'); act('joy', 1.1); toast(`『${TOOL[k].n}』が できた！`, 2400); await wait(1250);
  if (save.diy === 1) { await say('', `${TOOL[k].n}が できた！\n*ユズル* に 見せにいこう。`); return; } hush(); if (TOOL[k].axe && save.hold < 0) { save.hold = save.tools.length - 1; hudDirty = true; } setTimeout(() => { if (!uiLock && mode === 'play' && !ghost) openDiy(null, true); }, 60);
}

/* ============================================================
   32. お話（初日 → 就寝 → 翌朝）
   段階 story：0到着 1テント 2材料あつめ 3たき火 4ねる前 5二日目から
   ============================================================ */
const NEED = { twig: 10, fruit: 6 }; let shot = null, camD = 0;
/* 会話や演出のあいだは操作を止め、終わったら必ずもどす */
async function talkScene(fn) { uiLock = 1; release(); try { await fn(); } catch (e) { console.error(e); } finally { hush(); $('#ask').classList.remove('on'); shot = null; P.face = undefined; uiLock = 0; hudDirty = true; writeSave(); } }
const me_ = () => esc(save.player.name), isleN = () => esc(save.isleName) , H0 = () => resSpec(0), A0 = () => resSpec(1);
function shotAt(x, z, y, w, d, a) { shot = { x, z, y, w, d, a }; }
function pairShot(n) { shotAt((P.x + n.x) / 2, (P.z + n.z) / 2, Math.max(P.y, n.y) + .62, 1.75, 7.6, .36); }
const MARCHTALK = { a: 'この道を まっすぐ行くと、広場ですよ。\nはぐれないように、ついてきてくださいね。', b: '広場には、大きな緑のテントがあるんです。\nそこが、島の案内所ですよ。', h: '足もとの砂、ふわっふわだな！\nよーし、広場まで きょうそうだ！', s: 'いそがなくて いいよ。\n海でも見ながら、のんびり行こう。' };
async function talkTo(n) { const c = n.id; if (save.flags.phone && !save.met.includes(c)) { save.met.push(c); count('talk'); } if (n.walk) { const w = n.walk; n.walk = null; w.done(); } turnTo(n, P.x, P.z); P.face = Math.atan2(n.x - P.x, n.z - P.z); pairShot(n); if (march) { await say(c, MARCHTALK[c]); return; } await ({ a: talkTwin, b: talkTwin, c: talkBoss, h: () => talkPal(0), s: () => talkPal(1) })[c](c); n.tm = 2; }
const greetH = () => { const h = nowDate().getHours(); return h >= 5 && h < 11 ? 'おはようございます' : h >= 11 && h < 17 ? 'こんにちは' : 'こんばんは'; };
const pickOne = L => L[Math.random() * L.length | 0];

async function talkTwin(c) {
  const s = save.story, a = c === 'a', o = a ? 'b' : 'a'; void o; const f = ITEM['f' + save.fruit].n;
  if (s === 1 && !save.flags.got) { if (!a) { await say(c, 'テントは、コムギが くばっていますよ。\nとなりの コムギに、声をかけてくださいね。', 'こっちです！'); return; }
    await say(c, `${me_()}さん、お待ちしてました！\nこちらが、${me_()}さんの *テント* です。`, 'テントです！'); hush(); save.flags.got = true; save.items.tent = save.items.map = 1; hudDirty = true; writeSave(); sfx('done'); act('joy', 1.0); toast('『自分のテント』と『島の地図』を もらった！', 3000); await wait(900);
    await say(c, `張りたい場所を見つけたら、*${how('bag')}* で\nもちものを ひらいて、テントを えらんでください。`, 'えらんでください！'); await say(c, 'テントには、*たて4マス・よこ4マス* と\n入り口の前の すきまが いりますよ。', 'いりますよ！'); await say(c, '「想像してみる」を えらぶと、\n張った時のようすを 先に見られます。べんり！', 'べんり！'); return; }
  if (s === 1) { if (save.flags.tent_placed) { const r = save.res, q = !r[0].placed ? 0 : !r[1].placed ? 1 : -1; if (q >= 0) await say(c, r[q].hold ? `${resSpec(q).n}さんのテント、あずかったんですね。\n${how('bag')}で もちものから 張れますよ。` : `${resSpec(q).n}さんが、テントの場所で\nなやんでいるみたいですよ。`, r[q].hold ? 'せきにん重大！' : '聞いてあげて！'); else await say(c, 'テント、ぜんぶそろいましたね！\nユズル社長に、教えてあげてください。', 'あげて！'); } else { await say(c, `広い草地で、*${how('bag')}* から\n『テント』を えらんでくださいね。`, 'くださいね！'); await say(c, '海や川のそばも すてきですよ。\nぶつかる物がない所を、さがしてみてください。', 'すてきです！'); } }
  else if (s === 2) await say(c, a ? `*木の枝* は、地面に落ちています。\n木をゆらしても、落ちてくるかも。` : `*${f}* は、実がなっている木を\nゆらすと、3こ落ちてきますよ。`, a ? 'ゆらゆら！' : 'ぽとぽと！');
  else if (s === 4) await say(c, a ? 'たき火って、ずっと見ていられますね…。' : `ベッドは、テントの中で *${how('bag')}* から\n置けますよ。ゆっくり休んでくださいね。`, a ? '見ちゃう…' : 'おやすみなさい！');
  else await say(c, pickOne([`${greetH()}！\n今日も *${isleN()}* は、いいお天気です。`, 'お店をひらくのが、ぼくたちの夢なんです！', ...(save.diy > 1 ? ['オノで 木をたたくと、1日に 3つまで\n*木材* が とれますよ。', '*岩* は、1日に 8回まで たたけるんです。\n鉄鉱石が 出たら、大当たり！', '毎日の *おだい* は、朝5時に\n新しくなりますよ。'] : []), '落ちている枝は、朝5時をすぎると\nまた新しくなりますよ。']), pickOne(['です！', 'ですよ！']));
}
async function talkBoss() {
  const s = save.story, r = save.res, fk = 'f' + save.fruit;
  if (s === 1) { if (save.flags.tent_placed && r[0].placed && r[1].placed) return tentsDone(); if (!save.flags.got) { await say('c', 'テントは、*コムギくん* が くばっていますよ。\nまずは、もらってきてくださいねぇ。'); return; } await say('c', save.flags.tent_placed ? 'おお、テントが立ちましたねぇ。いい場所だ。' : 'テントを張る場所は、見つかりましたかねぇ？'); const w = [!save.flags.tent_placed && 'あなた', !r[0].placed && H0().n + 'さん', !r[1].placed && A0().n + 'さん'].filter(Boolean).join('と、'); await say('c', save.flags.tent_placed ? `まだなのは、*${w}* ですねぇ。\n場所にまよっているようなら、相談にのってあげてください。` : '海の近くでも、木かげでも、お好きな所で。\n島は、ぜんぶ みなさんの庭ですからねぇ。'); return; }
  if (s === 2) { const a = have('twig'), b = have(fk); if (a < NEED.twig || b < NEED.fruit) { await say('c', `たき火には、*木の枝が${NEED.twig}本*。\nかんぱい用に、*${ITEM[fk].n}が${NEED.fruit}こ* ほしいんです。`); await say('c', `いまは、枝が${a}本、${ITEM[fk].n}が${b}こですねぇ。\nのんびり、集めてきてください。`); return; } await say('c', `おお、木の枝も ${ITEM[fk].n}も、\nちゃんとそろっていますねぇ！`, null, true); if (await ask(['はい、どうぞ！', 'もう少し待って'])) { await say('c', 'ええ、ええ。いつでも声をかけてください。'); return; } gain('twig', -NEED.twig); gain(fk, -NEED.fruit); fire.cold = 1; save.story = 3; hudDirty = true; writeSave(); sfx('done'); toast('木の枝と果物を わたした', 1800); await say('c', 'たしかに、いただきました。\nでは日がくれたら、始めましょうかねぇ。'); hush(); await campfire(); return; }
  if (s === 4) { await say('c', save.bed ? 'おや、ベッドはもう置いたんですねぇ。\nあとは、ぐっすりねむるだけですよ。' : '今日は、ようがんばりましたねぇ。\n自分のテントに、*ベッド* を置いて休んでください。'); return; }
  if (save.flags.morning && save.diy < 2) return lesson(); const chat = async () => say('c', pickOne([`*${isleN()}*。うん、何度聞いてもいい名前ですねぇ。`, '頭のユズが気になりますか？\n……落ちたことは、一度もないんですよ。', 'オノが こわれても、だいじょうぶ。\n枝と石で、また つくれますからねぇ。', 'いそがなくて、いいんですよ。\n島は、にげたりしませんからねぇ。']));
  if (save.flags.paid) { await say('c', `${greetH()}、${me_()}さん。`); await chat(); return; } await say('c', `${greetH()}、${me_()}さん。\n今日は、どうしました？`, null, true); const k = await ask(['マイルを 返したい', 'おしゃべりする', 'またね']); if (k === 1) { await chat(); return; } if (k === 2) { await say('c', 'ええ、ええ。いつでも どうぞ。'); return; }
  if (save.miles < DEBT) { await say('c', `いま おもちなのは、*${milesT(save.miles)}マイル* ですねぇ。\nあと *${milesT(DEBT - save.miles)}マイル* で、ぜんぶ返せますよ。`); await say('c', 'スマホの「マイル」を ひらくと、\n*きょうのおだい* と *たっせい* が 見られます。'); return; }
  await say('c', `おお、*${milesT(DEBT)}マイル* たまったんですねぇ！\nでは、お支払いで いいですか？`, null, true); if (await ask(['返す！', 'もう少し 待って'])) { await say('c', 'ええ、いつでも けっこうですよ。'); return; }
  save.miles -= DEBT; save.flags.paid = true; hudDirty = true; writeSave(); hush(); sfx('stamp'); await wait(350); sfx('done'); act('joy', 1.4); CAST.c.joy = 1.6; toast(`移住費用 ${milesT(DEBT)}マイルを 返した！`, 3200); await wait(1500); await say('c', `たしかに、いただきました！\nこれで ${me_()}さんも、りっぱな島の住民ですねぇ。`); await say('c', 'つぎは、*おうち* の お話なんですが……\nじゅんびに、もう少し お時間をくださいねぇ。'); hush(); toast('おうちの お話は、この先の バージョンで！', 4200);
}
/* DIYワークショップ：つりざおを つくって見せると、あみとオノも教わる */
async function lesson() {
  if (!save.diy) {
    await say('c', `${me_()}さん、いいところに！\n島ぐらしの きほん、*DIY* を お教えしましょう。`); await say('c', 'DIYというのは、島で集めた *素材* で\n道具を *自分でつくる* ことです。楽しいですよぉ。'); await say('c', 'まずは、*ショボいつりざお* から。\nレシピを、スマホに 送っておきますねぇ。'); hush(); save.diy = 1; save.recipes = ['rod']; hudDirty = true; writeSave(); sfx('phone'); act('joy', 1.0); toast('『ショボいつりざお』の レシピを おぼえた！', 2800); await wait(1100);
    await say('c', `いる物は、*木の枝 5本*。${have('twig') >= 5 ? '\nおや、もう じゅうぶん お持ちですねぇ。' : '\n地面で ひろうか、木をゆらすと 落ちてきますよ。'}`); await say('c', 'そろったら、広場の左にある *作業台* の前で\n「DIY」を えらんでください。待っていますよ。'); return;
  }
  if (!save.st.craft) { await say('c', have('twig') >= 5 ? '木の枝は、そろっていますねぇ。\n広場の左の *作業台* で、つくってみましょう。' : `*木の枝* が、5本いりますよ。\nいまは ${have('twig')}本ですねぇ。のんびり集めてください。`); return; }
  await say('c', 'おおっ、できましたか！\nいやぁ、はじめてとは思えない できばえですねぇ。'); await say('c', 'では、*ショボいあみ* と *ショボいオノ* の\nレシピも、おわたししましょう。'); hush(); save.diy = 2; for (const k of ['net', 'axe']) if (!save.recipes.includes(k)) save.recipes.push(k); hudDirty = true; writeSave(); sfx('phone'); act('joy', 1.0); toast('『ショボいあみ』と『ショボいオノ』の レシピを おぼえた！', 3000); await wait(1100);
  await say('c', '*オノ* を持って 木をたたくと、*木材* が。\n岩をたたくと、*石* や *鉄鉱石* が 出てきますよ。'); await say('c', `持ちかえは、*${how('tool')}*。\nたおれるまで きったりは しないので、ご安心を。`); await say('c', 'オノには *石* が 1ついります。\n島のどこかに、2つ3つ 落ちているはずですよ。'); await say('c', 'それから、*マイル* の お話も。\nスマホの「マイル」に、*おだい* が とどいています。'); await say('c', 'こなすと マイルが たまりますから、\n*5,000マイル* たまったら、声をかけてくださいねぇ。');
}
async function talkPal(i) {
  const w = i ? 's' : 'h', p = resSpec(i), r = save.res[i], s = save.story, q = `、${p.cp}`;
  if (s === 1 && !r.placed) {
    if (!save.flags.got) { await say(w, i ? `まずは、テントを もらっておいで。\nコムギが くばってるよ${q}。` : `テント、もうもらったか？\nコムギに 話しかけてみろよ${q}！`); return; }
    if (!save.flags.tent_placed) { await say(w, i ? `アタシは あとでいいよ。\nまずは、自分のテントを 張っておいで${q}。` : `オイラは、まだ場所をなやみ中だ！\nさきに 自分のテントを 張ってこいよ${q}！`); return; }
    if (r.hold) await say(w, i ? `アタシのテントの場所、見つかった？\nどこに張るかは、アンタにまかせるよ${q}。` : `オイラのテントの場所、いいとこあったか？\nたのしみに待ってるぞ${q}！`, null, true); else { await say(w, i ? `あら、${me_()}。もうテントを張ったんだね。\nアタシは まだ、決めきれなくてさ${q}。` : `おっ、${me_()}！ もう張ったのか、はやいな！\nオイラは、まだ まよってるんだよ${q}。`); await say(w, i ? 'どこに テントを張ろうか、まよってるの。\nよかったら、手つだってくれない？' : 'どこに テントを張れば いいと思う？\nいい場所、いっしょに 考えてくれよ！', null, true); }
    const k = await ask(r.hold ? ['もう少し さがす', 'やっぱり おまかせする'] : ['探してあげる', 'おまかせする']);
    if (!k) { if (r.hold) { await say(w, i ? `ゆっくりで いいよ。待ってるからね${q}。` : `おう、たのんだぞ${q}！`); return; } await say(w, i ? `ほんと？ たすかるわ。\nじゃあ、*アタシのテント* を あずけるね${q}。` : `ほんとか！ さすがだぜ！\n*オイラのテント*、たのんだぞ${q}！`); hush(); r.hold = true; save.items[i ? 'tentA' : 'tentH'] = 1; hudDirty = true; writeSave(); sfx('done'); toast(`『${p.n}のテント』を あずかった！`, 2600); await wait(500); await say('', `${how('bag')}で もちものを ひらいて、\n好きな場所に 張ってあげよう。`); return; }
    const o = autoSite(i); if (!o) { await say(w, i ? `うーん、ひとりじゃ見つからないね…。\nやっぱり、いっしょに さがしてくれない${q}？` : `うーん、いい場所が 見つからないぞ…。\nやっぱり、さがすの手つだってくれ${q}！`); return; }
    await say(w, i ? `そうだね、自分の家だもの。\nいいところを、さくっと見つけてくるよ${q}。` : `よーし、自分の足で さがしてくるぜ！\nひとっ走り、行ってくる${q}！`); hush(); await raiseTent(i ? 'a' : 'h', o[0], o[1], true); CAST[w].joy = 1.8; await say(w, i ? `うん、ここなら のんびりできそう。\n決まりだね${q}。` : `できたー！ ここが、オイラの城だ！\nいつでも遊びにこいよ${q}！`); hush(); await fade(true); shot = null; camInit = false; P.snap = true; step(.016); draw(); await fade(false); allTents(); return;
  }
  if (s === 1) { await say(w, i ? `荷ほどきって、性格が出るわよね。\nアタシは、さきにお茶にするわ${q}。` : `テントを立てたら、うで立て100回！\nこれが島ぐらしの基本だぜ${q}！`); return; }
  if (s === 2) { const f = ITEM['f' + save.fruit].n; await say(w, i ? `枝をさがしてるの？ 木の下を見てごらん。\nなければ、*木をゆらす* のも手だよ${q}。` : `${f}の木は、*地図* でまるく光ってるぞ！\nどっちが早いか、しょうぶするか${q}？`); return; }
  if (s === 4) { await say(w, i ? `火を見てると、ほっとするね。\n${me_()}も、むりしないで早くおやすみ${q}。` : `ふああ……さすがにねむいな。\nでも最高の一日だったぜ${q}！`); return; }
  const h = nowDate().getHours(), nt = h >= 21 || h < 5; await say(w, i ? pickOne(nt ? [`夜ふかし仲間だね、${me_()}。\n星でも見ていきな${q}。`, `こんな時間に歩くなら、足もとに気をつけて${q}。`] : [`${isleN()}の風って、いいにおいがするのよね${q}。`, `こまったことがあったら、アタシに言いな。\nえんりょはナシだよ${q}。`, `今日の服、にあってるじゃない${q}。`]) : pickOne(nt ? [`ねる前のストレッチ中だ！ いっしょにやるか${q}？`, `夜の海の音って、つよそうだよな${q}。`] : [`島を一周、走ってきたぜ！\nつぎは二周だ${q}！`, `${me_()}、いい足してるな！\nオイラのライバルにしてやる${q}！`, `あの川、とびこえられたら最高なのにな${q}。`]));
}
/* 住人が、自分でテントの場所を見つける */
function autoSite(i) { const r = save.res[i], L = tents.map(t => [t.x, t.z]); for (let k = 0; k < 4; k++) { r.try++; const q = findSite(save.isle * 991 + i * 57 + r.try * 7919 + (save.made % 977), L); if (q) return q; } return null; }

/* 広場に着いた：みんなで整列して、ユズルのごあいさつ */
async function orientation() {
  const P0 = ISLE.plaza, x = P0.x, y0 = P0.z, z = y0 + 2.6; makeCast(); npcs.forEach(n => { if (n.id !== 'c') { n.on = true; n.roam = null; n.lead = 0; } }); help.classList.add('off'); shotAt(x, z - .3, .75, 2.5, 9.8, .34);
  const go = (id, pts, tx, tz) => walkNPC(id, pts, 2.3).then(() => turnTo(CAST[id], tx, tz)); await Promise.all([walkP(x, y0 + 4.35), go('a', [[x - 1.45, y0 + 3.5], [x - 1.40, y0 + 2.2], [x - 1.25, y0 + 1.25]], x, y0 + 4.3), go('b', [[x + 1.45, y0 + 3.5], [x + 1.40, y0 + 2.2], [x + 1.25, y0 + 1.25]], x, y0 + 4.3), go('h', [[x - 1.55, y0 + 3.55]], x, y0), go('s', [[x + 1.55, y0 + 3.55]], x, y0)].map(q => Promise.race([q, wait(9000)]))); P.face = Math.PI; await wait(250); sfx('bell');
  await say('a', 'みなさーん、とうちゃくです！\nここが、島の *広場* ですよ。', 'ですよ！'); await say('b', 'それでは、こもれび開発の社長から、\nごあいさつがあります！ 社長ー！', 'しゃちょー！'); hush(); setNPC('c', x, y0 - 1.0, x, y0 + 5); await walkNPC('c', [[x, y0 + .95]], 1.05); turnTo(CAST.c, x, y0 + 5); await wait(200);
  await say('c', 'やあやあ、みなさん。\n長旅、おつかれさまでしたねぇ。'); await say('c', 'ワタシは *ユズル*。こもれび開発の社長で、\nこの島の まとめ役も しております。'); await say('c', '見てのとおり、まだ なーんにもない島です。\nでも、海と川と木は たっぷりありますよ。'); await say('c', 'まずは、いっしょにくらす仲間を\nしょうかいしましょうかねぇ。');
  const h = CAST.h, s = CAST.s; turnTo(h, P.x, P.z); P.face = Math.atan2(h.x - P.x, h.z - P.z); shotAt(x - .8, z + .8, .75, 1.7, 7.4, .34); await say('h', `オイラは *${H0().n}*！\n走るのと、うで立てが大好きだ。${H0().cp}！`); h.joy = 1.0; turnTo(s, P.x, P.z); P.face = Math.atan2(s.x - P.x, s.z - P.z); shotAt(x + .8, z + .8, .75, 1.7, 7.4, .34); await say('s', `アタシは *${A0().n}*。ま、気楽にやろうよ。\nわからないことは聞きな、${A0().cp}。`);
  turnTo(h, x, y0); turnTo(s, x, y0); P.face = Math.PI; shotAt(x, z - .3, .75, 2.5, 9.8, .34); await say('c', `そして、${me_()}さん。\n5人と…おっと、あなたで、6人の島ですねぇ。`); await say('c', 'さて。まずは、みなさんが今夜ねむる、\n自分の *テントを張る* ところから 始めましょう。'); await say('c', 'テントは、*コムギくん* が くばっています。\n声をかけて、受けとってくださいねぇ。', null); await say('c', 'それでは、いったん *解散* です！'); hush(); save.flags.intro_completed = true; save.story = 1; save.flags.got = false; hudDirty = true;
  castSpots().forEach(([id, a, b, tx, tz, roam]) => { const n = CAST[id]; n.home = [a, b]; n.base = Math.atan2(tx - a, tz - b); n.roam = roam || null; walkNPC(id, [[a, b]], id === 'h' ? 2.6 : 1.7); }); writeSave(); help.classList.remove('off');
}
/* テントがそろった → 夕方へ */
async function tentsDone() {
  await say('c', 'おお、3つとも立ちましたか！\nこれでもう、りっぱな島ですねぇ。'); await say('c', `では、移住のお祝いに *キャンプファイヤー* を\nひらきませんか？ みんなで火をかこむんです。`); await say('c', 'つきましては…じゅんびを、\nちょっとだけ 手つだってほしいんですよねぇ。'); hush(); await fade(true, '日が かたむいてきた…'); save.story = 2; writeSave(); placeCast(); shot = null; camInit = false; setTOD(gameHour()); if (Math.hypot(P.x - CAST.c.x, P.z - CAST.c.z) > 2) { P.x = CAST.c.x + .9; P.z = CAST.c.z + 1.0; P.lv = 0; P.snap = true; } pairShot(CAST.c); shot.cut = 1; P.face = Math.atan2(CAST.c.x - P.x, CAST.c.z - P.z); step(.016); draw(); await wait(700); await fade(false);
  const fk = 'f' + save.fruit; await say('c', `そのために、*木の枝を${NEED.twig}本* と、\nかんぱい用の *${ITEM[fk].n}を${NEED.fruit}こ* おねがいします。`); await say('c', '枝は地面に。果物は、実のなっている木を\nゆらすと、ぽとりと落ちてきますよ。'); hudDirty = true;
}
const askIsleName = async v => { for (;;) { const q = (await kana({ title: '島の名前', max: 10, value: v || '', suffix: '島', note: '10文字まで（さいごに「島」がつきます）' })).replace(/島$/, ''); if (q) return q; toast('「島」の前に、名前を入れてね', 2200); } };
/* たき火の夜 */
async function campfire() {
  await fade(true, '夜になって、みんなが広場に集まった'); const P0 = ISLE.plaza, x = P0.x, z = P0.z + 2.9; makeCast(); ring(); fire.cold = 1; P.x = x + .95; P.z = z + 1.62; P.lv = 0; P.snap = true; P.dir = P.face = Math.atan2(x - P.x, z - P.z); P.vx = P.vz = P.sp = 0; setTOD(gameHour()); stopSong(); shotAt(x, z - .2, .7, 2.75, 10.2, .36); shot.cut = 1; camInit = false; step(.016); draw(); await wait(1300); await fade(false); await wait(400);
  await say('c', 'みなさん、おつかれさまでした。\nじゅんびが ととのいましたよ。では、火をつけますよぉ…'); hush(); await wait(300); fire.cold = 0; sfx('fire'); await wait(1300); npcs.forEach(n => { n.joy = 1.4; }); act('joy', 1.4); sfx('cheer'); playSong('fire'); await wait(700);
  await say('h', `うおお、でっかい火だ！\nテンション上がってきたぜ、${H0().cp}！`); await say('s', `ふふ、いい夜じゃない。\n星もきれいに見えるし、${A0().cp}。`); await say('c', `さて。ここで ひとつ、大事な相談があります。\nこの島には、まだ *名前がない* んですよねぇ。`); await say('a', 'みんなで、考えましょう！', '考えましょう！');
  await say('h', `はいはい！ *マッスル島* がいいと思う！`); await say('s', `かわいくないわね…。*ほしぞら島* とかは？`); await say('c', `うーん、どちらも すてきですが…\nここは、${me_()}さんに 決めてもらいませんか？`); await say('b', 'さんせいです！', 'さんせい！'); let nm = '';
  for (;;) { await say('c', `${me_()}さん。\nこの島に、*名前* を つけてください。`, null, true); hush(); nm = await askIsleName(nm); await say('c', `*${esc(nm)}島* …ですね？\nこれで決めて、いいですかねぇ？`, null, true); if (!(await ask(['これがいい！', '考えなおす']))) break; }
  save.isleName = nm + '島'; save.story = 4; save.items.bed = 1; writeSave(); sfx('stamp'); await say('c', `*${isleN()}*！\nいやぁ、いい名前ですねぇ。`); hush(); cheer(2.6); await wait(600); toast(`島の名前は『${save.isleName}』に 決まった！`, 3600); await wait(2000);
  await say('h', `${isleN()}、ばんざーい！\nいちばん強そうな名前だぜ、${H0().cp}！`); await say('s', `口に出したくなる名前だね。\nさすが ${me_()}、${A0().cp}。`); setCups(true); await say('c', `みなさん、${ITEM['f' + save.fruit].n}のジュースは\n行きわたりましたかねぇ？ それでは……`); await say('c', `*${isleN()}* の誕生を祝して、\n*かんぱーい！*`); hush(); cupUp = 1; sfx('kanpai'); await wait(260); sfx('cheer'); npcs.forEach(n => { if (n.on) { n.joy = 1.9; } }); await wait(2300); cupUp = 0; await wait(500);
  await say('c', `${me_()}さん、今日は ほんとうに おつかれさま。\nこの *キャンプベッド* を、使ってください。`); hush(); setCups(false); sfx('done'); toast('『キャンプベッド』を もらった！', 2600); await wait(500); await say('c', '今日はもう おそいですからねぇ。\n自分のテントで、ゆっくり 休んでください。'); hush(); npcs.forEach(n => { n.base = n.dir; }); P.face = undefined; hudDirty = true;
}
/* ねる → ゆめ → 朝 */
async function goSleep() {
  if (save.story >= 5) { await say('', '少し 横になりますか？\n（セーブして、タイトルにもどります）', null, true); if (await ask(['休む', 'やめる'])) return; hush(); writeSave(); P.lie = true; sfx('zip'); await wait(1500); await fade(true, 'おやすみなさい…'); await wait(600); resetting = true; location.reload(); await wait(9e5); return; }
  await say('', '*ねむりますか？*\n初日が おわります。', null, true); if (await ask(['ねむる', 'まだ 起きている'])) return; hush(); P.lie = true; sfx('zip'); stopSong(); await wait(2300); await fade(true, 'すや…… すや……', true); await wait(1500); $('#fade p').textContent = ''; buildDream(); Object.assign(dreamS.userData, { k: 0, on: 0, off: false }); poron.userData.play = 0; mode = 'dream'; step(.016); draw(); await wait(500); await fade(false); await wait(1700);
  await say('p', '……おや。\nはじめて見る顔だね。'); await say('p', 'おどろかせて ごめん。ここは、\nきみの *ゆめの中* さ。ぼくは *ポロン*。'); await say('p', '旅をしながら、歌っているんだ。\n行き先は、いつも風まかせ。'); await say('p', `${isleN()}か……。いい風がふきそうな名前だ。`); await say('p', '自由ってさ、なんでも できることじゃなくて、\n*なんにもしない日* を えらべることだと思うんだ。'); await say('p', 'あわてなくていい。きみの歩く速さが、\nこの島の速さになるよ。……一曲、おくらせて。'); hush(); playSong('poron'); poron.userData.play = 1; $('#cap').textContent = '♪「はじまりの島」　ポロン'; show('#cap', true); show('#skip', true);
  await hold(27000); show('#skip', false); show('#cap', false); poron.userData.play = 0; dreamS.userData.k = Math.max(dreamS.userData.k, .8); stopSong(); await wait(500);
  await say('p', '……ありがとう。\nさあ、もうすぐ朝だ。'); await say('p', '目がさめたら、この島の時間は、\n*きみのいる世界の時間* と いっしょに流れる。'); await say('p', 'それじゃあ……\nまた、*どこかで会おう*。'); hush(); dreamS.userData.off = true; await wait(1700); await fade(true, '', true); await wait(900); $('#fade').classList.remove('dark'); await wait(600); await wake();
}
let skipFn = null;
async function wake() { // ここで一度だけ、現実の時間との連動を始める
  if (!save.flags.real_time_unlocked) { save.flags.real_time_unlocked = true; save.flags.first_night_completed = true; save.story = 5; save.shift = 0; save.day = dayKey(); makeBench(); } mode = 'room'; P.lie = true; setTOD(gameHour()); hudDirty = true; writeSave(); const h = nowDate().getHours(); step(.016); draw(); $('#fade p').textContent = h >= 5 && h < 11 ? 'チュン、チュン……' : ''; if (h >= 5 && h < 11) { sfx('bird'); setTimeout(() => sfx('bird'), 700); } await wait(1700); await fade(false); await wait(1300); P.lie = false; P.x = save.bed[0] + (save.bed[0] > 0 ? -.92 : .92); P.z = clamp(save.bed[1] + .3, -.9, 1.1); if (ROOM.zone(P.x, P.z) !== 0) { P.x = 0; P.z = 1.3; } P.y = 0; P.dir = 0; P.snap = true; player.rotation.x = 0; sfx('land'); playSong(songFor()); const d = nowDate(); toast(`${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}時${d.getMinutes()}分。二日目が 始まった！`, 4200); await wait(600);
}
/* 翌朝：テントの外で、ユズルが待っている。スマホと、請求書を受けとる */
async function morningTalk() {
  const n = CAST.c, h = nowDate().getHours(); turnTo(n, P.x, P.z); P.face = Math.atan2(n.x - P.x, n.z - P.z); pairShot(n); sfx('bell');
  await say('c', (h >= 5 && h < 11 ? `おはようございます、${me_()}さん。\nよくねむれましたかねぇ？` : h >= 11 && h < 17 ? `おや、${me_()}さん、こんにちは。\nお昼まで ぐっすりでしたねぇ。` : h >= 17 && h < 21 ? `${me_()}さん、こんばんは。\nもう日がくれますよ。よっぽど つかれていたんですねぇ。` : `おやおや、${me_()}さん。\nこんな夜中に、お目ざめですか。`)); await say('c', `今日から *${isleN()}* での くらしが、\nいよいよ 始まりますよ。`); await say('c', 'さて。おひっこしパックの とくてんを\nおわたししましょう。はい、どうぞ。');
  hush(); save.flags.phone = true; delete save.items.map; hudDirty = true; sfx('phone'); act('joy', 1.0); toast('『こもれびスマホ』を もらった！', 3000); await wait(1100);
  await say('c', `*${how('phone')}* で、いつでも ひらけます。\n島の *地図* も、*もちもの* も 見られますよ。`); await say('c', `*マイル* と *DIYレシピ* も 入っています。\nくわしくは、あとで お話ししますねぇ。`); await say('c', 'それから……もうひとつ。\nこちらが、おひっこしパックの *請求書* です。'); hush(); await showBill();
  await say('c', 'ぜんぶ まとめて、*5,000マイル* になります。\nお金は、いりませんよぉ。'); await say('c', '*マイル* は、島ぐらしを楽しむと たまるポイント。\n木をゆらしたり、草をぬいたり、いろいろですねぇ。'); await say('c', 'お支払いは、いつでも けっこう。\nのんびり ためてくださいねぇ。'); await say('c', '島の時間は、もう *本物の時計と同じ* です。\nしたくができたら、*広場* に 来てくださいねぇ。'); save.flags.morning = true; openLife(); writeSave(); hush(); await fade(true); placeCast(); shot = null; camInit = false; P.face = undefined; step(.016); draw(); await fade(false); toast('広場のユズルに 話しかけて、DIYを ならおう', 4200);
}
function showBill() { return new Promise(r => { const p = panel('bill'), c = el('div', 'slip', `<h2>請求書</h2><p class="to">${esc2(save.player.name)} さま</p><ul><li>テント代</li><li>飛行機代</li><li>手つづき代</li><li>スマホ代</li></ul><p class="sum"><span>合計</span><b>5,000<small>マイル</small></b></p><p class="from">こもれび開発</p>`), k = el('canvas'); k.width = k.height = 120; emblem(k.getContext('2d'), 60, 64, 54, '#f0a03a', '#fffaf0'); c.querySelector('.from').prepend(k); const ok = () => { sfx('ok'); closePanel(); r(); }; p.append(c, btn('たしかめた', 'main', ok)); padH.panel.B = ok; sfx('paper'); }); }
const songFor = () => { const s = save ? save.story : 9; if (s === 4) return 'fire'; if (s < 5) return 'isle'; const h = gameHour(); return h >= 19 || h < 5 ? 'night' : 'isle'; };

/* 島の飾りつけ：テント・たき火・落とし物を、セーブデータどおりに置く */
function dressIsle() {
  tents.forEach(t => world.remove(t.g)); tents.length = 0; lamps.length = 0; if (fire) { world.remove(fire.g); fire = null; } const P0 = ISLE.plaza; lamps.push({ x: P0.x, y: 1.35, z: P0.z + .35, r: 5.6, c: [.62, .40, .18] }); makeFire(P0.x, P0.z + 2.9).cold = save.story === 3 ? 1 : 0; reachMap = null; if (save.tent) putTent('me', save.tent[0], save.tent[1], save.player.name); save.res.forEach((r, i) => { if (r.placed && r.pos) putTent(i ? 'a' : 'h', r.pos[0], r.pos[1], resSpec(i).n); }); setDrops(); clearTwigs(); if (bench) { world.remove(bench.g); bench = null; } if (save.story >= 1) placeCast(); openLife(); setTOD(gameHour()); hudDirty = true;
}
let clockT = 0;
function stepClock(dt) { clockT -= dt; if (clockT > 0 || !save || (uiLock && !save.flags.real_time_unlocked)) return; clockT = 4; setTOD(gameHour()); if (save.flags.real_time_unlocked && roaming() && !uiLock) { daily(); if (mode === 'play' && song && song.n !== songFor()) playSong(songFor()); } }
/* 開発用：次の日へ進む */
async function nextDay() { closeMenu(); await talkScene(async () => { await fade(true, '次の日へ…'); save.shift += 1; daily(); if (mode === 'play') placeCast(); clockT = 0; await wait(500); step(.016); draw(); await fade(false); const d = nowDate(); sfx('done'); toast(`${d.getMonth() + 1}月${d.getDate()}日になった（開発用）`, 2600); }); }
/* つづきから始めた時、途中だったお話にもどる */
async function resume() { if (save.flags.real_time_unlocked) daily(); if (save.story === 3) await talkScene(campfire); else if (save.story >= 5 && !save.flags.morning) await talkScene(morningTalk); }

/* ============================================================
   33. タイトルとはじまり
   ============================================================ */
let titlePlane = null;
function stepTitle(dt) {
  const t = U.uTime.value; let c;
  if (ISLE) { const a = t * .045, x = ISLE.plaza.x + Math.sin(a) * 9, z = ISLE.plaza.z + 1 + Math.cos(a * .8) * 4; c = V3(x, .85, z); const asp = camera.aspect, d = lerp(16.5, 19, clamp((1.15 - asp) / .65, 0, 1)); camera.position.set(x, .85 + Math.sin(.46) * d, z + Math.cos(.46) * d); camera.lookAt(c); focus = d; U.uBendZ.value = z; camT.set(x, .85, z); stepCull(x, z); aimSun(x, 0, z - 3.5); }
  else { const p = titlePlane; p.position.set(Math.sin(t * .32) * .7, 3.4 + Math.sin(t * .9) * .22, -t * 3.2 % 200); p.rotation.set(0, Math.PI - .75, Math.sin(t * .32 + 1.3) * .13, 'YXZ'); p.userData.prop.rotation.z += dt * 26; const po = camera.aspect < .8 ? 1 : 0; { const cx = p.position.x * .3 + (po ? 0 : .2), cz = p.position.z + 13.5 + po * 9; camera.position.set(cx, 7.2, cz); camera.lookAt(cx, 5.3, cz - 9); } focus = 14; U.uBendZ.value = camera.position.z - 14; aimSun(p.position.x, 0, p.position.z); }
  camera.updateMatrixWorld(); U.uPlayer.value.set(-99, 0, -99);
}
function stepRec(dt) {
  const t = U.uTime.value, asp = recCam.aspect, tf = Math.tan(14 * Math.PI / 180);
  const VW = innerWidth, VH = innerHeight; if (mode === 'look' && lookShot === 'photo') { // 写真のわくの中に、顔がちょうど入るように
    const q = $('#panel .frame'), b = q ? q.getBoundingClientRect() : { left: VW * .3, top: VH * .2, width: VW * .4, height: VH * .5 }, d = 1.20 * VH / (2 * tf * Math.max(60, b.height)); recCam.position.set(BOOTH, .92, d); recCam.lookAt(BOOTH, .90, 0); recCam.setViewOffset(VW, VH, VW / 2 - b.left - b.width / 2, VH / 2 - b.top - b.height / 2, VW, VH); lookYaw.v = lerp(lookYaw.v, 0, 1 - Math.exp(-dt * 6)); idlePose(t, dt); player.position.set(BOOTH, .08, 0); player.rotation.y = lookYaw.v; focus = d; }
  else if (mode === 'look') { const land = asp > 1, d = land ? 4.5 : Math.max(5.9, 1.1 / (tf * asp)); recCam.position.set(BOOTH, 1.0, d); recCam.lookAt(BOOTH, .78, 0); recCam.setViewOffset(VW, VH, land ? VW * .20 : 0, land ? 0 : VH * .24, VW, VH); lookYaw.v = lerp(lookYaw.v, lookYaw.to + Math.sin(t * .7) * .13, 1 - Math.exp(-dt * 6)); idlePose(t, dt); player.position.set(BOOTH, .08, 0); player.rotation.y = lookYaw.v; focus = d; }
  else { const d = Math.max(6.1, 1.42 / (tf * asp)), por = asp < .8 ? 1 : 0; recCam.position.set(Math.sin(t * .16) * .10, 1.86 + por * .2, d); recCam.lookAt(0, por ? 1.05 : 1.34, -.3); const bh = asp < 1 ? clamp(VH * .25, 176, 250) : clamp(VH * .33, VH < 480 ? 146 : 166, 290); recCam.setViewOffset(VW, VH, 0, clamp(bh / VH - .335, 0, .2) * VH * 1.25, VW, VH); focus = d + .4; const [a, b] = foxes.map(f => f.userData); a.turn = lerp(a.turn || 0, b.talk > 0 ? .28 : 0, dt * 4); b.turn = lerp(b.turn || 0, a.talk > 0 ? -.22 : 0, dt * 4); foxes.forEach(f => stepFox(f, dt, t)); }
  recCam.updateMatrixWorld(); uShade.value = 0;
}
function idlePose(t, dt) { body.root.position.y = 0; body.root.rotation.set(0, 0, 0); for (const k of ['legL', 'legR']) { body[k][0].rotation.x = 0; body[k][1].rotation.x = 0; } body.armL[0].rotation.set(0, 0, -.30 + Math.sin(t * 1.9) * .03); body.armR[0].rotation.set(0, 0, .30 - Math.sin(t * 1.9) * .03); body.armL[1].rotation.x = body.armR[1].rotation.x = -.18; body.head.rotation.set(Math.sin(t * 1.9) * .02, Math.sin(t * .8) * .05, Math.sin(t * .6) * .03); body.hip.scale.set(1, 1 + Math.sin(t * 1.9) * .012, 1); body.hip.rotation.y = 0; blink -= dt; if (blink < 0) blink = 1.8 + Math.random() * 3; const f = texFace[blink < .13 ? 1 : 0]; if (CM.face.map !== f) CM.face.map = f; }
function step(dt) {
  U.uTime.value += dt; stepPad(dt); if (mode === 'title') stepTitle(dt); else if (mode === 'rec' || mode === 'look') stepRec(dt); else if (mode === 'fly') { stepFly(dt); stepPuffs(dt); } else if (mode === 'room') { stepTool(); stepPlace(); stepRoom(dt); } else if (mode === 'dream') stepDream(dt); else if (mode === 'cabin') stepCabin(dt); else if (mode === 'lobby') stepLobby(dt);
  else if (mode === 'play') { stepMarch(dt); if (hop) stepHop(dt); else stepPlayer(dt); stepAct(dt); stepTool(); stepPlace(); stepDrops(dt); stepShade(dt); stepCamera(dt); stepCull(camT.x, camT.z); stepFade(dt); stepPuffs(dt); if (planeObj) { const h = planeObj.userData.home, t = U.uTime.value; planeObj.position.y = h.y + Math.sin(t * .9) * .035; planeObj.rotation.z = Math.sin(t * .7) * .018; planeObj.visible = Math.abs(h.x - camT.x) < 27 && h.z > camT.z - 34 && h.z < camT.z + 14; } }
  if (save && ISLE) { stepClock(dt); if (mode === 'play' || mode === 'title' || mode === 'fly') { stepNPC(dt); stepCups(dt); stepTents(dt, camT.x, camT.z); stepFire(dt); pickLamps(mode === 'fly' ? fly.path.points[6].x : camT.x, mode === 'fly' ? fly.path.points[6].z : camT.z); } stepHud(dt); } stepBubs(dt);
  stepAudio(); stepAmb();
}
let last = 0, slow = 0, auto = true, warm = 0;
function loop(now) {
  if (!auto) return; requestAnimationFrame(loop); const raw = (now - last) / 1000, dt = clamp(raw, .001, .05); last = now; if (document.hidden || $('#fade').classList.contains('full')) return;
  // 重い端末では解像度を少しずつ下げる（描いた後に変えると一瞬画面が消えるので、必ず描く前に）
  if (raw < .25 && mode !== 'busy') { slow = lerp(slow, raw, .03); warm += dt; if (warm > 4 && slow > .027 && quality > .8) { quality = Math.max(.8, quality - .25); slow = .018; warm = 1; sizeDirty = true; } }
  if (sizeDirty) resize(); step(dt); draw();
}
save = loadSave(); const fontReady = Promise.race([wait(3500), (async () => { try { await document.fonts.load('800 60px "M PLUS Rounded 1c"', 'こもれび開発はじめての島ぐらしおひっこしパックきみだけへひとっとび！こうきのりば島案内所' + (save ? save.player.name + PALS.h.concat(PALS.a).map(p => p.n).join('') : '')); } catch (_) {} })()]);
 resize(); dressPlayer(save ? save.player.look : LOOK0); player.visible = false;
if (save) { await fontReady; await buildIsle(save.isle, t => { $('#loadmsg').textContent = t; }); dressIsle(); }
else { blankSplat(); quads(() => true, WATER, -160, -260, 160, 60, 4, matWater, 3); titlePlane = makePlane(); world.add(titlePlane); }
{ const g = $('#go'); if (save) { g.append(btn('つづきから', 'main', async () => { if (mode !== 'title') return; mode = 'busy'; sfx('done'); await fade(true); if (save.story === 0) { await arriveIsle(); return; } if (save.story >= 5 && !save.flags.morning && save.tent) save.pos = { x: save.tent[0], z: save.tent[1] + 2.2, dir: 0 }; enterPlay(false); uiLock = 1; await fade(false); uiLock = 0; await resume(); }), el('small', '', save.isleName ? `${esc2(save.player.name)}さんの『${esc2(save.isleName)}』` : `${esc2(save.player.name)}さんの島`)); } else g.append(btn('はじめる', 'main', () => { if (mode !== 'title' || g.dataset.b) return; g.dataset.b = 1; sfx('done'); reception(); })); }
if (location.hash.startsWith('#dbg')) { auto = false; window.DBG = { P, TOOL, RECIPE, ITEM, ACH, TASKS, count, claims, make, openMiles, openDiy, setHold, cycleTool, get bench() { return bench; }, get acting() { return acting; }, newDay, openLife, P_: PLANTS, step, draw, renderer, camera, recCam, scene, keys, camT, U, stick, ISLES, makeIsle, buildIsle, zone, groundY, freeAt, colliders, blocks, F, reg, SONGS, schedule, audioInit, INS, TREES, ROCKS, get mode() { return mode; }, set mode(v) { mode = v; }, get save() { return save; }, set save(v) { save = v; }, get hop() { return hop; }, get mode_() { return mode; }, tents, npcs, CAST, drops, TOD, setTOD, dressIsle, placeCast, findAct, doAct, get uiLock() { return uiLock; }, set uiLock(v) { uiLock = v; }, get TWIGS() { return TWIGS; }, canReach, reachable, findSite, tentBad, tentBlocks, get shot() { return shot; }, set shot(v) { shot = v; }, resSpec, get fire() { return fire; }, allTrees, get placing() { return placing; }, get ghostBad() { return ghostBad; }, nextDay, daily, dayKey, pad, padH, uiLayer, openMenu, openBag, openMap, openPhone, useTent, tentErr, autoSite, raiseTent, setCups, orientation, campfire, morningTalk, showBill, makeCast, cab, fly_: fly, lob, get march() { return march; }, get marchLen() { return march && march.len; }, marchPt, startMarch, arriveIsle, setNPC, body, cabCam, PV, pvDraw, choices, kana, askLook, askPhoto, askBirth, showPassport, talkScene, get acts() { return acts; }, get cups() { return cups; }, set cupUp(v) { cupUp = v; }, get placeS() { return placing; }, get talkTap() { return talkTap; }, get ROOM() { return ROOM; }, startPlace, enterTent, loadSave, set flyOK(v) { flyOK = v; }, checkSave, pack, unpack, enterPlay, buildReception, lightRec, dressPlayer, player, recS, BOOTH, get foxes() { return foxes; }, fly, flyView, depart, stepFly, H, get ISLE() { return ISLE; }, get PIER() { return PIER; }, fld, aimSun, stepCull, finish, resize, reception, get AC() { return AC; }, run() { auto = true; requestAnimationFrame(loop); } }; }
step(.016); draw(); show('#title', true); document.body.classList.add('titled'); if (save) playSong(songFor()); requestAnimationFrame(loop); setTimeout(() => $('#loading').classList.add('off'), 120);
})();
