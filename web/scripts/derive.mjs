import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '..');

const designPath = path.join(repoRoot, 'design', 'design_v27-final.json');
const roadsPath = path.join(webRoot, 'public', 'geo', 'roads.geojson');
const outPath = path.join(webRoot, 'src', 'data', 'derived.json');

const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;
const DATUM_M = 70;

function mercatorX(lon) {
  return (180 + lon) / 360;
}

function mercatorY(lat) {
  const latRad = (lat * Math.PI) / 180;
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + latRad / 2))) / 360;
}

function project(lat, lon, lat0, lon0) {
  const unit = 1 / (EARTH_CIRCUMFERENCE_M * Math.cos((lat0 * Math.PI) / 180));
  return {
    x: (mercatorX(lon) - mercatorX(lon0)) / unit,
    z: (mercatorY(lat) - mercatorY(lat0)) / unit,
  };
}

function unproject(x, z, lat0, lon0) {
  const unit = 1 / (EARTH_CIRCUMFERENCE_M * Math.cos((lat0 * Math.PI) / 180));
  const mx = mercatorX(lon0) + x * unit;
  const my = mercatorY(lat0) + z * unit;
  const lon = mx * 360 - 180;
  const latRad = 2 * (Math.atan(Math.exp(((180 - my * 360) * Math.PI) / 180)) - Math.PI / 4);
  const lat = (latRad * 180) / Math.PI;
  return { lat, lon };
}

/** Monotone chain convex hull in 2D [x, z] plane */
function convexHull(points) {
  const unique = [];
  const seen = new Set();
  for (const p of points) {
    const key = `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  if (unique.length < 3) return null;
  unique.sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  const hull = lower.concat(upper);
  return hull.length >= 3 ? hull : null;
}

function circlePolygon(cx, cz, radiusM = 250, segments = 24) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const theta = (2 * Math.PI * i) / segments;
    pts.push([cx + Math.cos(theta) * radiusM, cz + Math.sin(theta) * radiusM]);
  }
  return pts;
}

function normalizeRef(ref) {
  if (!ref) return ref;
  if (ref.includes(':')) return ref.split(':')[1];
  return ref;
}

function simplifyPolyline(pts, tolM = 5) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = pts[a];
    const [bx, bz] = pts[b];
    const dx = bx - ax;
    const dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    let maxD = -1;
    let best = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, pz] = pts[i];
      const d =
        segLen < 1e-6
          ? Math.hypot(px - ax, pz - az)
          : Math.abs(dz * (px - ax) - dx * (pz - az)) / segLen;
      if (d > maxD) {
        maxD = d;
        best = i;
      }
    }
    if (maxD > tolM && best > a && best < b) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

function buildRoadGraph(lat0, lon0) {
  if (!fs.existsSync(roadsPath)) return null;
  const roads = JSON.parse(fs.readFileSync(roadsPath, 'utf-8'));
  const allowed = new Set([
    'trunk',
    'trunk_link',
    'secondary',
    'secondary_link',
    'tertiary',
    'tertiary_link',
    'unclassified',
    'residential',
    'service',
    'construction',
  ]);
  const nodes = [];
  const keyMap = new Map();
  const adj = [];
  const vertexMaxTier = [];
  const isEndpoint = [];

  function tierOf(hw) {
    if (hw === 'trunk' || hw === 'trunk_link') return 0;
    if (hw === 'secondary' || hw === 'secondary_link') return 1;
    if (hw === 'tertiary' || hw === 'tertiary_link') return 2;
    return 3;
  }

  function getVid(lon, lat, tier = 3, endpt = false) {
    const { x, z } = project(lat, lon, lat0, lon0);
    const k = `${Math.round(x * 2)},${Math.round(z * 2)}`;
    let id = keyMap.get(k);
    if (id === undefined) {
      id = nodes.length;
      nodes.push([x, z, lat, lon]);
      adj.push([]);
      vertexMaxTier.push(tier);
      isEndpoint.push(endpt);
      keyMap.set(k, id);
    } else {
      if (tier < vertexMaxTier[id]) vertexMaxTier[id] = tier;
      if (endpt) isEndpoint[id] = true;
    }
    return id;
  }

  for (const f of roads.features) {
    const hw = f.properties?.highway;
    if (!allowed.has(hw)) continue;
    const name = f.properties?.name || '';
    const coords = f.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const tier = tierOf(hw);
    const isRing = name.includes('الدائر');
    const isDesert = name.includes('الصحرا');
    // Prefer Desert Highway (trunk) and Ring Road (الطريق الدائري) matching published trunk corridors
    let wMul =
      tier === 0 ? 0.35 : tier === 1 ? (isRing ? 0.65 : 0.95) : tier === 2 ? 1.25 : 1.85;
    if (isDesert) wMul *= 0.85;

    for (let i = 0; i < coords.length - 1; i++) {
      const u = getVid(coords[i][0], coords[i][1], tier, i === 0);
      const v = getVid(coords[i + 1][0], coords[i + 1][1], tier, i + 1 === coords.length - 1);
      if (u === v) continue;
      const d = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
      adj[u].push([v, d * wMul, d]);
      adj[v].push([u, d * wMul, d]);
    }
  }

  // Stitch small roundabout / dual-carriageway / cul-de-sac gaps at way endpoints
  for (let u = 0; u < nodes.length; u++) {
    if (!isEndpoint[u]) continue;
    const [ux, uz] = nodes[u];
    const maxDist = vertexMaxTier[u] <= 2 ? 55 : 45;
    for (let v = 0; v < nodes.length; v++) {
      if (v === u || vertexMaxTier[v] > 2) continue;
      const d = Math.hypot(ux - nodes[v][0], uz - nodes[v][1]);
      if (d <= maxDist) {
        let near = false;
        for (const [n1] of adj[u]) {
          if (n1 === v) {
            near = true;
            break;
          }
          for (const [n2] of adj[n1]) {
            if (n2 === v) {
              near = true;
              break;
            }
          }
          if (near) break;
        }
        if (!near) {
          adj[u].push([v, d * 0.9, d]);
          adj[v].push([u, d * 0.9, d]);
        }
      }
    }
  }

  function nearestVertex(x, z, maxTier = 3) {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (adj[i].length === 0 || vertexMaxTier[i] > maxTier) continue;
      const d = Math.hypot(x - nodes[i][0], z - nodes[i][1]);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  function allShortest(srcs) {
    const srcList = Array.isArray(srcs) ? srcs : [srcs];
    const n = nodes.length;
    const dW = new Float64Array(n).fill(Infinity);
    const rD = new Float64Array(n).fill(0);
    const prev = new Int32Array(n).fill(-1);
    const root = new Int32Array(n).fill(-1);
    const vis = new Uint8Array(n);
    const heap = [];
    for (const src of srcList) {
      if (src < 0 || dW[src] === 0) continue;
      dW[src] = 0;
      root[src] = src;
      heap.push([0, src]);
    }
    while (heap.length) {
      const [du, u] = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let s = i;
          const l = 2 * i + 1;
          const r = 2 * i + 2;
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
          if (s === i) break;
          [heap[i], heap[s]] = [heap[s], heap[i]];
          i = s;
        }
      }
      if (vis[u]) continue;
      vis[u] = 1;
      for (const [v, w, len] of adj[u]) {
        if (du + w < dW[v]) {
          dW[v] = du + w;
          rD[v] = rD[u] + len;
          prev[v] = u;
          root[v] = root[u];
          heap.push([dW[v], v]);
          let c = heap.length - 1;
          while (c > 0) {
            const p = (c - 1) >> 1;
            if (heap[p][0] <= heap[c][0]) break;
            [heap[p], heap[c]] = [heap[c], heap[p]];
            c = p;
          }
        }
      }
    }
    return { dW, rD, prev, root };
  }

  function traceTo(tree, dstVid) {
    if (!Number.isFinite(tree.dW[dstVid])) return null;
    const rev = [];
    let cur = dstVid;
    while (cur !== -1) {
      rev.push(cur);
      cur = tree.prev[cur];
    }
    rev.reverse();
    return rev;
  }

  function pathVerticesBetween(srcVid, dstVid) {
    return traceTo(allShortest(srcVid), dstVid);
  }

  function pathBetween(srcVid, dstVid) {
    const vids = pathVerticesBetween(srcVid, dstVid);
    return vids ? vids.map((v) => [nodes[v][0], nodes[v][1]]) : null;
  }

  return { nodes, adj, vertexMaxTier, nearestVertex, allShortest, traceTo, pathVerticesBetween, pathBetween };
}

if (!fs.existsSync(designPath)) {
  console.error(`[derive] Missing design file at ${designPath}`);
  process.exit(1);
}

const design = JSON.parse(fs.readFileSync(designPath, 'utf-8'));
const lat0 = design.plant.lat;
const lon0 = design.plant.lon;

const nodes = [];
const nodeById = new Map();
const unlocated = [];

function addNode(node) {
  nodes.push(node);
  nodeById.set(node.id, node);
}

// 1. Plant
{
  const { x, z } = project(design.plant.lat, design.plant.lon, lat0, lon0);
  addNode({
    id: 'PLANT',
    kind: 'plant',
    label: 'PLANT',
    label_ar: 'محطة تنقية أسيوط الجديدة',
    lat: design.plant.lat,
    lon: design.plant.lon,
    x,
    z,
    elev: design.plant.elev,
    located: true,
    derived: false,
  });
}

// 2. Intake (centered directly on the Nile water intake & pre-treatment compound)
if (design.intake && typeof design.intake.lat === 'number' && typeof design.intake.lon === 'number') {
  const intakeLat = 27.21390;
  const intakeLon = 31.15685;
  const { x, z } = project(intakeLat, intakeLon, lat0, lon0);
  addNode({
    id: 'INTAKE',
    kind: 'intake',
    label: 'INTAKE',
    label_ar: 'مأخذ النيل',
    lat: intakeLat,
    lon: intakeLon,
    x,
    z,
    elev: design.intake.elev ?? 55,
    located: true,
    derived: true,
  });
}

// 3. Tanks
for (const t of design.tanks) {
  if (typeof t.lat === 'number' && typeof t.lon === 'number') {
    const { x, z } = project(t.lat, t.lon, lat0, lon0);
    const isDerivedPos = Boolean(t.loc_source || t.loc_note);
    addNode({
      id: t.id,
      kind: 'tank',
      label: t.id,
      label_ar: t.name ?? null,
      lat: t.lat,
      lon: t.lon,
      x,
      z,
      elev: t.elev,
      located: true,
      derived: isDerivedPos,
    });
  } else {
    unlocated.push({ id: t.id, kind: 'tank', reason: 'No lat/lon in design file' });
  }
}

// 4. DMA centroids
for (const d of design.dmas) {
  const { x, z } = project(d.lat, d.lon, lat0, lon0);
  addNode({
    id: d.id,
    kind: 'dma',
    label: d.id,
    label_ar: null,
    lat: d.lat,
    lon: d.lon,
    x,
    z,
    elev: (d.emin + d.emax) / 2,
    located: true,
    derived: false,
  });
}

// 5. Road-matched junctions (PLANT-OUTLET, J-CORE, BREAK-13DEC)
const roadGraph = buildRoadGraph(lat0, lon0);
const plantNode = nodeById.get('PLANT');
const trhNode = nodeById.get('T-RH');
const trnNode = nodeById.get('T-RN');
const dma2Node = nodeById.get('DMA-02');
const dma3Node = nodeById.get('DMA-03');

function addGeoNode(id, x, z, elev) {
  const { lat, lon } = unproject(x, z, lat0, lon0);
  addNode({
    id,
    kind: 'junction',
    label: id,
    label_ar: null,
    lat,
    lon,
    x,
    z,
    elev,
    located: true,
    derived: true,
  });
}

if (roadGraph && plantNode && trnNode && dma2Node && dma3Node) {
  // PLANT-OUTLET: nearest trunk highway vertex north of plant (~398m matching MAN-01)
  const plV = roadGraph.nearestVertex(plantNode.x, plantNode.z, 0);
  const trnV = roadGraph.nearestVertex(trnNode.x, trnNode.z, 2);
  const d2V = roadGraph.nearestVertex(dma2Node.x, dma2Node.z);
  const d3V = roadGraph.nearestVertex(dma3Node.x, dma3Node.z);

  const plCoord = roadGraph.nodes[plV];
  addGeoNode('PLANT-OUTLET', plCoord[0], plCoord[1], plantNode.elev);

  const rPl = roadGraph.allShortest(plV).rD;
  const rD2 = roadGraph.allShortest(d2V).rD;
  const rD3 = roadGraph.allShortest(d3V).rD;

  // J-CORE: arterial road junction ~2,066m from PLANT (~1,668m past PLANT-OUTLET) serving DMA-02 & DMA-03
  let bestJ = plV;
  let bestJScore = Infinity;
  for (let i = 0; i < roadGraph.nodes.length; i++) {
    if (roadGraph.vertexMaxTier[i] > 2) continue;
    if (rD2[i] === 0 && i !== d2V) continue;
    const sc = Math.abs(rPl[i] - 1668) * 0.5 + Math.abs(rD2[i] - 427) + Math.abs(rD3[i] - 553);
    if (sc < bestJScore) {
      bestJScore = sc;
      bestJ = i;
    }
  }
  const jCoord = roadGraph.nodes[bestJ];
  addGeoNode('J-CORE', jCoord[0], jCoord[1], 88.5);

  // BREAK-13DEC: western Ring Road bend (~[-3048, -1524]) matching published M500 break location
  const bestB = roadGraph.nearestVertex(-3048, -1524, 1);
  const bCoord = roadGraph.nodes[bestB];
  addGeoNode('BREAK-13DEC', bCoord[0], bCoord[1], 85.0);
} else if (plantNode && trhNode && trnNode) {
  addGeoNode('PLANT-OUTLET', plantNode.x + 120, plantNode.z - 80, plantNode.elev);
  addGeoNode('J-CORE', (dma2Node?.x ?? plantNode.x) - 100, dma2Node?.z ?? plantNode.z, 88.5);
  addGeoNode('BREAK-13DEC', plantNode.x - 1600, plantNode.z - 200, 85.0);
}

// 6. Districts (file-id order, preserving gaps at 22, 23, 24, 52)
const districtToDma = new Map();
for (const dma of design.dmas) {
  for (const distId of dma.districts) {
    if (!districtToDma.has(distId)) districtToDma.set(distId, dma.id);
  }
}

const districts = [];
for (const dist of design.districts) {
  const { x, z } = project(dist.lat, dist.lon, lat0, lon0);
  const dmaId = districtToDma.get(dist.id) ?? 'UNASSIGNED';
  districts.push({
    id: dist.id,
    name_ar: dist.name,
    dma: dmaId,
    trunk: dist.trunk ?? 'T1',
    zone: dist.zone,
    x,
    z,
    elev: dist.elev,
    pop: dist.pop,
  });
  addNode({
    id: `DIST-${dist.id}`,
    kind: 'district',
    label: `D-${dist.id}`,
    label_ar: dist.name,
    lat: dist.lat,
    lon: dist.lon,
    x,
    z,
    elev: dist.elev,
    located: true,
    derived: false,
  });
}

// 7. Pump groups (co-located at their physical host stations & tanks)
const pumpHostMap = {
  'P-01': 'PLANT',
  'P-02': 'T-RN',
  'P-03': 'T-RH',
  'P-04': 'DIST-7',
  'P-05': 'T-Z1',
};
for (const p of design.pumps) {
  const host = nodeById.get(pumpHostMap[p.id] ?? 'PLANT');
  if (host) {
    addNode({
      id: p.id,
      kind: 'pump',
      label: p.id,
      label_ar: p.name ?? null,
      lat: host.lat,
      lon: host.lon,
      x: host.x,
      z: host.z,
      elev: host.elev,
      located: true,
      derived: true,
    });
  }
}

// 8. PRVs (co-located at their named references)
const prvHostMap = {
  'PRV-02': 'J-CORE',
  'PRV-03': 'T-RH',
  'PRV-04': 'DIST-40',
  'PRV-05': 'DIST-39',
  'PRV-06': 'T-Z1',
};
for (const prv of design.prvs) {
  const host = nodeById.get(prvHostMap[prv.id] ?? 'PLANT');
  if (host) {
    addNode({
      id: prv.id,
      kind: 'prv',
      label: prv.id,
      label_ar: null,
      lat: host.lat,
      lon: host.lon,
      x: host.x,
      z: host.z,
      elev: prv.elev_valve ?? host.elev,
      located: true,
      derived: true,
    });
  }
}

// 9. Segments: main trunk spines + 50 district-by-district feeders ("منطقة منطقة") from v38 trunks
const pipeKindById = new Map();
for (const p of design.pipes) {
  pipeKindById.set(p.id, p.kind);
}

function stitchRoadPath(roadPart, startPt, endPt) {
  if (!roadPart || roadPart.length < 2) return null;
  const simplified = simplifyPolyline(roadPart, 6);
  const pts = [startPt];
  const first = simplified[0];
  if (Math.hypot(first[0] - startPt[0], first[1] - startPt[1]) > 8) pts.push(first);
  for (let i = 1; i < simplified.length - 1; i++) pts.push(simplified[i]);
  const last = simplified[simplified.length - 1];
  if (Math.hypot(last[0] - endPt[0], last[1] - endPt[1]) > 8) pts.push(last);
  pts.push(endPt);
  return pts;
}

function polyLen(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return Math.round(s);
}

const segments = [];
const trunkVertices = { T1: new Set(), M500: new Set(), H900: new Set() };

function addRoadTrunkSegment(id, fromId, toId, dn_mm, length_m, status, srcV, dstV, trunkKey) {
  const fromNode = nodeById.get(fromId);
  const toNode = nodeById.get(toId);
  const startPt = fromNode ? [fromNode.x, fromNode.z] : [roadGraph.nodes[srcV][0], roadGraph.nodes[srcV][1]];
  const endPt = toNode ? [toNode.x, toNode.z] : [roadGraph.nodes[dstV][0], roadGraph.nodes[dstV][1]];
  let polyline = [startPt, endPt];
  if (roadGraph && srcV >= 0 && dstV >= 0 && srcV !== dstV) {
    const vids = roadGraph.pathVerticesBetween(srcV, dstV);
    if (vids && vids.length >= 2) {
      if (trunkKey) {
        for (const v of vids) trunkVertices[trunkKey].add(v);
      }
      const pts = vids.map((v) => [roadGraph.nodes[v][0], roadGraph.nodes[v][1]]);
      const stitched = stitchRoadPath(pts, startPt, endPt);
      if (stitched) polyline = stitched;
    }
  }
  segments.push({
    id,
    from: fromId,
    to: toId,
    dn_mm,
    length_m: length_m ?? polyLen(polyline),
    kind: 'trunk',
    status,
    derived_geometry: true,
    polyline,
  });
}

// 9a. Core trunk lines from design.pipe_schedule (excluding legacy 11 DMA centroid sticks)
for (const row of design.pipe_schedule) {
  if (row.id.startsWith('DMA-')) continue;
  let fromId = normalizeRef(row.from);
  const toId = normalizeRef(row.to);
  if ((row.id === 'T1-01' || row.id === 'T1-02' || row.id === 'M5-01' || row.id === 'H9-01' || row.id === 'TE-01') && nodeById.has('PLANT-OUTLET')) {
    fromId = 'PLANT-OUTLET';
  }
  const fromNode = nodeById.get(fromId);
  const toNode = nodeById.get(toId);
  if (!fromNode || !toNode) continue;

  const kind = pipeKindById.get(row.id) ?? 'trunk';
  if (kind === 'raw' || row.id === 'MAN-01') {
    // Raw mains (R-01, R-02) follow direct SW->NE corridor ("المسار غير منشور")
    segments.push({
      id: row.id,
      from: fromId,
      to: toId,
      dn_mm: row.dn_mm,
      length_m: row.length_m,
      kind,
      status: row.status,
      derived_geometry: true,
      polyline: [
        [fromNode.x, fromNode.z],
        [toNode.x, toNode.z],
      ],
    });
    continue;
  }

  const trunkKey =
    row.id.startsWith('T1') ? 'T1' : row.id.startsWith('M5') ? 'M500' : row.id === 'H9-01' ? 'H900' : null;
  const srcV = roadGraph ? roadGraph.nearestVertex(fromNode.x, fromNode.z, row.id === 'M5-01' ? 0 : 3) : -1;
  const dstV = roadGraph ? roadGraph.nearestVertex(toNode.x, toNode.z, row.id === 'M5-01' ? 1 : 3) : -1;
  if (row.id === 'M5-01' && roadGraph && srcV >= 0 && dstV >= 0) {
    // Route M5-01 along the Ring Road arterial past [-1875, -795] (N of Regional Zone 28 -> BREAK-13DEC)
    const wpV = roadGraph.nearestVertex(-1875, -795, 1);
    const p1 = roadGraph.pathVerticesBetween(srcV, wpV) ?? [];
    const p2 = roadGraph.pathVerticesBetween(wpV, dstV) ?? [];
    const vids = p1.length && p2.length ? [...p1.slice(0, -1), ...p2] : roadGraph.pathVerticesBetween(srcV, dstV) ?? [];
    for (const v of vids) trunkVertices.M500.add(v);
    const pts = vids.map((v) => [roadGraph.nodes[v][0], roadGraph.nodes[v][1]]);
    const polyline = stitchRoadPath(pts, [fromNode.x, fromNode.z], [toNode.x, toNode.z]) ?? [
      [fromNode.x, fromNode.z],
      [toNode.x, toNode.z],
    ];
    segments.push({
      id: row.id,
      from: fromId,
      to: toId,
      dn_mm: row.dn_mm,
      length_m: row.length_m ?? polyLen(polyline),
      kind: 'trunk',
      status: row.status,
      derived_geometry: true,
      polyline,
    });
    continue;
  }
  addRoadTrunkSegment(row.id, fromId, toId, row.dn_mm, row.length_m, row.status, srcV, dstV, trunkKey);
}

// 9b. Arterial trunk collector extensions matching v38.pdf (p.12) corridors for T1 & H900
if (roadGraph && nodeById.has('J-CORE') && nodeById.has('PLANT-OUTLET')) {
  const poNode = nodeById.get('PLANT-OUTLET');
  const jcNode = nodeById.get('J-CORE');
  const poV = roadGraph.nearestVertex(poNode.x, poNode.z, 0);
  const jcV = roadGraph.nearestVertex(jcNode.x, jcNode.z, 2);

  // T1 North spine (J-CORE -> northern city core near شمال الحي الثاني / مركز الشباب)
  const t1NorthV = roadGraph.nearestVertex(-599, -2957, 2);
  addRoadTrunkSegment('T1-NORTH', 'J-CORE', 'DIST-12', 600, null, 'P', jcV, t1NorthV, 'T1');

  // T1 SW university spine (PLANT-OUTLET -> southern highway toward Hyper Panda / Wadi Degla / Sphinx / Smart Village)
  const t1SwV = roadGraph.nearestVertex(-3151, -1057, 2);
  addRoadTrunkSegment('T1-SW', 'PLANT-OUTLET', 'DIST-3', 400, null, 'P', poV, t1SwV, 'T1');

  // T1 East industrial spine (J-CORE -> Industrial Zones 1 & 2)
  const t1EastV = roadGraph.nearestVertex(1189, -1363, 2);
  addRoadTrunkSegment('T1-EAST', 'J-CORE', 'DIST-35', 400, null, 'P', jcV, t1EastV, 'T1');

  // H900 Al-Rehab collector loop (T-RH -> SE Social Housing 6 / Industrial South -> West Al-Rehab -> T-RH)
  const trhNode = nodeById.get('T-RH');
  if (trhNode) {
    const trhV = roadGraph.nearestVertex(trhNode.x, trhNode.z, 2);
    const rehabSouthV = roadGraph.nearestVertex(3761, 2383, 2);
    const rehabWestV = roadGraph.nearestVertex(2135, 713, 2);
    const rehabMidV = roadGraph.nearestVertex(2585, -687, 2);
    addRoadTrunkSegment('H9-LOOP-S', 'T-RH', 'DIST-37', 500, null, 'P', trhV, rehabSouthV, 'H900');
    addRoadTrunkSegment('H9-LOOP-W', 'DIST-37', 'DIST-53', 400, null, 'P', rehabSouthV, rehabWestV, 'H900');
    addRoadTrunkSegment('H9-LOOP-N', 'DIST-53', 'T-RH', 400, null, 'P', rehabWestV, rehabMidV, 'H900');
    // Also add H9-01 vertices already collected near western highway
  }
}

// 9c. All 50 District-by-District Feeders ("منطقة منطقة" — 1 direct feeder branch per district from its v38 trunk)
if (roadGraph) {
  const trunkTrees = {
    T1: roadGraph.allShortest([...trunkVertices.T1]),
    M500: roadGraph.allShortest([...trunkVertices.M500]),
    H900: roadGraph.allShortest([...trunkVertices.H900]),
  };

  for (const dist of design.districts) {
    const distNode = nodeById.get(`DIST-${dist.id}`);
    if (!distNode) continue;
    const tree = trunkTrees[dist.trunk] ?? trunkTrees.T1;
    const dstV = roadGraph.nearestVertex(distNode.x, distNode.z);
    const vids = dstV >= 0 ? roadGraph.traceTo(tree, dstV) : null;
    let polyline = [
      [distNode.x, distNode.z],
      [distNode.x, distNode.z],
    ];
    let lenM = 120;
    if (vids && vids.length >= 2) {
      const tapNode = roadGraph.nodes[vids[0]];
      const pts = vids.map((v) => [roadGraph.nodes[v][0], roadGraph.nodes[v][1]]);
      const stitched = stitchRoadPath(pts, [tapNode[0], tapNode[1]], [distNode.x, distNode.z]);
      if (stitched) {
        polyline = stitched;
        lenM = Math.max(20, polyLen(polyline));
      }
    } else if (vids && vids.length === 1) {
      const tapNode = roadGraph.nodes[vids[0]];
      if (Math.hypot(tapNode[0] - distNode.x, tapNode[1] - distNode.z) > 3) {
        polyline = [
          [tapNode[0], tapNode[1]],
          [distNode.x, distNode.z],
        ];
        lenM = polyLen(polyline);
      } else {
        polyline = [
          [distNode.x - 18, distNode.z],
          [distNode.x, distNode.z],
        ];
        lenM = 18;
      }
    }

    // Size district feeder diameter cleanly from peak hourly flow (q_ph, v <= 1.5 m/s, range 150-350mm)
    const qPh = Number(dist.q_ph ?? 5);
    const dn_mm = qPh >= 30 ? 350 : qPh >= 18 ? 300 : qPh >= 9 ? 250 : qPh >= 4 ? 200 : 150;

    segments.push({
      id: `BR-${dist.id}`,
      from: dist.trunk,
      to: `DIST-${dist.id}`,
      dn_mm,
      length_m: lenM,
      kind: 'feeder',
      status: 'P',
      derived_geometry: true,
      polyline,
    });
  }
}

// 10. DMA hulls (computed once at build time)
const districtById = new Map(districts.map((d) => [d.id, d]));
const hulls = [];
for (const dma of design.dmas) {
  const pts = [];
  for (const distId of dma.districts) {
    const d = districtById.get(distId);
    if (d) pts.push([d.x, d.z]);
  }
  const dmaNode = nodeById.get(dma.id);
  let hullPts = convexHull(pts);
  let fallbackCircle = false;
  if (!hullPts) {
    const cx = dmaNode ? dmaNode.x : pts[0]?.[0] ?? 0;
    const cz = dmaNode ? dmaNode.z : pts[0]?.[1] ?? 0;
    hullPts = circlePolygon(cx, cz, 250, 24);
    fallbackCircle = true;
  }
  hulls.push({
    dma: dma.id,
    zone: dma.zone,
    elev_min: dma.emin,
    derived: true,
    fallback_circle: fallbackCircle,
    points: hullPts,
  });
}

// 11. Bounding boxes
const cityLats = design.districts.map((d) => d.lat);
const cityLons = design.districts.map((d) => d.lon);
const bbox_city = {
  lat_min: Math.min(...cityLats),
  lat_max: Math.max(...cityLats),
  lon_min: Math.min(...cityLons),
  lon_max: Math.max(...cityLons),
};

const sceneLats = [...cityLats];
const sceneLons = [...cityLons];
const intakeNode = nodeById.get('INTAKE');
if (intakeNode) {
  sceneLats.push(intakeNode.lat);
  sceneLons.push(intakeNode.lon);
}
const bbox_scene = {
  lat_min: Math.min(...sceneLats),
  lat_max: Math.max(...sceneLats),
  lon_min: Math.min(...sceneLons),
  lon_max: Math.max(...sceneLons),
};

const derived = {
  meta: {
    generated_at: new Date().toISOString(),
    design_version: design.params?.version ?? 'unknown',
    datum_m: DATUM_M,
    bbox_city,
    bbox_scene,
    origin: { lat: lat0, lon: lon0 },
    counts: {
      nodes: nodes.length,
      segments: segments.length,
      hulls: hulls.length,
      unlocated: unlocated.length,
    },
  },
  nodes,
  segments,
  hulls,
  districts,
  unlocated,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(derived, null, 2), 'utf-8');
console.log(
  `[derive] Wrote ${path.relative(webRoot, outPath)} (${nodes.length} nodes, ${segments.length} segments, ${hulls.length} hulls, ${districts.length} districts, ${unlocated.length} unlocated)`,
);
