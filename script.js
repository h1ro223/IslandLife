/* 無人島ぐらし（仮） ver0.3 */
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

let ISLE = null; const colliders = [], blocks = [], TREES = [], cullables = [], fadeables = [], allTrees = [], F = {}; let PIER = null;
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
  if (ROOM) return Math.hypot(x, z - .15) < 1.18 ? .028 : 0;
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
  const ax = T.air.x, az = T.air.z; PIER = { x: ax, y: .02, z0: az - 5.2, decks: [[ax - 1.3, az - 5.2, ax + 1.3, az + 4], [ax - 7.6, az + 3.6, ax + 3.2, az + 9.2]] }; blocks.length = 0; colliders.length = 0; TREES.length = 0; fadeables.length = 0; allTrees.length = 0; PLANTS.length = 0; reachMap = null;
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
const SKINS = [['#ffe0c8', '#f6b39a', 'rgba(255,238,222,.6)'], ['#ffd3b0', '#f5a886', 'rgba(255,224,196,.6)'], ['#f6bf92', '#e59770', 'rgba(255,214,176,.5)'], ['#dc9c6c', '#c67a50', 'rgba(236,180,136,.5)'], ['#b4754a', '#97573a', 'rgba(206,146,104,.45)'], ['#82503a', '#6a3b2c', 'rgba(158,106,80,.45)']];
// 髪の色：[もと, 明るい所, まゆ]
const HCOL = [[0x5e3a26, 0x93603a, '#7a4a2e'], [0x33292a, 0x5b4a4c, '#3c3030'], [0x9a5a2c, 0xcd8a4c, '#8a5428'], [0xd9a245, 0xf5cf7c, '#a87830'], [0xc4553c, 0xe88a62, '#93432e'], [0xe08aa4, 0xf7bccb, '#b0667c'], [0x5d86b8, 0x93b8de, '#46678e'], [0xb9b2ac, 0xe4dfd8, '#8c857e']];
// 目：[横, 縦, 傾き, 高さ, まぶた]
const EYES = [[.142, .205, 0, 0, 0], [.150, .185, .24, -.01, 0], [.138, .188, -.26, 0, .12], [.150, .190, .06, -.01, .52], [.085, .115, 0, -.01, 0]];
const ECOL = [['#4c2b1e', '#9a5f34', '#d59a57'], ['#2a2a30', '#54545e', '#8b8b98'], ['#1c3f63', '#3f82b8', '#8fcbe8'], ['#1f4a30', '#4b9658', '#a9d88a'], ['#4a2c66', '#8a5cb4', '#cba6ea'], ['#6a3412', '#cc7a22', '#f6c45c']];
const L0 = [[-.98, .30, .50, .5], [-.60, .36, .47, .62], [-.14, .40, .40, .68], [.34, .38, .29, .55], [.80, .34, .47, -.35], [-1.36, .24, .62, .1], [1.36, .24, .62, -.1]];
const HSTY = [
  { n: 'マッシュ', base: [.94, 1.36, 1.60, 2.12], locks: L0, top: 1 },
  { n: 'ショート', base: [.84, 1.16, 1.42, 1.84], locks: [[-1.0, .34, .36, .4], [-.52, .44, .46, .75], [.02, .40, .20, .8], [.44, .36, .28, -.6], [.86, .34, .44, -.4], [-1.36, .22, .44, .1], [1.36, .22, .44, -.1]], top: 1 },
  { n: 'ボブ', base: [1.0, 1.95, 2.10, 2.22], locks: [[-.78, .30, .32, .1], [-.40, .28, .30, .1], [0, .28, .31, 0], [.40, .28, .30, -.1], [.78, .30, .32, -.1]], long: 1 },
  { n: 'ポニーテール', base: [.88, 1.30, 1.50, 1.86], locks: [[-1.06, .30, .72, .3], [-.62, .34, .44, .5], [-.18, .36, .34, .6], [.28, .36, .34, -.6], [.70, .34, .44, -.5], [1.06, .30, .72, -.3]], pony: 1 },
  { n: 'おだんご', base: [.92, 1.28, 1.52, 1.92], locks: [[-1.08, .26, .80, .2], [-.58, .42, .42, .75], [.0, .20, .12, 0], [.58, .42, .42, -.75], [1.08, .26, .80, -.2]], buns: 1 },
  { n: 'つんつん', base: [.80, 1.14, 1.40, 1.86], locks: [[-.94, .26, .46, -.3], [-.48, .30, .50, -.3], [0, .30, .44, .2], [.48, .30, .50, .3], [.94, .26, .46, .3], [-1.36, .22, .46, 0], [1.36, .22, .46, 0]], spike: 1 }
];
const LOOK0 = { skin: 1, hair: 0, hc: 0, eye: 0, ec: 0 };
const faceTex = (shut, L) => { const SK = SKINS[L.skin], EY = EYES[L.eye], EC = ECOL[L.ec], HB = HCOL[L.hc];
  const S = 1024, [c, g] = cnv(S), X = x => S / 2 + x / 1.2 * S / 2, Y = y => S / 2 - y / 1.2 * S / 2, K = S / 2.4; g.fillStyle = SK[0]; g.fillRect(0, 0, S, S);
  let q = g.createRadialGradient(X(0), Y(-.1), K * .2, X(0), Y(-.1), K * 1.05); q.addColorStop(0, SK[2]); q.addColorStop(1, 'rgba(255,196,160,0)'); g.fillStyle = q; g.fillRect(0, 0, S, S);
  q = g.createLinearGradient(0, Y(.55), 0, Y(.12)); q.addColorStop(0, 'rgba(196,112,78,.55)'); q.addColorStop(1, 'rgba(230,150,110,0)'); g.fillStyle = q; g.fillRect(0, 0, S, S);
  for (const s of [-1, 1]) {
    q = g.createRadialGradient(0, 0, 0, 0, 0, 1); q.addColorStop(0, 'rgba(255,128,104,.62)'); q.addColorStop(.55, 'rgba(255,136,112,.38)'); q.addColorStop(1, 'rgba(255,150,120,0)'); g.save(); g.translate(X(s * .66), Y(-.37)); g.scale(K * .19, K * .13); g.fillStyle = q; g.fillRect(-1, -1, 2, 2); g.restore();
    const ex = X(s * .375), ey = Y(-.09 + EY[3]), rx = K * EY[0], ry = K * EY[1]; g.lineCap = 'round';
    if (shut) { g.strokeStyle = '#4a2c22'; g.lineWidth = K * .042; g.beginPath(); g.ellipse(ex, ey + ry * .1, rx * 1.05, ry * .42, 0, .25, Math.PI - .25); g.stroke(); }
    else {
      g.save(); g.translate(ex, ey); g.rotate(s * EY[2]); g.translate(-ex, -ey); g.save(); g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, 0, 7); g.clip(); q = g.createLinearGradient(0, ey - ry, 0, ey + ry); q.addColorStop(0, '#2b1814'); q.addColorStop(.42, EC[0]); q.addColorStop(.78, EC[1]); q.addColorStop(1, EC[2]); g.fillStyle = q; g.fillRect(ex - rx, ey - ry, rx * 2, ry * 2);
      g.fillStyle = 'rgba(28,14,12,.85)'; g.beginPath(); g.ellipse(ex, ey + ry * .02, rx * .52, ry * .5, 0, 0, 7); g.fill(); g.restore();
      g.strokeStyle = '#2b1814'; g.lineWidth = K * .03; g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, Math.PI * 1.04, Math.PI * 1.96); g.stroke(); g.lineWidth = K * .012; g.strokeStyle = 'rgba(60,32,24,.7)'; g.beginPath(); g.ellipse(ex, ey, rx, ry, 0, 0, 7); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.ellipse(ex - rx * .3, ey - ry * .4, rx * .36, ry * .27, -.2, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.ellipse(ex + rx * .36, ey + ry * .42, rx * .16, ry * .12, 0, 0, 7); g.fill(); if (EY[4]) { g.save(); g.beginPath(); g.ellipse(ex, ey, rx * 1.12, ry * 1.12, 0, 0, 7); g.clip(); g.fillStyle = SK[0]; g.fillRect(ex - rx * 1.3, ey - ry * 1.3, rx * 2.6, ry * (.3 + EY[4])); g.restore(); g.strokeStyle = '#2b1814'; g.lineWidth = K * .034; g.beginPath(); g.moveTo(ex - rx * 1.1, ey - ry * (1 - EY[4]) + ry * .06); g.quadraticCurveTo(ex, ey - ry * (1.06 - EY[4]), ex + rx * 1.1, ey - ry * (1 - EY[4]) + ry * .06); g.stroke(); } g.restore();
    }
    g.strokeStyle = HB[2]; g.lineWidth = K * .036; g.beginPath(); g.moveTo(X(s * .29), Y(.225 - EY[2] * .3)); g.quadraticCurveTo(X(s * .40), Y(.27), X(s * .52), Y(.185 + EY[2] * -.0)); g.stroke();
  }
  g.strokeStyle = '#a34a3a'; g.lineWidth = K * .03; g.lineCap = 'round'; g.beginPath(); g.moveTo(X(-.13), Y(-.435)); g.quadraticCurveTo(X(0), Y(-.535), X(.13), Y(-.435)); g.stroke();
  const t = tex(c, true, false); return t;
};
const CM = (() => { // 部位ごとの質感
  const sh = 'outgoingLight*=mix(vec3(1.0),vec3(.60,.64,.60),uShade);', un = { uShade }, o = { rim: .22, uni: un, fhead: 'uniform float uShade;', out: 'outgoingLight+=diffuseColor.rgb*vec3(.34,.29,.25)*uAmb;' + sh }, b = lam({ vertexColors: true }, o);
  return { skin: b, cloth: b, denim: b, shoe: b, face: lam({ map: texPat }, o), hair: lam({ vertexColors: true }, { rim: .16, uni: un, fhead: 'uniform float uShade;', out: 'outgoingLight+=diffuseColor.rgb*.15*uAmb;' + sh }) };
})();
let texFace = [];
/* 見た目の設定から、主人公を作り直す */
function dressPlayer(L) {
  player.traverse(m => { if (m.geometry) m.geometry.dispose(); }); player.clear(); texFace.forEach(t => t.dispose()); texFace = [faceTex(false, L), faceTex(true, L)]; CM.face.map = texFace[0]; const HS = HSTY[L.hair];
  const skin = C(SKINS[L.skin][0]), hair = C(HCOL[L.hc][0]), hairL = C(HCOL[L.hc][1]), hairD = mix(hair, C(0x1c0f0a), .38), shirt = C(0xe8604a), band = C(0xfff1d8), pants = C(0x46618f), shoe = C(0xfff4e2), sole = C(0xe08a4a);
  const mk = (b, par, key) => { const m = new THREE.Mesh(b.geo ? b.geo() : b, CM[key]); m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; par.add(m); return m; };
  const joint = (par, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); par.add(g); return g; }, sph = (b, x, y, z, r, c, ry = r, rz = r) => b.add(new THREE.SphereGeometry(1, 22, 16), M4(x, y, z, 0, 0, 0, r, ry, rz), c);
  const root = body.root = joint(player, 0, 0, 0), hip = body.hip = joint(root, 0, .27, 0);
  // 胴：すそが少し広がったTシャツ
  let b = new Build(); const cv = new THREE.SplineCurve([[0, -.03], [.12, -.032], [.166, -.036], [.17, -.024], [.163, .04], [.150, .12], [.138, .19], [.115, .25], [.076, .292], [.05, .306], [0, .31]].map(p => new THREE.Vector2(...p))).getPoints(90);
  b.add(new THREE.LatheGeometry(cv, 40), M4(0, 0, 0, 0, 0, 0, 1, 1, .86), v => (v.y > .095 && v.y < .15) ? band : v.y < -.026 ? mix(shirt, C(0x8a2c22), .3) : shirt); b.add(new THREE.TorusGeometry(.066, .014, 8, 26), M4(0, .294, .002, Math.PI / 2 - .08, 0, 0, 1.08, 1, 1), band); mk(b, hip, 'cloth');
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
  { const y = -.255, z = Math.sqrt(1 - y * y), q = headF(0, y, z); sph(b, 0, HY + q[1] * HR, q[2] * HR + .004, .034, C(SKINS[L.skin][1]), .025, .024); } mk(b, hd, 'skin');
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
const PU = { tC: { value: null }, tD: { value: null }, tB: { value: null }, tG: { value: null }, px: { value: new THREE.Vector2() }, foc: { value: 15 }, nr: { value: 0 }, fr: { value: 0 }, bl: { value: 8 }, gd: { value: new THREE.Vector2() }, exp_: { value: 1 }, tm: { value: 0 }, bloom: { value: .1 }, sat: { value: 1 }, vig: { value: 0 }, time: U.uTime, zf: { value: 90 }, star: { value: 0 }, asp: sky.material.uniforms.asp };
const fs = f => new THREE.ShaderMaterial({ uniforms: PU, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u;void main(){u=position.xy*.5+.5;gl_Position=vec4(position.xy,0.0,1.0);}', fragmentShader: `varying vec2 u;uniform sampler2D tC,tD,tB,tG;uniform vec2 px,gd;uniform float foc,nr,fr,bl,exp_,tm,bloom,sat,vig,time,zf,star,asp;
  float lz(vec2 p){float d=texture2D(tD,p).r;return zf/(zf-d*(zf-1.0));}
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
help.textContent = touchDev ? '画面をスライドして歩く（大きく動かすと走る）' : 'WASD / 矢印キーで歩く　Shiftで走る';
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
   17. 動き（歩き方・走り方は見本と同じ）
   ============================================================ */
const RAD = .27, DIRS = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
function collide() {
  const cols = ROOM ? ROOM.cols : colliders;
  for (let it = 0; it < 3; it++) {
    if (!ROOM) for (const n of npcs) if (n.on && Math.abs(n.y - P.y) < .8) { const dx = P.x - n.x, dz = P.z - n.z, d = Math.hypot(dx, dz), r = .30 + RAD; if (d < r && d > 1e-5) { P.x += dx / d * (r - d); P.z += dz / d * (r - d); } }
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
function stepPlayer(dt) {
  let ix = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0), iz = (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0), mag = Math.hypot(ix, iz), run = keys.has('s'); if (!canMove()) mag = 0;
  if (mag) { ix /= mag; iz /= mag; mag = 1; } else if (stick.id !== null && canMove()) { mag = Math.hypot(stick.x, stick.y); if (mag > .18) { ix = stick.x / mag; iz = stick.y / mag; run = mag > .92; mag = clamp((mag - .1) / .7, .35, 1); } else mag = 0; }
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
  tilt = lerp(tilt, hid ? 1.02 : .5, 1 - Math.exp(-dt * 3.2));
  const asp = camera.aspect, port = clamp((1.15 - asp) / .65, 0, 1), dist = lerp(15.2, 17.5, port), k = camInit ? 1 - Math.exp(-dt * 7) : 1; const ky = camInit ? 1 - Math.exp(-dt * 5) : 1; if (!camInit) { tilt = hid ? 1.02 : .5; camD = dist; } camInit = true;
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
  const w = innerWidth, h = innerHeight, sk = [w, h, quality].join(); sizeDirty = false; if (sk === sizeKey) return; sizeKey = sk; renderer.setPixelRatio(quality); renderer.setSize(w, h, false); RW = canvas.width; RH = canvas.height; camera.aspect = w / h; camera.fov = lerp(30, 38, clamp((1.15 - w / h) / .65, 0, 1)); camera.updateProjectionMatrix(); sky.material.uniforms.asp.value = w / h; recCam.aspect = w / h; recCam.updateProjectionMatrix();
  const s = (r, k) => r.setSize(Math.max(2, Math.round(RW / k)), Math.max(2, Math.round(RH / k))); s(mainRT, 1); halfRT.forEach(r => s(r, 2)); quarRT.forEach(r => s(r, 4)); s(reflRT, 2); WU.uRes.value.set(RW, RH);
}
addEventListener('resize', () => { sizeDirty = true; }); addEventListener('orientationchange', () => setTimeout(() => { sizeDirty = true; }, 250));
const clearC = C(0);
function finish() {
  const w2 = halfRT[0].width, h2 = halfRT[0].height, w4 = quarRT[0].width, h4 = quarRT[0].height;
  PU.tD.value = mainRT.depthTexture; PU.foc.value = focus; pass(mPre, mainRT.texture, halfRT[0], RW, RH); PU.bl.value = S.blur * h2 / 450; pass(mBlur, halfRT[0].texture, halfRT[1], w2, h2);
  pass(mBright, halfRT[0].texture, quarRT[0], w2, h2); PU.gd.value.set(1, 0); pass(mGau, quarRT[0].texture, quarRT[1], w4, h4); PU.gd.value.set(0, 1); pass(mGau, quarRT[1].texture, quarRT[0], w4, h4);
  pass(mPost, halfRT[1].texture, halfRT[0], w2, h2); PU.tB.value = halfRT[0].texture; PU.tG.value = quarRT[0].texture; pass(mFin, mainRT.texture, null, RW, RH);
}
function draw() {
  renderer.setClearColor(clearC, 0);
  if (mode === 'rec' || mode === 'look' || mode === 'room' || mode === 'dream') { gradeIn(); U.uMir.value = 0; const b = U.uBend.value; U.uBend.value = 0; PU.zf.value = 90; renderer.shadowMap.needsUpdate = true; renderer.setRenderTarget(mainRT); renderer.clear(); renderer.render(inner(), recCam); finish(); U.uBend.value = b; return; }
  gradeOut();  PU.zf.value = camera.far; const flip = () => { sun.position.y = 2 * WATER - sun.position.y; sun.target.position.y = 2 * WATER - sun.target.position.y; };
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
function stepAmb() { if (!amb || !AC) return; const t = AC.currentTime, set = (g, v) => g.gain.setTargetAtTime(v, t, .25); let s = 0, r = 0, e = 0, f = 0; if (mode === 'play') { if (fire && fire.lit > .05) { f = clamp(1 - Math.hypot(P.x - fire.x, P.z - fire.z) / 9, 0, 1) * fire.lit; if (Math.random() < f * .10) hiss(1800 + Math.random() * 2600, .03 + Math.random() * .04, .05 + Math.random() * .10 * f, 'bandpass', 2); f *= .16; } if (TOD.n > .7 && Math.random() < .012) { const q = 3600 + Math.random() * 900; for (let i = 0; i < 4; i++) tone(q, q * 1.01, .045, .012, 'sine', i * .07); } else if (TOD.n < .2 && TOD.h < 16 && Math.random() < .0022) sfx('bird'); const d = F.sea(P.x, P.z), w = F.riv(P.x, P.z); s = clamp(1 - d / 12, 0, 1) ** 2 * (.13 + .075 * Math.sin(U.uTime.value * .75)); r = clamp(1 - w / 5, 0, 1) * .045; } else if (mode === 'title') s = .08 + .045 * Math.sin(U.uTime.value * .75); else if (mode === 'fly') { e = .55; s = .03; } set(amb.sea, s); set(amb.riv, r); set(amb.eng, e); set(amb.fir, f); }
/* 効果音 */
function tone(f0, f1, d, v, type = 'sine', at = 0) { const t = AC.currentTime + at, o = AC.createOscillator(), e = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(v, t + .006); e.gain.exponentialRampToValueAtTime(.0005, t + d); o.connect(e); e.connect(bus.se); o.start(t); o.stop(t + d + .02); }
function hiss(f, d, v, type = 'bandpass', q = 1, at = 0) { const t = AC.currentTime + at, s = AC.createBufferSource(), l = AC.createBiquadFilter(), e = AC.createGain(); s.buffer = bus.noise; l.type = type; l.frequency.value = f; l.Q.value = q; e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(v, t + .008); e.gain.exponentialRampToValueAtTime(.0005, t + d); s.connect(l); l.connect(e); e.connect(bus.se); s.start(t, Math.random() * 1.5); s.stop(t + d + .02); }
function sfx(n) { if (!AC || AC.state !== 'running' || !bus) return; ({
  move: () => tone(760, 820, .05, .10), ok: () => { tone(660, 670, .09, .16); tone(990, 1000, .14, .15, 'sine', .06); }, back: () => { tone(520, 420, .10, .14); }, open: () => { tone(440, 700, .13, .12); hiss(2400, .09, .05); }, next: () => tone(900, 1150, .045, .09),
  done: () => [72, 76, 79, 84].forEach((m, i) => { tone(hz(m), hz(m), .34, .12, 'triangle', i * .085); }), stamp: () => { tone(190, 70, .13, .4); hiss(900, .07, .18); }, bell: () => { tone(2093, 2090, .8, .10); tone(4180, 4170, .4, .04); }, paper: () => { hiss(3800, .12, .09); hiss(5200, .10, .06, 'bandpass', 1, .07); }, hop: () => tone(330, 720, .20, .15), rustle: () => [0, .11, .22, .34].forEach(a => hiss(2600 + Math.random() * 1500, .13, .17, 'bandpass', .7, a)), drop: () => { tone(260, 130, .09, .20); hiss(700, .06, .10, 'lowpass'); }, pick: () => { tone(620, 940, .07, .14); tone(1240, 1250, .10, .08, 'sine', .07); }, zip: () => { for (let i = 0; i < 9; i++) hiss(1500 + i * 260, .04, .08, 'bandpass', 3, i * .028); }, build: () => { [0, .16, .32].forEach((a, i) => { tone(230 + i * 30, 120, .09, .26, 'triangle', a); hiss(1300, .05, .12, 'bandpass', 1, a); }); },
  fire: () => { hiss(500, 1.1, .34, 'bandpass', .5); hiss(240, .8, .3, 'lowpass', .5, .05); }, cheer: () => { [0, .09, .17, .30, .38, .47].forEach((a, i) => hiss(1500 + (i * 577) % 900, .05, .16, 'bandpass', 1.2, a)); [67, 72, 76, 79].forEach((m, i) => tone(hz(m), hz(m) * 1.01, .28, .07, 'triangle', .06 * i)); }, bird: () => { const q = 2600 + Math.random() * 900; [0, .12, .22].forEach((a, i) => tone(q * (1 + i * .06), q * (1.22 + i * .05), .07, .035, 'sine', a)); },
  land: () => { hiss(420, .10, .20, 'lowpass'); tone(150, 85, .08, .18); }, splash: () => { hiss(1200, .9, .28, 'bandpass', .5); hiss(500, 1.3, .22, 'lowpass', .5, .1); }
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
  const m = int(p.bm, 1, 12, 1); return checkStory(d, { v: 2, isle: d.isle, isleName: typeof d.isleName === 'string' ? [...d.isleName].slice(0, 10).join('') : '', player: { name: (typeof p.name === 'string' ? [...p.name.trim()].slice(0, 8).join('') : '') || 'ななし', bm: m, bd: int(p.bd, 1, DAYS[m - 1], 1), south: bool(p.south), item: int(p.item, 0, ITEMS.length - 1, 0), look: { skin: int(l.skin, 0, SKINS.length - 1, 1), hair: int(l.hair, 0, HSTY.length - 1, 0), hc: int(l.hc, 0, HCOL.length - 1, 0), eye: int(l.eye, 0, EYES.length - 1, 0), ec: int(l.ec, 0, ECOL.length - 1, 0) } }, edits: d.edits && typeof d.edits === 'object' && !Array.isArray(d.edits) ? d.edits : {}, flags: { intro_completed: true, tent_placed: bool(f.tent_placed), first_night_completed: bool(f.first_night_completed), real_time_unlocked: bool(f.real_time_unlocked) }, pos: { x: num(q.x, NaN), z: num(q.z, NaN), dir: num(q.dir, Math.PI) }, opt: { hop: bool(o.hop) }, made: num(d.made, 0) });
}
/* お話の進み具合・持ち物・テントなど（ver0.3から）。前のバージョンのデータは、到着した所からになる */
function checkStory(d, s) {
  const pt = (v, a, b) => Array.isArray(v) && v.length === 2 && v.every(q => typeof q === 'number' && isFinite(q)) && v[0] >= a && v[0] <= b && v[1] >= a && v[1] <= b ? [v[0], v[1]] : null, r = rng(Math.floor(Math.abs(s.made)) % 4294967295 + 11), R = Array.isArray(d.res) ? d.res : [], obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, F1 = s.flags;
  s.story = int(d.story, 0, 5, 0); s.fruit = int(d.fruit, 0, FRUITS.length - 1, 0); s.tent = pt(d.tent, 1, W - 1); s.bed = pt(d.bed, -1, 1); s.shift = int(d.shift, 0, 36500, 0); s.day = int(d.day, -1e6, 1e6, 0);
  s.res = [0, 1].map(i => { const q = obj(R[i]), k = Math.floor(r() * 3), pos = pt(q.pos, 1, W - 1); return { id: int(q.id, 0, 2, k), pos, placed: !!pos && bool(q.placed), try: int(q.try, 0, 1e6, 0) }; });
  s.items = {}; const it = obj(d.items); for (const k in ITEM) { const n = int(it[k], 1, 9999, 0); if (n) s.items[k] = n; } s.trees = {}; const tr = obj(d.trees); for (const k in tr) if (/^\d{1,3}$/.test(k) && Number.isInteger(tr[k])) s.trees[k] = tr[k];
  s.taken = Array.isArray(d.taken) ? [...new Set(d.taken.filter(v => Number.isInteger(v) && v >= 0 && v < 999))] : []; s.drops = Array.isArray(d.drops) ? d.drops.filter(q => Array.isArray(q) && ITEM[q[0]] && (q[0] === 'twig' || q[0] === 'f' + s.fruit) && pt([q[1], q[2]], 1, W - 1)).slice(0, 90).map(q => [q[0], q[1], q[2]]) : [];
  // つじつまの合わない所は、やり直せる段階までもどす
  if (s.story > 1 && !(s.tent && s.res[0].placed && s.res[1].placed)) s.story = 1; if (s.story > 3 && !s.isleName) s.story = 3; if (s.story > 4 && !s.bed) s.story = 4; if (s.story === 0) { s.tent = null; s.res.forEach(q => { q.pos = null; q.placed = false; }); }
  F1.tent_placed = !!s.tent; F1.first_night_completed = F1.real_time_unlocked = s.story > 4; F1.morning = s.story > 4 && bool(obj(d.flags).morning); if (s.story === 1 && !s.tent) s.items.tent = 1; else delete s.items.tent; if (s.story === 4 && !s.bed) s.items.bed = 1; else delete s.items.bed; return s;
}
const unpack = s => { try { const o = JSON.parse(s); if (!o || o.h !== hashS(o.d)) return null; return checkSave(JSON.parse(o.d)); } catch (_) { return null; } };
const pack = d => { const s = JSON.stringify(d); return JSON.stringify({ app: 'mujin', h: hashS(s), d: s }); };
function loadSave() { try { return unpack(localStorage.getItem(SK_)) || unpack(localStorage.getItem(SB_)); } catch (_) { return null; } }
let noStore = false; function writeSave() { if (!save || resetting) return false; if (mode === 'play') { const h = hop; save.pos = h ? { x: h.x, z: h.z, dir: P.dir } : { x: +P.x.toFixed(2), z: +P.z.toFixed(2), dir: +P.dir.toFixed(2) }; } try { const old = localStorage.getItem(SK_), s = pack(save); if (old === s) return true; if (old && unpack(old)) localStorage.setItem(SB_, old); localStorage.setItem(SK_, s); return true; } catch (_) { if (!noStore) { noStore = true; toast('この端末ではセーブできませんでした。「書き出し」で残せます'); } return false; } }
let resetting = false; const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], ITEMS = ['ふかふかの寝ぶくろ', 'あかるいランタン', '山もりのおやつ', '読みかけのマンガ'];
try { const v = JSON.parse(localStorage.getItem(VO_)); if (v) { vol.bgm = clamp(num(v.bgm, .7), 0, 1); vol.se = clamp(num(v.se, .8), 0, 1); } } catch (_) {}
addEventListener('pagehide', writeSave); document.addEventListener('visibilitychange', () => { if (document.hidden) writeSave(); }); setInterval(() => { if (roaming() && !uiLock) writeSave(); }, 10000);

/* ============================================================
   21. 会話ボックスと画面の部品
   ============================================================ */
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h !== undefined) e.innerHTML = h; return e; }, wait = ms => new Promise(r => setTimeout(r, ms)), show = (q, on) => $(q).classList.toggle('on', on), btn = (t, c, fn) => { const b = el('button', c, t); b.type = 'button'; b.addEventListener('click', fn); return b; };
const WHO = { a: { n: 'コムギ', c: '#f0a040', f: 560, i: 0 }, b: { n: 'キナコ', c: '#e8876a', f: 690, i: 1 }, c: { n: 'ユズル', c: '#c9964a', f: 300 }, h: { n: '', c: '#5aa6d8', f: 460 }, s: { n: '', c: '#d8607e', f: 600 }, p: { n: 'ポロン', c: '#7f8fd0', f: 380 } };
const actorOf = w => w === 'a' ? foxes[0] : w === 'b' ? foxes[1] : w === 'p' ? poron : CAST[w] ? CAST[w].g : null; let talkTap = null;
$('#talk').addEventListener('click', () => { if (talkTap) talkTap(); }); addEventListener('keydown', e => { if ((e.code === 'Enter' || e.code === 'Space') && talkTap && !e.repeat) { e.preventDefault(); talkTap(); } });
canvas.addEventListener('click', () => { if (talkTap) talkTap(); });
/* text の *…* は色つき。echo は、もうひとりが小さい声でくり返す分 */
async function say(w, text, echo, hold) {
  const W0 = WHO[w], box = $('#txt'), tag = $('#who'); box.innerHTML = ''; tag.style.display = W0 ? '' : 'none'; if (W0) { tag.textContent = W0.n; tag.style.background = W0.c; } show('#talk', true); $('#talk').classList.remove('wait'); const list = []; let hl = false, word = null;
  const put1 = (s, small, voiceW) => { for (const ch of s) { if (ch === '*') { hl = !hl; continue; } if (ch === '\n') { box.append(el('br')); continue; } const q = el('span', (small ? 'sm ' : '') + (hl ? 'hl' : '')); q.textContent = ch; q.style.opacity = 0; if (small) { if (!word || !word.small) { word = el('span', 'w'); word.small = true; box.append(word); } word.append(q); list.push([q, voiceW, ch]); continue; } if (!word || small !== word.small) { word = el('span', 'w'); word.small = small; box.append(word); } word.append(q); list.push([q, voiceW, ch]); if (/[、。！？… 　]/.test(ch)) word = null; else if (word.childNodes.length > 5) word = null; } }; put1(text, false, w); if (echo) { put1('　' + '…' + echo, true, w === 'a' ? 'b' : 'a'); }
  let fast = false; talkTap = () => { fast = true; }; let n = 0;
  for (const [q, vw, ch] of list) { q.style.opacity = 1; const v = WHO[vw]; if (!fast) { if (v && !/[、。！？…「」　 ]/.test(ch)) { if (n++ % 2 === 0) voice(v.f, ch); const m = actorOf(vw); if (m) m.userData.talk = .16; } await wait(/[。！？]/.test(ch) ? 190 : /[、…]/.test(ch) ? 110 : 36); } }
  if (hold) { talkTap = null; return; } $('#talk').classList.add('wait'); await new Promise(r => { talkTap = r; }); talkTap = null; $('#talk').classList.remove('wait'); sfx('next');
}
const hush = () => { show('#talk', false); talkTap = null; };
function ask(opts) { return new Promise(r => { const a = $('#ask'); a.innerHTML = ''; opts.forEach((t, i) => a.append(btn(t, '', () => { sfx('ok'); a.classList.remove('on'); r(i); }))); a.classList.add('on'); sfx('open'); if (!touchDev) a.firstChild.focus(); }); }
function panel(cls) { const p = $('#panel'); p.innerHTML = ''; p.className = 'on ' + (cls || ''); return p; } const closePanel = () => { $('#panel').className = ''; };
async function fade(on, txt) { $('#fade p').textContent = txt || ''; $('#fade').classList.toggle('on', on); await wait(on ? 620 : 100); }
let toastT = 0; function toast(t, ms = 3600) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms); }

/* ============================================================
   22. 受付（情報登録と島えらび）
   ============================================================ */
const reg = { name: '', bm: 1, bd: 1, look: { ...LOOK0 }, south: false, item: 0, isle: -1 };
function askName() { return new Promise(r => { const p = panel('card'), f = el('form'), i = el('input'); f.append(el('h2', '', 'お名前カード'), i, el('small', '', '8文字まで')); i.type = 'text'; i.value = reg.name; i.placeholder = 'なまえ'; i.maxLength = 16; i.autocomplete = 'off'; i.enterKeyHint = 'done'; i.setAttribute('aria-label', 'なまえ'); const b = el('button', 'main', 'これでOK'); b.type = 'submit'; const chk = () => { b.disabled = !i.value.trim(); }; i.addEventListener('input', chk); chk(); f.append(b); f.addEventListener('submit', e => { e.preventDefault(); const v = [...i.value.trim()].slice(0, 8).join(''); if (!v) return; reg.name = v; i.blur(); sfx('stamp'); closePanel(); scrollTo(0, 0); r(); }); p.append(f); setTimeout(() => { if (!touchDev) i.focus(); }, 60); }); }
function askBirth() { return new Promise(r => { const p = panel('card'), f = el('div'), m = el('select'), d = el('select'), row = el('div', 'row'); m.setAttribute('aria-label', '月'); d.setAttribute('aria-label', '日'); for (let i = 1; i <= 12; i++) m.append(new Option(i, i)); const days = () => { const v = Math.min(+d.value || reg.bd, DAYS[m.value - 1]); d.innerHTML = ''; for (let i = 1; i <= DAYS[m.value - 1]; i++) d.append(new Option(i, i)); d.value = v; }; m.value = reg.bm; days(); m.addEventListener('change', () => { days(); sfx('move'); }); d.addEventListener('change', () => sfx('move')); row.append(m, el('span', '', '月'), d, el('span', '', '日')); f.append(el('h2', '', 'お誕生日'), row, btn('これでOK', 'main', () => { reg.bm = +m.value; reg.bd = +d.value; sfx('stamp'); closePanel(); r(); })); p.append(f); }); }
const lookYaw = { v: 0, to: .25 };
function askLook() { return new Promise(async r => {
  await fade(true); hush(); mode = 'look'; recS.add(player); player.position.set(BOOTH, .08, 0); player.visible = true; dressPlayer(reg.look); uShade.value = 0; lookYaw.v = 0; lightRec(BOOTH); await fade(false); const p = panel('look'), L = reg.look, box = el('div', 'scroll');
  const row = (t, key, n, fn) => { const g = el('div', 'opts'); for (let i = 0; i < n; i++) { const b = btn('', '', () => { if (L[key] === i) return; L[key] = i; [...g.children].forEach((c, k) => { c.classList.toggle('on', k === i); c.setAttribute('aria-pressed', k === i); }); sfx('move'); dressPlayer(L); }); fn(b, i); b.classList.toggle('on', L[key] === i); b.setAttribute('aria-pressed', L[key] === i); g.append(b); } box.append(el('h3', '', t), g); };
  row('はだ', 'skin', SKINS.length, (b, i) => { b.className = 'dot'; b.style.background = SKINS[i][0]; b.setAttribute('aria-label', 'はだの色' + (i + 1)); }); row('かみがた', 'hair', HSTY.length, (b, i) => { b.className = 'pill'; b.textContent = HSTY[i].n; }); row('かみの色', 'hc', HCOL.length, (b, i) => { b.className = 'dot'; b.style.background = `linear-gradient(145deg,#${C(HCOL[i][1]).getHexString()},#${C(HCOL[i][0]).getHexString()})`; b.setAttribute('aria-label', 'かみの色' + (i + 1)); });
  row('目', 'eye', EYES.length, (b, i) => { b.className = 'pill'; b.textContent = ['まんまる', 'たれ目', 'つり目', 'ねむそう', 'てんてん'][i]; }); row('目の色', 'ec', ECOL.length, (b, i) => { b.className = 'dot'; b.style.background = `linear-gradient(180deg,${ECOL[i][0]},${ECOL[i][2]})`; b.setAttribute('aria-label', '目の色' + (i + 1)); });
  const ft = el('div', 'foot'); ft.append(btn('うしろを見る', 'sub', () => { lookYaw.to = lookYaw.to > 1 ? .25 : Math.PI + .3; sfx('move'); }), btn('これでOK', 'main', async () => { sfx('done'); closePanel(); await fade(true); mode = 'rec'; lightRec(0); await fade(false); r(); })); p.append(el('h2', '', '写真をとるよ！'), box, ft);
}); }
function askIsle(ids) { return new Promise(r => {
  const list = () => { const p = panel('isles'), g = el('div', 'grid scroll'); p.append(el('h2', '', 'どの島にする？'), g); ids.forEach((id, i) => { const c = el('canvas'); drawMap(c, id, 3); const b = btn('', 'isle', () => { sfx('paper'); big(id, i); }); b.append(c, el('span', '', ISLES[id].n)); g.append(b); }); };
  const big = (id, i) => { const p = panel('isles big'), c = el('canvas'); drawMap(c, id, 8); c.setAttribute('role', 'img'); c.setAttribute('aria-label', ISLES[id].n + 'の地図'); const T = makeIsle(id), info = el('div', 'info'), n = f => { let s = 0; for (let k = 0; k < W * D; k++) if (f(k)) s++; return s; }; const hi = n(k => T.lev[k]), wt = [ISLES[id].r.filter(q => q.p[q.p.length - 1][0] < 0 || q.p[q.p.length - 1][0] > 80 || q.p[q.p.length - 1][1] > 64).length + ISLES[id].r.filter(q => q.p[0][0] < 0).length][0]; info.append(el('div', 'leg', '' + [['#e8843c', '案内所', ''], ['#3f86c4', '空港', ''], ['#80ba5c', '低い草地', 'q'], ['#60a04e', '高台', 'q'], ['#468644', 'もっと高い所', 'q'], ['#60bede', '川と池', 'q'], ['#f3e2ac', '砂浜', 'q']].map(([c1, n1, k]) => `<span><i class="${k}" style="background:${c1}"></i>${n1}</span>`).join('')), el('p', '', [`河口 ${wt}か所`, `池 ${ISLES[id].pond.length}つ`, `滝 ${T.falls.length}つ`, `高台 ${hi > 900 ? '広い' : hi > 650 ? 'ふつう' : 'せまい'}`].map(q => `<span>${q}</span>`).join(''))); const ft = el('div', 'foot'); ft.append(btn('ほかの島を見る', 'sub', () => { sfx('back'); list(); }), btn('この島にする', 'main', () => { sfx('stamp'); closePanel(); reg.isle = id; r(); })); const w = el('div', 'mapw'); w.append(c); p.append(el('h2', '', ISLES[id].n), w, info, ft); void i; };
  sfx('paper'); list();
}); }
async function reception() {
  await fade(true); await fontReady; buildReception(); lightRec(0); mode = 'rec'; resize(); document.body.classList.remove('titled'); show('#title', false); playSong('rec'); await wait(350); await fade(false); await wait(500); sfx('bell');
  const h = new Date().getHours(), hi = h >= 5 && h < 11 ? 'おはようございます！' : h < 18 && h >= 11 ? 'こんにちは！' : 'こんばんは！';
  await say('a', hi + '\nこもれび開発の *島ぐらし受付* へ、ようこそ！', 'ようこそ！'); await say('b', 'わたしはキナコ。こっちは、ふたごのコムギです。', 'コムギです！');
  await say('a', 'このたびは *はじめての島ぐらし おひっこしパック* に\nお申しこみいただき、ありがとうございます！', 'ございます！'); await say('b', '飛行機も、テントも、のんびりした毎日も、\nぜーんぶ入った、おとくなパックなんですよ。', 'おとくです！');
  for (;;) { await say('a', '今日はこれから、いくつか質問をして、\n移り住む島を決めていただきます。', '決めちゃいます！', true); const k = await ask(['さっそく始める', 'どんな島ぐらし？']); if (!k) break; await say('b', '行き先は、だれも住んでいない小さな島。\n海と川と、たくさんの木があるだけの場所です。', 'なんにもない！'); await say('a', 'だからこそ、何をするかは *ぜんぶ自由*！\n暮らしは、少しずつ自分の手で作っていくんです。', '作っていくんです！'); }
  for (;;) { await say('b', 'では最初に、お名前を教えてください！', 'ください！', true); await askName(); await say('a', `*${esc(reg.name)}* さん、でよろしいですか？`, 'よろしいですか？', true); if (!(await ask(['うん、そうだよ', '書き直す']))) break; }
  foxes.forEach(f => { f.userData.smile = 1.2; }); await say('a', `${esc(reg.name)}さん！ すてきなお名前ですね。`, 'すてき！');
  for (;;) { await say('b', 'お誕生日は、いつですか？\n当日はお祝いしたいので、ぜひ！', 'ぜひ！', true); await askBirth(); await say('b', `*${reg.bm}月${reg.bd}日* ですね？`, '合ってます？', true); if (!(await ask(['合ってるよ', '直したい']))) break; }
  await say('a', '次は、島民カードにのせるお写真です！\nあちらで、身だしなみをどうぞ。', 'どうぞどうぞ！'); for (;;) { await askLook(); await say('b', 'わあ、とってもいい写真！\nこれでカードを作りますね。', '作りますね！', true); if (!(await ask(['おねがい！', 'とり直す']))) break; }
  await say('a', 'お住まいは、*北半球* と *南半球* のどちらですか？\n島の季節を、そちらに合わせます。', '合わせます！', true); reg.south = (await ask(['北半球（日本など）', '南半球'])) === 1;
  await say('b', 'さあ、いよいよ島えらびです！\n今日ご案内できるのは、*この4つ*。', 'この4つ！'); const ids = drawFour();
  for (;;) { hush(); await askIsle(ids); await say('a', `*${ISLES[reg.isle].n}* の地形ですね！\n一度決めると、あとから変えられません。いいですか？`, 'いいですか？', true); if (!(await ask(['ここに決めた！', 'もう一度見る']))) break; }
  foxes.forEach(f => { f.userData.smile = 1.4; }); sfx('done'); await say('b', 'いい島をえらびましたね！\n川も崖も、歩くのが楽しみです。', '楽しみです！'); await say('a', '最後に、ちょっとした質問です。\nもし島に *ひとつだけ* 持っていくなら？', 'ひとつだけ！', true); reg.item = await ask(ITEMS);
  await say('b', `『${ITEMS[reg.item]}』！\n${['どこでもぐっすり、だいじですよね。', '夜もこわくない、かしこい選択です。', 'わけてもらえると、うれしいです。', '続き、気になりますもんね。'][reg.item]}`, reg.item === 2 ? 'ください！' : 'なるほど！'); await say('a', 'あ、これは *ただのアンケート* なので、\n実際の荷物にはなりません。', 'なりません！');
  await say('b', 'これで受付は完了です！\n飛行機の準備も、ばっちりですよ。', 'ばっちり！'); await say('a', `それでは ${esc(reg.name)}さん、\nいってらっしゃいませ！`, 'ませ！'); hush();
  save = checkSave({ isle: reg.isle, player: { name: reg.name, bm: reg.bm, bd: reg.bd, south: reg.south, item: reg.item, look: reg.look }, fruit: Math.random() * FRUITS.length | 0, made: Date.now() }); stopSong(); await depart();
}
const esc = s => s.replace(/\*/g, '＊');

/* ============================================================
   23. 飛行機と到着
   ============================================================ */
const fly = { t: 0, on: false, path: null, done: null }, T0 = 16.5;
function flyView(on) { wide = on ? 1 : 0; camera.far = on ? 640 : 90; U.uBend.value = on ? 0 : .0078; const a = on ? 80 : S.fn, b = on ? 420 : S.ff; scene.fog.near = a; scene.fog.far = b; WU.uFog.value.set(a, b); PU.fr.value = on ? 0 : S.far; camera.updateProjectionMatrix(); }
async function depart() {
  await fade(true, '島へ向かっています…'); world.add(player); if (titlePlane) { world.remove(titlePlane); titlePlane = null; } await wait(60); await buildIsle(save.isle, t => { $('#fade p').textContent = t; }); dressIsle(); writeSave();
  dressPlayer(save.player.look); player.visible = false; const h = planeObj.userData.home, { x: ax, z: az } = ISLE.air; fly.path = new THREE.CatmullRomCurve3([V3(ax - 62, 15, az + 78), V3(ax - 44, 15.5, az + 58), V3(ax - 22, 13, az + 44), V3(ax - 2, 8, az + 36), V3(h.x - .3, 2.6, h.z + 24), V3(h.x, WATER + .02, h.z + 11), V3(h.x, h.y, h.z)], false, 'centripetal'); fly.t = 0; fly.splash = false; flyView(true); mode = 'fly'; stepFly(0); draw(); $('#cap').textContent = ''; show('#skip', true); await fade(false);
  await new Promise(r => { fly.done = r; }); show('#skip', false); show('#cap', false); await fade(true); flyView(false); planeObj.position.copy(h); planeObj.rotation.set(0, Math.PI, 0); enterPlay(true); uiLock = 1; await wait(200); await fade(false); sfx('done'); toast(`${save.player.name}さん、島に到着！`, 2600); await wait(2900); await fade(true, 'みんなで 広場へ…'); await talkScene(orientation);
}
$('#skip').addEventListener('click', () => { if (skipFn) { sfx('ok'); const s = skipFn; skipFn = null; s(); return; } if (fly.done) { sfx('ok'); const d = fly.done; fly.done = null; d(); } });
function stepFly(dt) {
  fly.t += dt; const a = clamp(fly.t / T0, 0, 1), u = a < .75 ? a * 1.06 : .795 + (1 - Math.pow(1 - (a - .75) / .25, 1.7)) * .205, p = fly.path.getPointAt(Math.min(1, u)), d = fly.path.getTangentAt(Math.min(.999, u)), pl = planeObj, t = U.uTime.value; const yaw = a > .93 ? Math.PI : Math.atan2(d.x, d.z); let dy = (yaw - pl.rotation.y) % 6.2832; if (dy > Math.PI) dy -= 6.2832; if (dy < -Math.PI) dy += 6.2832; pl.rotation.order = 'YXZ'; pl.rotation.y = dt ? pl.rotation.y + dy * (1 - Math.exp(-dt * 3)) : yaw; pl.rotation.x = -Math.asin(clamp(d.y, -1, 1)) * .55 * (p.y > .5 ? 1 : 0); pl.rotation.z = lerp(pl.rotation.z, clamp(-dy * 2.2, -.5, .5), dt * 2); pl.position.copy(p); if (p.y > 2) pl.position.y += Math.sin(t * 1.3) * .12; pl.userData.prop.rotation.z += dt * lerp(26, 5, sstep(.85, 1, a));
  const { x: ax, z: az } = ISLE.air, tg = V3(), c = camera.position; if (a < .34) { const k = a / .34; c.set(p.x - 6.5 + k * 3, p.y + 1.6 + k * 1.2, p.z + 9 - k * 1); tg.set(p.x + 1.5, p.y + .6, p.z - 2); } else if (a < .68) { const k = (a - .34) / .34; c.set(p.x - d.x * 13 - 3, p.y + 6.5 - k * 1.5, p.z - d.z * 13 + 5); tg.set(lerp(p.x, 56, .35), p.y * .55, lerp(p.z, 50, .35)); } else { c.set(ax - 9, 2.6, az + 21.5); tg.set(p.x, p.y + 1.3, p.z); }
  if (camera.aspect < .9 && a < .68) c.sub(tg).multiplyScalar(1.55).add(tg);
  const v = c.distanceTo(tg); camera.lookAt(tg); camera.updateMatrixWorld(); U.uBendZ.value = c.z - 10; focus = v; U.uPlayer.value.set(-99, 0, -99); aimSun(p.x, p.y, p.z - 2); stepCull(p.x, p.z);
  if (a > .885 && !fly.splash) { fly.splash = true; sfx('splash'); } if (p.y < .1 && a < .985) { const q = Math.random(); if (q < dt * 26) puff(p.x + (Math.random() < .5 ? -.95 : .95), WATER + .02, p.z + 1.2); }
  const cp = a < .03 ? '' : a < .32 ? 'こもれび航空をご利用いただき、ありがとうございます' : a < .36 ? '' : a < .66 ? 'まもなく、左前方に島が見えてまいります' : a < .72 ? '' : a < .95 ? '着水します。ベルトをおしめください' : ''; const e = $('#cap'); if (cp) e.textContent = cp; e.classList.toggle('on', !!cp && !!fly.done); if (a >= 1 && fly.done) { const q = fly.done; fly.done = null; q(); }
}
function enterPlay(fresh) {
  const { x: ax, z: az } = ISLE.air; P.lv = 0; let ok = false; if (!fresh && isFinite(save.pos.x) && isFinite(save.pos.z)) { const q = freeAt(save.pos.x, save.pos.z); if (q >= 0) { P.x = save.pos.x; P.z = save.pos.z; P.lv = q; P.dir = save.pos.dir; ok = true; } } if (!ok) { P.x = ax + 1.0; P.z = az + 7.4; P.dir = Math.PI; } P.vx = P.vz = 0; P.snap = true; flyOK = save.opt.hop; world.add(player); player.visible = true; mode = 'play'; camInit = false; flyView(false); show('#title', false); document.body.classList.remove('titled'); show('#menuBtn', true); warmUp(); if (!fresh) help.classList.remove('off'); hudDirty = true; playSong(songFor()); writeSave();
}

/* ============================================================
   24. メニュー
   ============================================================ */
function openMenu() { if (uiLock || !roaming()) return; uiLock = 1; release(); sfx('open'); writeSave(); const p = panel('card menu'), f = el('div', 'scroll'); const close = () => { closePanel(); uiLock = 0; sfx('back'); }; const sl = (t, k) => { const l = el('label', 'sl', `<span>${t}</span>`), i = el('input'); i.type = 'range'; i.min = 0; i.max = 100; i.value = Math.round(vol[k] * 100); i.addEventListener('input', () => { vol[k] = i.value / 100; setVol(); try { localStorage.setItem(VO_, JSON.stringify(vol)); } catch (_) {} }); i.addEventListener('change', () => sfx('ok')); l.append(i); return l; };
  const hopB = el('label', 'ck'), ci = el('input'); ci.type = 'checkbox'; ci.checked = flyOK; ci.addEventListener('change', () => { flyOK = save.opt.hop = ci.checked; sfx('ok'); writeSave(); }); hopB.append(ci, el('span', '', '川と崖をとびこえる<small>確認用。橋や坂ができるまでの間、向かって歩き続けると向こう側へ行けます</small>'));
  const fi = el('input'); fi.type = 'file'; fi.accept = '.json,application/json'; fi.hidden = true; fi.addEventListener('change', async () => { const q = fi.files[0]; fi.value = ''; if (!q) return; let d = null; try { d = q.size < 5e6 ? unpack(await q.text()) : null; } catch (_) {} if (!d) { sfx('back'); toast('このファイルは読み込めませんでした。今のデータはそのままです'); return; } confirmBox(`『${esc2(d.player.name)}』さんの島（${esc2(d.isleName || ISLES[d.isle].n)}）を読み込みます。今の島は、この島に置きかわります。`, '読み込む', () => { save = d; mode = 'busy'; if (writeSave()) { resetting = true; location.reload(); } else { mode = 'play'; } }); });
  const io = el('div', 'two'); io.append(btn('書き出し', 'sub', () => { writeSave(); const a = el('a'), u = URL.createObjectURL(new Blob([pack(save)], { type: 'application/json' })), t = new Date(); a.href = u; a.download = `mujintou_${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000); sfx('ok'); toast('セーブデータを書き出しました'); }), btn('読み込み', 'sub', () => fi.click()));
  f.append(el('h2', '', 'メニュー'), el('p', 'me', `${esc2(save.player.name)}　／　${esc2(save.isleName || ISLES[save.isle].n)}`), sl('音楽', 'bgm'), sl('効果音', 'se'), hopB, el('h3', '', 'セーブデータ（自動で保存されます）'), io, ...(save.flags.real_time_unlocked ? [btn('次の日へ進む（開発用）', 'sub', nextDay)] : []), btn('最初からやり直す', 'danger', () => confirmBox('今の島とセーブデータを、すべて消します。もとにはもどせません。', '消してやり直す', () => { resetting = true; try { localStorage.removeItem(SK_); localStorage.removeItem(SB_); } catch (_) {} location.reload(); })), fi, btn('とじる', 'main', close)); p.append(f); }
const esc2 = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function confirmBox(t, yes, fn) { sfx('open'); const c = $('#confirm'); c.innerHTML = ''; const b = el('div', 'card'), ft = el('div', 'foot'); ft.append(btn('やめる', 'sub', () => { sfx('back'); c.classList.remove('on'); }), btn(yes, 'danger', () => { c.classList.remove('on'); fn(); })); b.append(el('p', '', t), ft); c.append(b); c.classList.add('on'); }
$('#menuBtn').addEventListener('click', openMenu); addEventListener('keydown', e => { if (e.code === 'Escape' && roaming()) { if ($('#confirm').classList.contains('on')) $('#confirm').classList.remove('on'); else if (uiLock) { if ($('#panel').classList.contains('menu')) { closePanel(); uiLock = 0; sfx('back'); } } else if (placing) { endPlace(); sfx('back'); } else openMenu(); } });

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
    const l = joint(G, s * .092, .2, 0); b = new Build(); b.add(new THREE.CapsuleGeometry(.058, .09, 6, 16), M4(0, -.07, 0), fur); sph(b, 0, -.155, .03, .066, .046, .090, paw); mk(b, l); const a = joint(hip, s * .150, .235, 0); b = new Build(); b.add(new THREE.CapsuleGeometry(.047, .13, 6, 16), M4(0, -.075, 0), v => v.y > -.055 ? sh : fur); sph(b, 0, -.155, .008, .056, .056, .056, paw); mk(b, a); B[s < 0 ? 'aL' : 'aR'] = a; B[s < 0 ? 'lL' : 'lR'] = l;
  }
  // しっぽ
  const tl = B.tail = joint(hip, 0, .02, -.165); b = new Build(); if (sp === 'cat') b.add(surf(16, 26, (u, v) => { const a = -u * 6.283, w = .036 * Math.sqrt(Math.max(0, 1 - Math.pow(v, 9))), cy = v * .10 + v * v * .36, cz = -.24 * Math.sin(v * 2.0); return [Math.cos(a) * w + Math.sin(v * 3) * .05, cy + Math.sin(a) * w * .7, cz + Math.sin(a) * w * .7]; }, true), M4(), v => k.stripe && Math.floor(v.y * 14) % 2 ? C(k.stripe) : v.y > .34 ? belly : fur); else if (sp === 'dog') b.add(surf(16, 18, (u, v) => { const a = -u * 6.283, w = .046 * Math.sqrt(Math.max(0, 1 - Math.pow(v, 6))); return [Math.cos(a) * w, v * .20 + Math.sin(a) * w * .7, -.10 * Math.sin(v * 2.6) + Math.sin(a) * w * .7]; }, true), M4(), v => v.y > .13 ? belly : fur); else if (sp === 'rabbit') sph(b, 0, .02, -.03, .075, .075, .070, belly); else if (sp === 'bear') sph(b, 0, .02, -.02, .058, .055, .05, fur); else sph(b, 0, -.01, 0, .02, .02, .02, fur); mk(b, tl);
  // 頭
  const hd = B.head = joint(hip, 0, .30, 0), HR = .40, HY = .315, hs = new THREE.SphereGeometry(1, 72, 54), HP = hs.attributes.position; for (let i = 0; i < HP.count; i++) { const x = HP.getX(i), y = HP.getY(i), z = HP.getZ(i), ch = Math.exp(-(((y + .30) / .34) ** 2)); let sx = x * (1.06 + ch * .08 * Math.abs(x)), sy = y * .90, sz = z * .93; if (capy) { sx = x * 1.0; sy = y * .92; if (z > 0) { const bp = Math.exp(-((x / .62) ** 4) - (((y + .26) / .46) ** 4)); sz += bp * .34; } } else if (z > 0) { const m = sp === 'dog' ? [.36, .24, .20] : sp === 'bear' ? [.36, .24, .16] : [.32, .20, .11], bp = Math.exp(-((x / m[0]) ** 2) - (((y + .40) / m[1]) ** 2)); sz += bp * m[2]; } HP.setXYZ(i, sx, sy, sz); }
  hs.computeVertexNormals(); { const n = hs.attributes.normal; for (let j = 0; j <= 54; j++) { const a = j * 73, e = a + 72, v = V3(n.getX(a) + n.getX(e), n.getY(a) + n.getY(e), n.getZ(a) + n.getZ(e)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(e, v.x, v.y, v.z); } }
  b = new Build(); b.add(hs, M4(0, HY, 0, 0, 0, 0, HR), C(0xffffff), v => v.z > -.04 ? [v.x / (HR * 1.25) * .5 + .5, (v.y - HY) / (HR * 1.25) * .5 + .5] : [.5, .80]); mk(b, hd, mH);
  b = new Build(); { const nz = capy ? .500 : sp === 'dog' ? .437 : sp === 'bear' ? .424 : .404, ny = HY + (capy ? -.055 : -.115); if (capy) { sph(b, 0, ny, nz - .006, .098, .050, .030, dark); for (const s of [-1, 1]) sph(b, s * .038, ny + .004, nz + .019, .010, .013, .008, C(0x2b1a16)); } else { const w = sp === 'cat' || sp === 'rabbit' ? .030 : .046; b.add(new THREE.SphereGeometry(1, 20, 16), M4(0, ny, nz, .2, 0, 0, w, w * .72, w * .62), C(sp === 'cat' ? 0xe8808a : sp === 'rabbit' ? 0xe98f97 : 0x33211e)); b.add(new THREE.SphereGeometry(1, 10, 8), M4(-w * .25, ny + w * .38, nz + w * .42, 0, 0, 0, w * .30, w * .17, w * .15), C(0xe8d2cc)); } }
  if (capy) { sph(b, .03, HY + .43, -.02, .098, .086, .098, C(0xf6c63c)); sph(b, .03, HY + .512, -.02, .020, .010, .020, C(0x7f8a3a)); leaf(b, LEAF_B, V3(.04, HY + .512, -.02), V3(.8, .35, .3).normalize(), V3(-.2, 1, 0).normalize(), .13, V3(0, 1, 0), C(0x5f9f45), .1, .4); }
  if (k.tuft) for (const [x, len, r, tl2] of [[-.05, .11, .045, -.05], [.0, .15, .05, .03], [.055, .10, .04, .07]]) b.add(surf(14, 12, (u, v) => { const q = u * 6.283, R = r * Math.pow(Math.max(0, 1 - v), .8) * (1 + v * .4); return [Math.cos(q) * R + tl2 * v * v, len * Math.sin(v * 1.9), Math.sin(q) * R * .8]; }, true), M4(x, HY + .335, .04, .35, 0, -x * 5), k.tuft === 1 ? fur : C(k.tuft));
  if (k.hband) b.add(new THREE.TorusGeometry(.372, .030, 10, 60), M4(0, HY + .155, -.005, Math.PI / 2 - .12, 0, 0, 1.03, .92, 1.1), C(k.hband));
  if (k.flower) { for (let i = 0; i < 5; i++) b.add(new THREE.SphereGeometry(1, 14, 10), M4(.285 + Math.cos(i * 1.257) * .044, HY + .275 + Math.sin(i * 1.257) * .044, .165, 0, .5, 0, .036, .036, .017), C(k.flower)); sph(b, .294, HY + .275, .180, .023, .023, .02, C(0xffd34d)); }
  if (k.beret) { sph(b, -.03, HY + .335, -.03, .275, .095, .265, C(k.beret)); cyl(b, -.03, HY + .44, -.03, .012, .016, .06, C(k.beret), 0, .2, 8); } const hm = mk(b, hd); hm.material = lam({ vertexColors: true, side: THREE.DoubleSide }, FUR_O);
  // 耳
  const E = { cat: [.215, .275, .36], rabbit: [.120, .315, .16], bear: [.245, .255, .30], dog: [.315, .215, .12], capy: [.235, .285, .45] }[sp];
  for (const s of [-1, 1]) {
    const e = joint(hd, s * E[0], HY + E[1], -.02); b = new Build(); const ec = C(k.ear || k.fur), ic = C(k.earIn || 0xffc9bd);
    if (sp === 'cat') { const ear = (sc, dz, fr) => surf(24, 20, (u, v) => { const a = -u * 6.283, w = .135 * sc * Math.pow(Math.max(0, 1 - Math.pow(v, 1.25)), .8), d = .060 * sc * Math.pow(Math.max(0, 1 - v), .6) + .010, z = Math.sin(a) * d; return [Math.cos(a) * w, (.245 * v) * (fr ? .82 : 1) + (fr ? .015 : -.03), (z > 0 && !fr ? z * .35 : z) + dz]; }, true); b.add(ear(1, 0), M4(), ec); b.add(ear(.64, .030, 1), M4(0, 0, 0, 0, 0, 0, 1, 1, .42), ic); }
    else if (sp === 'rabbit') { const ear = (sc, dz) => surf(22, 26, (u, v) => { const a = -u * 6.283, w = .078 * sc * Math.pow(Math.max(0, Math.sin(Math.min(1, v * .93 + .07) * 3.1416)), .5) * (.72 + .28 * v), z = Math.sin(a) * w * .5; return [Math.cos(a) * w, -.04 + .47 * v * (sc < 1 ? .88 : 1) + (sc < 1 ? .03 : 0), (z > 0 && sc === 1 ? z * .4 : z) + dz - v * v * .05]; }, true); b.add(ear(1, 0), M4(), ec); b.add(ear(.60, .012), M4(), ic); }
    else if (sp === 'dog') b.add(surf(22, 22, (u, v) => { const a = -u * 6.283, w = .098 * Math.pow(Math.max(0, Math.sin(Math.min(1, v * .90 + .10) * 3.1416)), .5) * (.75 + .35 * v), th = v * 1.5; return [s * (Math.sin(th) * .085 + .02) + Math.sin(a) * .030, .05 - .33 * v * v - v * .02 + Math.cos(a) * .0, Math.cos(a) * w]; }, true), M4(), ec);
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
const ITEM = { twig: { n: '木の枝', u: '本', cat: '素材', diy: true, sell: true, use: false, stack: null }, tent: { n: '自分のテント', u: '', cat: 'たいせつなもの', diy: false, sell: false, use: true, stack: 1 }, bed: { n: '簡易ベッド', u: '', cat: '家具', diy: false, sell: false, use: true, stack: 1 } };
FRUITS.forEach((f, i) => { ITEM['f' + i] = { n: f.n, u: 'こ', cat: '果物', diy: false, sell: true, use: false, stack: null }; });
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
  if (!dropM) { const mk = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, DROPMAX); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.layers.set(LOCAL); m.count = 0; world.add(m); return m; }; dropM = { twig: mk(twigGeo(), matRockA), fr: null }; }
  const fk = save ? save.fruit : 0; if (!dropM.fr || dropM.fk !== fk) { if (dropM.fr) world.remove(dropM.fr); dropM.fr = new THREE.InstancedMesh(fruitGeo(fk, true), matDropF, DROPMAX); dropM.fr.castShadow = dropM.fr.receiveShadow = true; dropM.fr.frustumCulled = false; dropM.fr.layers.set(LOCAL); world.add(dropM.fr); dropM.fk = fk; }
  let a = 0, b = 0; for (const d of drops) { if (d.k === 'twig') { if (a < DROPMAX) dropM.twig.setMatrixAt(a++, M4(d.x, d.y, d.z, d.rx || 0, d.ry, 0, 1.12)); } else if (b < DROPMAX) dropM.fr.setMatrixAt(b++, M4(d.x, d.y + .135, d.z, d.rx || 0, d.ry, 0, 1.05)); } dropM.twig.count = a; dropM.fr.count = b; dropM.twig.instanceMatrix.needsUpdate = dropM.fr.instanceMatrix.needsUpdate = true;
}
const matDropF = lam({ vertexColors: true }, { rim: .3 });
function saveDrops() { save.drops = drops.filter(d => d.src === undefined).map(d => [d.k, +(d.t === undefined ? d.x : d.x1).toFixed(2), +(d.t === undefined ? d.z : d.z1).toFixed(2)]); }
/* 物を落とせる、近くのあいた場所 */
function dropSpot(x, z, r0, r1, lv) { for (let k = 0; k < 60; k++) { const a = .3 + Math.random() * 2.54, r = r0 + Math.random() * (r1 - r0) + k * .012, u = x + Math.cos(a) * r, v = z + Math.sin(a) * r * .8; if (freeAt(u, v) !== lv) continue; if (drops.some(d => Math.hypot((d.x1 || d.x) - u, (d.z1 || d.z) - v) < .42)) continue; return [u, v]; } return [x, z + r0]; }
function shakeTree(i) {
  const t = TREES[i], T = allTrees[i]; act('shake', .75); shakes.push({ T, t: 0 }); sfx('rustle'); for (let k = 0; k < 3; k++) puff(t[0] + (Math.random() - .5) * 1.4, t[5] + 1.5 + Math.random() * .8, t[1] + .9);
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
function pickDrop(d) { const i = drops.indexOf(d); if (i < 0) return; drops.splice(i, 1); if (d.src !== undefined) save.taken.push(d.src); gain(d.k, 1); saveDrops(); act('pick', .42); sfx('pick'); drawDrops(); const I = ITEM[d.k]; toast(`${I.n}をひろった（${have(d.k)}${I.u}）`, 1500); writeSave(); }
/* しぐさ（ひろう・ゆらす・よろこぶ） */
let acting = null; function act(n, T) { acting = { n, t: 0, T }; }
function stepAct(dt) { if (!acting) return; const a = acting; a.t += dt; const k = Math.sin(Math.min(1, a.t / a.T) * Math.PI); if (a.n === 'pick') { body.root.rotation.x = .55 * k; body.root.position.y = -.07 * k; body.legL[1].rotation.x = body.legR[1].rotation.x = .5 * k; body.armL[0].rotation.x = body.armR[0].rotation.x = -1.0 * k; } else if (a.n === 'shake') { const s = Math.sin(a.t * 34) * .12 * k; body.armL[0].rotation.set(-1.45 * k + s, 0, -.12); body.armR[0].rotation.set(-1.45 * k - s, 0, .12); body.root.rotation.x = .12 * k; } else if (a.n === 'joy') { body.armL[0].rotation.set(0, 0, -.34 - 2.3 * k); body.armR[0].rotation.set(0, 0, .34 + 2.3 * k); body.root.position.y = Math.abs(Math.sin(a.t * 7)) * .16 * k; } if (a.t >= a.T) acting = null; }
/* 日付が変わった時の処理（朝5時）。これから建設・引っ越しなどもここに足す */
function daily(force) {
  if (!save.flags.real_time_unlocked) return false; const k = dayKey(); if (k === save.day && !force) return false; const fwd = k > save.day; save.day = k; if (!fwd) return false;
  for (const i in save.trees) if (k - save.trees[i] >= FRUIT_DAYS) delete save.trees[i];
  save.taken = []; save.drops = save.drops.slice(-40); setDrops(); clearTwigs(); writeSave(); return true;
}
function clearTwigs() { const n = drops.length; for (let i = n - 1; i >= 0; i--) { const d = drops[i]; if (d.src !== undefined && tents.some(t => Math.abs(d.x - t.x) < 1.7 && d.z - t.z > -1.6 && d.z - t.z < 2.7)) { drops.splice(i, 1); save.taken.push(d.src); } } if (drops.length !== n) drawDrops(); }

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
const plateMat = t => lam({ map: signTex(256, 104, (g, w, h) => { g.fillStyle = '#fff6e0'; rr(g, 2, 2, w - 4, h - 4, 18); g.fill(); g.fillStyle = '#6b4c30'; g.textAlign = 'center'; g.textBaseline = 'middle'; let s = 62; do { g.font = `800 ${s}px ` + FONT; s -= 4; } while (g.measureText(t).width > w - 30 && s > 20); g.fillText(t, w / 2, h / 2 + 4); }), transparent: true, alphaTest: .4 }, {});
/* テントを島に立てる（kind＝だれのテントか） */
function putTent(kind, x, z, name, grow) {
  const g = new THREE.Group(), y = groundY(x, z); g.position.set(x, y, z); world.add(g); const m = put(g, tentShape(kind), matProp2, true, true), pl = put(g, new THREE.PlaneGeometry(.50, .20).translate(-.98, .52, 1.28 + .24 + .032), plateMat(name), false, true, LOCAL); const t = { kind, g, x, z, y, grow: grow ? 0 : 1 };
  blocks.push(t.block = [x - 1.42, z - 1.36, x + 1.42, z + 1.24]); colliders.push([x + .98, z + 1.48, .10], [x - .98, z + 1.50, .24]); fadeables.push({ x, z: z + .5, y, f: 1, w: 1.9, parts: [m, pl] }); lamps.push({ x: x + .80, y: y + .85, z: z + 1.62, r: 4.6, c: [.95, .56, .22], tent: 1 }); tents.push(t); hidePlants(x - 1.75, z - 1.6, x + 1.75, z + 2.3); reachMap = null; if (grow) { g.scale.setScalar(.01); for (let i = 0; i < 12; i++) puff(x + Math.cos(i * .52) * 1.7, y, z + Math.sin(i * .52) * 1.5); } return t;
}
function hidePlants(x0, z0, x1, z1) { const z = M4(0, -50, 0, 0, 0, 0, .001); PLANTS.forEach(p => { if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1) { p.m.setMatrixAt(p.i, z); p.m.instanceMatrix.needsUpdate = true; } }); }
function stepTents(dt, cx, cz) { for (const t of tents) { t.g.visible = wide || (Math.abs(t.x - cx) < 26 && t.z > cz - 34 && t.z < cz + 12); if (t.grow < 1) { t.grow = Math.min(1, t.grow + dt / .55); const a = t.grow, s = 1 + 2.4 * Math.pow(a - 1, 3) + 1.4 * Math.pow(a - 1, 2); t.g.scale.set(lerp(1, s, .7), Math.max(.01, s), lerp(1, s, .7)); } } }
/* そこに立てられるか。理由の文も返す（''＝OK） */
function tentBad(x, z) {
  const T = ISLE, P0 = T.plaza; if (x < 6 || z < 6 || x > W - 6 || z > D - 6) return 'そこには立てられないよ'; if (Math.abs(x - P0.x) < 6.5 + 2.2 && z > P0.z - 5 - 2.6 && z < P0.z + 5 + 2.2) return '広場は、みんなの場所だから あけておこう';
  for (let v = -1.7; v <= 2.4; v += .41) for (let u = -1.75; u <= 1.76; u += .35) { const a = x + u, b = z + v; if (fld(T.S1, a, b) > .35 || fld(T.g0, a, b) < .9) return '平らな草地を えらぼう'; if (F.wat(a, b) < .35 || F.edge(a, b) < .30) return '水やがけに 近すぎるよ'; if (zone(a, b) !== 0) return 'ほかの物と ぶつかっているよ'; }
  for (const c of colliders) { const dx = Math.max(Math.abs(c[0] - x) - 1.6, 0), dz = Math.max(Math.abs(c[1] - z - .25) - 1.85, 0); if (Math.hypot(dx, dz) < c[2] + .06) return '木や岩に ぶつかっているよ'; } if (drops.some(d => d.src === undefined && Math.abs(d.x - x) < 1.6 && Math.abs(d.z - z) < 1.7)) return '落ちている物を 先にひろおう'; for (const t of tents) if (Math.abs(t.x - x) < 3.7 && Math.abs(t.z - z) < 4.7) return 'ほかのテントに 近すぎるよ';
  return '';
}
/* 立てた時に、道や、ほかの人のテントまで行けなくなったりしないか */
function tentBlocks(x, z) { const n0 = reachable().count, A = ISLE.air, b = [x - 1.42, z - 1.36, x + 1.42, z + 1.24]; blocks.push(b); reachMap = null; const m = reachable(), ok = m.count > n0 - 60 && canReach(A.x, A.z - 5.9) && canReach(x, z + 2) && tents.every(t => canReach(t.x, t.z + 2)); blocks.pop(); reachMap = null; return !ok; }
/* 住人のテントの候補地をさがす */
function findSite(seed, avoid) { const P0 = ISLE.plaza, r = rng(seed), L = []; for (let k = 0; k < 2600 && L.length < 6; k++) { const a = r() * 6.283, d = 10 + r() * (k > 1400 ? 34 : 17), x = Math.round(P0.x + Math.cos(a) * d - .5) + .5, z = Math.round(P0.z + Math.sin(a) * d * .85 - .5) + .5; if (avoid.some(q => Math.hypot(q[0] - x, q[1] - z) < 7)) continue; if (tentBad(x, z) || !canReach(x, z + 2.2) || tentBlocks(x, z)) continue; return [x, z]; } return null; }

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
const inner = () => mode === 'room' ? roomS : mode === 'dream' ? dreamS : recS;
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
  poron = makePet(PORON); poron.scale.setScalar(1.12); poron.position.set(0, .22, .06); poron.userData.B.lL.rotation.x = poron.userData.B.lR.rotation.x = -1.35; dreamS.add(poron);
  // ギター
  const g = new Build(), gb = C(0xd98c42), gd = C(0x7a4526), ne = C(0x5a3826); const body2 = new THREE.Shape(); for (let i = 0; i <= 40; i++) { const a = i / 40 * 6.283, r = .150 + .030 * Math.cos(a * 2) + .022 * Math.cos(a); const x = Math.cos(a) * r * 1.12, y = Math.sin(a) * r; i ? body2.lineTo(x, y) : body2.moveTo(x, y); } g.add(new THREE.ExtrudeGeometry(body2, { depth: .055, bevelThickness: .012, bevelSize: .012, bevelSegments: 2 }), M4(0, 0, 0), (v, n) => n.z > .7 ? gb : gd); cyl(g, -.03, 0, .069, .045, .045, .006, C(0x2e1c16), Math.PI / 2, 0, 22); box(g, .115, 0, .072, .026, .095, .014, ne, 0, .004); box(g, -.30, 0, .062, .34, .040, .024, ne, 0, .006); box(g, -.50, 0, .056, .10, .058, .022, gd, 0, .006); for (let i = 0; i < 4; i++) box(g, -.19, -.014 + i * .0093, .078, .60, .0022, .0022, C(0xfff4dc), 0, .0005); const gm = new THREE.Mesh(g.geo(), matProp2); gm.castShadow = gm.receiveShadow = true; gm.frustumCulled = false; gm.position.set(.045, .115, .215); gm.rotation.set(-.12, 0, -.26); poron.userData.B.head.parent.add(gm);
}
function dreamLight() { U.uLn.value = 0; }
function stepDream(dt) {
  const t = U.uTime.value, asp = recCam.aspect, tf = Math.tan(14 * Math.PI / 180), VW = innerWidth, VH = innerHeight, d = Math.max(6.2, 1.35 / (tf * asp)); recCam.position.set(Math.sin(t * .15) * .35, 1.35 + d * .10, d); recCam.lookAt(0, .95, 0); recCam.setViewOffset(VW, VH, 0, VH * ($('#talk').classList.contains('on') ? .13 : .02), VW, VH); recCam.updateMatrixWorld(); focus = d; dreamParts.position.y = Math.sin(t * .8) * .05;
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
function setNPC(id, x, z, tx, tz, roam) { const n = CAST[id]; n.on = true; n.x = x; n.z = z; n.y = groundY(x, z); n.go = null; n.w = 0; n.joy = 0; n.dir = n.to = tx === undefined ? 0 : Math.atan2(tx - x, tz - z); n.home = [x, z]; n.base = n.dir; n.roam = roam || null; return n; }
const turnTo = (n, x, z) => { n.to = Math.atan2(x - n.x, z - n.z); };
function stepNPC(dt) {
  const t = U.uTime.value, talking = $('#talk').classList.contains('on');
  for (const n of npcs) {
    const near = n.on && (wide || (Math.abs(n.x - camT.x) < 22 && n.z > camT.z - 30 && n.z < camT.z + 10)); n.g.visible = !!near; if (!n.on) continue; const u = n.g.userData, dp = Math.hypot(P.x - n.x, P.z - n.z); let mv = 0;
    if (n.roam && !uiLock && mode === 'play') { // 自分のテントのまわりを、のんびり歩く
      if (n.go) { const dx = n.go[0] - n.x, dz = n.go[1] - n.z, l = Math.hypot(dx, dz); n.tm -= dt; if (l < .12 || n.tm < -6) { n.go = null; n.tm = 1.5 + Math.random() * 4; } else { const s = Math.min(l, .95 * dt), nx = n.x + dx / l * s, nz = n.z + dz / l * s, ax = n.x + dx / l * .3, az = n.z + dz / l * .3; if (freeAt(ax, az) !== 0 || Math.hypot(P.x - ax, P.z - az) < .62 || npcs.some(o => o !== n && o.on && Math.hypot(o.x - ax, o.z - az) < .62)) { n.go = null; n.tm = 1 + Math.random() * 2; } else { n.x = nx; n.z = nz; n.to = Math.atan2(dx, dz); mv = 1; } } }
      else { n.tm -= dt; if (dp < 2.2) turnTo(n, P.x, P.z); else if (n.tm < 0) { const a = Math.random() * 6.283, r = 1 + Math.random() * 3, x = n.roam[0] + Math.cos(a) * r, z = n.roam[1] + Math.sin(a) * r * .8; n.tm = 1; if (freeAt(x, z) === 0) { n.go = [x, z]; n.tm = 0; } } }
    } else if (!uiLock && mode === 'play' && n.on) { if (dp < 2.4) turnTo(n, P.x, P.z); else n.to = n.base; }
    n.w = lerp(n.w, mv, 1 - Math.exp(-dt * 9)); n.ph += dt * 8.2 * mv; let d = (n.to - n.dir) % 6.2832; if (d > Math.PI) d -= 6.2832; if (d < -Math.PI) d += 6.2832; n.dir += d * (1 - Math.exp(-dt * 7)); if (!near) continue;
    const gy = groundY(n.x, n.z); n.y = lerp(n.y, gy, 1 - Math.exp(-dt * 14)); let jy = 0; const lk = clamp(((Math.atan2(P.x - n.x, P.z - n.z) - n.dir + 9.4248) % 6.2832) - Math.PI, -.6, .6); u.turn = lerp(u.turn || 0, dp < 3.4 && !talking ? lk : 0, 1 - Math.exp(-dt * 4)); stepFox(n.g, dt, t); const B = u.B, s = Math.sin(n.ph) * n.w;
    B.lL.rotation.x = -s * .7; B.lR.rotation.x = s * .7; if (n.w > .05) { B.aL.rotation.x = lerp(B.aL.rotation.x, s * .8, n.w); B.aR.rotation.x = lerp(B.aR.rotation.x, -s * .8, n.w); jy = Math.abs(Math.cos(n.ph)) * .025 * n.w; }
    if (n.joy > 0) { n.joy -= dt; const q = Math.min(1, n.joy * 3); jy += Math.abs(Math.sin(t * 7.2 + u.ph)) * .20 * q; B.aL.rotation.z = -.30 - 2.0 * q; B.aR.rotation.z = .30 + 2.0 * q; if (u.smile === undefined || u.smile <= 0) u.smile = .1; }
    n.g.position.set(n.x, n.y + jy, n.z); n.g.rotation.y = n.dir;
  }
}
const cheer = (T = 2.2) => { npcs.forEach(n => { if (n.on) n.joy = T; }); act('joy', T); sfx('cheer'); };

/* 今の段階にあわせて、みんなの立つ場所を決める */
function placeCast() {
  makeCast(); npcs.forEach(n => { n.on = false; }); const P0 = ISLE.plaza, st = save.story, F0 = [P0.x, P0.z + 2.9];
  if (st === 3 || st === 4) { ring(); if (st === 4) npcs.forEach(n => { n.base = n.dir; }); return; }
  const mt = tents.find(t => t.kind === 'me'); if (st >= 5 && !save.flags.morning && mt) { let q = [mt.x + 1.5, mt.z + 2.25]; if (freeAt(...q) !== 0) q = [mt.x - 1.5, mt.z + 2.3]; if (freeAt(...q) !== 0) q = [mt.x, mt.z + 3.7]; setNPC('c', q[0], q[1], mt.x, mt.z + 2.2); } else setNPC('c', P0.x, P0.z + 1.15, P0.x, F0[1] + 3);
  setNPC('a', P0.x - 1.32, P0.z + .55, P0.x - 1.32, F0[1] + 4); setNPC('b', P0.x + 1.32, P0.z + .55, P0.x + 1.32, F0[1] + 4);
  ['h', 's'].forEach((id, i) => { const q = save.res[i]; if (!q.pos) return; const x = q.pos[0], z = q.pos[1]; if (q.placed) setNPC(id, x + (i ? -.2 : .3), z + 2.6, x, z + 6, [x, z + 3.0]); else setNPC(id, x, z + 1.2, x, z + 6); });
}
function ring() { const P0 = ISLE.plaza, x = P0.x, z = P0.z + 2.9; setNPC('c', x, z - 1.75, x, z); setNPC('a', x - 1.12, z - 1.42, x, z); setNPC('b', x + 1.12, z - 1.42, x, z); setNPC('h', x - 1.82, z + .35, x, z); setNPC('s', x + 1.82, z + .35, x, z); }

/* ============================================================
   31. 画面の部品：やること・行動ボタン・持ち物・地図・時計
   ============================================================ */
let hudDirty = true, actNow = null, actKey = '', placing = null, ghost = null, ghostBad = '', hudT = 0;
const roaming = () => mode === 'play' || mode === 'room';
function hud() {
  const on = roaming() && !uiLock; $('#hud').classList.toggle('on', on); if (!on) help.classList.add('off'); $('#menuBtn').classList.toggle('on', roaming()); if (!hudDirty) return; hudDirty = false; const s = save.story, L = []; let t = '';
  if (s === 1) { t = 'テントを はろう'; const r = save.res, me = save.flags.tent_placed; L.push(['自分のテント', me], [resSpec(0).n + 'のテント', r[0].placed], [resSpec(1).n + 'のテント', r[1].placed]); if (me && r[0].placed && r[1].placed) { t = 'ユズルに 話しかけよう'; L.length = 0; } }
  else if (s === 2) { const f = 'f' + save.fruit, a = have('twig'), b = have(f); t = 'たき火の じゅんび'; L.push([`木の枝　${Math.min(a, NEED.twig)}/${NEED.twig}`, a >= NEED.twig], [`${ITEM[f].n}　${Math.min(b, NEED.fruit)}/${NEED.fruit}`, b >= NEED.fruit]); if (a >= NEED.twig && b >= NEED.fruit) { t = 'ユズルに とどけよう'; L.length = 0; } }
  else if (s === 4) { t = '自分のテントで 休もう'; if (save.bed) t = 'ベッドで ねよう'; else if (mode === 'room') t = 'ベッドを 置こう'; }
  const q = $('#todo'); q.innerHTML = ''; q.classList.toggle('on', !!t); if (t) { q.append(el('b', '', t)); L.forEach(([a, ok]) => q.append(el('span', ok ? 'ok' : '', a))); }
}
function stepHud(dt) {
  hud(); const on = roaming() && !uiLock; let a = null; if (on && !hop) a = placing ? { k: 'put', label: placing.kind === 'bed' ? 'ここに置く' : 'ここにはる', bad: !!ghostBad, fn: confirmPlace } : findAct(); actNow = a; const key = a ? a.label + (a.bad ? '!' : '') : ''; if (key !== actKey) { actKey = key; const b = $('#act'); b.classList.toggle('on', !!a); b.classList.toggle('bad', !!(a && a.bad)); if (a) b.firstChild.textContent = a.label; } $('#act2').classList.toggle('on', on && !!placing);
  hudT -= dt; if (hudT < 0) { hudT = 1; const c = $('#clock'), rt = save && save.flags.real_time_unlocked && roaming(); c.classList.toggle('on', !!rt); if (rt) { const d = nowDate(); c.innerHTML = `<b>${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}</b><span>${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）</span>`; } }
}
/* 目の前にあるものから、今できることを1つ選ぶ */
function findAct() {
  const fx = P.x + Math.sin(P.dir) * .55, fz = P.z + Math.cos(P.dir) * .55;
  if (mode === 'room') { if (save.story === 4 && !save.bed) return { label: 'ベッドを置く', fn: () => startPlace('bed') }; if (save.bed) { const b = bedBox(...save.bed), d = Math.hypot(Math.max(b[0] - P.x, P.x - b[2], 0), Math.max(b[1] - P.z, P.z - b[3], 0)); if (d < .62) return { label: 'ねる', fn: () => talkScene(goSleep) }; } return null; }
  let best = null, bd = 1.12; for (const n of npcs) { if (!n.on) continue; const d = Math.hypot(n.x - fx, n.z - fz); if (d < bd && Math.abs(n.y - P.y) < .8) { bd = d; best = n; } } if (best) return { label: 'はなす', fn: () => talkScene(() => talkTo(best)) };
  if (P.lv === 0) for (const t of tents) if (Math.abs(P.x - t.x) < .85 && P.z - t.z > 1.2 && P.z - t.z < 2.5 && Math.cos(P.dir) < .2) { if (t.kind === 'me') return { label: 'はいる', fn: enterTent }; return { label: 'のぞく', fn: () => talkScene(async () => { const i = t.kind === 'h' ? 0 : 1; await say('', `${resSpec(i).n}のテントだ。\nかってに入るのは、やめておこう。`); }) }; }
  let dd = null; bd = .95; for (const d of drops) { if (d.t !== undefined) continue; const q = Math.hypot(d.x - fx, d.z - fz); if (q < bd && Math.abs(d.y - P.y) < .8) { bd = q; dd = d; } } if (dd) return { label: 'ひろう', fn: () => pickDrop(dd) };
  let ti = -1; bd = 1.02; TREES.forEach((t, i) => { const q = Math.hypot(t[0] - fx, t[1] - fz); if (q < bd && Math.abs(t[5] - P.y) < .8) { bd = q; ti = i; } }); if (ti >= 0) return shakes.some(s => s.T === allTrees[ti]) || acting ? null : { label: 'ゆらす', fn: () => shakeTree(ti) };
  if (save.story === 1 && !save.flags.tent_placed) return { label: 'テントを出す', fn: () => startPlace('me') }; return null;
}
function doAct() { if (!roaming() || uiLock || !actNow) return; const f = actNow.fn; if (actNow.k !== 'put') sfx('ok'); f(); }
/* 置く場所を選ぶ：目の前に、すけた形を出す */
const ghostM = patch(new THREE.MeshBasicMaterial({ color: 0x6fdc8c, transparent: true, opacity: .34, depthWrite: false, side: THREE.DoubleSide }), {}), ghostP = patch(new THREE.MeshBasicMaterial({ color: 0x6fdc8c, transparent: true, opacity: .5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), {});
function startPlace(kind) { placing = { kind }; if (ghost) ghost.parent && ghost.parent.remove(ghost); ghost = new THREE.Group(); const bed = kind === 'bed', w = bed ? 1.12 : 3.0, d = bed ? 2.04 : 3.0, m = put(ghost, bed ? bedGeo() : tentShape(kind), ghostM, false, false, LOCAL), pl = put(ghost, new THREE.PlaneGeometry(w, d, 6, 6).rotateX(-Math.PI / 2).translate(0, bed ? .04 : .035, bed ? 0 : .1), ghostP, false, false, LOCAL); m.renderOrder = 10; pl.renderOrder = 9; (bed ? roomS : world).add(ghost); sfx('paper'); toast(bed ? '向きと場所を決めて「ここに置く」' : '歩いて場所を決めたら「ここにはる」', 2600); stepPlace(); }
function endPlace() { placing = null; if (ghost && ghost.parent) ghost.parent.remove(ghost); ghost = null; }
function stepPlace() {
  if (!placing || !ghost) return; const sx = Math.sin(P.dir), sz = Math.cos(P.dir); let x, z; if (placing.kind === 'bed') { x = clamp(Math.round((P.x + sx * 1.0) * 4) / 4, -1, 1); z = clamp(Math.round((P.z + sz * 1.45) * 4) / 4, -.5, .5); const b = bedBox(x, z), hit = (px, pz, r) => Math.hypot(Math.max(b[0] - px, px - b[2], 0), Math.max(b[1] - pz, pz - b[3], 0)) < r; ghostBad = hit(P.x, P.z, RAD - .02) ? '自分が 立っている所だよ' : hit(0, 1.40, RAD + .02) ? '出入り口は あけておこう' : ROOM.cols.some(c => hit(c[0], c[1], c[2] - .12)) ? '荷物に ぶつかっているよ' : ''; ghost.position.set(x, .03, z); }
  else { x = Math.round(P.x + sx * 2.6 - .5) + .5; z = Math.round(P.z + sz * 3.0 - .5) + .5; if (placing.x !== x || placing.z !== z) { ghostBad = P.lv ? '低い草地に 立てよう' : tentBad(x, z); ghost.position.set(x, groundY(x, z), z); } }
  placing.x = x; placing.z = z; const c = ghostBad ? 0xf0705c : 0x6fdc8c; ghostM.color.set(c); ghostP.color.set(c);
}
async function confirmPlace() {
  const { kind, x, z } = placing; if (ghostBad) { sfx('back'); toast(ghostBad, 1900); return; }
  if (kind === 'bed') { save.bed = [x, z]; endPlace(); roomSolid(); sfx('build'); hudDirty = true; toast('ベッドを置いた！ 近くで「ねる」', 2600); delete save.items.bed; writeSave(); return; }
  if (tentBlocks(x, z)) { sfx('back'); toast('ここに立てると 通れなくなる所があるよ', 2200); return; } if (Math.hypot(Math.max(Math.abs(P.x - x) - 1.42, 0), Math.max(Math.abs(P.z - z) - 1.36, 0)) < RAD) { sfx('back'); toast('近すぎるよ。少しはなれよう', 1900); return; }
  await talkScene(async () => { await say('', 'ここに *自分のテント* をはりますか？\n一度立てると、しばらく動かせません。', null, true); if (await ask(['ここにする！', 'もう少し考える'])) return; hush(); endPlace(); save.tent = [x, z]; save.flags.tent_placed = true; delete save.items.tent; putTent('me', x, z, save.player.name, true); clearTwigs(); fixSites(); sfx('build'); await wait(750); act('joy', 1.4); sfx('done'); toast('自分のテントが できた！', 2600); await wait(900); hudDirty = true; });
  if (save.flags.tent_placed) { const o = freeAt(P.x, P.z); if (o < 0) { P.x = x; P.z = z + 2.2; P.snap = true; } }
}
$('#act').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); doAct(); }); $('#act2').addEventListener('pointerdown', e => { e.preventDefault(); if (placing) { endPlace(); sfx('back'); } });
addEventListener('keydown', e => { if (e.repeat || !roaming() || uiLock || talkTap || (e.target.matches && e.target.matches('input,select,button'))) return; if (e.code === 'Space' || e.code === 'KeyE' || e.code === 'Enter') { e.preventDefault(); doAct(); } else if (e.code === 'KeyM') openMap(); else if (e.code === 'KeyI') openBag(); else if (e.code === 'KeyQ' && placing) { endPlace(); sfx('back'); } });
function sheet(cls, title) { uiLock = 1; release(); sfx('paper'); const p = panel('menu ' + cls), f = el('div', 'scroll'); f.append(el('h2', '', title)); p.append(f); return f; }
const shut = () => { closePanel(); uiLock = 0; sfx('back'); };
function openBag() { if (uiLock || !roaming()) return; const f = sheet('card bag', 'もちもの'), g = el('div', 'items'); const L = Object.keys(save.items).filter(k => ITEM[k] && have(k) > 0); L.forEach(k => { const I = ITEM[k], q = el('div', 'it', `<i class="ic ${k[0] === 'f' ? 'fr' : k}"></i><b>${I.n}</b><span>${I.u ? have(k) + I.u : I.cat}</span>`); if (k[0] === 'f') q.firstChild.style.background = `radial-gradient(circle at 38% 30%,#${C(FRUITS[+k[1]].c1).getHexString()},#${C(FRUITS[+k[1]].c0).getHexString()})`; g.append(q); }); f.append(L.length ? g : el('p', 'me', 'まだ なにも持っていません'), btn('とじる', 'main', shut)); }
function openMap() {
  if (uiLock || !roaming()) return; if (save.story < 1) return; const f = sheet('card mapp', save.isleName || ISLES[save.isle].n), c = el('canvas'), px = 6; drawMap(c, save.isle, px); const g = c.getContext('2d'), X = x => (x - OX + 5) * px, Z = z => (z - OZ + 5) * px; const pin = (x, z, col, t) => { g.save(); g.translate(X(x), Z(z)); g.scale(px, px); g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = .6; g.beginPath(); g.moveTo(0, -2.6); g.lineTo(2.7, 2); g.lineTo(-2.7, 2); g.closePath(); g.lineJoin = 'round'; g.stroke(); g.fill(); g.restore(); if (t) { lab(t, x, z, 30); } }, used = [], lab = (t, x, z, dy) => { let ty = Z(z) + dy; g.font = '800 17px ' + FONT; const w = g.measureText(t).width / 2 + 3; for (const q of [dy, -22, dy + 19, -41]) { ty = Z(z) + q; if (!used.some(r => Math.abs(r[0] - X(x)) < r[2] + w && Math.abs(r[1] - ty) < 18)) break; } used.push([X(x), ty, w]); { g.textAlign = 'center'; g.lineWidth = 5; g.strokeStyle = '#fff'; g.strokeText(t, X(x), ty); g.fillStyle = '#5a4a36'; g.fillText(t, X(x), ty); } };
  tents.forEach(t => pin(t.x, t.z, t.kind === 'me' ? '#f0a040' : resSpec(t.kind === 'h' ? 0 : 1).c, t.kind === 'me' ? save.player.name : resSpec(t.kind === 'h' ? 0 : 1).n)); if (save.story === 1) save.res.forEach((r, i) => { if (!r.placed && r.pos) { g.save(); g.setLineDash([5, 4]); g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(X(r.pos[0]), Z(r.pos[1]), 17, 0, 7); g.stroke(); g.restore(); const n = resSpec(i); g.fillStyle = n.c; g.beginPath(); g.arc(X(r.pos[0]), Z(r.pos[1]), 9, 0, 7); g.fill(); lab(n.n, r.pos[0], r.pos[1], 34); } });
  if (save.story === 2) TREES.forEach((t, i) => { if (t[6] && save.trees[i] === undefined) { g.fillStyle = '#' + C(FRUITS[save.fruit].c1).getHexString(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(X(t[0]), Z(t[1]), 6, 0, 7); g.fill(); g.stroke(); } });
  const me = mode === 'room' ? ROOM.out : [P.x, P.z]; g.save(); g.translate(X(me[0]), Z(me[1])); g.rotate(mode === 'room' ? Math.PI : Math.PI - P.dir); g.fillStyle = '#e8483c'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.stroke(); g.fill(); g.restore(); c.setAttribute('role', 'img'); c.setAttribute('aria-label', '島の地図');
  const lg = [['#e8483c', '今いる所'], ['#e8843c', '案内所'], ['#3f86c4', '空港']]; if (save.story === 2) lg.push(['#' + C(FRUITS[save.fruit].c1).getHexString(), `${FRUITS[save.fruit].n}の木`]); f.append(c, el('div', 'info leg', lg.map(([a, b]) => `<span><i style="background:${a}"></i>${b}</span>`).join('')), btn('とじる', 'main', shut));
}
$('#mapBtn').addEventListener('click', openMap); $('#bagBtn').addEventListener('click', openBag);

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
async function talkTo(n) { const c = n.id; turnTo(n, P.x, P.z); P.face = Math.atan2(n.x - P.x, n.z - P.z); pairShot(n); await ({ a: talkTwin, b: talkTwin, c: talkBoss, h: () => talkPal(0), s: () => talkPal(1) })[c](c); n.tm = 2; }
const greetH = () => { const h = nowDate().getHours(); return h >= 5 && h < 11 ? 'おはようございます' : h >= 11 && h < 17 ? 'こんにちは' : 'こんばんは'; };
const pickOne = L => L[Math.random() * L.length | 0];

async function talkTwin(c) {
  const s = save.story, a = c === 'a', o = a ? 'b' : 'a'; void o; const f = ITEM['f' + save.fruit].n;
  if (s === 1) { if (save.flags.tent_placed) { const r = save.res; if (!r[0].placed || !r[1].placed) await say(c, `${!r[0].placed ? H0().n : A0().n}さんが、テントの場所で\nなやんでいるみたいですよ。`, '見にいって！'); else await say(c, 'テント、ぜんぶそろいましたね！\nユズル社長に、教えてあげてください。', 'あげて！'); } else { await say(c, '広い草地で『*テントを出す*』と、\nはる場所を選べますよ。', '選べます！'); await say(c, 'みどり色なら、立てられる合図です。', '合図です！'); } }
  else if (s === 2) await say(c, a ? `*木の枝* は、地面に落ちています。\n木をゆらしても、落ちてくるかも。` : `*${f}* は、実がなっている木を\nゆらすと、3こ落ちてきますよ。`, a ? 'ゆらゆら！' : 'ぽとぽと！');
  else if (s === 4) await say(c, a ? 'たき火って、ずっと見ていられますね…。' : 'ベッドは、テントの中で置けますよ。\nゆっくり休んでくださいね。', a ? '見ちゃう…' : 'おやすみなさい！');
  else await say(c, pickOne([`${greetH()}！\n今日も *${isleN()}* は、いいお天気です。`, 'お店をひらくのが、ぼくたちの夢なんです！', '落ちている枝は、朝5時をすぎると\nまた新しくなりますよ。']), pickOne(['です！', 'ですよ！']));
}
async function talkBoss() {
  const s = save.story, r = save.res, fk = 'f' + save.fruit;
  if (s === 1) { if (save.flags.tent_placed && r[0].placed && r[1].placed) return tentsDone(); await say('c', save.flags.tent_placed ? 'おお、テントが立ちましたねぇ。いい場所だ。' : 'テントは、もう立てましたかねぇ？'); const w = [!save.flags.tent_placed && 'あなた', !r[0].placed && H0().n + 'さん', !r[1].placed && A0().n + 'さん'].filter(Boolean).join('と、'); await say('c', `まだなのは、*${w}* ですねぇ。\nみんなの場所は、*地図* に出ていますよ。`); return; }
  if (s === 2) { const a = have('twig'), b = have(fk); if (a < NEED.twig || b < NEED.fruit) { await say('c', `たき火には、*木の枝が${NEED.twig}本*。\nかんぱい用に、*${ITEM[fk].n}が${NEED.fruit}こ* ほしいんです。`); await say('c', `いまは、枝が${a}本、${ITEM[fk].n}が${b}こですねぇ。\nのんびり、集めてきてください。`); return; } await say('c', `おお、木の枝も ${ITEM[fk].n}も、\nちゃんとそろっていますねぇ！`, null, true); if (await ask(['はい、どうぞ！', 'もう少し待って'])) { await say('c', 'ええ、ええ。いつでも声をかけてください。'); return; } gain('twig', -NEED.twig); gain(fk, -NEED.fruit); fire.cold = 1; save.story = 3; hudDirty = true; writeSave(); sfx('done'); toast('木の枝と果物を わたした', 1800); await say('c', 'たしかに、いただきました。\nでは日がくれたら、始めましょうかねぇ。'); hush(); await campfire(); return; }
  if (s === 4) { await say('c', save.bed ? 'おや、ベッドはもう置いたんですねぇ。\nあとは、ぐっすりねむるだけですよ。' : '今日は、ようがんばりましたねぇ。\n自分のテントに、*ベッド* を置いて休んでください。'); return; }
  await say('c', `${greetH()}、${me_()}さん。`); await say('c', pickOne([`*${isleN()}*。うん、何度聞いてもいい名前ですねぇ。`, '頭のユズが気になりますか？\n……落ちたことは、一度もないんですよ。', 'スマートフォンの準備を、すすめています。\nもう少しだけ、お待ちくださいねぇ。', 'いそがなくて、いいんですよ。\n島は、にげたりしませんからねぇ。']));
}
async function talkPal(i) {
  const w = i ? 's' : 'h', p = resSpec(i), r = save.res[i], s = save.story, q = `、${p.cp}`;
  if (s === 1 && !r.placed) {
    await say(w, i ? `ねえ、${me_()}。アタシのテント、\n*ここ* にしようと思うんだけど…どうかな${q}？` : `おっ、${me_()}！ オイラのテント、\n*ここ* に立てようと思うんだ。どう思う${q}？`, null, true);
    if (!(await ask(['いい場所だと思う！', 'ほかの場所がいいかも']))) { await say(w, i ? `アンタが言うなら、まちがいないね。\nよし、決めた${q}！` : `だよな！ よーし、きまりだ！\n気合いで立てるぞ${q}！`); hush(); const [x, z] = r.pos; r.placed = true; await fade(true); putTent(i ? 'a' : 'h', x, z, p.n, true); clearTwigs(); for (const [a, b] of [[1.15, 3.5], [-1.15, 3.5], [0, 3.9], [1.5, 2.9], [-1.5, 2.9], [0, 2.2]]) if (freeAt(x + a, z + b) === 0) { P.x = x + a; P.z = z + b; break; } P.lv = 0; P.vx = P.vz = 0; setNPC(w, x + (i ? -.2 : .3), z + 2.3, P.x, P.z, [x, z + 3.0]); P.face = P.dir = Math.atan2(CAST[w].x - P.x, CAST[w].z - P.z); P.snap = true; camInit = false; shotAt(x, z + 1.2, .9, 2.6, 10.5, .42); shot.cut = 1; tents[tents.length - 1].grow = 0; tents[tents.length - 1].g.scale.setScalar(.01); step(.016); draw(); await fade(false); sfx('build'); await wait(900); CAST[w].joy = 1.8; sfx('done'); await say(w, i ? `ふふ、いい感じじゃない。\nこれからよろしくね、${me_()}${q}。` : `できたー！ オイラの城だ！\nとなり同士、なかよくしようぜ${q}！`); if (save.flags.tent_placed && save.res[0].placed && save.res[1].placed) { hush(); toast('みんなのテントが そろった！', 2600); } }
    else { const nx = nextSite(i); if (!nx) { await say(w, i ? `うーん、ほかはピンとこなくてね。\nもう一度だけ、ここを見てくれる${q}？` : `ほかも見たけど、やっぱりここなんだよな${q}。`); return; } await say(w, i ? `そう？ じゃあ、ほかも見てみようか。\n決まったら *地図* に印をつけとくよ${q}。` : `そっか！ じゃあ、ひとっ走りして\n別の場所をさがすぞ！ *地図* を見てくれ${q}！`); hush(); await fade(true); r.pos = nx; placeCast(); await wait(100); await fade(false); toast(`${p.n}は べつの場所へ行った`, 2400); }
    return;
  }
  if (s === 1) { await say(w, i ? `荷ほどきって、性格が出るわよね。\nアタシは、さきにお茶にするわ${q}。` : `テントを立てたら、うで立て100回！\nこれが島ぐらしの基本だぜ${q}！`); return; }
  if (s === 2) { const f = ITEM['f' + save.fruit].n; await say(w, i ? `枝をさがしてるの？ 木の下を見てごらん。\nなければ、*木をゆらす* のも手だよ${q}。` : `${f}の木は、*地図* でまるく光ってるぞ！\nどっちが早いか、しょうぶするか${q}？`); return; }
  if (s === 4) { await say(w, i ? `火を見てると、ほっとするね。\n${me_()}も、むりしないで早くおやすみ${q}。` : `ふああ……さすがにねむいな。\nでも最高の一日だったぜ${q}！`); return; }
  const h = nowDate().getHours(), nt = h >= 21 || h < 5; await say(w, i ? pickOne(nt ? [`夜ふかし仲間だね、${me_()}。\n星でも見ていきな${q}。`, `こんな時間に歩くなら、足もとに気をつけて${q}。`] : [`${isleN()}の風って、いいにおいがするのよね${q}。`, `こまったことがあったら、アタシに言いな。\nえんりょはナシだよ${q}。`, `今日の服、にあってるじゃない${q}。`]) : pickOne(nt ? [`ねる前のストレッチ中だ！ いっしょにやるか${q}？`, `夜の海の音って、つよそうだよな${q}。`] : [`島を一周、走ってきたぜ！\nつぎは二周だ${q}！`, `${me_()}、いい足してるな！\nオイラのライバルにしてやる${q}！`, `あの川、とびこえられたら最高なのにな${q}。`]));
}
/* テントの候補地 */
function siteAvoid(i) { const L = []; if (save.tent) L.push(save.tent); save.res.forEach((r, k) => { if (k !== i && r.pos) L.push(r.pos); }); return L; }
function nextSite(i) { const r = save.res[i]; r.try = (r.try || 0) + 1; return findSite(save.isle * 991 + i * 57 + r.try * 7919 + (save.made % 977), siteAvoid(i).concat(r.pos ? [r.pos] : [])); }
function fixSites() { save.res.forEach((r, i) => { if (r.placed) return; if (!r.pos || tentBad(r.pos[0], r.pos[1]) || !canReach(r.pos[0], r.pos[1] + 2.2) || tentBlocks(r.pos[0], r.pos[1])) { r.pos = nextSite(i) || r.pos; if (save.story === 1 && castFor) placeCast(); } }); }

/* 到着：広場でのごあいさつ */
async function orientation() {
  const P0 = ISLE.plaza, x = P0.x, z = P0.z + 2.6; makeCast(); npcs.forEach(n => { n.on = false; }); setNPC('c', x, z - 1.7, x, z); setNPC('a', x - 1.25, z - 1.35, x, z); setNPC('b', x + 1.25, z - 1.35, x, z); setNPC('h', x - 1.5, z + .75, x, z - 1.7); setNPC('s', x + 1.5, z + .75, x, z - 1.7); P.x = x; P.z = z + 1.5; P.lv = 0; P.dir = Math.PI; P.face = Math.PI; P.snap = true; P.vx = P.vz = P.sp = 0; camInit = false;
  shotAt(x, z - .3, .75, 2.5, 9.6, .34); shot.cut = 1; step(.016); draw(); await fade(false); await wait(500); sfx('bell');
  await say('a', 'みなさーん、とうちゃくです！\nここが、今日からくらす島ですよ。', 'ですよ！'); await say('b', 'それでは、こもれび開発の社長から、\nごあいさつがあります！', 'あります！');
  await say('c', 'やあやあ、みなさん。\n長旅、おつかれさまでしたねぇ。'); await say('c', 'ワタシは *ユズル*。こもれび開発の社長で、\nこの島の まとめ役も しております。'); await say('c', '見てのとおり、まだ なーんにもない島です。\nでも、海と川と木は たっぷりありますよ。'); await say('c', 'まずは、いっしょにくらす仲間を\nしょうかいしましょうかねぇ。');
  const h = CAST.h, s = CAST.s; turnTo(h, P.x, P.z); shotAt(x - .8, z + .7, .75, 1.7, 7.4, .34); await say('h', `オイラは *${H0().n}*！\n走るのと、うで立てが大好きだ。${H0().cp}！`); h.joy = 1.0; turnTo(s, P.x, P.z); shotAt(x + .8, z + .7, .75, 1.7, 7.4, .34); await say('s', `アタシは *${A0().n}*。ま、気楽にやろうよ。\nわからないことは聞きな、${A0().cp}。`);
  turnTo(h, x, z - 1.7); turnTo(s, x, z - 1.7); shotAt(x, z - .3, .75, 2.5, 9.6, .34); await say('c', `そして、${me_()}さん。\n5人と…おっと、あなたで、6人の島ですねぇ。`); await say('c', 'さっそくですが、最初の仕事は *テントをはる* こと。\nねる場所がないと、こまりますからねぇ。');
  gain('tent', 1); sfx('done'); act('joy', 1.0); toast('『テント』と『島の地図』を もらった！', 3000); await say('a', '*テント* と *島の地図* です！\n地図は、右上のボタンから見られますよ。', '見られます！'); await say('b', '広い草地で『*テントを出す*』と、\nはる場所を選べます。海や川のそばも すてきですよ。', 'すてきです！');
  await say('c', `${H0().n}さんと ${A0().n}さんも、場所をさがしに行きます。\n相談にのってあげてくださいねぇ。`); hush(); save.flags.intro_completed = true; save.story = 1; fixSites(); hudDirty = true; writeSave(); await fade(true); placeCast(); shot = null; camInit = false; P.z = P0.z + 4.5; P.dir = 0; P.face = undefined; step(.016); draw(); await fade(false); help.classList.remove('off');
}
/* テントがそろった → 夕方へ */
async function tentsDone() {
  await say('c', 'おお、3つとも立ちましたか！\nこれでもう、りっぱな島ですねぇ。'); await say('c', `では今夜は、みんなで *たき火* をして、\nはじまりの お祝いをしましょう。`); hush(); await fade(true, '日が かたむいてきた…'); save.story = 2; writeSave(); placeCast(); shot = null; camInit = false; setTOD(gameHour()); pairShot(CAST.c); shot.cut = 1; P.face = Math.atan2(CAST.c.x - P.x, CAST.c.z - P.z); step(.016); draw(); await wait(700); await fade(false);
  const fk = 'f' + save.fruit; await say('c', `そのために、*木の枝を${NEED.twig}本* と、\nかんぱい用の *${ITEM[fk].n}を${NEED.fruit}こ* おねがいします。`); await say('c', '枝は地面に。果物は、実のなっている木を\nゆらすと、ぽとりと落ちてきますよ。'); hudDirty = true;
}
function askIsleName(v) { return new Promise(r => { const p = panel('card'), f = el('form'), i = el('input'), row = el('div', 'nm'); i.type = 'text'; i.value = v || ''; i.placeholder = 'しまの名前'; i.maxLength = 18; i.autocomplete = 'off'; i.enterKeyHint = 'done'; i.setAttribute('aria-label', '島の名前'); row.append(i, el('b', '', '島')); f.append(el('h2', '', '島の名前'), row, el('small', '', '9文字まで（さいごに「島」がつきます）')); const b = el('button', 'main', 'これでOK'); b.type = 'submit'; const val = () => [...i.value.trim().replace(/島$/, '')].slice(0, 9).join(''), chk = () => { b.disabled = !val(); }; i.addEventListener('input', chk); chk(); f.append(b); f.addEventListener('submit', e => { e.preventDefault(); const q = val(); if (!q) return; i.blur(); sfx('stamp'); closePanel(); scrollTo(0, 0); r(q); }); p.append(f); setTimeout(() => { if (!touchDev) i.focus(); }, 60); }); }
/* たき火の夜 */
async function campfire() {
  await fade(true, '夜になって、みんなが広場に集まった'); const P0 = ISLE.plaza, x = P0.x, z = P0.z + 2.9; makeCast(); ring(); fire.cold = 1; P.x = x + .95; P.z = z + 1.62; P.lv = 0; P.snap = true; P.dir = P.face = Math.atan2(x - P.x, z - P.z); P.vx = P.vz = P.sp = 0; setTOD(gameHour()); stopSong(); shotAt(x, z - .2, .7, 2.75, 10.2, .36); shot.cut = 1; camInit = false; step(.016); draw(); await wait(1300); await fade(false); await wait(400);
  await say('c', 'みなさん、おつかれさまでした。\nそれでは、火をつけますよぉ…'); hush(); await wait(300); fire.cold = 0; sfx('fire'); await wait(1300); npcs.forEach(n => { n.joy = 1.4; }); act('joy', 1.4); sfx('cheer'); playSong('fire'); await wait(700);
  await say('h', `うおお、でっかい火だ！\nテンション上がってきたぜ、${H0().cp}！`); await say('s', `ふふ、いい夜じゃない。\n星もきれいに見えるし、${A0().cp}。`); await say('c', `さて。ここで ひとつ、大事な相談があります。\nこの島には、まだ *名前がない* んですよねぇ。`); await say('a', 'みんなで、考えましょう！', '考えましょう！');
  await say('h', `はいはい！ *マッスル島* がいいと思う！`); await say('s', `かわいくないわね…。*ほしぞら島* とかは？`); await say('c', `うーん、どちらも すてきですが…\nここは、${me_()}さんに 決めてもらいませんか？`); await say('b', 'さんせいです！', 'さんせい！'); let nm = '';
  for (;;) { await say('c', `${me_()}さん。\nこの島に、*名前* を つけてください。`, null, true); hush(); nm = await askIsleName(nm); await say('c', `*${esc(nm)}島* …ですね？\nこれで決めて、いいですかねぇ？`, null, true); if (!(await ask(['これがいい！', '考えなおす']))) break; }
  save.isleName = nm + '島'; save.story = 4; gain('bed', 1); writeSave(); sfx('stamp'); await say('c', `*${isleN()}*！\nいやぁ、いい名前ですねぇ。`); hush(); cheer(2.6); await wait(600); toast(`島の名前は『${save.isleName}』に 決まった！`, 3600); await wait(2000);
  await say('h', `${isleN()}、ばんざーい！\nいちばん強そうな名前だぜ、${H0().cp}！`); await say('s', `口に出したくなる名前だね。\nさすが ${me_()}、${A0().cp}。`); await say('c', `それでは、${ITEM['f' + save.fruit].n}のジュースで……\n*${isleN()}* に、かんぱーい！`); hush(); cheer(2.4); await wait(1700);
  await say('c', `${me_()}さん、今日は ほんとうに おつかれさま。\nこの *簡易ベッド* を、使ってください。`); sfx('done'); toast('『簡易ベッド』を もらった！', 2600); await say('c', '自分のテントに置いて、\n今夜は ゆっくり おやすみくださいねぇ。'); hush(); npcs.forEach(n => { n.base = n.dir; }); P.face = undefined; hudDirty = true;
}
/* ねる → ゆめ → 朝 */
async function goSleep() {
  if (save.story >= 5) { await say('', '少し 横になりますか？\n（セーブして、タイトルにもどります）', null, true); if (await ask(['休む', 'やめる'])) return; hush(); writeSave(); P.lie = true; sfx('zip'); await wait(1500); await fade(true, 'おやすみなさい…'); await wait(600); resetting = true; location.reload(); await wait(9e5); return; }
  await say('', 'ベッドで ねむりますか？\n初日が おわります。', null, true); if (await ask(['おやすみなさい', 'まだ起きている'])) return; hush(); P.lie = true; sfx('zip'); stopSong(); await wait(2300); await fade(true, 'すや…… すや……'); await wait(1300); buildDream(); mode = 'dream'; step(.016); draw(); await wait(200); await fade(false); await wait(700);
  await say('p', '……やあ。\nここは、きみの *ゆめの中* さ。'); await say('p', `ぼくは *ポロン*。\n旅をしながら、歌をうたっているネコだよ。`); await say('p', `${isleN()}か…。いい風がふきそうな名前だね。\nはじまりの夜に、一曲おくらせて。`); hush(); playSong('poron'); poron.userData.play = 1; $('#cap').textContent = '♪「はじまりの島」　ポロン'; show('#cap', true); show('#skip', true);
  await new Promise(r => { const t = setTimeout(r, 27000); skipFn = () => { clearTimeout(t); r(); }; }); skipFn = null; show('#skip', false); show('#cap', false); poron.userData.play = 0; stopSong(); await wait(500);
  await say('p', '……ありがとう。\nさあ、もうすぐ朝だ。'); await say('p', '目がさめたら、この島の時間は、\n*きみのいる世界の時間* と いっしょに流れる。'); await say('p', '朝には朝の、夜には夜の島が待っているよ。\nそれじゃあ……また、どこかで。'); hush(); await fade(true); await wait(900); await wake();
}
let skipFn = null;
async function wake() { // ここで一度だけ、現実の時間との連動を始める
  if (!save.flags.real_time_unlocked) { save.flags.real_time_unlocked = true; save.flags.first_night_completed = true; save.story = 5; save.shift = 0; save.day = dayKey(); } mode = 'room'; P.lie = true; setTOD(gameHour()); hudDirty = true; writeSave(); const h = nowDate().getHours(); step(.016); draw(); $('#fade p').textContent = h >= 5 && h < 11 ? 'チュン、チュン……' : ''; if (h >= 5 && h < 11) { sfx('bird'); setTimeout(() => sfx('bird'), 700); } await wait(1700); await fade(false); await wait(1300); P.lie = false; P.x = save.bed[0] + (save.bed[0] > 0 ? -.92 : .92); P.z = clamp(save.bed[1] + .3, -.9, 1.1); if (ROOM.zone(P.x, P.z) !== 0) { P.x = 0; P.z = 1.3; } P.y = 0; P.dir = 0; P.snap = true; player.rotation.x = 0; sfx('land'); playSong(songFor()); const d = nowDate(); toast(`${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}時${d.getMinutes()}分。二日目が 始まった！`, 4200); await wait(600);
}
/* 翌朝：テントの外で、ユズルが待っている */
async function morningTalk() {
  const n = CAST.c, h = nowDate().getHours(); turnTo(n, P.x, P.z); P.face = Math.atan2(n.x - P.x, n.z - P.z); pairShot(n); sfx('bell');
  await say('c', (h >= 5 && h < 11 ? `おはようございます、${me_()}さん。\nよくねむれましたかねぇ？` : h >= 11 && h < 17 ? `おや、${me_()}さん、こんにちは。\nお昼まで ぐっすりでしたねぇ。` : h >= 17 && h < 21 ? `${me_()}さん、こんばんは。\nもう日がくれますよ。よっぽど つかれていたんですねぇ。` : `おやおや、${me_()}さん。\nこんな夜中に、お目ざめですか。`)); await say('c', `今日から *${isleN()}* での くらしが、\nいよいよ 始まりますよ。`); await say('c', '島の時間は、もう *本物の時計と同じ* です。\n朝も夜も、のんびり楽しんでくださいねぇ。'); await say('c', 'あなた専用の *スマートフォン* も、準備中です。\nそのお話は、また今度にしましょう。'); save.flags.morning = true; hush(); await fade(true); placeCast(); shot = null; camInit = false; P.face = undefined; step(.016); draw(); await fade(false); toast('二日目からの お話は、次のバージョンで！ 島は自由に歩けるよ', 5200);
}
const songFor = () => { const s = save ? save.story : 9; if (s === 4) return 'fire'; if (s < 5) return 'isle'; const h = gameHour(); return h >= 19 || h < 5 ? 'night' : 'isle'; };

/* 島の飾りつけ：テント・たき火・落とし物を、セーブデータどおりに置く */
function dressIsle() {
  tents.forEach(t => world.remove(t.g)); tents.length = 0; lamps.length = 0; if (fire) { world.remove(fire.g); fire = null; } const P0 = ISLE.plaza; lamps.push({ x: P0.x, y: 1.35, z: P0.z + .35, r: 5.6, c: [.62, .40, .18] }); makeFire(P0.x, P0.z + 2.9).cold = save.story === 3 ? 1 : 0; reachMap = null; if (save.tent) putTent('me', save.tent[0], save.tent[1], save.player.name); save.res.forEach((r, i) => { if (r.placed && r.pos) putTent(i ? 'a' : 'h', r.pos[0], r.pos[1], resSpec(i).n); }); setDrops(); clearTwigs(); if (save.story === 1) fixSites(); if (save.story >= 1) placeCast(); setTOD(gameHour()); hudDirty = true;
}
let clockT = 0;
function stepClock(dt) { clockT -= dt; if (clockT > 0 || !save || (uiLock && !save.flags.real_time_unlocked)) return; clockT = 4; setTOD(gameHour()); if (save.flags.real_time_unlocked && roaming() && !uiLock) { daily(); if (mode === 'play' && song && song.n !== songFor()) playSong(songFor()); } }
/* 開発用：次の日へ進む */
async function nextDay() { closePanel(); await talkScene(async () => { await fade(true, '次の日へ…'); save.shift += 1; daily(); if (mode === 'play') placeCast(); clockT = 0; await wait(500); step(.016); draw(); await fade(false); const d = nowDate(); sfx('done'); toast(`${d.getMonth() + 1}月${d.getDate()}日になった（開発用）`, 2600); }); }
/* つづきから始めた時、途中だったお話にもどる */
async function resume() { if (save.flags.real_time_unlocked) daily(); if (save.story === 0) { await fade(true); await talkScene(orientation); } else if (save.story === 3) await talkScene(campfire); else if (save.story >= 5 && !save.flags.morning) await talkScene(morningTalk); }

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
  const VW = innerWidth, VH = innerHeight; if (mode === 'look') { const land = asp > 1, d = land ? 4.3 : Math.max(5.6, 1.1 / (tf * asp)); recCam.position.set(BOOTH, .95, d); recCam.lookAt(BOOTH, .62, 0); recCam.setViewOffset(VW, VH, land ? VW * .17 : 0, land ? 0 : VH * .22, VW, VH); lookYaw.v = lerp(lookYaw.v, lookYaw.to + Math.sin(t * .7) * .13, 1 - Math.exp(-dt * 6)); idlePose(t, dt); player.position.set(BOOTH, .08, 0); player.rotation.y = lookYaw.v; focus = d; }
  else { const d = Math.max(6.1, 1.42 / (tf * asp)), por = asp < .8 ? 1 : 0; recCam.position.set(Math.sin(t * .16) * .10, 1.86 + por * .2, d); recCam.lookAt(0, por ? 1.05 : 1.34, -.3); const bh = asp < 1 ? clamp(VH * .25, 176, 250) : clamp(VH * .33, VH < 480 ? 146 : 166, 290); recCam.setViewOffset(VW, VH, 0, clamp(bh / VH - .335, 0, .2) * VH * 1.25, VW, VH); focus = d + .4; const [a, b] = foxes.map(f => f.userData); a.turn = lerp(a.turn || 0, b.talk > 0 ? .28 : 0, dt * 4); b.turn = lerp(b.turn || 0, a.talk > 0 ? -.22 : 0, dt * 4); foxes.forEach(f => stepFox(f, dt, t)); }
  recCam.updateMatrixWorld(); uShade.value = 0;
}
function idlePose(t, dt) { body.root.position.y = 0; body.root.rotation.set(0, 0, 0); for (const k of ['legL', 'legR']) { body[k][0].rotation.x = 0; body[k][1].rotation.x = 0; } body.armL[0].rotation.set(0, 0, -.30 + Math.sin(t * 1.9) * .03); body.armR[0].rotation.set(0, 0, .30 - Math.sin(t * 1.9) * .03); body.armL[1].rotation.x = body.armR[1].rotation.x = -.18; body.head.rotation.set(Math.sin(t * 1.9) * .02, Math.sin(t * .8) * .05, Math.sin(t * .6) * .03); body.hip.scale.set(1, 1 + Math.sin(t * 1.9) * .012, 1); body.hip.rotation.y = 0; blink -= dt; if (blink < 0) blink = 1.8 + Math.random() * 3; const f = texFace[blink < .13 ? 1 : 0]; if (CM.face.map !== f) CM.face.map = f; }
function step(dt) {
  U.uTime.value += dt; if (mode === 'title') stepTitle(dt); else if (mode === 'rec' || mode === 'look') stepRec(dt); else if (mode === 'fly') { stepFly(dt); stepPuffs(dt); } else if (mode === 'room') { stepPlace(); stepRoom(dt); } else if (mode === 'dream') stepDream(dt);
  else if (mode === 'play') { if (hop) stepHop(dt); else stepPlayer(dt); stepAct(dt); stepPlace(); stepDrops(dt); stepShade(dt); stepCamera(dt); stepCull(camT.x, camT.z); stepFade(dt); stepPuffs(dt); if (planeObj) { const h = planeObj.userData.home, t = U.uTime.value; planeObj.position.y = h.y + Math.sin(t * .9) * .035; planeObj.rotation.z = Math.sin(t * .7) * .018; planeObj.visible = Math.abs(h.x - camT.x) < 27 && h.z > camT.z - 34 && h.z < camT.z + 14; } }
  if (save && ISLE) { stepClock(dt); if (mode === 'play' || mode === 'title' || mode === 'fly') { stepNPC(dt); stepTents(dt, camT.x, camT.z); stepFire(dt); pickLamps(mode === 'fly' ? fly.path.points[6].x : camT.x, mode === 'fly' ? fly.path.points[6].z : camT.z); } stepHud(dt); }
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
{ const g = $('#go'); if (save) { g.append(btn('つづきから', 'main', async () => { if (mode !== 'title') return; mode = 'busy'; sfx('done'); await fade(true); enterPlay(false); await fade(false); await resume(); }), el('small', '', save.isleName ? `${esc2(save.player.name)}さんの『${esc2(save.isleName)}』` : `${esc2(save.player.name)}さんの島`)); } else g.append(btn('はじめる', 'main', () => { if (mode !== 'title' || g.dataset.b) return; g.dataset.b = 1; sfx('done'); reception(); })); }
if (location.hash.startsWith('#dbg')) { auto = false; window.DBG = { P, step, draw, renderer, camera, recCam, scene, keys, camT, U, stick, ISLES, makeIsle, buildIsle, zone, groundY, freeAt, colliders, blocks, F, reg, SONGS, schedule, audioInit, INS, TREES, get mode() { return mode; }, set mode(v) { mode = v; }, get save() { return save; }, set save(v) { save = v; }, get hop() { return hop; }, get mode_() { return mode; }, tents, npcs, CAST, drops, TOD, setTOD, dressIsle, placeCast, findAct, doAct, get uiLock() { return uiLock; }, set uiLock(v) { uiLock = v; }, get TWIGS() { return TWIGS; }, canReach, reachable, findSite, tentBad, tentBlocks, get shot() { return shot; }, set shot(v) { shot = v; }, resSpec, get fire() { return fire; }, allTrees, get placing() { return placing; }, get ghostBad() { return ghostBad; }, nextDay, daily, dayKey, get ROOM() { return ROOM; }, startPlace, enterTent, loadSave, set flyOK(v) { flyOK = v; }, checkSave, pack, unpack, enterPlay, buildReception, lightRec, dressPlayer, player, recS, BOOTH, get foxes() { return foxes; }, fly, flyView, depart, stepFly, H, get ISLE() { return ISLE; }, get PIER() { return PIER; }, fld, aimSun, stepCull, finish, resize, reception, get AC() { return AC; }, run() { auto = true; requestAnimationFrame(loop); } }; }
step(.016); draw(); show('#title', true); document.body.classList.add('titled'); if (save) playSong(songFor()); requestAnimationFrame(loop); setTimeout(() => $('#loading').classList.add('off'), 120);
})();
