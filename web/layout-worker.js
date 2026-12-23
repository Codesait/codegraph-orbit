/* Runs the 3D force layout off the main thread and streams positions back. */
/* global d3 */
importScripts(
  'vendor/d3/d3-dispatch.min.js', 'vendor/d3/d3-quadtree.min.js', 'vendor/d3/d3-timer.min.js',
  'vendor/d3/d3-binarytree.min.js', 'vendor/d3/d3-octree.min.js', 'vendor/d3/d3-force-3d.min.js',
);

let job = 0;

self.onmessage = (e) => {
  const { groups, links, sizes } = e.data;
  const space = e.data.spacing || 1.6; // 1 = snug, bigger = more room // groups[i] = group of node i; links = Uint32Array [s0,t0,s1,t1,...]
  const id = ++job;
  const n = groups.length;
  const big = n > 3000;

  // Start each group as a cluster on a sphere, so the layout settles faster and groups stay together.
  const groupIds = [...new Set(groups)];
  const R = (Math.cbrt(n) * 22 + 40) * space * 1.6;
  const anchor = new Map();
  groupIds.forEach((g, i) => {
    const k = groupIds.length;
    const y = k === 1 ? 0 : 1 - (2 * i) / (k - 1);
    const r = Math.sqrt(1 - y * y), phi = i * 2.39996323;
    anchor.set(g, [Math.cos(phi) * r * R, y * R, Math.sin(phi) * r * R]);
  });
  const jitter = () => (Math.random() - 0.5) * R * 0.25;
  const nodes = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = anchor.get(groups[i]);
    nodes[i] = { i, g: groups[i], x: a[0] + jitter(), y: a[1] + jitter(), z: a[2] + jitter() };
  }
  const L = [];
  for (let k = 0; k < links.length; k += 2) if (links[k] !== links[k + 1]) L.push({ source: links[k], target: links[k + 1] });

  const sim = d3.forceSimulation(nodes, 3).stop()
    .force('link', d3.forceLink(L).id((d) => d.i)
      .distance((l) => ((l.source.g === l.target.g ? 14 : 34) + (sizes ? sizes[l.source.i] + sizes[l.target.i] : 0)) * space)
      .strength((l) => (l.source.g === l.target.g ? 0.5 : 0.02)))
    .force('charge', d3.forceManyBody().strength((big ? -22 : -34) * space * space).theta(big ? 1.1 : 0.9).distanceMax(R * 1.5))
    .force('gx', d3.forceX((d) => anchor.get(d.g)[0]).strength(0.07))
    .force('gy', d3.forceY((d) => anchor.get(d.g)[1]).strength(0.07))
    .force('gz', d3.forceZ((d) => anchor.get(d.g)[2]).strength(0.07))
    .force('collide', n < 20000 && sizes ? d3.forceCollide((d) => sizes[d.i] * (1 + space * 0.5) + space * 2).strength(0.8).iterations(big ? 1 : 2) : null)
    .alphaDecay(big ? 0.045 : 0.03)
    .velocityDecay(0.35);

  const total = Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay()));
  const send = (done, tick) => {
    if (id !== job) return;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = nodes[i].x; pos[i * 3 + 1] = nodes[i].y; pos[i * 3 + 2] = nodes[i].z; }
    self.postMessage({ pos, progress: done ? 1 : tick / total, done }, [pos.buffer]);
  };

  let tick = 0, last = 0;
  const step = () => {
    if (id !== job) return; // a newer layout replaced this one
    const until = performance.now() + 40;
    while (tick < total && performance.now() < until) { sim.tick(); tick++; }
    if (tick >= total) return send(true, tick);
    if (performance.now() - last > 90) { last = performance.now(); send(false, tick); }
    setTimeout(step, 0); // yield so a new job can cancel this one
  };
  send(false, 0);
  step();
};
