/* codegraph-orbit viewer: GPU-drawn 3D code graphs (three.js), layout in a web worker. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n).toLocaleString('en');

// ---------------------------------------------------------------- look
const REL_COLORS = {
  calls: '#f2a65a', indirect_call: '#e0894a', imports: '#6cb8ff', imports_from: '#4f9be8',
  contains: '#7d8596', method: '#b48cff', references: '#7ee0a8', inherits: '#ff7aa8',
  implements: '#ff9ec0', extends: '#ff7aa8', declares: '#d6c36a', instantiates: '#5fd4d4', decorates: '#c9a0ff',
};
const REL_WORDS = {
  calls: 'calls', indirect_call: 'may call', imports: 'imports', imports_from: 'imports from', contains: 'contains',
  method: 'has method', references: 'refers to', inherits: 'inherits from', implements: 'implements',
  extends: 'extends', declares: 'declares', instantiates: 'creates', decorates: 'decorates',
};
const PALETTE = ['#f2b45a', '#6cb8ff', '#ff7aa8', '#7ee0a8', '#b48cff', '#5fd4d4', '#ff9f6b', '#d6c36a', '#8fb3ff', '#e27ad8', '#9be36b', '#ff6f6f'];
const KIND_COLORS = { class: '#ff7aa8', function: '#f2b45a', file: '#6cb8ff', concept: '#7ee0a8' };
const relColor = (r) => REL_COLORS[r] || '#a3a9b8';
const relWord = (r) => REL_WORDS[r] || String(r).replace(/_/g, ' ');
const BIG = 2500;        // graphs bigger than this open as groups
const HI_CAP = 1500;     // most links drawn lit at once
const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

// ---------------------------------------------------------------- settings
const DEFAULTS = { flow: 'selected', speed: 4, labels: 'smart', colorBy: 'group', glow: true, arrows: true, sizeByLinks: true, rotate: false, light: false, hidden: {} };
let S;
try { S = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('orbit:settings') || '{}') }; } catch { S = { ...DEFAULTS }; }
if (!['selected', 'all', 'off'].includes(S.flow)) S.flow = 'selected';
const save = () => { try { localStorage.setItem('orbit:settings', JSON.stringify(S)); } catch { /* private mode */ } };
const OUT = () => new THREE.Color(S.light ? '#c26a00' : '#ffb547');
const IN = () => new THREE.Color(S.light ? '#00908a' : '#3ddbd9');
const BG = () => new THREE.Color(S.light ? '#f3efe6' : '#07090d');

// ---------------------------------------------------------------- loading UI
const loader = {
  show(title, step) { $('#loader').hidden = false; $('#loader').classList.remove('fade'); $('#loader-title').textContent = title; this.step(step, 0); },
  step(text, p, note = '') { $('#loader-step').textContent = text; $('#loader-bar').style.width = `${Math.round(p * 100)}%`; $('#loader-note').textContent = note; },
  hide() { $('#loader').classList.add('fade'); setTimeout(() => { if ($('#loader').classList.contains('fade')) $('#loader').hidden = true; }, 400); },
};
const topProgress = (p) => { $('#progress').hidden = p == null; if (p != null) $('#progress-bar').style.width = `${Math.round(p * 100)}%`; };

// ---------------------------------------------------------------- three.js
const canvas = $('#graph');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 400000);
camera.position.set(0, 0, 800);
scene.add(camera);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, rotateSpeed: 0.7, zoomSpeed: 1.15, panSpeed: 0.9, autoRotateSpeed: 0.55, screenSpacePanning: true });
scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2d3a, 2.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(0.6, 1, 0.4);
camera.add(sun); // light follows the view, so the side you look at is always lit
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.5, 0.62);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.25, 'rgba(255,255,255,0.45)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const GLOW = glowTexture();
const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
const halo2 = new THREE.Sprite(halo.material.clone());
halo.visible = halo2.visible = false;
scene.add(halo, halo2);

const FLOW_VERT = `
  uniform float uTime, uSpeed, uSize, uScale;
  attribute vec3 aB; attribute float aOff; attribute vec3 aCol; attribute float aOn;
  varying vec3 vCol; varying float vA;
  void main() {
    vec3 d = aB - position; float len = max(length(d), 1.0);
    float t = fract(aOff + uTime * uSpeed / len);
    vec4 mv = modelViewMatrix * vec4(position + d * t, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aOn > 0.0 ? clamp(uSize * uScale / -mv.z, 1.5, 22.0) : 0.0;
    vCol = aCol; vA = aOn * smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.88, t);
  }`;
const FLOW_FRAG = `
  varying vec3 vCol; varying float vA;
  void main() { float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.12, d) * vA; if (a < 0.02) discard; gl_FragColor = vec4(vCol, a); }`;
const flowMaterial = (size) => new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uSpeed: { value: 40 }, uSize: { value: size }, uScale: { value: 400 } },
  vertexShader: FLOW_VERT, fragmentShader: FLOW_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
});

// cylinder along +Z from 0 to 1, cone pointing +Z with its tip at 0
const TUBE = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
const CONE = new THREE.ConeGeometry(1, 1, 12).translate(0, -0.5, 0).rotateX(Math.PI / 2);

// ---------------------------------------------------------------- state
let projects = [], project = null, raw = null;
let byId = new Map(), outRaw = new Map(), inRaw = new Map(), degRaw = new Map(), groups = new Map();
let view = { mode: 'all', group: null };
let V = null;              // the view being drawn
let objs = {};             // its three.js objects
let hover = null, sel = null; // { t: 'n', i } | { t: 'l', i }
let focusKey = '';
let worker = null, layoutJob = 0, userMoved = false, afterLayout = null;
const tmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), v: new THREE.Vector3(), w: new THREE.Vector3(), s: new THREE.Vector3(), z: new THREE.Vector3(0, 0, 1), c: new THREE.Color() };

// ---------------------------------------------------------------- layout cache (IndexedDB)
const cache = (() => {
  let dbp;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('codegraph-orbit', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('layouts');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  return {
    async get(k) { try { const db = await open(); return await new Promise((res) => { const q = db.transaction('layouts').objectStore('layouts').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch { return null; } },
    async set(k, v) { try { const db = await open(); db.transaction('layouts', 'readwrite').objectStore('layouts').put(v, k); } catch { /* no storage */ } },
  };
})();

// ---------------------------------------------------------------- data
async function fetchJSON(url, onProgress) {
  const res = await fetch(url);
  const total = +res.headers.get('Content-Length') || 0;
  if (!res.body || !total) return res.json();
  const reader = res.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(got / total, got); }
  const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(all));
}

async function loadProject(p) {
  project = p;
  $('#search').value = ''; $('#search-results').hidden = true;
  for (const b of document.querySelectorAll('#project-list button')) b.setAttribute('aria-current', b.dataset.id === p.id);
  history.replaceState(null, '', '#' + encodeURIComponent(p.id));
  try { localStorage.setItem('orbit:project', p.id); } catch { /* ignore */ }
  loader.show(`Opening ${p.name}`, 'Reading the graph');
  raw = await fetchJSON('api/graph?id=' + encodeURIComponent(p.id), (f, b) => loader.step(`Reading the graph · ${(b / 1048576).toFixed(1)} MB`, f * 0.3));
  if (raw.error) { loader.step(raw.error, 0); return; }
  byId = new Map(raw.nodes.map((n) => [n.id, n]));
  outRaw = new Map(); inRaw = new Map(); degRaw = new Map();
  for (const l of raw.links) {
    (outRaw.get(l.source) || outRaw.set(l.source, []).get(l.source)).push(l);
    (inRaw.get(l.target) || inRaw.set(l.target, []).get(l.target)).push(l);
    degRaw.set(l.source, (degRaw.get(l.source) || 0) + 1);
    degRaw.set(l.target, (degRaw.get(l.target) || 0) + 1);
  }
  groups = new Map();
  for (const n of raw.nodes) {
    let g = groups.get(n.g);
    if (!g) groups.set(n.g, (g = { g: n.g, name: n.gn, members: [] }));
    g.members.push(n);
  }
  for (const g of groups.values()) {
    g.members.sort((a, b) => (degRaw.get(b.id) || 0) - (degRaw.get(a.id) || 0));
    if (!g.name || /^Community \d+$/.test(g.name)) g.name = g.members[0]?.label || 'Group ' + g.g;
  }
  renderRelations();
  view = { mode: raw.nodes.length > BIG ? 'groups' : 'all', group: null };
  await show();
}

const relOn = (r) => !S.hidden[r];

function buildView() {
  let nodes, links;
  if (view.mode === 'groups') {
    nodes = [...groups.values()].map((g) => ({ id: 'group:' + g.g, isGroup: true, g: g.g, label: g.name, count: g.members.length, k: 'group' }));
    const agg = new Map();
    for (const l of raw.links) {
      const a = byId.get(l.source).g, b = byId.get(l.target).g;
      if (a === b) continue;
      const key = a + '>' + b;
      let e = agg.get(key);
      if (!e) agg.set(key, (e = { source: 'group:' + a, target: 'group:' + b, count: 0, rels: {}, items: [] }));
      e.count++; e.rels[l.r] = (e.rels[l.r] || 0) + 1;
      if (e.items.length < 60) e.items.push(l);
    }
    links = [...agg.values()].map((e) => ({ ...e, r: Object.entries(e.rels).sort((x, y) => y[1] - x[1])[0][0] }));
  } else if (view.mode === 'group') {
    const members = groups.get(view.group).members;
    const inside = new Set(members.map((n) => n.id)), extra = new Set();
    links = [];
    for (const l of raw.links) {
      const si = inside.has(l.source), ti = inside.has(l.target);
      if (!si && !ti) continue;
      links.push(l);
      if (!si) extra.add(l.source);
      if (!ti) extra.add(l.target);
    }
    nodes = [...members, ...[...extra].map((id) => ({ ...byId.get(id), ghost: true, g: -1 }))];
  } else {
    nodes = raw.nodes; links = raw.links;
  }
  const N = nodes.length, idx = new Map(nodes.map((n, i) => [n.id, i]));
  const L = links.map((l) => ({ s: idx.get(l.source), t: idx.get(l.target), r: l.r, raw: l, count: l.count, rels: l.rels, items: l.items }))
    .filter((l) => l.s !== undefined && l.t !== undefined && l.s !== l.t);
  return { nodes, links: L, N, E: L.length, idx };
}

function viewKey() { return view.mode === 'group' ? 'group:' + view.group : view.mode; }

async function show() {
  hover = sel = null; focusKey = '';
  $('#details').hidden = true; $('#tip').hidden = true;
  const v = buildView();
  V = v;
  const { N, E } = v;
  v.outL = Array.from({ length: N }, () => []);
  v.inL = Array.from({ length: N }, () => []);
  v.links.forEach((l, k) => { v.outL[l.s].push(k); v.inL[l.t].push(k); });
  v.deg = new Int32Array(N);
  v.links.forEach((l) => { if (relOn(l.r)) { v.deg[l.s]++; v.deg[l.t]++; } });
  v.radius = new Float32Array(N);
  v.pos = new Float32Array(N * 3); v.target = new Float32Array(N * 3);
  v.sx = new Float32Array(N); v.sy = new Float32Array(N); v.sw = new Float32Array(N); v.sr = new Float32Array(N);
  v.hi = [];
  sizeNodes();
  buildObjects();
  renderChrome();

  // layout: cached, or computed in the worker
  const key = ['v2', project.id, raw.commit, viewKey(), N, E].join('|');
  v.key = key;
  const cached = await cache.get(key);
  if (V !== v) return;
  userMoved = false;
  if (cached && cached.length === N * 3) {
    v.pos.set(cached); v.target.set(cached); v.settled = false;
    loader.step('Drawing', 1);
    fitCamera(false);
    loader.hide(); topProgress(null);
    runAfterLayout();
  } else {
    startLayout(v);
  }
}

function startLayout(v) {
  if (!worker) worker = new Worker('layout-worker.js');
  const job = ++layoutJob;
  let first = true;
  const what = view.mode === 'groups' ? 'groups' : 'things';
  loader.step(`Placing ${fmt(v.N)} ${what}`, 0.3);
  topProgress(0);
  worker.onmessage = (e) => {
    if (job !== layoutJob || V !== v) return;
    const { pos, progress, done } = e.data;
    v.target.set(pos);
    if (first) { v.pos.set(pos); first = false; fitCamera(false); }
    v.settled = false;
    topProgress(progress);
    loader.step(`Placing ${fmt(v.N)} ${what} · ${Math.round(progress * 100)}%`, 0.3 + progress * 0.7,
      progress > 0.15 ? 'You can start looking around; it keeps settling.' : '');
    if (progress > 0.15 || done) loader.hide();
    if (done) {
      topProgress(null);
      cache.set(v.key, pos.slice());
      if (!userMoved) fitCamera(true);
      runAfterLayout();
    }
  };
  const groupsArr = new Int32Array(v.N);
  v.nodes.forEach((n, i) => (groupsArr[i] = n.g ?? 0));
  const linkArr = new Uint32Array(v.E * 2);
  v.links.forEach((l, k) => { linkArr[k * 2] = l.s; linkArr[k * 2 + 1] = l.t; });
  worker.postMessage({ groups: groupsArr, links: linkArr, sizes: v.radius });
}

function runAfterLayout() { const f = afterLayout; afterLayout = null; if (f) setTimeout(f, 50); }

function sizeNodes() {
  const v = V;
  for (let i = 0; i < v.N; i++) {
    const n = v.nodes[i];
    v.radius[i] = n.isGroup ? 2.5 + Math.cbrt(n.count) * 2.6 : n.ghost ? 1.4 : S.sizeByLinks ? 1.6 + Math.sqrt(v.deg[i]) * 0.85 : 2.2;
  }
}

const topFolder = (f) => { const p = String(f || '').split('/'); return p.length > 1 ? p.slice(0, Math.min(2, p.length - 1)).join('/') : '(root)'; };
function baseNodeColor(n, out) {
  if (n.ghost) return out.set(S.light ? '#b9b2a4' : '#40465a');
  if (!n.isGroup && S.colorBy === 'kind') return out.set(KIND_COLORS[n.k] || (S.light ? '#7d7768' : '#9aa3b5'));
  const key = !n.isGroup && S.colorBy === 'folder' ? hash(topFolder(n.f)) : (n.g < 0 ? 0 : n.g);
  out.set(PALETTE[key % PALETTE.length]);
  const round = Math.floor(key / PALETTE.length) % 3;
  if (round) out.offsetHSL(0, -0.08 * round, round === 1 ? 0.1 : -0.08);
  if (S.light) out.offsetHSL(0, 0.05, -0.18);
  return out;
}

// ---------------------------------------------------------------- scene objects
function dropObject(o) { if (!o) return; scene.remove(o); if (o.geometry !== TUBE && o.geometry !== CONE) o.geometry?.dispose(); o.material?.dispose(); }
function disposeObjects() { for (const o of Object.values(objs)) dropObject(o); objs = {}; }

function buildObjects() {
  disposeObjects();
  const v = V, { N, E } = v;
  const detail = N > 6000 ? 1 : 2;
  const nodes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, detail), new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.08 }), Math.max(1, N));
  nodes.count = N;
  nodes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  nodes.frustumCulled = false;
  v.baseCol = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { baseNodeColor(v.nodes[i], tmp.c); tmp.c.toArray(v.baseCol, i * 3); nodes.setColorAt(i, tmp.c); }
  scene.add(nodes);

  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(E * 6), 3).setUsage(THREE.DynamicDrawUsage));
  lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(E * 8), 4));
  const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
  lines.frustumCulled = false;
  scene.add(lines);

  const hiTubes = new THREE.InstancedMesh(TUBE, new THREE.MeshBasicMaterial({ toneMapped: false }), HI_CAP);
  const hiCones = new THREE.InstancedMesh(CONE, new THREE.MeshBasicMaterial({ toneMapped: false }), HI_CAP);
  hiTubes.setColorAt(0, tmp.c.set('#ffffff')); hiCones.setColorAt(0, tmp.c);
  hiTubes.count = hiCones.count = 0; hiTubes.frustumCulled = hiCones.frustumCulled = false;
  scene.add(hiTubes, hiCones);

  objs = { nodes, lines, hiTubes, hiCones, flowAll: null, flowHi: null };
  buildAmbientFlow();
  applyTheme();
  recolor();
}

function makeFlow(count, size) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aB', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aOff', new THREE.BufferAttribute(new Float32Array(count), 1));
  g.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aOn', new THREE.BufferAttribute(new Float32Array(count), 1));
  const p = new THREE.Points(g, flowMaterial(size));
  p.frustumCulled = false;
  return p;
}

function buildAmbientFlow() {
  dropObject(objs.flowAll); objs.flowAll = null;
  if (S.flow !== 'all' || !V || V.E > 80000 || !V.E) return;
  const v = V, f = makeFlow(v.E, v.N > 3000 ? 1.1 : 1.5);
  const off = f.geometry.attributes.aOff.array, col = f.geometry.attributes.aCol.array, on = f.geometry.attributes.aOn.array;
  for (let k = 0; k < v.E; k++) { off[k] = Math.random(); tmp.c.set(relColor(v.links[k].r)).multiplyScalar(0.75).toArray(col, k * 3); on[k] = 1; }
  objs.flowAll = f;
  scene.add(f);
  applyTheme();
  v.settled = false;
}

// ---------------------------------------------------------------- focus and colours
const focusNode = () => (hover?.t === 'n' ? hover.i : hover ? null : sel?.t === 'n' ? sel.i : null);
const focusLink = () => (hover?.t === 'l' ? hover.i : hover ? null : sel?.t === 'l' ? sel.i : null);

function recolor() {
  const v = V; if (!v || !objs.nodes) return;
  const fn = focusNode(), fl = focusLink();
  const key = `${fn}|${fl}|${S.light}|${S.colorBy}|${S.arrows}|${S.flow}|${Object.keys(S.hidden).join(',')}`;
  if (key === focusKey) return;
  focusKey = key;
  const lit = new Set(), near = new Set();
  if (fn != null) {
    near.add(fn);
    for (const k of [...v.outL[fn], ...v.inL[fn]]) if (relOn(v.links[k].r)) { lit.add(k); near.add(v.links[k].s); near.add(v.links[k].t); }
  } else if (fl != null) { lit.add(fl); near.add(v.links[fl].s); near.add(v.links[fl].t); }
  const focused = fn != null || fl != null;
  v.near = near;

  const bg = BG(), nodes = objs.nodes;
  for (let i = 0; i < v.N; i++) {
    tmp.c.fromArray(v.baseCol, i * 3);
    if (focused && !near.has(i)) tmp.c.lerp(bg, S.light ? 0.78 : 0.86);
    nodes.setColorAt(i, tmp.c);
  }
  if (nodes.instanceColor) nodes.instanceColor.needsUpdate = true;

  const col = objs.lines.geometry.attributes.color.array;
  const baseA = v.E > 12000 ? 0.13 : v.E > 3000 ? 0.2 : 0.3;
  for (let k = 0; k < v.E; k++) {
    const l = v.links[k];
    tmp.c.set(relColor(l.r));
    const a = !relOn(l.r) ? 0 : lit.has(k) ? 0 : focused ? (S.light ? 0.05 : 0.035) : baseA * (S.light ? 1.4 : 1);
    col[k * 8] = col[k * 8 + 4] = tmp.c.r; col[k * 8 + 1] = col[k * 8 + 5] = tmp.c.g; col[k * 8 + 2] = col[k * 8 + 6] = tmp.c.b;
    col[k * 8 + 3] = col[k * 8 + 7] = a;
  }
  objs.lines.geometry.attributes.color.needsUpdate = true;

  // lit links: tubes, arrows and flow dots, coloured by direction
  v.hi = [...lit].slice(0, HI_CAP).map((k) => {
    const l = v.links[k];
    const c = fl != null ? new THREE.Color(relColor(l.r)).offsetHSL(0, 0.1, 0.08) : l.s === fn ? OUT() : IN();
    return { k, c, w: fl != null ? 0.7 : 0.32 };
  });
  objs.hiTubes.count = v.hi.length;
  objs.hiCones.count = S.arrows ? v.hi.length : 0;
  v.hi.forEach((h, j) => { objs.hiTubes.setColorAt(j, h.c); objs.hiCones.setColorAt(j, h.c); });
  objs.hiTubes.instanceColor.needsUpdate = true;
  objs.hiCones.instanceColor.needsUpdate = true;

  dropObject(objs.flowHi); objs.flowHi = null;
  if (S.flow !== 'off' && v.hi.length) {
    const per = fl != null ? 6 : 3;
    const f = makeFlow(v.hi.length * per, fl != null ? 3.2 : 2.3);
    const off = f.geometry.attributes.aOff.array, c = f.geometry.attributes.aCol.array, on = f.geometry.attributes.aOn.array;
    v.hi.forEach((h, j) => { for (let p = 0; p < per; p++) { const q = j * per + p; off[q] = p / per + Math.random() * 0.05; h.c.toArray(c, q * 3); on[q] = 1; } });
    f.userData.per = per;
    objs.flowHi = f;
    scene.add(f);
    applyTheme();
  }
  if (objs.flowAll) {
    const on = objs.flowAll.geometry.attributes.aOn.array;
    for (let k = 0; k < v.E; k++) on[k] = relOn(v.links[k].r) && !lit.has(k) ? (focused ? 0.15 : 1) : 0;
    objs.flowAll.geometry.attributes.aOn.needsUpdate = true;
  }
  v.settled = false; // re-place lit objects
  updateLabelsSet();
  renderLegend();
}

// ---------------------------------------------------------------- per-frame geometry
function writeGeometry() {
  const v = V, p = v.pos, { nodes, lines } = objs;
  const m = nodes.instanceMatrix.array;
  for (let i = 0; i < v.N; i++) {
    const r = v.radius[i] * (hover?.t === 'n' && hover.i === i ? 1.35 : sel?.t === 'n' && sel.i === i ? 1.25 : 1), o = i * 16;
    m[o] = r; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = r; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = r; m[o + 11] = 0;
    m[o + 12] = p[i * 3]; m[o + 13] = p[i * 3 + 1]; m[o + 14] = p[i * 3 + 2]; m[o + 15] = 1;
  }
  nodes.instanceMatrix.needsUpdate = true;
  const lp = lines.geometry.attributes.position.array;
  for (let k = 0; k < v.E; k++) {
    const a = v.links[k].s * 3, b = v.links[k].t * 3, o = k * 6;
    lp[o] = p[a]; lp[o + 1] = p[a + 1]; lp[o + 2] = p[a + 2]; lp[o + 3] = p[b]; lp[o + 4] = p[b + 1]; lp[o + 5] = p[b + 2];
  }
  lines.geometry.attributes.position.needsUpdate = true;
  if (objs.flowAll) {
    const A = objs.flowAll.geometry.attributes.position.array, B = objs.flowAll.geometry.attributes.aB.array;
    for (let k = 0; k < v.E; k++) {
      const a = v.links[k].s * 3, b = v.links[k].t * 3;
      A[k * 3] = p[a]; A[k * 3 + 1] = p[a + 1]; A[k * 3 + 2] = p[a + 2]; B[k * 3] = p[b]; B[k * 3 + 1] = p[b + 1]; B[k * 3 + 2] = p[b + 2];
    }
    objs.flowAll.geometry.attributes.position.needsUpdate = true; objs.flowAll.geometry.attributes.aB.needsUpdate = true;
  }
  writeLit();
}
function writeLit() {
  const v = V, p = v.pos, { hiTubes, hiCones, flowHi } = objs;
  const per = flowHi?.userData.per || 0;
  const FA = flowHi?.geometry.attributes.position.array, FB = flowHi?.geometry.attributes.aB.array;
  const start = new THREE.Vector3(), tip = new THREE.Vector3(), dir = new THREE.Vector3();
  v.hi.forEach((h, j) => {
    const l = v.links[h.k], a = l.s * 3, b = l.t * 3;
    tmp.v.set(p[a], p[a + 1], p[a + 2]); tmp.w.set(p[b], p[b + 1], p[b + 2]);
    dir.subVectors(tmp.w, tmp.v); const len = dir.length() || 0.001; dir.divideScalar(len);
    tmp.q.setFromUnitVectors(tmp.z, dir);
    const rs = v.radius[l.s], rt = v.radius[l.t];
    start.copy(tmp.v).addScaledVector(dir, rs * 0.9);
    const span = Math.max(0.001, len - (rs + rt) * 0.9);
    tmp.m.compose(start, tmp.q, tmp.s.set(h.w, h.w, span)); hiTubes.setMatrixAt(j, tmp.m);
    tip.copy(tmp.w).addScaledVector(dir, -rt * 1.05);
    const cw = h.w * 3.4 + 0.5;
    tmp.m.compose(tip, tmp.q, tmp.s.set(cw, cw, cw * 2.4)); hiCones.setMatrixAt(j, tmp.m);
    if (FA) for (let q = j * per; q < j * per + per; q++) { start.toArray(FA, q * 3); tip.toArray(FB, q * 3); }
  });
  hiTubes.instanceMatrix.needsUpdate = true; hiCones.instanceMatrix.needsUpdate = true;
  if (FA) { flowHi.geometry.attributes.position.needsUpdate = true; flowHi.geometry.attributes.aB.needsUpdate = true; }
  placeHalo(halo, hover?.t === 'n' ? hover.i : null, 7);
  placeHalo(halo2, sel?.t === 'n' && !(hover?.t === 'n' && hover.i === sel.i) ? sel.i : null, 6);
}
function placeHalo(h, i, scale) {
  if (i == null) { h.visible = false; return; }
  const p = V.pos; h.visible = true;
  h.position.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  const r = V.radius[i] * scale; h.scale.set(r, r, r);
  h.material.color.fromArray(V.baseCol, i * 3);
  h.material.opacity = S.light ? 0.35 : 0.8;
}

// ---------------------------------------------------------------- camera
let fly = null;
function flyTo(target, dist, ms = 850) {
  const dir = camera.position.clone().sub(controls.target).normalize();
  if (!isFinite(dir.x) || dir.lengthSq() < 0.5) dir.set(0, 0, 1);
  fly = { t0: performance.now(), ms, fromP: camera.position.clone(), fromT: controls.target.clone(), toT: target.clone(), toP: target.clone().addScaledVector(dir, dist) };
}
function bounds() {
  const v = V, p = v.pos, c = new THREE.Vector3(); let n = 0;
  for (let i = 0; i < v.N; i++) { if (v.nodes[i].ghost) continue; c.x += p[i * 3]; c.y += p[i * 3 + 1]; c.z += p[i * 3 + 2]; n++; }
  if (!n) return { c, r: 100 };
  c.divideScalar(n);
  const d = [];
  for (let i = 0; i < v.N; i++) d.push(Math.hypot(p[i * 3] - c.x, p[i * 3 + 1] - c.y, p[i * 3 + 2] - c.z));
  d.sort((a, b) => a - b);
  return { c, r: Math.max(40, d[Math.floor(d.length * 0.96)] || 40) }; // ignore far-flung strays
}
function fitCamera(animate) {
  const { c, r } = bounds();
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.12;
  scene.fog = new THREE.FogExp2(BG(), 0.32 / (r * 2.2));
  camera.far = dist * 20; camera.updateProjectionMatrix();
  if (animate) flyTo(c, dist, 1100);
  else { controls.target.copy(c); camera.position.copy(c).add(new THREE.Vector3(0.25, 0.18, 1).normalize().multiplyScalar(dist)); }
}
function focusOnNode(i) {
  const p = V.pos;
  flyTo(new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), 60 + V.radius[i] * 16);
}
controls.addEventListener('start', () => { userMoved = true; fly = null; });

// ---------------------------------------------------------------- picking (screen space)
const pointer = { x: 0, y: 0, in: false, moved: false, downX: 0, downY: 0, down: false };
let W = 1, H = 1;
const vp = new THREE.Matrix4();
function projectAll() {
  const v = V, p = v.pos, e = vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const k = H / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  for (let i = 0; i < v.N; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
    v.sw[i] = cw;
    if (cw <= 0.1) continue;
    v.sx[i] = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw * 0.5 + 0.5) * W;
    v.sy[i] = (1 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw * 0.5 + 0.5)) * H;
    v.sr[i] = v.radius[i] * k / cw;
  }
}
function pick() {
  const v = V, mx = pointer.x, my = pointer.y;
  let best = null, bestW = Infinity;
  for (let i = 0; i < v.N; i++) {
    if (v.sw[i] <= 0.1) continue;
    const rr = Math.max(v.sr[i] + 2, 7), dx = v.sx[i] - mx, dy = v.sy[i] - my;
    if (dx * dx + dy * dy < rr * rr && v.sw[i] < bestW) { bestW = v.sw[i]; best = i; }
  }
  if (best != null) return { t: 'n', i: best };
  // links: lit ones first, then everything
  const tryLinks = (list) => {
    let bk = null, bd = 6;
    for (const k of list) {
      const l = v.links[k];
      if (!relOn(l.r) || v.sw[l.s] <= 0.1 || v.sw[l.t] <= 0.1) continue;
      const ax = v.sx[l.s], ay = v.sy[l.s], bx = v.sx[l.t], by = v.sy[l.t];
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / len2));
      const d = Math.hypot(ax + dx * t - mx, ay + dy * t - my);
      if (d < bd) { bd = d; bk = k; }
    }
    return bk;
  };
  let k = tryLinks(v.hi.map((h) => h.k));
  if (k == null && !sel && v.E <= 20000) k = tryLinks(v.links.keys());
  return k != null ? { t: 'l', i: k } : null;
}
const same = (a, b) => (a && b ? a.t === b.t && a.i === b.i : a === b);

canvas.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; pointer.in = true; pointer.moved = true; });
canvas.addEventListener('pointerleave', () => { pointer.in = false; setHover(null); });
canvas.addEventListener('pointerdown', (e) => { pointer.down = true; pointer.downX = e.clientX; pointer.downY = e.clientY; });
canvas.addEventListener('pointerup', (e) => {
  pointer.down = false;
  if (Math.hypot(e.clientX - pointer.downX, e.clientY - pointer.downY) > 5 || !V) return;
  projectAll();
  const hit = pick();
  if (!hit) return clearSelection();
  if (hit.t === 'n') selectIndex(hit.i); else selectLink(hit.i);
});
canvas.addEventListener('dblclick', () => {
  if (!V || hover?.t !== 'n') return;
  const n = V.nodes[hover.i];
  if (n.isGroup) { view = { mode: 'group', group: n.g }; show(); } else focusOnNode(hover.i);
});

function setHover(h) {
  if (same(h, hover)) return;
  hover = h;
  canvas.classList.toggle('pointing', !!h);
  recolor();
  renderTip();
}

// ---------------------------------------------------------------- selection
function clearSelection() { sel = null; $('#details').hidden = true; recolor(); }
function selectIndex(i, flyThere = true) {
  sel = { t: 'n', i };
  recolor();
  if (flyThere) focusOnNode(i);
  const n = V.nodes[i];
  if (n.isGroup) renderGroupDetails(groups.get(n.g)); else renderNodeDetails(byId.get(n.id));
}
function selectLink(k) {
  sel = { t: 'l', i: k };
  recolor();
  const l = V.links[k], p = V.pos;
  const a = new THREE.Vector3().fromArray(p, l.s * 3), b = new THREE.Vector3().fromArray(p, l.t * 3);
  flyTo(a.clone().add(b).multiplyScalar(0.5), Math.max(80, a.distanceTo(b) * 1.4));
  if (l.count) renderGroupLinkDetails(l); else renderLinkDetails(l);
}
function selectNodeById(id) {
  const r = byId.get(id);
  if (!r) return;
  const here = V?.idx.get(id);
  if (here != null && !V.nodes[here].ghost) return selectIndex(here);
  afterLayout = () => { const i = V.idx.get(id); if (i != null) selectIndex(i); };
  if (view.mode !== 'all') view = { mode: 'group', group: r.g };
  show();
}

// ---------------------------------------------------------------- labels
const labelPool = [];
let labelSet = [];
function updateLabelsSet() {
  const v = V; if (!v) return;
  const set = new Map(); // i -> class
  const fn = focusNode(), fl = focusLink();
  if (S.labels !== 'off') {
    if (fn != null) {
      set.set(fn, 'l-focus');
      const nb = [];
      for (const k of v.outL[fn]) if (relOn(v.links[k].r)) nb.push([v.links[k].t, 'l-out']);
      for (const k of v.inL[fn]) if (relOn(v.links[k].r)) nb.push([v.links[k].s, 'l-in']);
      nb.sort((a, b) => v.deg[b[0]] - v.deg[a[0]]).slice(0, 36).forEach(([i, c]) => { if (!set.has(i)) set.set(i, c); });
    }
    if (fl != null) { set.set(v.links[fl].s, 'l-out'); set.set(v.links[fl].t, 'l-in'); }
    if (sel?.t === 'n' && !set.has(sel.i)) set.set(sel.i, 'l-focus');
  }
  labelSet = [...set.entries()];
  v.landmarks = []; v.zoomPool = [];
  if (S.labels === 'smart') {
    const order = [...Array(v.N).keys()].filter((i) => !v.nodes[i].ghost).sort((a, b) => v.radius[b] - v.radius[a]);
    v.landmarks = order.slice(0, view.mode === 'groups' ? 80 : 30);
    v.zoomPool = order.slice(0, 2500);
  }
}
function drawLabels() {
  const v = V, box = $('#labels');
  const items = [], placed = [];
  const fits = (x, y, w, h) => { for (const r of placed) if (x < r[2] && x + w > r[0] && y < r[3] && y + h > r[1]) return false; placed.push([x, y, x + w, y + h]); return true; };
  const add = (i, cls, prio) => {
    if (v.sw[i] <= 0.1) return;
    const x = v.sx[i], y = v.sy[i] - v.sr[i] - 5;
    if (x < -50 || x > W + 50 || y < -10 || y > H + 20) return;
    const text = v.nodes[i].label;
    const w = text.length * (cls === 'l-focus' ? 8.2 : cls === 'l-group' ? 7.2 : 6.1) + 6, h = cls === 'l-focus' ? 18 : 14;
    if (!fits(x - w / 2, y - h, w, h) && prio > 0) return;
    items.push({ cls, x, y, text });
  };
  const shown = new Set();
  for (const [i, cls] of labelSet) { add(i, cls, cls === 'l-focus' ? 0 : 1); shown.add(i); }
  const focused = focusNode() != null || focusLink() != null;
  if (S.labels === 'smart' && !(focused && view.mode !== 'groups')) {
    const gcls = view.mode === 'groups' ? 'l-group' : '';
    for (const i of v.landmarks) if (!shown.has(i)) { add(i, gcls, 1); shown.add(i); }
    let extra = 0; // names appear as you zoom in
    for (const i of v.zoomPool) { if (extra > 70) break; if (!shown.has(i) && v.sw[i] > 0.1 && v.sr[i] > 9) { add(i, gcls, 2); shown.add(i); extra++; } }
  }
  while (labelPool.length < items.length) { const d = document.createElement('div'); box.appendChild(d); labelPool.push(d); }
  labelPool.forEach((d, j) => {
    const it = items[j];
    if (!it) { if (d.style.display !== 'none') d.style.display = 'none'; return; }
    d.style.display = '';
    if (d.textContent !== it.text) d.textContent = it.text;
    if (d.className !== it.cls) d.className = it.cls;
    d.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px) translate(-50%, -100%)`;
    d.style.opacity = focused && (!it.cls || it.cls === 'l-group') ? 0.3 : 1;
  });
}

// ---------------------------------------------------------------- hover card
function renderTip() {
  const tip = $('#tip');
  if (!hover || !V) { tip.hidden = true; return; }
  if (hover.t === 'n') {
    const n = V.nodes[hover.i];
    if (n.isGroup) {
      tip.innerHTML = `<div class="k">group</div><div class="n">${esc(n.label)}</div><div class="f">${fmt(n.count)} things</div><div class="h">Click for details · double-click to open</div>`;
    } else {
      const outs = (outRaw.get(n.id) || []).filter((l) => relOn(l.r)).length, ins = (inRaw.get(n.id) || []).filter((l) => relOn(l.r)).length;
      tip.innerHTML = `<div class="k">${esc(n.ghost ? 'outside this group' : n.k)}</div><div class="n">${esc(n.label)}</div><div class="f">${esc(n.f)}${n.l ? ':' + esc(String(n.l).replace(/^L/, '')) : ''}</div>
        <div class="c"><span class="o">uses ${fmt(outs)}</span><span class="i">used by ${fmt(ins)}</span></div><div class="h">Click to pin</div>`;
    }
  } else {
    const l = V.links[hover.i], a = V.nodes[l.s], b = V.nodes[l.t];
    tip.innerHTML = l.count
      ? `<div class="k">between groups</div><div class="n">${esc(a.label)} → ${esc(b.label)}</div><div class="f">${fmt(l.count)} links</div>`
      : `<div class="k" style="color:${relColor(l.r)}">${esc(relWord(l.r))}</div><div class="n">${esc(a.label)} <span style="font-weight:400">${esc(relWord(l.r))}</span> ${esc(b.label)}</div><div class="f">${esc(l.raw.f)}${l.raw.l ? ':' + esc(String(l.raw.l).replace(/^L/, '')) : ''}</div>`;
  }
  tip.hidden = false;
  placeTip();
}
function placeTip() {
  const tip = $('#tip');
  if (tip.hidden) return;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = pointer.x + 18, y = pointer.y + 16;
  if (x + w > W - 8) x = pointer.x - w - 14;
  if (y + h > H - 8) y = pointer.y - h - 12;
  tip.style.left = '0'; tip.style.top = '0';
  tip.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
}

// ---------------------------------------------------------------- panels
function editorLink(file, loc) {
  if (!file || !project) return '';
  const line = parseInt(String(loc).replace(/\D/g, ''), 10) || 1;
  const full = project.folder.replace(/\/$/, '') + '/' + file;
  return `<a href="vscode://file${encodeURI(full)}:${line}" title="Open in VS Code">${esc(file)}${loc ? ':' + esc(String(loc).replace(/^L/, '')) : ''}</a>`;
}
function openDetails(html) {
  const d = $('#details');
  d.innerHTML = '<button class="close" type="button" aria-label="Close">×</button>' + html;
  d.hidden = false;
  d.querySelector('.close').onclick = () => clearSelection();
  d.querySelectorAll('[data-node]').forEach((b) => (b.onclick = () => selectNodeById(b.dataset.node)));
  d.querySelectorAll('[data-open-group]').forEach((b) => (b.onclick = () => { view = { mode: 'group', group: +b.dataset.openGroup }; show(); }));
  d.querySelectorAll('[data-link]').forEach((b) => (b.onclick = () => {
    const [s, t, r] = JSON.parse(b.dataset.link);
    const k = V.links.findIndex((l) => V.nodes[l.s].id === s && V.nodes[l.t].id === t && l.r === r);
    if (k >= 0) selectLink(k); else selectNodeById(s);
  }));
  d.querySelectorAll('[data-hover-node]').forEach((b) => {
    b.onmouseenter = () => { const i = V.idx.get(b.dataset.hoverNode); if (i != null) setHover({ t: 'n', i }); };
    b.onmouseleave = () => setHover(null);
  });
  d.scrollTop = 0;
}
function list(title, items, cls, limit = 40) {
  if (!items.length) return '';
  const rows = items.slice(0, limit).map((it) => `<li><button type="button" ${it.attr}><span class="rel">${esc(it.rel)}</span><span class="name">${esc(it.name)}</span></button></li>`).join('');
  const more = items.length > limit ? `<li class="more">and ${fmt(items.length - limit)} more</li>` : '';
  return `<h3 class="${cls || ''}">${esc(title)} · ${fmt(items.length)}</h3><ul>${rows}${more}</ul>`;
}
const linkAttr = (l, other) => `data-link='${esc(JSON.stringify([l.source, l.target, l.r]))}' data-hover-node="${esc(other)}"`;

function renderNodeDetails(n) {
  const outs = (outRaw.get(n.id) || []).filter((l) => relOn(l.r));
  const ins = (inRaw.get(n.id) || []).filter((l) => relOn(l.r));
  const g = groups.get(n.g);
  openDetails(`
    <div class="kind">${esc(n.k)}</div>
    <h2>${esc(n.label)}</h2>
    <div class="where">${editorLink(n.f, n.l)}</div>
    <div class="meta">In group <b>${esc(g?.name)}</b></div>
    ${view.mode !== 'group' || view.group !== n.g ? `<div class="btns"><button class="btn" type="button" data-open-group="${n.g}">Open its group</button></div>` : ''}
    ${list('It uses', outs.map((l) => ({ rel: relWord(l.r), name: byId.get(l.target)?.label, attr: linkAttr(l, l.target) })), 'h-out')}
    ${list('Used by', ins.map((l) => ({ rel: relWord(l.r), name: byId.get(l.source)?.label, attr: linkAttr(l, l.source) })), 'h-in')}
  `);
}
function renderGroupDetails(g) {
  const files = new Set(g.members.map((m) => m.f).filter(Boolean));
  const near = new Map(), gi = V.idx.get('group:' + g.g);
  for (const k of [...V.outL[gi], ...V.inL[gi]]) {
    const l = V.links[k], o = l.s === gi ? l.t : l.s;
    near.set(o, (near.get(o) || 0) + l.count);
  }
  const nearList = [...near.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([o, c]) => `<li><button type="button" data-group-index="${o}"><span class="rel">${fmt(c)} links</span><span class="name">${esc(V.nodes[o].label)}</span></button></li>`).join('');
  openDetails(`
    <div class="kind">Group</div>
    <h2>${esc(g.name)}</h2>
    <div class="meta">${fmt(g.members.length)} things in ${fmt(files.size)} file${files.size === 1 ? '' : 's'}</div>
    <div class="btns"><button class="btn" type="button" data-open-group="${g.g}">Open this group</button></div>
    ${list('Busiest inside', g.members.map((m) => ({ rel: m.k, name: m.label, attr: `data-node="${esc(m.id)}"` })), '', 15)}
    ${nearList ? `<h3>Talks most with</h3><ul>${nearList}</ul>` : ''}
  `);
  $('#details').querySelectorAll('[data-group-index]').forEach((b) => {
    const i = +b.dataset.groupIndex;
    b.onclick = () => selectIndex(i);
    b.onmouseenter = () => setHover({ t: 'n', i });
    b.onmouseleave = () => setHover(null);
  });
}
function renderLinkDetails(l) {
  const a = V.nodes[l.s], b = V.nodes[l.t];
  openDetails(`
    <div class="kind" style="color:${relColor(l.r)}">${esc(relWord(l.r))}</div>
    <p class="sentence"><b>${esc(a.label)}</b> ${esc(relWord(l.r))} <b>${esc(b.label)}</b></p>
    <div class="where">${editorLink(l.raw.f, l.raw.l)}</div>
    <div class="meta">${l.raw.c ? esc(String(l.raw.c).toLowerCase()) + ' · ' : ''}the dots travel from ${esc(a.label)} to ${esc(b.label)}</div>
    <div class="btns">
      <button class="btn" type="button" data-node="${esc(a.id)}">Go to ${esc(a.label)}</button>
      <button class="btn" type="button" data-node="${esc(b.id)}">Go to ${esc(b.label)}</button>
    </div>
  `);
}
function renderGroupLinkDetails(l) {
  const a = V.nodes[l.s], b = V.nodes[l.t];
  const kinds = Object.entries(l.rels).sort((x, y) => y[1] - x[1]).map(([r, c]) => `<span style="color:${relColor(r)}">${fmt(c)} ${esc(relWord(r))}</span>`).join(' · ');
  openDetails(`
    <div class="kind">Between groups</div>
    <p class="sentence"><b>${esc(a.label)}</b> → <b>${esc(b.label)}</b></p>
    <div class="meta">${fmt(l.count)} links: ${kinds}</div>
    ${list('Links', l.items.map((x) => ({ rel: relWord(x.r), name: `${byId.get(x.source)?.label} → ${byId.get(x.target)?.label}`, attr: `data-node="${esc(x.source)}"` })), '', 60)}
  `);
}

function renderChrome() {
  const parts = [`<strong>${esc(project.name)}</strong>`];
  if (view.mode === 'group') parts.push(`<button type="button" id="crumb-up">all groups</button>`, `<span>› ${esc(groups.get(view.group)?.name)}</span>`);
  $('#crumbs').innerHTML = parts.join('');
  const up = $('#crumb-up');
  if (up) up.onclick = () => { view = { mode: 'groups', group: null }; show(); };
  $('#view-groups').setAttribute('aria-pressed', view.mode !== 'all');
  $('#view-all').setAttribute('aria-pressed', view.mode === 'all');
  renderLegend();
  setStatus(`${fmt(V.N)} ${view.mode === 'groups' ? 'groups' : 'things'} · ${fmt(V.E)} links${project.commit ? ' · built at ' + project.commit : ''}`);
}
function renderLegend() {
  if (!V) return;
  let html;
  if (focusNode() != null) {
    const o = S.light ? '#c26a00' : '#ffb547', i = S.light ? '#00908a' : '#3ddbd9';
    html = `<span><i style="background:${o}"></i>it uses</span><span><i style="background:${i}"></i>uses it</span>`;
  } else {
    const seen = new Map();
    for (const l of V.links) if (relOn(l.r)) seen.set(l.r, (seen.get(l.r) || 0) + 1);
    html = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r]) => `<span><i style="background:${relColor(r)}"></i>${esc(relWord(r))}</span>`).join('');
  }
  const note = S.flow === 'off' ? '' : `<span class="note">dots travel from the user to the thing it uses</span>`;
  $('#legend').innerHTML = html + note;
}
function renderRelations() {
  const counts = new Map();
  for (const l of raw.links) counts.set(l.r, (counts.get(l.r) || 0) + 1);
  $('#relations').innerHTML = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([r, c]) => `
    <label class="check"><input type="checkbox" data-rel="${esc(r)}" ${relOn(r) ? 'checked' : ''}>
      <span class="swatch" style="background:${relColor(r)}"></span>${esc(relWord(r))}<small>${fmt(c)}</small></label>`).join('');
  $('#relations').querySelectorAll('input').forEach((i) => (i.onchange = () => {
    if (i.checked) delete S.hidden[i.dataset.rel]; else S.hidden[i.dataset.rel] = true;
    save();
    if (!V) return;
    V.deg.fill(0); V.links.forEach((l) => { if (relOn(l.r)) { V.deg[l.s]++; V.deg[l.t]++; } });
    sizeNodes(); focusKey = ''; recolor(); updateLabelsSet(); V.settled = false;
  }));
}
function setStatus(t) { $('#status').textContent = t; }

// ---------------------------------------------------------------- settings
function applyTheme() {
  document.documentElement.dataset.theme = S.light ? 'light' : 'dark';
  const bg = BG();
  scene.background = bg;
  if (scene.fog) scene.fog.color = bg;
  controls.autoRotate = !!S.rotate;
  const blend = S.light ? THREE.NormalBlending : THREE.AdditiveBlending;
  for (const f of [objs.flowAll, objs.flowHi]) if (f && f.material.blending !== blend) { f.material.blending = blend; f.material.needsUpdate = true; }
  for (const h of [halo, halo2]) if (h.material.blending !== blend) { h.material.blending = blend; h.material.needsUpdate = true; }
}
document.querySelectorAll('[data-set]').forEach((input) => {
  const k = input.dataset.set;
  if (input.type === 'checkbox') input.checked = !!S[k]; else input.value = S[k];
  input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
    S[k] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? +input.value : input.value;
    save();
    if (!V) { applyTheme(); return; }
    if (k === 'colorBy' || k === 'light') for (let i = 0; i < V.N; i++) { baseNodeColor(V.nodes[i], tmp.c); tmp.c.toArray(V.baseCol, i * 3); }
    if (k === 'sizeByLinks') sizeNodes();
    if (k === 'flow') buildAmbientFlow();
    if (k === 'labels') updateLabelsSet();
    applyTheme(); focusKey = ''; recolor(); V.settled = false;
  });
});
$('#settings-btn').onclick = () => { const open = $('#settings').hidden; $('#settings').hidden = !open; $('#settings-btn').setAttribute('aria-expanded', open); };
$('#relayout').onclick = () => { if (V) { userMoved = false; startLayout(V); } };
$('#fit').onclick = () => V && fitCamera(true);
$('#view-groups').onclick = () => { if (view.mode !== 'groups') { view = { mode: 'groups', group: null }; show(); } };
$('#view-all').onclick = () => {
  if (view.mode === 'all') return;
  view = { mode: 'all', group: null };
  loader.show(`Opening everything in ${project.name}`, 'Preparing');
  setTimeout(show, 30);
};

// ---------------------------------------------------------------- search
const search = $('#search'), results = $('#search-results');
let hits = [], active = 0;
function runSearch() {
  const q = search.value.trim().toLowerCase();
  if (!q || !raw) { results.hidden = true; return; }
  const scored = [];
  for (const n of raw.nodes) {
    const lab = n.label.toLowerCase();
    const score = lab === q ? 0 : lab.startsWith(q) ? 1 : lab.includes(q) ? 2 : n.f.toLowerCase().includes(q) ? 3 : -1;
    if (score >= 0) scored.push([score, -(degRaw.get(n.id) || 0), n]);
    if (scored.length > 4000) break;
  }
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  hits = scored.slice(0, 12).map((x) => x[2]);
  active = 0;
  results.innerHTML = hits.length
    ? hits.map((n, i) => `<li><button type="button" data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(n.label)}<small>${esc(n.k)} · ${esc(n.f)}</small></button></li>`).join('')
    : '<li class="more" style="padding:8px 10px;color:var(--muted)">Nothing matches</li>';
  results.hidden = false;
  results.querySelectorAll('button').forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); pickHit(+b.dataset.i); }));
}
function pickHit(i) { const n = hits[i]; if (!n) return; results.hidden = true; search.blur(); selectNodeById(n.id); }
search.addEventListener('input', runSearch);
search.addEventListener('blur', () => setTimeout(() => (results.hidden = true), 100));
search.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(1, hits.length);
    results.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === active));
  } else if (e.key === 'Enter') pickHit(active);
  else if (e.key === 'Escape') { search.value = ''; results.hidden = true; search.blur(); }
});
addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea')) return;
  if (e.key === '/') { e.preventDefault(); search.focus(); search.select(); }
  else if (e.key === 'f' || e.key === 'F') { if (V) fitCamera(true); }
  else if (e.key === 'Escape') clearSelection();
});

// ---------------------------------------------------------------- loop
function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  W = Math.max(1, r.width); H = Math.max(1, r.height);
  renderer.setSize(W, H, false); composer.setSize(W, H);
  camera.aspect = W / H; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas.parentElement);

const clock = new THREE.Clock();
let lastCam = '';
let frameMs = 0;
function frame() {
  requestAnimationFrame(frame);
  const t0 = performance.now();
  try { tick(); } finally { frameMs = frameMs * 0.9 + (performance.now() - t0) * 0.1; }
}
function tick() {
  const dt = Math.min(0.05, clock.getDelta()), now = performance.now();
  if (fly) {
    const t = Math.min(1, (now - fly.t0) / fly.ms), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.lerpVectors(fly.fromP, fly.toP, e); controls.target.lerpVectors(fly.fromT, fly.toT, e);
    if (t >= 1) fly = null;
  }
  controls.update();
  if (!V || !objs.nodes) { renderer.render(scene, camera); return; }

  // ease drawn positions toward the layout
  if (!V.settled) {
    const p = V.pos, q = V.target; let moving = false;
    const f = 1 - Math.pow(0.0015, dt);
    for (let j = 0; j < p.length; j++) { const d = q[j] - p[j]; if (d > 0.02 || d < -0.02) { p[j] += d * f; moving = true; } else p[j] = q[j]; }
    writeGeometry();
    if (!moving) V.settled = true;
  }

  for (const fl of [objs.flowAll, objs.flowHi]) if (fl) {
    fl.material.uniforms.uTime.value = now / 1000;
    fl.material.uniforms.uSpeed.value = S.speed * 9;
    fl.material.uniforms.uScale.value = H / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * renderer.getPixelRatio();
  }

  const cam = camera.matrixWorld.elements.join(',');
  const camMoved = cam !== lastCam; lastCam = cam;
  if (camMoved || !V.settled || pointer.moved) projectAll();
  if (pointer.moved && pointer.in && !pointer.down) { pointer.moved = false; setHover(pick()); }
  if (hover) placeTip();
  drawLabels();

  if (S.glow && !S.light) composer.render(); else renderer.render(scene, camera);
}

// ---------------------------------------------------------------- start
(async () => {
  resize();
  applyTheme();
  requestAnimationFrame(frame);
  window.orbit = { scene, camera, controls, get view() { return V; }, get frameMs() { return frameMs; } }; // for the browser console
  loader.show('Orbit', 'Finding your projects');
  projects = await (await fetch('api/projects')).json();
  $('#project-list').innerHTML = projects.map((p) => `<li><button type="button" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><small>${p.error ? 'error' : fmt(p.nodes)}</small></button></li>`).join('');
  $('#project-list').querySelectorAll('button').forEach((b) => (b.onclick = () => loadProject(projects.find((p) => p.id === b.dataset.id))));
  let saved = null;
  try { saved = localStorage.getItem('orbit:project'); } catch { /* ignore */ }
  const wanted = decodeURIComponent(location.hash.slice(1)) || saved;
  const first = projects.find((p) => p.id === wanted && !p.error) || projects.find((p) => !p.error);
  if (first) loadProject(first); else loader.step('No graphs to show.', 0);
})();
