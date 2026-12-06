// @ts-nocheck
// The lifafa envelope: one smooth sheet per flap, folded and tucked in 3D (three.js).
import * as THREE from 'three';
import { paperTex } from './paper';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const STEP_NAMES = ['place condom', 'fold top and bottom', 'fold left', 'fold right and tuck', 'flip'];
export type Hooks = { onFrame?: (s: { T: number; playing: boolean; step: number; canDrag: boolean }) => void; onChange?: () => void };
export type Api = ReturnType<typeof initLifafa>;

export function initLifafa(host: HTMLElement, hooks: Hooks = {}) {
// ---------- dieline measurements (mm) ----------
const PW = 60.2, PH = 60.18, HW = PW / 2, HH = PH / 2;
const TB_LEN = 34.82, L_LEN = 49.9, L_R = 8;
const STRIP = 3.8, R_LEN = 37.9, R_ARC = 45.1;
const SLIT_D0 = 24.8, SLIT_D1 = 29.0, SLIT_V = 11, SLIT_ARC_V = 8, SLIT_R = 9.7, SLIT_CX = SLIT_D1 - SLIT_R;
const TH = 0.4; // 300 gsm board
const CREASE = 1.2; // a 300 gsm crease is round, not sharp

// ---------- small helpers ----------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => x * x * (3 - 2 * x);
const sm = (x, a, b) => ease(clamp((x - a) / (b - a)));
const seg = (t, a, b) => ease(clamp((t - a) / (b - a)));
function arcPts(cx, cy, r, a0, a1, n = 16) { const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return o; }

// ---------- materials ----------
function noiseTex(size, seed) {
  const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d');
  const d = x.createImageData(size, size); let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < size * size; i++) { const v = 128 + (rnd() - 0.5) * 70; d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255; }
  x.putImageData(d, 0, 0); x.globalAlpha = 0.5; x.filter = 'blur(0.7px)'; x.drawImage(c, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 40, 1 / 40); t.anisotropy = 8; return t;
}
const fibre = noiseTex(512, 7);
// printed faces: inside = the face that carries the message, outside = the face with the pack graphics
const TX0 = -81, TX1 = 73, TY0 = -66, TY1 = 66; // mm covered by each texture
const grain = paperTex(2.75, 2.35); // same 300 gsm ivory board as the box
const mk = () => new THREE.MeshStandardMaterial({ color: 0xfffaf0, roughness: 0.88, metalness: 0, bumpMap: grain, bumpScale: 3, roughnessMap: grain });
const matIn = mk(), matOut = mk();
const edgeMat = new THREE.MeshStandardMaterial({ color: 0xcfc5ae, roughness: 0.95, metalness: 0, bumpMap: grain, bumpScale: 3, roughnessMap: grain });
const paperMat = [matIn, matOut, edgeMat];
const texCache = {}; const loader = new THREE.TextureLoader();
function tex(v, side) { const k = v + side; if (!texCache[k]) { const t = loader.load((process.env.NEXT_PUBLIC_BASE_PATH || '') + '/media/lifafa/tex/' + v + '_' + side + '.jpg'); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; texCache[k] = t; } return texCache[k]; }
let VARIANT = 'delay';
function setVariant(v) { VARIANT = v; matIn.map = tex(v, 'in'); matOut.map = tex(v, 'out'); matIn.needsUpdate = matOut.needsUpdate = true; }
const uvOfEnv = (x, y) => [(x - TX0) / (TX1 - TX0), (y - TY0) / (TY1 - TY0)];

// ---------- scene (floating, seen from the front, no table) ----------
const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:pan-y';
host.appendChild(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 0.78;
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.35;
const camera = new THREE.PerspectiveCamera(30, 1, 8, 1500); camera.position.set(0, 0, 300);
const sun = new THREE.DirectionalLight(0xfff6ea, 2.6); sun.position.set(-90, 130, 190); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95, near: 60, far: 400 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.35; sun.shadow.radius = 3;
const fill = new THREE.DirectionalLight(0xdfe8ff, 0.35); fill.position.set(90, -40, 120);
scene.add(sun, fill, new THREE.HemisphereLight(0xffffff, 0xcfcfcf, 0.28));
const tilt = new THREE.Group(); scene.add(tilt);          // follows the pointer a little
const flipper = new THREE.Group(); tilt.add(flipper);      // turns the pack over like a page
const env = new THREE.Group(); flipper.add(env); env.position.z = -2.0;

// ---------- a flap that bends as one smooth sheet ----------
// Outline (convex) in flap space: u runs away from the crease, v across. The sheet is cut into thin
// strips along u that share their vertices, so it can follow any smooth curve with no seams.
function clipU(poly, a, b) {
  const clipEdge = (P, keep, inter) => { const o = []; for (let i = 0; i < P.length; i++) { const A = P[i], B = P[(i + 1) % P.length]; const ka = keep(A), kb = keep(B); if (ka) o.push(A); if (ka !== kb) o.push(inter(A, B)); } return o; };
  const at = (A, B, u) => { const t = (u - A[0]) / (B[0] - A[0]); return [u, A[1] + (B[1] - A[1]) * t]; };
  let P = clipEdge(poly, p => p[0] >= a - 1e-9, (A, B) => at(A, B, a));
  P = clipEdge(P, p => p[0] <= b + 1e-9, (A, B) => at(A, B, b));
  return P;
}
// triangulate a convex strip by zipping its two v-monotone chains: no zero-area triangles, so no cracks
function zipper(D) {
  const n = D.length; let imin = 0, imax = 0;
  for (let i = 1; i < n; i++) { if (D[i][1] < D[imin][1] - 1e-9 || (Math.abs(D[i][1] - D[imin][1]) < 1e-9 && D[i][0] < D[imin][0])) imin = i; if (D[i][1] > D[imax][1] + 1e-9 || (Math.abs(D[i][1] - D[imax][1]) < 1e-9 && D[i][0] > D[imax][0])) imax = i; }
  const c1 = [imin], c2 = [imin];
  for (let i = imin; i !== imax;) { i = (i + 1) % n; c1.push(i); }
  for (let i = imin; i !== imax;) { i = (i - 1 + n) % n; c2.push(i); }
  const out = []; let i = 0, j = 0;
  const area = (a, b, c) => Math.abs((D[b][0] - D[a][0]) * (D[c][1] - D[a][1]) - (D[b][1] - D[a][1]) * (D[c][0] - D[a][0]));
  while (i < c1.length - 1 || j < c2.length - 1) {
    if (j === c2.length - 1 || (i < c1.length - 1 && D[c1[i + 1]][1] <= D[c2[j + 1]][1])) { if (area(c1[i], c1[i + 1], c2[j]) > 1e-9) out.push([c1[i], c1[i + 1], c2[j]]); i++; }
    else { if (area(c1[i], c2[j], c2[j + 1]) > 1e-9) out.push([c1[i], c2[j], c2[j + 1]]); j++; }
  }
  return out;
}
class BendFlap {
  constructor(outline, cuts, { hole = null, vStep = 1.0, uvOf } = {}) {
    const keyF = new Map(), pos = [], rest = [], uvs = [], idxF = [], idxB = [], idxW = [];
    const vert = (side, u, v, w) => {
      const k = side + '|' + u.toFixed(4) + '|' + v.toFixed(4);
      if (keyF.has(k)) return keyF.get(k);
      const i = rest.length / 3; rest.push(u, v, w); pos.push(u, v, w); uvs.push(...uvOf(u, v)); keyF.set(k, i); return i;
    };
    for (let s = 0; s < cuts.length - 1; s++) {
      const a = cuts[s], b = cuts[s + 1];
      let P = clipU(outline, a, b); if (P.length < 3) continue;
      // densify the edges that lie on u = a or u = b so neighbouring strips share vertices
      const D = [];
      for (let i = 0; i < P.length; i++) {
        const A = P[i], B = P[(i + 1) % P.length]; D.push(A);
        const onLine = (Math.abs(A[0] - a) < 1e-7 && Math.abs(B[0] - a) < 1e-7) || (Math.abs(A[0] - b) < 1e-7 && Math.abs(B[0] - b) < 1e-7);
        if (onLine) { const v0 = A[1], v1 = B[1], dir = Math.sign(v1 - v0); let k = Math.ceil(v0 / vStep + (dir > 0 ? 1e-6 : -1e-6)); if (dir < 0) k = Math.floor(v0 / vStep - 1e-6);
          for (; dir > 0 ? k * vStep < v1 - 1e-6 : k * vStep > v1 + 1e-6; k += dir) { const vv = k * vStep; if (Math.abs(vv - v0) > 1e-6) D.push([A[0], vv]); } }
      }
      const holes = (hole && hole.strip === s) ? [hole.pts] : [];
      const tris = holes.length ? THREE.ShapeUtils.triangulateShape(D.map(p => new THREE.Vector2(p[0], p[1])), holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1])))) : zipper(D);
      const all = D.concat(...holes);
      for (const [i, j, k] of tris) {
        const p = all[i], q = all[j], r = all[k];
        const ccw = ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) > 0;
        const F = [vert('f', p[0], p[1], TH / 2), vert('f', q[0], q[1], TH / 2), vert('f', r[0], r[1], TH / 2)];
        const B = [vert('b', p[0], p[1], -TH / 2), vert('b', q[0], q[1], -TH / 2), vert('b', r[0], r[1], -TH / 2)];
        if (ccw) { idxF.push(F[0], F[1], F[2]); idxB.push(B[0], B[2], B[1]); } else { idxF.push(F[0], F[2], F[1]); idxB.push(B[0], B[1], B[2]); }
      }
      // walls along the outline (not along the strip lines) and around the hole
      const wall = (L, outward) => { for (let i = 0; i < L.length; i++) { const A = L[i], B = L[(i + 1) % L.length];
        const inner = (Math.abs(A[0] - a) < 1e-7 && Math.abs(B[0] - a) < 1e-7 && s > 0) || (Math.abs(A[0] - b) < 1e-7 && Math.abs(B[0] - b) < 1e-7 && s < cuts.length - 2);
        if (inner || Math.hypot(A[0] - B[0], A[1] - B[1]) < 1e-7) continue;
        const a1 = vert('w', A[0], A[1], TH / 2), a2 = vert('x', A[0], A[1], -TH / 2), b1 = vert('w', B[0], B[1], TH / 2), b2 = vert('x', B[0], B[1], -TH / 2);
        if (outward) { idxW.push(a1, a2, b2, a1, b2, b1); } else { idxW.push(a1, b2, a2, a1, b1, b2); } } };
      const ccwPoly = (L) => { let s2 = 0; for (let i = 0; i < L.length; i++) { const A = L[i], B = L[(i + 1) % L.length]; s2 += A[0] * B[1] - B[0] * A[1]; } return s2 > 0; };
      wall(D, ccwPoly(D)); holes.forEach(h => wall(h, !ccwPoly(h)));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idxF.concat(idxB, idxW)); g.addGroup(0, idxF.length, 0); g.addGroup(idxF.length, idxB.length, 1); g.addGroup(idxF.length + idxB.length, idxW.length, 2);
    g.computeVertexNormals();
    this.geo = g; this.rest = new Float32Array(rest); this.maxU = Math.max(...outline.map(p => p[0]));
    this.mesh = new THREE.Mesh(g, paperMat); this.mesh.castShadow = true; this.mesh.receiveShadow = false; this.mesh.frustumCulled = false;
    this.disp = null; // optional (u, v, restIndex) -> extra offset along the sheet normal
  }
  // heading(u): angle of the sheet in the (u, z) plane; 0 = flat open, PI = folded flat over the panel
  centreline(heading, du = 0.1) {
    const n = Math.ceil(this.maxU / du) + 2, X = new Float32Array(n), Z = new Float32Array(n), A = new Float32Array(n);
    let x = 0, z = 0;
    for (let i = 0; i < n; i++) { const u = i * du, a = heading(u); A[i] = a; X[i] = x; Z[i] = z; const am = heading(u + du / 2); x += du * Math.cos(am); z += du * Math.sin(am); }
    return { X, Z, A, du, n };
  }
  apply(cl) {
    const p = this.geo.attributes.position.array, r = this.rest, { X, Z, A, du, n } = cl;
    for (let i = 0; i < r.length; i += 3) {
      const u = r[i], v = r[i + 1]; let w = r[i + 2];
      const f = Math.min(n - 1.001, Math.max(0, u / du)), k = Math.floor(f), t = f - k;
      const x = X[k] + (X[k + 1] - X[k]) * t, z = Z[k] + (Z[k + 1] - Z[k]) * t, a = A[k] + (A[k + 1] - A[k]) * t;
      if (this.disp) w += this.disp(u, v, i / 3);
      p[i] = x - w * Math.sin(a); p[i + 1] = v; p[i + 2] = z + w * Math.cos(a);
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.computeVertexNormals();
  }
}
const cr = (u, u0) => sm(u, u0, u0 + CREASE);
function steps(a, b, h) { const o = []; for (let u = a; u < b - 1e-9; u += h) o.push(+u.toFixed(4)); o.push(b); return o; }
// find the ramp angle that lifts a folded flap to height h
function solveRamp(flap, rampEnd, h) {
  let lo = 0, hi = 1.5;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; const c = flap.centreline(u => (Math.PI - m) * cr(u, 0) + m * sm(u, CREASE, rampEnd)); (c.Z[c.n - 1] < h ? (lo = m) : (hi = m)); }
  return (lo + hi) / 2;
}

// centre panel (does not bend)
const panel = new BendFlap([[0, -HH], [PW, -HH], [PW, HH], [0, HH]], [0, PW], { vStep: 6, uvOf: (u, v) => uvOfEnv(u - HW, v) });
{ const root = new THREE.Group(); root.position.set(-HW, 0, 0); root.add(panel.mesh); env.add(root); panel.apply(panel.centreline(() => 0)); }

// top / bottom flaps
function tbFlap(sign) {
  const r = 8, w1 = 28, L = TB_LEN;
  const out = [[0, -HW], [5, -w1], [L - r, -w1]].concat(arcPts(L - r, -w1 + r, r, -Math.PI / 2, 0, 10)).concat(arcPts(L - r, w1 - r, r, 0, Math.PI / 2, 10)).concat([[5, w1], [0, HW]]);
  const f = new BendFlap(out, steps(0, L, 0.8), { vStep: 1.4, uvOf: sign > 0 ? ((u, v) => uvOfEnv(-v, HH + u)) : ((u, v) => uvOfEnv(v, -HH - u)) });
  const root = new THREE.Group(); root.position.set(0, sign * HH, 0); root.rotation.z = sign * Math.PI / 2; root.add(f.mesh); env.add(root);
  return f;
}
const top = tbFlap(1), bot = tbFlap(-1);
const Z_TB = 2.05; const A_TB = solveRamp(top, 6, Z_TB);
// the bottom flap folds second, so it rests one board thickness above the top flap where they overlap (no z-fighting)
const A_BT = solveRamp(bot, 6, Z_TB + TH + 0.03);

// left flap, with the real slit cut through it
const slitHole = (() => {
  const a = Math.atan2(SLIT_ARC_V, SLIT_D0 - SLIT_CX);
  const poly = [[SLIT_D0, -SLIT_V], ...arcPts(SLIT_CX, 0, SLIT_R, -a, a, 26), [SLIT_D0, SLIT_V]];
  const A = [], B = []; const w = 0.3;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[Math.min(i + 1, poly.length - 1)], o = poly[Math.max(i - 1, 0)];
    let tx = q[0] - o[0], ty = q[1] - o[1]; const l = Math.hypot(tx, ty); tx /= l; ty /= l; A.push([p[0] - ty * w, p[1] + tx * w]); B.push([p[0] + ty * w, p[1] - tx * w]); }
  return A.concat(B.reverse());
})();
const left = (() => {
  const r = L_R, e = L_LEN;
  const out = [[0, -HH], [e - r, -HH]].concat(arcPts(e - r, -HH + r, r, -Math.PI / 2, 0, 12)).concat(arcPts(e - r, HH - r, r, 0, Math.PI / 2, 12)).concat([[0, HH]]);
  const cuts = steps(0, 24.0, 0.5).concat(steps(29.8, e, 0.6)); // 24.0 - 29.8 is one stiff strip holding the slit
  const f = new BendFlap(out, cuts, { hole: { strip: cuts.indexOf(24.0), pts: slitHole }, uvOf: (u, v) => uvOfEnv(-HW - u, -v) });
  const root = new THREE.Group(); root.position.set(-HW, 0, 0); root.rotation.z = Math.PI; root.add(f.mesh); env.add(root);
  return f;
})();

// right strip + flap, one piece, no cuts
const R_TOT = STRIP + R_LEN;
const sTipU = (v) => STRIP + (R_LEN - R_ARC) + Math.sqrt(R_ARC * R_ARC - v * v);
const right = (() => {
  const out = [[0, -HH], [sTipU(HH), -HH]];
  for (let i = 1; i < 40; i++) { const v = -HH + 2 * HH * i / 40; out.push([sTipU(v), v]); }
  out.push([sTipU(HH), HH], [0, HH]);
  const f = new BendFlap(out, steps(0, R_TOT, 0.5), { vStep: 0.9, uvOf: (u, v) => uvOfEnv(HW + u, v) });
  const root = new THREE.Group(); root.position.set(HW, 0, 0); root.add(f.mesh); env.add(root);
  return f;
})();

// final heights: right flap rests on top, left flap under it, the right flap's tip goes under the slit
const rightHeading = (q1, q2, curl) => (u) => q1 * cr(u, 0) + q2 * cr(u, STRIP) + curl * sm(u, STRIP + 10, R_TOT);
const restR = right.centreline(rightHeading(Math.PI / 2, Math.PI / 2, 0));
const Z_R = restR.Z[restR.n - 1];
const Z_L = Z_R - 0.75;
const A_L = solveRamp(left, 7, Z_L);
// where (in env x) the right flap meets the slit, for each v
const crossX = (v) => { const av = Math.abs(v); return av < SLIT_ARC_V ? -HW + SLIT_CX + Math.sqrt(SLIT_R * SLIT_R - v * v) : -HW + SLIT_D0; };
const restXR = new Float32Array(right.rest.length / 3);
{ const { X, du, n } = restR; for (let i = 0; i < restXR.length; i++) { const u = right.rest[i * 3]; const f = Math.min(n - 1.001, u / du), k = Math.floor(f); restXR[i] = HW + X[k] + (X[k + 1] - X[k]) * (f - k); } }
const tipW = new Float32Array(restXR.length);
for (let i = 0; i < tipW.length; i++) { const v = right.rest[i * 3 + 1]; const past = crossX(v) - restXR[i]; tipW[i] = sm(past, 0.1, 3.2) * (1 - sm(Math.abs(v), 9.0, 11.5)); }
let dipNow = 0; right.disp = (u, v, i) => dipNow * tipW[i];
// the lens (the tab inside the slit) lifts up, so the right flap tip can slide under it
const lensW = new Float32Array(left.rest.length / 3);
for (let i = 0; i < lensW.length; i++) { const u = left.rest[i * 3], v = left.rest[i * 3 + 1];
  const inLens = Math.hypot(u - SLIT_CX, v) < SLIT_R - 0.1 && u > SLIT_D0 - 1.0 && Math.abs(v) < SLIT_V - 0.5;
  lensW[i] = inLens ? Math.pow(sm(u, 24.0, SLIT_D1 - 0.3), 1.0) : 0; }
let lensNow = 0; left.disp = (u, v, i) => -lensNow * lensW[i];
const LENS_LIFT = 1.1, TIP_DIP = 0.35;
// ---------- condom in its foil pack ----------
const sachet = (() => {
  const W = 50, T = 0.8, n = 170, hw = W / 2;
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const vnoise = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    return (hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u) * (1 - v) + (hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u) * v; };
  const SEAL = 3.4;
  const mk = (sgn) => {
    const g = new THREE.PlaneGeometry(W, W, n, n); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i); const ed = hw - Math.max(Math.abs(x), Math.abs(y));
      const s = clamp((ed - SEAL) / 5); const pil = s * s * (3 - 2 * s); const r = Math.hypot(x, y);
      let z = 0.05 + (T - 0.05) * Math.pow(pil, 0.8);
      z += 0.2 * (vnoise(x * 0.28 + 3, y * 0.28) - 0.5) * pil + 0.05 * (vnoise(x * 0.9, y * 0.9 + 9) - 0.5) * pil;
      if (sgn > 0) z += 0.2 * Math.exp(-Math.pow((r - 15) / 1.9, 2)) * pil - 0.06 * Math.exp(-Math.pow(r / 7, 2)) * pil;
      if (ed < SEAL) { const along = Math.abs(x) > Math.abs(y) ? y : x; z += 0.03 * Math.sin(along * 4.2); }
      p.setZ(i, sgn * z);
    }
    g.computeVertexNormals(); return g;
  };
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
  const grd = x.createLinearGradient(0, 0, S, S); grd.addColorStop(0, '#3a3a44'); grd.addColorStop(0.5, '#14141a'); grd.addColorStop(1, '#2c2c36');
  x.fillStyle = grd; x.fillRect(0, 0, S, S);
  x.fillStyle = '#d9d9e2'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = 'bold 54px ui-monospace, Menlo, Consolas, monospace'; x.fillText('1N CONDOM', S / 2, S * 0.2);
  x.font = '30px ui-monospace, Menlo, Consolas, monospace'; x.fillStyle = '#9a9aa8'; x.fillText('EXTRA THIN · SINGLE USE', S / 2, S * 0.26);
  x.strokeStyle = 'rgba(255,255,255,0.14)'; x.lineWidth = 6; x.strokeRect(S * 3.4 / W, S * 3.4 / W, S - 2 * S * 3.4 / W, S - 2 * S * 3.4 / W);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const a = document.createElement('canvas'); a.width = a.height = 256; const ax = a.getContext('2d');
  ax.fillStyle = '#000'; ax.fillRect(0, 0, 256, 256); ax.fillStyle = '#fff'; ax.beginPath(); ax.roundRect(0, 0, 256, 256, 10); ax.fill();
  const alpha = new THREE.CanvasTexture(a);
  const mat = new THREE.MeshStandardMaterial({ map, alphaMap: alpha, alphaTest: 0.5, metalness: 0.88, roughness: 0.3, envMapIntensity: 2.4, side: THREE.DoubleSide });
  const g = new THREE.Group(); const t1 = new THREE.Mesh(mk(1), mat), t2 = new THREE.Mesh(mk(-1), mat);
  t1.castShadow = t2.castShadow = t1.receiveShadow = t2.receiveShadow = true; g.add(t1, t2); return g;
})();
env.add(sachet);
const SACHET_Z = TH / 2 + 0.8;
sachet.scale.z = 0.75; // the foil pack fits between the panel and the top flap, with no overlap

// ---------- timeline ----------
const STEPS = [
  { name: 'place condom', end: 0.10 }, { name: 'fold top + bottom', end: 0.30 }, { name: 'fold left', end: 0.50 },
  { name: 'fold right + tuck', end: 0.90 }, { name: 'flip', end: 1.0 },
];
const off = { x: 0, y: 0 };
// look up z of a centreline (env x -> z) for the left flap
function envLine(cl, x0, sx) { const xs = new Float32Array(cl.n), zs = cl.Z; for (let i = 0; i < cl.n; i++) xs[i] = x0 + sx * cl.X[i]; return { xs, zs }; }
function zAtX(L, x) { const { xs, zs } = L; for (let i = 0; i < xs.length - 1; i++) { const a = xs[i], b = xs[i + 1]; if ((x - a) * (x - b) <= 0 && a !== b) return zs[i] + (zs[i + 1] - zs[i]) * (x - a) / (b - a); } return -1e9; }
function pose(t) {
  sachet.position.set(off.x, off.y, SACHET_Z + (1 - seg(t, 0, 0.10)) * 38);
  const pt = seg(t, 0.10, 0.24), pb = seg(t, 0.15, 0.30);
  top.apply(top.centreline(u => pt * ((Math.PI - A_TB) * cr(u, 0) + A_TB * sm(u, CREASE, 6))));
  bot.apply(bot.centreline(u => pb * ((Math.PI - A_BT) * cr(u, 0) + A_BT * sm(u, CREASE, 6))));
  // left flap: folds over, then bows up while the right flap is tucked (the slit zone stays straight)
  const pl = seg(t, 0.32, 0.50);
  const bow = 0.13 * seg(t, 0.60, 0.70) * (1 - seg(t, 0.80, 0.90));
  const lh = (u) => pl * ((Math.PI - A_L) * cr(u, 0) + A_L * sm(u, CREASE, 7)) - bow * (sm(u, 4, 22) - sm(u, 31, 46));
  lensNow = LENS_LIFT * seg(t, 0.62, 0.72) * (1 - 0.1 * seg(t, 0.82, 0.90));
  const lcl = left.centreline(lh); left.apply(lcl);
  const LL = envLine(lcl, -HW, -1);
  // right flap: wall up, then over the left flap; it curls and its tip slips under the slit
  const p1 = seg(t, 0.52, 0.60), p2 = seg(t, 0.56, 0.74);
  const curl = 0.2 * seg(t, 0.64, 0.72) * (1 - seg(t, 0.80, 0.90));
  const q1 = p1 * Math.PI / 2;
  const fits = (q2) => {
    const c = right.centreline(rightHeading(q1, q2, curl), 0.25);
    for (let i = 0; i < c.n; i++) { const u = i * c.du; if (u < STRIP + 4) continue; const x = HW + c.X[i]; if (x < crossX(0) + 1.0) break; const zl = zAtX(LL, x); if (c.Z[i] < zl + TH + 0.3) return false; }
    return true;
  };
  let q2 = p2 * Math.PI / 2;
  if (pl > 0.99 && !fits(q2)) { let lo = 0, hi = q2; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; fits(m) ? (lo = m) : (hi = m); } q2 = lo; }
  const rcl = right.centreline(rightHeading(q1, q2, curl));
  const dipPhase = seg(t, 0.70, 0.82);
  dipNow = dipPhase * TIP_DIP;
  right.apply(rcl);
  const pf = seg(t, 0.92, 1.0);
  flipper.rotation.y = pf * Math.PI; flipper.position.z = 30 * Math.sin(Math.PI * pf);
}
let T = 0, target = null, playing = false, playStop = 0.9; const DUR = 6;
const ENDS = [0.10, 0.30, 0.50, 0.90, 1.0];
function next() { const i = ENDS.findIndex((e) => e > T + 0.012); target = i < 0 ? 0 : ENDS[i]; playing = false; }
pose(0);

// ---------- drag the condom (it snaps back) ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let drag = null;
function setNdc(e) { const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); }
const DRAG = { x: 27, yMin: -50, yMax: 12 }; // down far enough to pull the condom almost fully off the message
const canDrag = () => T <= 0.12;
let down = null;
canvas.addEventListener('pointerdown', (e) => {
  setNdc(e); down = { x: e.clientX, y: e.clientY, onSachet: canDrag() && ray.intersectObject(sachet, true).length > 0 };
  if (!canDrag()) return;
  if (ray.intersectObject(sachet, true).length) {
    const wp = new THREE.Vector3(); sachet.getWorldPosition(wp);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -wp.z); const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return;
    const l = env.worldToLocal(hit.clone()); drag = { plane, dx: sachet.position.x - l.x, dy: sachet.position.y - l.y };
    playing = false; target = null; if (T > 0.1) T = 0.1; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; canvas.style.touchAction = 'none';
    hooks.onChange && hooks.onChange();
  }
});
canvas.addEventListener('pointermove', (e) => {
  setNdc(e);
  const r = canvas.getBoundingClientRect(); mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.y = ((e.clientY - r.top) / r.height) * 2 - 1;
  if (drag) { const hit = new THREE.Vector3(); if (ray.ray.intersectPlane(drag.plane, hit)) { const l = env.worldToLocal(hit); off.x = clamp(l.x + drag.dx, -DRAG.x, DRAG.x); off.y = clamp(l.y + drag.dy, DRAG.yMin, DRAG.yMax); } }
  else canvas.style.cursor = (canDrag() && ray.intersectObject(sachet, true).length) ? 'grab' : 'pointer';
});
const mouse = { x: 0, y: 0 };
const endDrag = () => { if (drag) { drag = null; canvas.style.cursor = 'pointer'; canvas.style.touchAction = 'pan-y'; } };
canvas.addEventListener('pointerup', (e) => { const d = down; down = null; const wasDrag = !!drag; endDrag(); if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) { next(); hooks.onChange && hooks.onChange(); } });
void 0; canvas.addEventListener('pointercancel', () => { down = null; endDrag(); });
canvas.addEventListener('pointerleave', () => { mouse.x = mouse.y = 0; });

// ---------- sizing: the camera fits the open dieline, then moves in as the pack closes ----------
let fitW = 1, fitH = 1;
function resize() {
  const w = host.clientWidth || 1, h = host.clientHeight || 1; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  const k = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); fitH = 150 / k; fitW = 178 / (k * camera.aspect);
}
const ro = new ResizeObserver(resize); ro.observe(host); resize();
const camDist = () => Math.max(fitH, fitW) * (1 - 0.42 * seg(T, 0.50, 0.90));

// ---------- loop ----------
let last = performance.now(), lastPosed = -1, lastOff = '', raf = 0, running = false;
function frame(now) {
  if (!running) return;
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (playing) { T += dt / DUR; if (T >= playStop) { T = playStop; playing = false; } }
  else if (target !== null) { const d = target - T; const step = Math.max(0.05, Math.abs(d)) * dt * 2.8; if (Math.abs(d) <= step) { T = target; target = null; } else T += Math.sign(d) * step; }
  if (!drag) { const k = Math.min(1, dt * 9); off.x -= off.x * k; off.y -= off.y * k; if (Math.abs(off.x) + Math.abs(off.y) < 0.01) off.x = off.y = 0; }
  const o = off.x.toFixed(3) + off.y.toFixed(3);
  if (T !== lastPosed || o !== lastOff) { pose(T); lastPosed = T; lastOff = o; }
  const k2 = Math.min(1, dt * 4); tilt.rotation.y += (mouse.x * 0.16 - tilt.rotation.y) * k2; tilt.rotation.x += (mouse.y * 0.1 - tilt.rotation.x) * k2;
  camera.position.z += (camDist() - camera.position.z) * Math.min(1, dt * 6);
  renderer.render(scene, camera);
  hooks.onFrame && hooks.onFrame({ T, playing, step: Math.max(0, STEPS.findIndex((s) => T <= s.end + 1e-6)), canDrag: canDrag() });
  raf = requestAnimationFrame(frame);
}
function start() { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
function stop() { running = false; cancelAnimationFrame(raf); }
camera.position.z = camDist();
setVariant('delay');

return {
  start, stop,
  play() { if (T >= 0.9) T = 0; playStop = T < 0.9 ? 0.9 : 1; playing = true; target = null; },
  next,
  pause() { playing = false; },
  seek(t) { T = clamp(t); playing = false; target = null; },
  goStep(i) { target = STEPS[i].end; playing = false; },
  setVariant,
  // a frozen copy of the closed pack (own geometry, shared paper materials) for use in other scenes, e.g. the 10-pack box
  // the live folding pack, for use in another scene (e.g. the home tile): poseAt(t) folds it, 0 = open dieline, 0.9 = closed
  live: () => env, poseAt(t) { pose(t); }, materials: () => ({ matIn, matOut, edgeMat }),
  snapshot() { pose(0.9); const g = env.clone(true); g.traverse((o) => { if (o.isMesh) o.geometry = o.geometry.clone(); }); return g; },
  isPlaying: () => playing,
  dispose() { stop(); ro.disconnect(); renderer.dispose(); canvas.remove(); },
};
}
