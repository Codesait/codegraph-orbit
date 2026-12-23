/* codegraph-orbit viewer: one 3D graph per project, built with 3d-force-graph (three.js). */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const idOf = (x) => (x && typeof x === 'object' ? x.id : x);
  const fmt = (n) => Number(n).toLocaleString('en');

  // ---------- look ----------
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
  const KIND_COLORS = { class: '#ff7aa8', function: '#f2b45a', file: '#6cb8ff', concept: '#7ee0a8' };
  const relColor = (r) => REL_COLORS[r] || '#a3a9b8';
  const relWord = (r) => REL_WORDS[r] || String(r).replace(/_/g, ' ');
  const BIG = 2500; // graphs bigger than this open in group view
  const FLOW_ALL_MAX = 6000; // "flow everywhere" stays smooth up to this many links

  const hash = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  const hue = (n) => (n * 137.508) % 360;
  function hsl(h, light) { return S.light ? `hsl(${h},58%,${light ? 46 : 40}%)` : `hsl(${h},62%,${light ? 66 : 60}%)`; }
  function withAlpha(color, a) {
    if (color.startsWith('#')) {
      const n = parseInt(color.slice(1), 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    }
    if (color.startsWith('hsl(')) return color.replace('hsl(', 'hsla(').replace(')', `,${a})`);
    return color;
  }

  // ---------- settings ----------
  const DEFAULTS = { flow: 'selected', speed: 4, colorBy: 'group', arrows: true, focus: true, sizeByLinks: true, rotate: false, light: false, hidden: {} };
  let S;
  try { S = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('orbit:settings') || '{}') }; } catch { S = { ...DEFAULTS }; }
  const save = () => { try { localStorage.setItem('orbit:settings', JSON.stringify(S)); } catch { /* private mode */ } };

  // ---------- state ----------
  let projects = [], project = null, raw = null;
  let byId = new Map(), outOf = new Map(), into = new Map(), degreeRaw = new Map();
  let groups = new Map();
  let view = { mode: 'all', group: null };
  let data = { nodes: [], links: [] }, degree = new Map();
  let sel = null; // { type: 'node' | 'link', obj }
  const hl = { nodes: new Set(), links: new Set() };
  let fitNext = false;

  if (typeof ForceGraph3D !== 'function') {
    $('#status').textContent = 'Could not load the 3D library (needs internet the first time).';
    return;
  }

  // ---------- graph ----------
  const el = $('#graph');
  const G = ForceGraph3D({ controlType: 'orbit' })(el)
    .backgroundColor(S.light ? '#f3efe6' : '#0c0e13')
    .showNavInfo(false)
    .nodeId('id')
    .nodeLabel(nodeTip)
    .nodeColor(nodeColor)
    .nodeVal(nodeVal)
    .nodeOpacity(0.95)
    .linkColor(linkColor)
    .linkOpacity(1)
    .linkWidth(linkWidth)
    .linkHoverPrecision(4)
    .linkLabel(linkTip)
    .linkDirectionalParticles(particles)
    .linkDirectionalParticleSpeed((l) => S.speed * 0.0016 * (sel && sel.obj === l ? 1.3 : 1))
    .linkDirectionalParticleWidth((l) => (sel && sel.obj === l ? 3 : hl.links.has(l) ? 2 : 1.4))
    .linkDirectionalParticleColor((l) => linkBase(l))
    .linkDirectionalArrowLength(arrowLen)
    .linkDirectionalArrowRelPos(1)
    .linkDirectionalArrowColor(linkColor)
    .warmupTicks(40)
    .cooldownTime(7000)
    .onNodeClick((n) => (n.isGroup ? selectGroup(n) : selectNode(n.id)))
    .onLinkClick((l) => selectLink(l))
    .onBackgroundClick(() => clearSelection())
    .onEngineStop(() => { if (fitNext) { fitNext = false; G.zoomToFit(700, 60); } });
  G.controls().autoRotateSpeed = 0.5;
  window.orbit = { graph: G }; // handy from the browser console
  const resize = () => G.width(el.clientWidth).height(el.clientHeight);
  addEventListener('resize', resize);

  function nodeBase(n) {
    if (n.isGroup) return hsl(hue(n.g), false);
    if (n.ghost) return S.light ? '#b8b0a2' : '#4a5060';
    if (S.colorBy === 'kind') return KIND_COLORS[n.k] || (S.light ? '#7d7768' : '#9aa3b5');
    if (S.colorBy === 'folder') return hsl(hash(topFolder(n.f)) % 360, false);
    return hsl(hue(n.g), false);
  }
  function nodeColor(n) {
    const c = nodeBase(n);
    if (!sel || !S.focus || hl.nodes.has(n)) return c;
    return withAlpha(c, S.light ? 0.18 : 0.12);
  }
  function nodeVal(n) {
    if (n.isGroup) return 3 + Math.sqrt(n.count) * 1.6;
    if (!S.sizeByLinks) return 2;
    return 1 + Math.sqrt(degree.get(n.id) || 0) * 1.3;
  }
  function linkBase(l) { return relColor(l.r); }
  function linkColor(l) {
    const c = linkBase(l);
    if (sel) {
      if (hl.links.has(l)) return c;
      return withAlpha(c, S.focus ? 0.035 : 0.22);
    }
    return withAlpha(c, data.links.length > 8000 ? 0.16 : 0.3);
  }
  function linkWidth(l) { return sel && sel.obj === l ? 2.4 : hl.links.has(l) ? 1 : data.links.length > 12000 ? 0 : 0.25; }
  function particles(l) {
    if (S.flow === 'off') return 0;
    if (sel && sel.obj === l) return 5;
    if (hl.links.has(l)) return 2;
    if (S.flow === 'all' && data.links.length <= FLOW_ALL_MAX) return l.count ? Math.min(4, 1 + Math.floor(Math.log2(l.count))) : 1;
    return 0;
  }
  // fixed per view (not per selection), so arrows are never rebuilt after the layout settles
  function arrowLen() { return S.arrows && data.links.length <= 6000 ? 3 : 0; }
  function nodeTip(n) {
    if (n.isGroup) return `<b>${esc(n.label)}</b><br><small>${fmt(n.count)} things · group</small>`;
    return `<b>${esc(n.label)}</b><br><small>${esc(n.k)}${n.f ? ' · ' + esc(n.f) : ''}</small>`;
  }
  function linkTip(l) {
    const a = nodeOf(idOf(l.source)), b = nodeOf(idOf(l.target));
    if (l.count) return `${esc(a?.label)} → ${esc(b?.label)}<br><small>${fmt(l.count)} links</small>`;
    return `${esc(a?.label)} <b>${esc(relWord(l.r))}</b> ${esc(b?.label)}`;
  }
  const topFolder = (f) => { const p = String(f || '').split('/'); return p.length > 1 ? p.slice(0, Math.min(2, p.length - 1)).join('/') : '(root)'; };
  const nodeOf = (id) => G.graphData().nodes.find((n) => n.id === id) || byId.get(id);

  function restyle() {
    G.nodeColor(G.nodeColor()).linkColor(G.linkColor()).linkWidth(G.linkWidth())
      .linkDirectionalParticles(G.linkDirectionalParticles());
    // The library only stretches link tubes while the layout moves; a tube rebuilt after the
    // layout has settled stays one unit long. Stretch them ourselves once the rebuild is done.
    setTimeout(stretchLinks, 30);
  }
  function stretchLinks() {
    for (const l of data.links) {
      const o = l.__lineObj, a = l.source, b = l.target;
      if (!o || !o.geometry || o.geometry.type !== 'CylinderGeometry' || a.x === undefined || b.x === undefined) continue;
      o.position.set(a.x, a.y, a.z);
      o.lookAt(b.x, b.y, b.z);
      o.scale.z = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 0.001;
    }
  }

  // ---------- data ----------
  async function loadProject(p) {
    project = p;
    $('#search').value = '';
    $('#search-results').hidden = true;
    for (const b of document.querySelectorAll('#project-list button')) b.setAttribute('aria-current', b.dataset.id === p.id);
    history.replaceState(null, '', '#' + encodeURIComponent(p.id));
    try { localStorage.setItem('orbit:project', p.id); } catch { /* ignore */ }
    setStatus('Loading ' + p.name + '…');
    const res = await fetch('api/graph?id=' + encodeURIComponent(p.id));
    raw = await res.json();
    if (raw.error) { setStatus(raw.error); return; }
    byId = new Map(raw.nodes.map((n) => [n.id, n]));
    outOf = new Map(); into = new Map(); degreeRaw = new Map();
    for (const l of raw.links) {
      (outOf.get(l.source) || outOf.set(l.source, []).get(l.source)).push(l);
      (into.get(l.target) || into.set(l.target, []).get(l.target)).push(l);
      degreeRaw.set(l.source, (degreeRaw.get(l.source) || 0) + 1);
      degreeRaw.set(l.target, (degreeRaw.get(l.target) || 0) + 1);
    }
    buildGroups();
    renderRelations();
    view = { mode: raw.nodes.length > BIG ? 'groups' : 'all', group: null };
    show();
  }

  function buildGroups() {
    groups = new Map();
    for (const n of raw.nodes) {
      let g = groups.get(n.g);
      if (!g) groups.set(n.g, (g = { g: n.g, name: n.gn, members: [] }));
      g.members.push(n);
    }
    for (const g of groups.values()) {
      g.members.sort((a, b) => (degreeRaw.get(b.id) || 0) - (degreeRaw.get(a.id) || 0));
      if (!g.name || /^Community \d+$/.test(g.name)) g.name = g.members[0]?.label || 'Group ' + g.g;
    }
  }

  const relOn = (r) => !S.hidden[r];

  function show() {
    clearSelection(true);
    let nodes, links;
    if (view.mode === 'groups') {
      nodes = [...groups.values()].map((g) => ({ id: 'group:' + g.g, isGroup: true, g: g.g, label: g.name, count: g.members.length }));
      const agg = new Map();
      for (const l of raw.links) {
        if (!relOn(l.r)) continue;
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
      const inside = new Set(groups.get(view.group).members.map((n) => n.id));
      const keep = new Map();
      links = [];
      for (const l of raw.links) {
        if (!relOn(l.r)) continue;
        const si = inside.has(l.source), ti = inside.has(l.target);
        if (!si && !ti) continue;
        links.push({ ...l });
        if (!si) keep.set(l.source, true);
        if (!ti) keep.set(l.target, true);
      }
      nodes = [...groups.get(view.group).members.map((n) => ({ ...n })), ...[...keep.keys()].map((id) => ({ ...byId.get(id), ghost: true }))];
    } else {
      nodes = raw.nodes.map((n) => ({ ...n }));
      links = raw.links.filter((l) => relOn(l.r)).map((l) => ({ ...l }));
    }
    degree = new Map();
    for (const l of links) {
      degree.set(l.source, (degree.get(l.source) || 0) + 1);
      degree.set(l.target, (degree.get(l.target) || 0) + 1);
    }
    data = { nodes, links };
    fitNext = true;
    G.nodeResolution(nodes.length > 5000 ? 4 : 8).cooldownTime(nodes.length > 5000 ? 12000 : 7000).graphData(data);
    renderChrome();
  }

  // ---------- selection ----------
  function clearSelection(quiet) {
    sel = null; hl.nodes.clear(); hl.links.clear();
    $('#details').hidden = true;
    if (!quiet) restyle();
  }

  function focusOn(n, dist) {
    if (n.x === undefined) return;
    const d = dist || 190 + nodeVal(n) * 5;
    const len = Math.hypot(n.x, n.y, n.z);
    const pos = len < 1 ? { x: n.x, y: n.y, z: n.z + d } : { x: n.x * (1 + d / len), y: n.y * (1 + d / len), z: n.z * (1 + d / len) };
    G.cameraPosition(pos, { x: n.x, y: n.y, z: n.z }, 900);
  }

  function lightUp(n) {
    hl.nodes.clear(); hl.links.clear();
    hl.nodes.add(n);
    for (const l of data.links) {
      if (l.source === n || l.target === n) { hl.links.add(l); hl.nodes.add(l.source); hl.nodes.add(l.target); }
    }
  }

  function selectNode(id) {
    let n = data.nodes.find((x) => x.id === id && !x.ghost);
    if (!n) {
      const r = byId.get(id);
      if (!r) return;
      if (view.mode !== 'all') { view = { mode: 'group', group: r.g }; show(); }
      setTimeout(() => selectNode(id), 60);
      return;
    }
    sel = { type: 'node', obj: n };
    lightUp(n);
    restyle();
    focusOn(n);
    renderNodeDetails(byId.get(id));
  }

  function selectGroup(n) {
    sel = { type: 'node', obj: n };
    lightUp(n);
    restyle();
    focusOn(n, 320);
    renderGroupDetails(groups.get(n.g));
  }

  function selectLink(l) {
    sel = { type: 'link', obj: l };
    hl.nodes.clear(); hl.links.clear();
    hl.links.add(l); hl.nodes.add(l.source); hl.nodes.add(l.target);
    restyle();
    const a = l.source, b = l.target;
    if (a.x !== undefined) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
      const span = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      focusOn(mid, Math.max(140, span * 1.6));
    }
    if (l.count) renderGroupLinkDetails(l); else renderLinkDetails(l);
  }

  // ---------- panels ----------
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
    d.querySelectorAll('[data-node]').forEach((b) => (b.onclick = () => selectNode(b.dataset.node)));
    d.querySelectorAll('[data-open-group]').forEach((b) => (b.onclick = () => { view = { mode: 'group', group: +b.dataset.openGroup }; show(); }));
    d.querySelectorAll('[data-link]').forEach((b) => (b.onclick = () => {
      const [s, t, r] = JSON.parse(b.dataset.link);
      const found = data.links.find((l) => idOf(l.source) === s && idOf(l.target) === t && l.r === r);
      if (found) selectLink(found); else selectNode(s);
    }));
    d.scrollTop = 0;
  }
  function list(title, items, limit = 40) {
    if (!items.length) return '';
    const rows = items.slice(0, limit).map((it) => `<li><button type="button" ${it.attr}><span class="rel">${esc(it.rel)}</span><span class="name">${esc(it.name)}</span></button></li>`).join('');
    const more = items.length > limit ? `<li class="more">and ${fmt(items.length - limit)} more</li>` : '';
    return `<h3>${esc(title)} · ${fmt(items.length)}</h3><ul>${rows}${more}</ul>`;
  }
  const linkAttr = (l) => `data-link='${esc(JSON.stringify([l.source, l.target, l.r]))}'`;

  function renderNodeDetails(n) {
    const outs = (outOf.get(n.id) || []).filter((l) => relOn(l.r));
    const ins = (into.get(n.id) || []).filter((l) => relOn(l.r));
    const g = groups.get(n.g);
    openDetails(`
      <div class="kind">${esc(n.k)}</div>
      <h2>${esc(n.label)}</h2>
      <div class="where">${editorLink(n.f, n.l)}</div>
      <div class="meta">In group <b>${esc(g?.name)}</b> · ${fmt(outs.length)} out · ${fmt(ins.length)} in</div>
      ${view.mode !== 'group' || view.group !== n.g ? `<div class="btns"><button class="btn" type="button" data-open-group="${n.g}">Open its group</button></div>` : ''}
      ${list('It uses', outs.map((l) => ({ rel: relWord(l.r), name: byId.get(l.target)?.label, attr: linkAttr(l) })))}
      ${list('Used by', ins.map((l) => ({ rel: relWord(l.r), name: byId.get(l.source)?.label, attr: linkAttr(l) })))}
    `);
  }

  function renderGroupDetails(g) {
    const files = new Set(g.members.map((m) => m.f).filter(Boolean));
    const near = new Map();
    for (const l of data.links) {
      const s = idOf(l.source), t = idOf(l.target);
      if (s === 'group:' + g.g) near.set(t, (near.get(t) || 0) + l.count);
      else if (t === 'group:' + g.g) near.set(s, (near.get(s) || 0) + l.count);
    }
    const nearList = [...near.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([id, c]) => `<li><button type="button" data-group-node="${esc(id)}"><span class="rel">${fmt(c)} links</span><span class="name">${esc(groups.get(+id.split(':')[1])?.name)}</span></button></li>`).join('');
    openDetails(`
      <div class="kind">Group</div>
      <h2>${esc(g.name)}</h2>
      <div class="meta">${fmt(g.members.length)} things in ${fmt(files.size)} file${files.size === 1 ? '' : 's'}</div>
      <div class="btns"><button class="btn" type="button" data-open-group="${g.g}">Open this group</button></div>
      ${list('Busiest inside', g.members.map((m) => ({ rel: m.k, name: m.label, attr: `data-node="${esc(m.id)}"` })), 15)}
      ${nearList ? `<h3>Talks most with</h3><ul>${nearList}</ul>` : ''}
    `);
    $('#details').querySelectorAll('[data-group-node]').forEach((b) => (b.onclick = () => {
      const n = data.nodes.find((x) => x.id === b.dataset.groupNode);
      if (n) selectGroup(n);
    }));
  }

  function renderLinkDetails(l) {
    const a = byId.get(idOf(l.source)), b = byId.get(idOf(l.target));
    openDetails(`
      <div class="kind" style="color:${relColor(l.r)}">${esc(relWord(l.r))}</div>
      <p class="sentence"><b>${esc(a?.label)}</b> ${esc(relWord(l.r))} <b>${esc(b?.label)}</b></p>
      <div class="where">${editorLink(l.f, l.l)}</div>
      <div class="meta">${l.c ? esc(l.c.toLowerCase()) + ' · ' : ''}the dots move from ${esc(a?.label)} to ${esc(b?.label)}</div>
      <div class="btns">
        <button class="btn" type="button" data-node="${esc(a?.id)}">Go to ${esc(a?.label)}</button>
        <button class="btn" type="button" data-node="${esc(b?.id)}">Go to ${esc(b?.label)}</button>
      </div>
    `);
  }

  function renderGroupLinkDetails(l) {
    const a = groups.get(l.source.g), b = groups.get(l.target.g);
    const kinds = Object.entries(l.rels).sort((x, y) => y[1] - x[1]).map(([r, c]) => `<span style="color:${relColor(r)}">${fmt(c)} ${esc(relWord(r))}</span>`).join(' · ');
    openDetails(`
      <div class="kind">Between groups</div>
      <p class="sentence"><b>${esc(a?.name)}</b> → <b>${esc(b?.name)}</b></p>
      <div class="meta">${fmt(l.count)} links: ${kinds}</div>
      ${list('Links', l.items.map((x) => ({ rel: relWord(x.r), name: `${byId.get(x.source)?.label} → ${byId.get(x.target)?.label}`, attr: `data-node="${esc(x.source)}"` })), 60)}
    `);
  }

  function renderChrome() {
    const c = $('#crumbs');
    const parts = [`<strong>${esc(project.name)}</strong>`];
    if (view.mode === 'group') parts.push(`<button type="button" id="crumb-up">all groups</button>`, `<span>› ${esc(groups.get(view.group)?.name)}</span>`);
    c.innerHTML = parts.join('');
    const up = $('#crumb-up');
    if (up) up.onclick = () => { view = { mode: 'groups', group: null }; show(); };
    $('#view-groups').setAttribute('aria-pressed', view.mode !== 'all');
    $('#view-all').setAttribute('aria-pressed', view.mode === 'all');
    renderLegend();
    const tooMany = S.flow === 'all' && data.links.length > FLOW_ALL_MAX;
    setStatus(`${fmt(data.nodes.length)} ${view.mode === 'groups' ? 'groups' : 'things'} · ${fmt(data.links.length)} links${tooMany ? ' · too many links for flow everywhere, showing it on what you pick' : ''}${project.commit ? ' · built at ' + project.commit : ''}`);
  }

  function renderLegend() {
    const seen = new Map();
    for (const l of data.links) seen.set(l.r, (seen.get(l.r) || 0) + 1);
    const items = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([r]) => `<span><i style="background:${relColor(r)}"></i>${esc(relWord(r))}</span>`);
    if (S.colorBy === 'kind') for (const [k, c] of Object.entries(KIND_COLORS)) items.push(`<span><i style="background:${c};height:8px;width:8px;border-radius:50%"></i>${k}</span>`);
    const note = S.flow === 'off' ? '' : `<span class="note">dots travel from the user to the thing it uses</span>`;
    $('#legend').innerHTML = items.join('') + note;
  }

  function renderRelations() {
    const counts = new Map();
    for (const l of raw.links) counts.set(l.r, (counts.get(l.r) || 0) + 1);
    $('#relations').innerHTML = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([r, c]) => `
      <label class="check"><input type="checkbox" data-rel="${esc(r)}" ${relOn(r) ? 'checked' : ''}>
        <span class="swatch" style="background:${relColor(r)}"></span>${esc(relWord(r))}<small>${fmt(c)}</small></label>`).join('');
    $('#relations').querySelectorAll('input').forEach((i) => (i.onchange = () => {
      if (i.checked) delete S.hidden[i.dataset.rel]; else S.hidden[i.dataset.rel] = true;
      save(); show();
    }));
  }

  function setStatus(t) { $('#status').textContent = t; }

  // ---------- settings panel ----------
  function applySettings() {
    document.documentElement.dataset.theme = S.light ? 'light' : 'dark';
    G.backgroundColor(S.light ? '#f3efe6' : '#0c0e13');
    G.controls().autoRotate = !!S.rotate;
    G.nodeVal(G.nodeVal()).linkDirectionalParticleSpeed(G.linkDirectionalParticleSpeed()).linkDirectionalArrowLength(G.linkDirectionalArrowLength());
    restyle();
    if (project) renderChrome();
  }
  document.querySelectorAll('[data-set]').forEach((input) => {
    const k = input.dataset.set;
    if (input.type === 'checkbox') input.checked = !!S[k]; else input.value = S[k];
    input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
      S[k] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? +input.value : input.value;
      save(); applySettings();
      if (k === 'arrows') G.d3ReheatSimulation(); // arrows are rebuilt; a short re-settle places them
    });
  });
  $('#settings-btn').onclick = () => {
    const open = $('#settings').hidden;
    $('#settings').hidden = !open;
    $('#settings-btn').setAttribute('aria-expanded', open);
  };
  $('#relayout').onclick = () => { fitNext = true; G.d3ReheatSimulation(); };
  $('#fit').onclick = () => G.zoomToFit(700, 60);
  $('#view-groups').onclick = () => { view = { mode: 'groups', group: null }; show(); };
  $('#view-all').onclick = () => {
    if (raw.nodes.length > 8000) setStatus('Big graph: drawing everything can take a few seconds…');
    view = { mode: 'all', group: null };
    setTimeout(show, 30);
  };

  // ---------- search ----------
  const search = $('#search'), results = $('#search-results');
  let hits = [], active = 0;
  function runSearch() {
    const q = search.value.trim().toLowerCase();
    if (!q || !raw) { results.hidden = true; return; }
    const scored = [];
    for (const n of raw.nodes) {
      const lab = n.label.toLowerCase();
      const score = lab === q ? 0 : lab.startsWith(q) ? 1 : lab.includes(q) ? 2 : n.f.toLowerCase().includes(q) ? 3 : -1;
      if (score >= 0) scored.push([score, -(degreeRaw.get(n.id) || 0), n]);
      if (scored.length > 4000) break;
    }
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    hits = scored.slice(0, 12).map((x) => x[2]);
    active = 0;
    results.innerHTML = hits.length
      ? hits.map((n, i) => `<li><button type="button" data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(n.label)}<small>${esc(n.k)} · ${esc(n.f)}</small></button></li>`).join('')
      : '<li class="more" style="padding:8px 10px;color:var(--muted)">Nothing matches</li>';
    results.hidden = false;
    results.querySelectorAll('button').forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); pick(+b.dataset.i); }));
  }
  function pick(i) { const n = hits[i]; if (!n) return; results.hidden = true; search.blur(); selectNode(n.id); }
  search.addEventListener('input', runSearch);
  search.addEventListener('blur', () => setTimeout(() => (results.hidden = true), 100));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(1, hits.length);
      results.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === active));
    } else if (e.key === 'Enter') pick(active);
    else if (e.key === 'Escape') { search.value = ''; results.hidden = true; search.blur(); }
  });

  addEventListener('keydown', (e) => {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === '/') { e.preventDefault(); search.focus(); search.select(); }
    else if (e.key === 'f' || e.key === 'F') G.zoomToFit(700, 60);
    else if (e.key === 'Escape') clearSelection();
  });

  // ---------- start ----------
  (async () => {
    applySettings();
    resize();
    projects = await (await fetch('api/projects')).json();
    $('#project-list').innerHTML = projects.map((p) => `<li><button type="button" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><small>${p.error ? 'error' : fmt(p.nodes)}</small></button></li>`).join('');
    $('#project-list').querySelectorAll('button').forEach((b) => (b.onclick = () => loadProject(projects.find((p) => p.id === b.dataset.id))));
    let saved = null;
    try { saved = localStorage.getItem('orbit:project'); } catch { /* ignore */ }
    const wanted = decodeURIComponent(location.hash.slice(1)) || saved;
    const first = projects.find((p) => p.id === wanted && !p.error) || projects.find((p) => !p.error);
    if (first) loadProject(first); else setStatus('No graphs to show.');
  })();
})();
