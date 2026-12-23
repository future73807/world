#!/usr/bin/env node
/**
 * Self-contained built-in 3D Model CLI (zero external blender.exe dependency).
 *
 * Reads a JSON spec file (`--spec`) describing one or more multi-part procedural
 * 3D models (organic flora/rocks/crystals AND architectural/fantasy structures
 * like lighthouses, windmills, shrines, castles, pagodas, bridges, ships, statues),
 * synthesizes smooth/crease-normal vertex-colored meshes with baked ambient
 * occlusion, writes `<id>.glb` (with LOD0 + LOD1 nodes) and updates `models.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// --------------------------------------------------------------------------- math & noise

function mulberry32(seed) {
  let a = (seed | 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const lerp = (a, b, t) => a + (b - a) * t;
  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);
  return lerp(
    lerp(lerp(n000, n100, ux), lerp(n010, n110, ux), uy),
    lerp(lerp(n001, n101, ux), lerp(n011, n111, ux), uy),
    uz,
  );
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseColor(v, fallback = [0.65, 0.72, 0.62]) {
  if (Array.isArray(v) && v.length >= 3) {
    const scale = Math.max(v[0], v[1], v[2]) > 1.01 ? 1 / 255 : 1;
    return [srgbToLinear(Math.max(0, Math.min(1, v[0] * scale))), srgbToLinear(Math.max(0, Math.min(1, v[1] * scale))), srgbToLinear(Math.max(0, Math.min(1, v[2] * scale)))];
  }
  if (typeof v === 'string') {
    const m = /^#?([0-9a-f]{6})$/i.exec(v.trim());
    if (m) {
      const n = parseInt(m[1], 16);
      return [
        srgbToLinear(((n >> 16) & 255) / 255),
        srgbToLinear(((n >> 8) & 255) / 255),
        srgbToLinear((n & 255) / 255),
      ];
    }
  }
  return fallback.map(srgbToLinear);
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function shadeColor(c, mul) {
  return [Math.max(0, Math.min(1, c[0] * mul)), Math.max(0, Math.min(1, c[1] * mul)), Math.max(0, Math.min(1, c[2] * mul))];
}

// --------------------------------------------------------------------------- mesh builder

class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.idx = [];
  }

  addTri(a, b, c, ca, cb = ca, cc = ca) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len; ny /= len; nz /= len;
    const base = this.pos.length / 3;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    this.idx.push(base, base + 1, base + 2);
  }

  addQuad(a, b, c, d, ca, cb = ca, cc = ca, cd = ca) {
    this.addTri(a, b, c, ca, cb, cc);
    this.addTri(a, c, d, ca, cc, cd);
  }

  addIndexedMesh(verts, tris, colors, smooth = true) {
    const n = verts.length;
    const normals = Array.from({ length: n }, () => [0, 0, 0]);
    if (smooth) {
      for (const [i0, i1, i2] of tris) {
        const a = verts[i0], b = verts[i1], c = verts[i2];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        normals[i0][0] += nx; normals[i0][1] += ny; normals[i0][2] += nz;
        normals[i1][0] += nx; normals[i1][1] += ny; normals[i1][2] += nz;
        normals[i2][0] += nx; normals[i2][1] += ny; normals[i2][2] += nz;
      }
      const base = this.pos.length / 3;
      for (let i = 0; i < n; i++) {
        const v = verts[i];
        const nm = normals[i];
        const l = Math.hypot(nm[0], nm[1], nm[2]) || 1;
        const col = colors[i];
        this.pos.push(v[0], v[1], v[2]);
        this.nrm.push(nm[0] / l, nm[1] / l, nm[2] / l);
        this.col.push(col[0], col[1], col[2]);
      }
      for (const [i0, i1, i2] of tris) this.idx.push(base + i0, base + i1, base + i2);
    } else {
      for (const [i0, i1, i2] of tris) {
        this.addTri(verts[i0], verts[i1], verts[i2], colors[i0], colors[i1], colors[i2]);
      }
    }
  }

  /** Watertight subdivided icosphere deformed by a callback */
  addBlob(cx, cy, cz, rx, ry, rz, color, subdiv = 2, deform = null, seed = 1) {
    const t = (1 + Math.sqrt(5)) / 2;
    let verts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map((v) => {
      const l = Math.hypot(v[0], v[1], v[2]);
      return [v[0] / l, v[1] / l, v[2] / l];
    });
    let tris = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    for (let s = 0; s < subdiv; s++) {
      const midMap = new Map();
      const mid = (a, b) => {
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (midMap.has(k)) return midMap.get(k);
        const va = verts[a], vb = verts[b];
        const x = va[0] + vb[0], y = va[1] + vb[1], z = va[2] + vb[2];
        const l = Math.hypot(x, y, z) || 1;
        const idx = verts.length;
        verts.push([x / l, y / l, z / l]);
        midMap.set(k, idx);
        return idx;
      };
      const next = [];
      for (const [a, b, c] of tris) {
        const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      }
      tris = next;
    }
    const outV = [];
    const outC = [];
    for (const v of verts) {
      let x = v[0], y = v[1], z = v[2];
      let d = 1;
      if (deform) d = deform(x, y, z, seed);
      const px = cx + x * rx * d;
      const py = cy + y * ry * d;
      const pz = cz + z * rz * d;
      outV.push([px, py, pz]);
      const ao = 0.72 + Math.max(0, Math.min(1, (y + 1) * 0.5)) * 0.36;
      const tint = 0.94 + noise3(px * 2.1 + seed, py * 2.1, pz * 2.1) * 0.12;
      outC.push(shadeColor(color, ao * tint));
    }
    this.addIndexedMesh(outV, tris, outC, true);
  }

  /** Watertight frustum/cylinder/cone from y0 to y1 */
  addFrustum(cx, y0, cz, r0, y1, r1, segs, color, colorTop = color, capBottom = true, capTop = true) {
    const verts = [];
    const colors = [];
    const tris = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      verts.push([cx + ca * r0, y0, cz + sa * r0]);
      colors.push(shadeColor(color, 0.84));
      verts.push([cx + ca * r1, y1, cz + sa * r1]);
      colors.push(shadeColor(colorTop, 1.06));
    }
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      const a0 = i * 2, a1 = i * 2 + 1;
      const b0 = i2 * 2, b1 = i2 * 2 + 1;
      if (r0 > 1e-4) tris.push([a0, b0, b1]);
      if (r1 > 1e-4) tris.push([a0, b1, a1]);
    }
    if (capBottom && r0 > 1e-4) {
      const bi = verts.length;
      verts.push([cx, y0, cz]);
      colors.push(shadeColor(color, 0.7));
      for (let i = 0; i < segs; i++) tris.push([bi, ((i + 1) % segs) * 2, i * 2]);
    }
    if (capTop && r1 > 1e-4) {
      const ti = verts.length;
      verts.push([cx, y1, cz]);
      colors.push(shadeColor(colorTop, 1.1));
      for (let i = 0; i < segs; i++) tris.push([ti, i * 2 + 1, ((i + 1) % segs) * 2 + 1]);
    }
    this.addIndexedMesh(verts, tris, colors, segs >= 10);
  }

  /** Watertight oriented box centered at (cx, cy, cz) with size (sx, sy, sz) and optional Y rotation */
  addBox(cx, cy, cz, sx, sy, sz, color, rotY = 0) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const pt = (x, y, z) => [cx + x * c - z * s, cy + y, cz + x * s + z * c];
    const topC = shadeColor(color, 1.08);
    const sideA = shadeColor(color, 0.96);
    const sideB = shadeColor(color, 0.88);
    const botC = shadeColor(color, 0.72);
    // +Y
    this.addQuad(pt(-hx, hy, -hz), pt(-hx, hy, hz), pt(hx, hy, hz), pt(hx, hy, -hz), topC);
    // -Y
    this.addQuad(pt(-hx, -hy, hz), pt(-hx, -hy, -hz), pt(hx, -hy, -hz), pt(hx, -hy, hz), botC);
    // +Z
    this.addQuad(pt(-hx, -hy, hz), pt(hx, -hy, hz), pt(hx, hy, hz), pt(-hx, hy, hz), sideA);
    // -Z
    this.addQuad(pt(hx, -hy, -hz), pt(-hx, -hy, -hz), pt(-hx, hy, -hz), pt(hx, hy, -hz), sideB);
    // +X
    this.addQuad(pt(hx, -hy, hz), pt(hx, -hy, -hz), pt(hx, hy, -hz), pt(hx, hy, hz), sideA);
    // -X
    this.addQuad(pt(-hx, -hy, -hz), pt(-hx, -hy, hz), pt(-hx, hy, hz), pt(-hx, hy, -hz), sideB);
  }

  /** Curved tube along 3D control points with radii */
  addTube(points, radii, segs, colorBot, colorTop = colorBot) {
    if (points.length < 2) return;
    const rings = [];
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      const prev = points[Math.max(0, k - 1)];
      const next = points[Math.min(points.length - 1, k + 1)];
      let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      // perpendicular frame
      let rx = Math.abs(ty) < 0.9 ? -tz : 1;
      let ry = 0;
      let rz = Math.abs(ty) < 0.9 ? tx : 0;
      let rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl; ry /= rl; rz /= rl;
      const bx = ty * rz - tz * ry;
      const by = tz * rx - tx * rz;
      const bz = tx * ry - ty * rx;
      const r = radii[k];
      const ring = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
        ring.push([p[0] + rx * ca + bx * sa, p[1] + ry * ca + by * sa, p[2] + rz * ca + bz * sa]);
      }
      rings.push(ring);
    }
    const verts = [];
    const cols = [];
    const tris = [];
    for (let k = 0; k < rings.length; k++) {
      const t = k / (rings.length - 1);
      const col = mixColor(colorBot, colorTop, t);
      for (let i = 0; i < segs; i++) {
        verts.push(rings[k][i]);
        cols.push(col);
      }
    }
    for (let k = 0; k < rings.length - 1; k++) {
      for (let i = 0; i < segs; i++) {
        const i2 = (i + 1) % segs;
        const a = k * segs + i;
        const b = k * segs + i2;
        const c = (k + 1) * segs + i2;
        const d = (k + 1) * segs + i;
        tris.push([a, b, c], [a, c, d]);
      }
    }
    // tip cap
    const last = points[points.length - 1];
    const tipIdx = verts.length;
    verts.push(last);
    cols.push(colorTop);
    const lastRing = (rings.length - 1) * segs;
    for (let i = 0; i < segs; i++) tris.push([tipIdx, lastRing + i, lastRing + ((i + 1) % segs)]);
    this.addIndexedMesh(verts, tris, cols, true);
  }

  /** Torus ring */
  addTorus(cx, cy, cz, majorR, minorR, segMaj, segMin, color) {
    const verts = [];
    const cols = [];
    const tris = [];
    for (let i = 0; i < segMaj; i++) {
      const u = (i / segMaj) * Math.PI * 2;
      const cu = Math.cos(u), su = Math.sin(u);
      for (let j = 0; j < segMin; j++) {
        const v = (j / segMin) * Math.PI * 2;
        const cv = Math.cos(v), sv = Math.sin(v);
        const r = majorR + minorR * cv;
        verts.push([cx + r * cu, cy + minorR * sv, cz + r * su]);
        cols.push(shadeColor(color, 0.85 + (sv + 1) * 0.14));
      }
    }
    for (let i = 0; i < segMaj; i++) {
      const i2 = (i + 1) % segMaj;
      for (let j = 0; j < segMin; j++) {
        const j2 = (j + 1) % segMin;
        const a = i * segMin + j;
        const b = i2 * segMin + j;
        const c = i2 * segMin + j2;
        const d = i * segMin + j2;
        tris.push([a, b, c], [a, c, d]);
      }
    }
    this.addIndexedMesh(verts, tris, cols, true);
  }

  bounds() {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.pos.length; i += 3) {
      const x = this.pos[i], y = this.pos[i + 1], z = this.pos[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [1, 1, 1], size: [1, 1, 1] };
    return {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      size: [maxX - minX, maxY - minY, maxZ - minZ],
    };
  }

  groundOnZero() {
    const b = this.bounds();
    if (!Number.isFinite(b.min[1])) return;
    const dy = -b.min[1];
    for (let i = 1; i < this.pos.length; i += 3) this.pos[i] += dy;
  }

  scaleUniform(s) {
    for (let i = 0; i < this.pos.length; i++) this.pos[i] *= s;
  }
}

// --------------------------------------------------------------------------- part synthesis

function addPart(base, glow, part, rnd, detail = 1) {
  const type = String(part.type || 'rock').toLowerCase();
  const at = Array.isArray(part.at) ? part.at : [0, 0, 0];
  const ox = Number(at[0]) || 0;
  const oy = Number(at[1]) || 0;
  const oz = Number(at[2]) || 0;
  const rotY = Number(part.rot) || 0;
  const col = parseColor(part.color, [0.58, 0.72, 0.56]);
  const col2 = parseColor(part.color2 || part.accent, shadeColor(col, 0.78));
  const barkCol = parseColor(part.bark || part.trunk_color, [0.46, 0.34, 0.24]);
  const target = part.glow ? glow : base;
  const seg = detail > 0.6 ? 12 : 7;
  const sub = detail > 0.6 ? 2 : 1;

  switch (type) {
    case 'box':
    case 'wall':
    case 'plinth':
    case 'beam': {
      const sz = Array.isArray(part.size) ? part.size : [Number(part.w || part.r || 1.2), Number(part.h || 1.2), Number(part.d || part.w || part.r || 1.2)];
      target.addBox(ox, oy + sz[1] * 0.5, oz, sz[0], sz[1], sz[2], col, rotY);
      break;
    }
    case 'cylinder':
    case 'pillar':
    case 'column':
    case 'barrel': {
      const r0 = Number(part.r0 ?? part.r ?? 0.45);
      const r1 = Number(part.r1 ?? part.r ?? r0 * 0.92);
      const h = Number(part.h ?? 2.4);
      target.addFrustum(ox, oy, oz, r0, oy + h, r1, seg, col, col2);
      break;
    }
    case 'cone':
    case 'spire':
    case 'roof': {
      const r = Number(part.r ?? 1.4);
      const h = Number(part.h ?? 1.8);
      target.addFrustum(ox, oy, oz, r, oy + h, 0.04, Math.max(4, Number(part.sides) || seg), col, col2);
      break;
    }
    case 'dome':
    case 'sphere':
    case 'orb': {
      const r = Number(part.r ?? 1.0);
      const ry = Number(part.h ?? r);
      target.addBlob(ox, oy + ry * 0.5, oz, r, ry * 0.65, r, col, sub);
      break;
    }
    case 'torus':
    case 'ring': {
      const r = Number(part.r ?? 1.2);
      const tube = Number(part.tube ?? r * 0.16);
      target.addTorus(ox, oy + tube, oz, r, tube, detail > 0.6 ? 18 : 10, detail > 0.6 ? 10 : 6, col);
      break;
    }
    case 'rock':
    case 'boulder': {
      const r = Number(part.r ?? 1.0);
      const h = Number(part.h ?? r * 0.85);
      const s = rnd() * 100;
      target.addBlob(ox, oy + h * 0.42, oz, r, h * 0.55, r * (0.85 + rnd() * 0.3), col, sub, (x, y, z, sd) => {
        const n = noise3(x * 1.9 + sd, y * 1.9, z * 1.9);
        const flat = y < -0.3 ? 0.72 : 1.0;
        return (0.78 + n * 0.36) * flat;
      }, s);
      break;
    }
    case 'crystal':
    case 'spikes': {
      const count = Math.max(2, Math.min(9, Number(part.count) || 5));
      const h = Number(part.h ?? 2.4);
      const r = Number(part.r ?? 0.32);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + rnd() * 0.4;
        const dist = i === 0 ? 0 : r * (0.6 + rnd() * 1.1);
        const ch = h * (i === 0 ? 1 : 0.45 + rnd() * 0.48);
        const cr = r * (i === 0 ? 1 : 0.55 + rnd() * 0.35);
        const px = ox + Math.cos(a) * dist;
        const pz = oz + Math.sin(a) * dist;
        const tipX = px + Math.cos(a) * (i === 0 ? 0 : ch * 0.22);
        const tipZ = pz + Math.sin(a) * (i === 0 ? 0 : ch * 0.22);
        const pts = [[px, oy, pz], [(px + tipX) * 0.5, oy + ch * 0.72, (pz + tipZ) * 0.5], [tipX, oy + ch, tipZ]];
        target.addTube(pts, [cr, cr * 0.78, 0.02], 6, shadeColor(col, 0.82), shadeColor(col, 1.25));
      }
      break;
    }
    case 'tree':
    case 'canopy':
    case 'palm': {
      const h = Number(part.h ?? 4.6);
      const r = Number(part.r ?? h * 0.42);
      const tr = Math.max(0.14, h * 0.065);
      const lean = type === 'palm' ? 0.85 : 0.25;
      const leanA = rnd() * Math.PI * 2;
      const pts = [];
      const rads = [];
      for (let i = 0; i <= 5; i++) {
        const t = i / 5;
        pts.push([ox + Math.cos(leanA) * Math.sin(t * 1.4) * lean, oy + t * h * 0.78, oz + Math.sin(leanA) * Math.sin(t * 1.4) * lean]);
        rads.push(tr * (1.3 - t * 0.78));
      }
      base.addTube(pts, rads, 8, barkCol, shadeColor(barkCol, 1.12));
      const top = pts[pts.length - 1];
      if (type === 'palm') {
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          const frond = [
            top,
            [top[0] + Math.cos(a) * r * 0.7, top[1] + r * 0.3, top[2] + Math.sin(a) * r * 0.7],
            [top[0] + Math.cos(a) * r * 1.45, top[1] - r * 0.2, top[2] + Math.sin(a) * r * 1.45],
          ];
          target.addTube(frond, [0.16, 0.22, 0.03], 5, col, shadeColor(col, 1.15));
        }
      } else {
        const puffs = detail > 0.6 ? 6 : 4;
        for (let i = 0; i < puffs; i++) {
          const a = (i / puffs) * Math.PI * 2 + rnd() * 0.5;
          const d = i === 0 ? 0 : r * (0.45 + rnd() * 0.35);
          const pr = r * (i === 0 ? 0.68 : 0.44 + rnd() * 0.22);
          target.addBlob(top[0] + Math.cos(a) * d, top[1] + (i === 0 ? r * 0.22 : (rnd() - 0.3) * r * 0.35), top[2] + Math.sin(a) * d, pr, pr * 0.78, pr, col, sub, (x, y, z, sd) => 0.88 + noise3(x * 2 + sd, y * 2, z * 2) * 0.24, i * 17 + 3);
        }
      }
      break;
    }
    case 'pine': {
      const h = Number(part.h ?? 5.0);
      const r = Number(part.r ?? 1.5);
      base.addFrustum(ox, oy, oz, r * 0.14, oy + h * 0.45, r * 0.06, 7, barkCol, barkCol);
      const tiers = 4;
      for (let t = 0; t < tiers; t++) {
        const k = t / tiers;
        const y0 = oy + h * (0.22 + k * 0.52);
        const th = h * (0.36 - k * 0.04);
        const tr = r * (1.0 - k * 0.62);
        target.addFrustum(ox, y0, oz, tr, y0 + th, 0.05, 8, shadeColor(col, 0.86 + k * 0.12), shadeColor(col, 1.1));
      }
      break;
    }
    case 'bush':
    case 'tuft':
    case 'flower':
    case 'coral': {
      const r = Number(part.r ?? 0.9);
      const puffs = 4;
      for (let i = 0; i < puffs; i++) {
        const a = (i / puffs) * Math.PI * 2;
        const d = i === 0 ? 0 : r * 0.42;
        const pr = r * (i === 0 ? 0.62 : 0.42);
        target.addBlob(ox + Math.cos(a) * d, oy + pr * 0.75, oz + Math.sin(a) * d, pr, pr * 0.85, pr, col, sub);
      }
      break;
    }
    case 'mushroom': {
      const h = Number(part.h ?? 2.2);
      const r = Number(part.r ?? 1.2);
      const stalkCol = parseColor(part.stalk || '#eadfc8');
      base.addFrustum(ox, oy, oz, r * 0.24, oy + h * 0.72, r * 0.14, 10, stalkCol, stalkCol);
      target.addBlob(ox, oy + h * 0.76, oz, r, r * 0.48, r, col, sub, (x, y, z) => (y < 0 ? 0.55 : 1.0));
      break;
    }
    case 'cactus': {
      const h = Number(part.h ?? 2.6);
      const r = Number(part.r ?? 0.26);
      target.addFrustum(ox, oy, oz, r, oy + h, r * 0.88, 9, col, shadeColor(col, 1.08));
      target.addBlob(ox, oy + h, oz, r * 0.88, r * 0.88, r * 0.88, col, 1);
      for (const side of [-1, 1]) {
        const ah = h * (0.42 + (side > 0 ? 0.14 : 0));
        const pts = [[ox, oy + ah, oz], [ox + side * r * 2.4, oy + ah + 0.1, oz], [ox + side * r * 2.5, oy + ah + h * 0.34, oz]];
        target.addTube(pts, [r * 0.65, r * 0.6, r * 0.52], 7, col, shadeColor(col, 1.1));
      }
      break;
    }
    case 'arch':
    case 'bridge': {
      const span = Number(part.span ?? part.r ?? 4.2);
      const h = Number(part.h ?? 3.4);
      const thick = Number(part.thick ?? 0.55);
      const pts = [];
      const rads = [];
      const steps = 10;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = Math.PI * (1 - t);
        pts.push([ox + Math.cos(a) * span * 0.5, oy + Math.sin(a) * h, oz]);
        rads.push(thick * (1.25 - Math.sin(t * Math.PI) * 0.38));
      }
      target.addTube(pts, rads, 8, col, shadeColor(col, 1.08));
      break;
    }
    case 'house':
    case 'cottage': {
      const w = Number(part.w ?? 3.6);
      const d = Number(part.d ?? 3.2);
      const h = Number(part.h ?? 2.6);
      const wallCol = parseColor(part.color, [0.92, 0.87, 0.78]);
      const roofCol = parseColor(part.roof || part.color2, [0.76, 0.32, 0.25]);
      const woodCol = parseColor(part.wood, [0.44, 0.29, 0.19]);
      const winCol = parseColor('#ffdf88');
      const stoneCol = parseColor('#a4a69e');
      // Grounded stone foundation plinth + crisp plaster walls
      base.addBox(ox, oy + 0.16, oz, w + 0.28, 0.32, d + 0.28, stoneCol, rotY);
      base.addBox(ox, oy + 0.28 + h * 0.5, oz, w, h, d, wallCol, rotY);
      // Properly aligned hipped/pitched roof with overhanging eaves (never rotated 45 deg against walls!)
      const eaveY = oy + 0.24 + h;
      const peakY = eaveY + h * 0.64;
      const hw = w * 0.5 + 0.34;
      const hd = d * 0.5 + 0.34;
      const ridgeHW = Math.max(0.25, w * 0.28);
      const rc = Math.cos(rotY);
      const rs = Math.sin(rotY);
      const rpt = (lx, ly, lz) => [ox + lx * rc + lz * rs, ly, oz - lx * rs + lz * rc];
      const b0 = rpt(-hw, eaveY, -hd);
      const b1 = rpt(hw, eaveY, -hd);
      const b2 = rpt(hw, eaveY, hd);
      const b3 = rpt(-hw, eaveY, hd);
      const rL = rpt(-ridgeHW, peakY, 0);
      const rR = rpt(ridgeHW, peakY, 0);
      const roofHi = shadeColor(roofCol, 1.12);
      const roofLo = shadeColor(roofCol, 0.86);
      // 4 crisp roof slopes (strict outward CCW winding) + downward soffit underside
      base.addQuad(b1, b0, rL, rR, roofCol, roofCol, roofHi, roofHi);
      base.addQuad(b3, b2, rR, rL, roofCol, roofCol, roofHi, roofHi);
      base.addTri(b2, b1, rR, roofLo, roofLo, roofHi);
      base.addTri(b0, b3, rL, roofLo, roofLo, roofHi);
      base.addQuad(b0, b1, b2, b3, shadeColor(woodCol, 0.8));
      // door + glowing windows (rotated cleanly with house)
      const doorP = rpt(0, oy + 0.92, d * 0.5 + 0.04);
      const winL = rpt(-w * 0.28, oy + 0.28 + h * 0.55, d * 0.5 + 0.04);
      const winR = rpt(w * 0.28, oy + 0.28 + h * 0.55, d * 0.5 + 0.04);
      const chimP = rpt(w * 0.24, eaveY + h * 0.32, -d * 0.14);
      base.addBox(doorP[0], doorP[1], doorP[2], 0.78, 1.44, 0.12, woodCol, rotY);
      glow.addBox(winL[0], winL[1], winL[2], 0.56, 0.56, 0.08, winCol, rotY);
      glow.addBox(winR[0], winR[1], winR[2], 0.56, 0.56, 0.08, winCol, rotY);
      base.addBox(chimP[0], chimP[1], chimP[2], 0.48, h * 0.62, 0.48, shadeColor(wallCol, 0.78), rotY);
      break;
    }
    case 'lighthouse':
    case 'tower': {
      const r = Number(part.r ?? 1.45);
      const h = Number(part.h ?? 7.8);
      const bodyCol = parseColor(part.color, [0.95, 0.94, 0.90]);
      const stripeCol = parseColor(part.color2 || part.accent, [0.82, 0.26, 0.24]);
      const lanternCol = parseColor('#fff0a8');
      // stone base
      base.addFrustum(ox, oy, oz, r * 1.28, oy + h * 0.14, r * 1.12, 12, parseColor('#8a8d8e'), parseColor('#9da0a0'));
      // striped tower bands
      const bands = 4;
      for (let i = 0; i < bands; i++) {
        const y0 = oy + h * (0.14 + (i / bands) * 0.62);
        const y1 = oy + h * (0.14 + ((i + 1) / bands) * 0.62);
        const rb = r * (1.1 - (i / bands) * 0.34);
        const rt = r * (1.1 - ((i + 1) / bands) * 0.34);
        base.addFrustum(ox, y0, oz, rb, y1, rt, 12, i % 2 === 0 ? bodyCol : stripeCol, i % 2 === 0 ? bodyCol : stripeCol);
      }
      // balcony + glowing lantern room + cap roof
      const topY = oy + h * 0.76;
      base.addFrustum(ox, topY, oz, r * 0.98, topY + 0.26, r * 0.98, 12, stripeCol, stripeCol);
      glow.addFrustum(ox, topY + 0.26, oz, r * 0.64, topY + h * 0.14, r * 0.64, 10, lanternCol, lanternCol);
      base.addFrustum(ox, topY + h * 0.14, oz, r * 0.85, oy + h + 0.4, 0.05, 10, stripeCol, shadeColor(stripeCol, 1.15));
      break;
    }
    case 'windmill': {
      const r = Number(part.r ?? 1.7);
      const h = Number(part.h ?? 6.2);
      const wallCol = parseColor(part.color, [0.93, 0.89, 0.80]);
      const roofCol = parseColor(part.color2, [0.68, 0.34, 0.24]);
      const sailCol = parseColor('#f7f0dc');
      const woodCol = parseColor('#6d4c32');
      base.addFrustum(ox, oy, oz, r * 1.15, oy + h * 0.78, r * 0.74, 10, wallCol, wallCol);
      base.addFrustum(ox, oy + h * 0.76, oz, r * 0.88, oy + h, 0.08, 10, roofCol, roofCol);
      // 4 windmill sails on front (+Z)
      const hubY = oy + h * 0.68;
      const hubZ = oz + r * 0.92;
      base.addBox(ox, hubY, hubZ, 0.36, 0.36, 0.6, woodCol);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.35;
        const len = h * 0.44;
        const cx = ox + Math.cos(a) * len * 0.5;
        const cy = hubY + Math.sin(a) * len * 0.5;
        const pts = [[ox, hubY, hubZ + 0.2], [ox + Math.cos(a) * len, hubY + Math.sin(a) * len, hubZ + 0.2]];
        base.addTube(pts, [0.09, 0.06], 5, woodCol, woodCol);
        base.addBox(cx + Math.sin(a) * 0.28, cy - Math.cos(a) * 0.28, hubZ + 0.26, Math.abs(Math.cos(a)) * len * 0.72 + 0.45, Math.abs(Math.sin(a)) * len * 0.72 + 0.45, 0.06, sailCol);
      }
      break;
    }
    case 'torii':
    case 'shrine': {
      const w = Number(part.w ?? 3.8);
      const h = Number(part.h ?? 4.2);
      const red = parseColor(part.color, [0.84, 0.22, 0.18]);
      const dark = parseColor(part.color2, [0.22, 0.20, 0.22]);
      for (const s of [-1, 1]) {
        base.addFrustum(ox + s * w * 0.36, oy, oz, 0.28, oy + 0.45, 0.24, 8, dark, dark);
        base.addFrustum(ox + s * w * 0.36, oy + 0.4, oz, 0.21, oy + h * 0.9, 0.18, 10, red, red);
      }
      base.addBox(ox, oy + h * 0.74, oz, w * 0.96, 0.24, 0.26, red);
      base.addBox(ox, oy + h * 0.91, oz, w * 1.18, 0.30, 0.36, red);
      base.addBox(ox, oy + h * 1.03, oz, w * 1.24, 0.14, 0.44, dark);
      break;
    }
    case 'lantern': {
      const h = Number(part.h ?? 2.2);
      const stone = parseColor(part.color, [0.68, 0.67, 0.64]);
      const light = parseColor(part.color2 || '#ffe082');
      base.addFrustum(ox, oy, oz, 0.46, oy + 0.3, 0.32, 6, stone, stone);
      base.addFrustum(ox, oy + 0.3, oz, 0.18, oy + h * 0.62, 0.15, 8, stone, stone);
      base.addFrustum(ox, oy + h * 0.62, oz, 0.42, oy + h * 0.7, 0.42, 6, stone, stone);
      glow.addFrustum(ox, oy + h * 0.7, oz, 0.26, oy + h * 0.88, 0.26, 6, light, light);
      base.addFrustum(ox, oy + h * 0.88, oz, 0.56, oy + h, 0.06, 6, stone, stone);
      break;
    }
    case 'pagoda': {
      const r = Number(part.r ?? 2.4);
      const h = Number(part.h ?? 7.2);
      const wall = parseColor(part.color, [0.92, 0.88, 0.80]);
      const roof = parseColor(part.color2, [0.76, 0.24, 0.20]);
      const tiers = 3;
      for (let i = 0; i < tiers; i++) {
        const y0 = oy + (i / tiers) * h * 0.78;
        const th = (h * 0.78) / tiers;
        const tr = r * (1 - i * 0.22);
        base.addBox(ox, y0 + th * 0.48, oz, tr * 1.45, th * 0.92, tr * 1.45, wall);
        base.addFrustum(ox, y0 + th * 0.88, oz, tr * 1.4, y0 + th * 1.24, tr * 0.55, 4, roof, roof);
      }
      base.addFrustum(ox, oy + h * 0.88, oz, 0.14, oy + h * 1.15, 0.03, 6, parseColor('#d8b454'), parseColor('#f6dc84'));
      break;
    }
    case 'castle': {
      const r = Number(part.r ?? 3.4);
      const h = Number(part.h ?? 9.6);
      const isRainbow = !!part.rainbow;
      const wall = parseColor(isRainbow ? '#fff8f2' : part.color, [0.80, 0.79, 0.76]);
      const trim = parseColor(isRainbow ? '#f2e6ff' : '#b8b5ad');
      const plinth = parseColor(isRainbow ? '#e6dff0' : '#8e918d');
      const door = parseColor(isRainbow ? '#8f55d6' : '#5c3a24');
      const gold = parseColor('#ffd966');
      const turretRoofs = isRainbow
        ? [parseColor('#ff6b8b'), parseColor('#ffa94d'), parseColor('#4fd9a8'), parseColor('#58b8ff')]
        : Array(4).fill(parseColor(part.color2, [0.28, 0.44, 0.68]));
      const mainRoof = isRainbow ? parseColor('#a87cff') : parseColor(part.color2, [0.28, 0.44, 0.68]);
      const gateRoof = isRainbow ? parseColor('#ffd84d') : mainRoof;
      const winCol = parseColor('#fff2a6');
      const bandCols = ['#ff6b8b', '#ffa94d', '#ffe066', '#58e0a8', '#5cc8ff', '#a87cff'];

      // Plinth + front entry steps
      base.addBox(ox, oy + 0.26, oz, r * 2.55, 0.52, r * 2.55, plinth);
      base.addBox(ox, oy + 0.14, oz + r * 1.45, r * 0.9, 0.28, 0.9, plinth);
      // Curtain walls + battlements
      const wallY = oy + 0.5;
      const wallH = h * 0.36;
      const cw = r * 2.05;
      base.addBox(ox, wallY + wallH * 0.5, oz, cw, wallH, cw, wall);
      base.addBox(ox, wallY + wallH, oz, cw + 0.16, 0.22, cw + 0.16, trim);
      for (let i = 0; i < 5; i++) {
        const u = ((i + 0.5) / 5 - 0.5) * (cw - 0.7);
        const mc = isRainbow ? parseColor(bandCols[i % bandCols.length]) : wall;
        base.addBox(ox + u, wallY + wallH + 0.28, oz + cw * 0.48, 0.46, 0.48, 0.36, mc);
        base.addBox(ox + u, wallY + wallH + 0.28, oz - cw * 0.48, 0.46, 0.48, 0.36, mc);
        base.addBox(ox + cw * 0.48, wallY + wallH + 0.28, oz + u, 0.36, 0.48, 0.46, mc);
        base.addBox(ox - cw * 0.48, wallY + wallH + 0.28, oz + u, 0.36, 0.48, 0.46, mc);
      }
      // Front gatehouse + portal
      const ghZ = oz + cw * 0.52;
      base.addBox(ox, wallY + wallH * 0.64, ghZ, r * 0.96, wallH * 1.28, 0.72, wall);
      base.addBox(ox, wallY + wallH * 0.34, ghZ + 0.3, r * 0.52, wallH * 0.68, 0.2, door);
      base.addFrustum(ox, wallY + wallH * 1.26, ghZ, r * 0.42, wallY + wallH * 1.26 + h * 0.22, 0.05, 6, gateRoof, gateRoof);
      // Central keep + glowing windows + tall spire + flag
      const keepY = wallY + wallH * 0.72;
      const keepW = r * 1.18;
      const keepH = h * 0.44;
      const keepZ = oz - r * 0.12;
      base.addBox(ox, keepY + keepH * 0.5, keepZ, keepW, keepH, keepW, wall);
      glow.addBox(ox - keepW * 0.24, keepY + keepH * 0.5, keepZ + keepW * 0.5 + 0.04, 0.4, 0.85, 0.1, winCol);
      glow.addBox(ox + keepW * 0.24, keepY + keepH * 0.5, keepZ + keepW * 0.5 + 0.04, 0.4, 0.85, 0.1, winCol);
      const spireY = keepY + keepH;
      base.addFrustum(ox, spireY, keepZ, r * 0.56, spireY + h * 0.15, r * 0.52, 10, wall, wall);
      base.addFrustum(ox, spireY + h * 0.15, keepZ, r * 0.72, spireY + h * 0.48, 0.04, 10, mainRoof, mainRoof);
      base.addFrustum(ox, spireY + h * 0.46, keepZ, 0.05, spireY + h * 0.46 + 1.0, 0.03, 6, gold, gold);
      // 4 corner turrets
      const corners = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
      corners.forEach(([sx, sz], idx) => {
        const tx = ox + sx * r * 1.04;
        const tz = oz + sz * r * 1.04;
        const th = h * (sz > 0 ? 0.58 : 0.64);
        const tr = r * 0.36;
        const tRoof = turretRoofs[idx];
        base.addFrustum(tx, wallY, tz, tr * 1.04, wallY + th, tr * 0.96, 10, wall, wall);
        base.addFrustum(tx, wallY + th - 0.15, tz, tr * 1.2, wallY + th + 0.16, tr * 1.24, 10, trim, trim);
        base.addFrustum(tx, wallY + th + 0.14, tz, tr * 1.4, wallY + th + 0.14 + h * 0.26, 0.04, 10, tRoof, tRoof);
      });
      break;
    }
    case 'ship':
    case 'boat': {
      const len = Number(part.w ?? 5.6);
      const h = Number(part.h ?? 4.6);
      const hull = parseColor(part.color, [0.48, 0.31, 0.20]);
      const sail = parseColor(part.color2, [0.95, 0.92, 0.85]);
      // hull
      base.addBlob(ox, oy + 0.7, oz, len * 0.5, 0.82, len * 0.22, hull, sub, (x, y, z) => (y > 0.2 ? 0.6 : 1.0));
      // mast + billowing sail
      base.addFrustum(ox, oy + 0.8, oz, 0.12, oy + h, 0.08, 7, shadeColor(hull, 0.85), hull);
      base.addBox(ox, oy + h * 0.62, oz + 0.22, len * 0.42, h * 0.46, 0.12, sail);
      break;
    }
    case 'statue': {
      const h = Number(part.h ?? 4.2);
      const stone = parseColor(part.color, [0.76, 0.78, 0.74]);
      base.addBox(ox, oy + h * 0.12, oz, h * 0.42, h * 0.24, h * 0.42, shadeColor(stone, 0.85));
      base.addFrustum(ox, oy + h * 0.24, oz, h * 0.18, oy + h * 0.72, h * 0.14, 10, stone, stone);
      base.addBlob(ox, oy + h * 0.82, oz, h * 0.14, h * 0.16, h * 0.14, stone, sub);
      break;
    }
    case 'rainbow':
    case 'rainbow_arch': {
      const span = Number(part.span ?? part.w ?? 16.0);
      const h = Number(part.h ?? 8.5);
      const thick = Number(part.thick ?? 0.36);
      const bands = ['#ff4258', '#ff9432', '#ffe44c', '#3ae078', '#2ad8ff', '#4a7aff', '#a65eff'];
      const steps = 18;
      // Fluffy cloud-mist pedestals grounding both ends of the rainbow arc
      const cloudCol = parseColor('#f4f7ff');
      for (const side of [-1, 1]) {
        const bx = ox + side * span * 0.5;
        base.addBlob(bx, oy + 0.55, oz, 1.8, 0.72, 1.5, cloudCol, 1);
        base.addBlob(bx - side * 0.9, oy + 0.75, oz + 0.35, 1.25, 0.58, 1.1, cloudCol, 1);
      }
      for (let b = 0; b < bands.length; b++) {
        const c = parseColor(bands[b]);
        const frac = (b - (bands.length - 1) * 0.5) * thick * 1.45;
        const rX = Math.max(2.0, span * 0.5 + frac);
        const rY = Math.max(1.5, h + frac);
        const pts = [];
        const rads = [];
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const a = Math.PI * (1 - t);
          pts.push([ox + Math.cos(a) * rX, oy + Math.sin(a) * rY, oz]);
          rads.push(thick * (0.72 + Math.sin(t * Math.PI) * 0.36));
        }
        glow.addTube(pts, rads, 7, c, shadeColor(c, 1.12));
      }
      break;
    }
    case 'prism':
    case 'prism_crystal': {
      const h = Number(part.h ?? 3.8);
      const r = Number(part.r ?? 0.55);
      const hues = ['#ff62a4', '#ffb84a', '#48f0a4', '#40dcff', '#9c74ff'];
      for (let i = 0; i < hues.length; i++) {
        const a = (i / hues.length) * Math.PI * 2;
        const dist = i === 0 ? 0 : r * 1.15;
        const ch = h * (i === 0 ? 1.0 : 0.55 + (i % 3) * 0.14);
        const cr = r * (i === 0 ? 0.85 : 0.55);
        const colH = parseColor(hues[i]);
        glow.addFrustum(ox + Math.cos(a) * dist, oy, oz + Math.sin(a) * dist, cr, oy + ch * 0.78, cr * 0.65, 6, colH, shadeColor(colH, 1.15));
        glow.addFrustum(ox + Math.cos(a) * dist, oy + ch * 0.78, oz + Math.sin(a) * dist, cr * 0.65, oy + ch, 0.02, 6, shadeColor(colH, 1.12), shadeColor(colH, 1.25));
      }
      break;
    }
    default: {
      // Fallback: sculpted organic form (roots, limb, loft, frond, blade, curtain, etc.)
      const r = Number(part.r ?? 0.9);
      const h = Number(part.h ?? 1.8);
      target.addBlob(ox, oy + h * 0.48, oz, r, h * 0.52, r, col, sub, (x, y, z, sd) => 0.84 + noise3(x * 2 + sd, y * 2, z * 2) * 0.28, rnd() * 50);
      break;
    }
  }
}

// --------------------------------------------------------------------------- GLB binary writer

function buildGlb(nodesData) {
  const buffers = [];
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  let byteOffset = 0;

  const pushBuf = (typedArr, target) => {
    const raw = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const chunk = pad ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
    const bvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: raw.length, ...(target ? { target } : {}) });
    buffers.push(chunk);
    byteOffset += chunk.length;
    return bvIdx;
  };

  for (const item of nodesData) {
    const mb = item.mesh;
    if (!mb.pos.length || !mb.idx.length) continue;
    const posArr = new Float32Array(mb.pos);
    const nrmArr = new Float32Array(mb.nrm);
    const colArr = new Float32Array(mb.col);
    const useU32 = posArr.length / 3 > 65535;
    const idxArr = useU32 ? new Uint32Array(mb.idx) : new Uint16Array(mb.idx);
    const b = mb.bounds();

    const posBv = pushBuf(posArr, 34962);
    const nrmBv = pushBuf(nrmArr, 34962);
    const colBv = pushBuf(colArr, 34962);
    const idxBv = pushBuf(idxArr, 34963);

    const posAcc = accessors.length;
    accessors.push({ bufferView: posBv, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min: b.min, max: b.max });
    const nrmAcc = accessors.length;
    accessors.push({ bufferView: nrmBv, componentType: 5126, count: nrmArr.length / 3, type: 'VEC3' });
    const colAcc = accessors.length;
    accessors.push({ bufferView: colBv, componentType: 5126, count: colArr.length / 3, type: 'VEC3' });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxBv, componentType: useU32 ? 5125 : 5123, count: idxArr.length, type: 'SCALAR' });

    const meshIdx = meshes.length;
    meshes.push({
      name: item.name,
      primitives: [{ attributes: { POSITION: posAcc, NORMAL: nrmAcc, COLOR_0: colAcc }, indices: idxAcc, material: 0 }],
    });
    nodes.push({ name: item.name, mesh: meshIdx });
  }

  const bin = Buffer.concat(buffers);
  const gltf = {
    asset: { version: '2.0', generator: 'MistIsles Built-in 3D CLI' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials: [{ name: 'VertexColorMat', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.88 } }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jpad = (4 - (jsonBuf.length % 4)) % 4;
  if (jpad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jpad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 4, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonChunk = Buffer.alloc(8);
  jsonChunk.writeUInt32LE(jsonBuf.length, 0);
  jsonChunk.write('JSON', 4, 4, 'ascii');

  const binChunk = Buffer.alloc(8);
  binChunk.writeUInt32LE(bin.length, 0);
  binChunk.write('BIN\0', 4, 4, 'ascii');

  return Buffer.concat([header, jsonChunk, jsonBuf, binChunk, bin]);
}

// --------------------------------------------------------------------------- model pipeline

export function buildModelFromSpec(modelSpec, outDir) {
  const id = String(modelSpec.id || 'custom_prop').replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  const parts = Array.isArray(modelSpec.parts) && modelSpec.parts.length ? modelSpec.parts : [{ type: 'rock', r: 1.1, h: 1.2, color: '#9ab0a8' }];
  const seed = Number(modelSpec.seed) || id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7);

  const buildLod = (detail) => {
    const base = new MeshBuilder();
    const glow = new MeshBuilder();
    const rnd = mulberry32(seed);
    for (const p of parts) addPart(base, glow, p, rnd, detail);
    if (!base.pos.length && !glow.pos.length) addPart(base, glow, { type: 'rock', r: 1, h: 1 }, rnd, detail);
    // Ground on y=0 together
    const bBase = base.bounds();
    const bGlow = glow.pos.length ? glow.bounds() : null;
    const minY = Math.min(bBase.min[1], bGlow ? bGlow.min[1] : Infinity);
    if (Number.isFinite(minY)) {
      for (let i = 1; i < base.pos.length; i += 3) base.pos[i] -= minY;
      for (let i = 1; i < glow.pos.length; i += 3) glow.pos[i] -= minY;
    }
    // Optional target height scaling if spec asks for height
    const targetH = Number(modelSpec.target_height);
    if (targetH > 0.2) {
      const maxY = Math.max(base.bounds().max[1], glow.pos.length ? glow.bounds().max[1] : 0);
      if (maxY > 0.05) {
        const s = targetH / maxY;
        base.scaleUniform(s);
        glow.scaleUniform(s);
      }
    }
    return { base, glow };
  };

  const lod0 = buildLod(1.0);
  const lod1 = buildLod(0.5);
  const nodesData = [];
  if (lod0.base.pos.length) nodesData.push({ name: id, mesh: lod0.base });
  if (lod1.base.pos.length) nodesData.push({ name: `${id}__lod1`, mesh: lod1.base });
  if (lod0.glow.pos.length) nodesData.push({ name: `${id}__glow`, mesh: lod0.glow });
  if (lod1.glow.pos.length) nodesData.push({ name: `${id}__glow__lod1`, mesh: lod1.glow });

  const b = lod0.base.pos.length ? lod0.base.bounds() : lod0.glow.bounds();
  const glb = buildGlb(nodesData);
  fs.mkdirSync(outDir, { recursive: true });
  const glbPath = path.join(outDir, `${id}.glb`);
  fs.writeFileSync(glbPath, glb);

  const radius = Math.max(0.35, Math.min(3.5, Math.max(b.size[0], b.size[2]) * 0.34));
  const kind = String(modelSpec.kind || 'landmark');
  const label = String(modelSpec.name || modelSpec.label || id);
  const hasGlow = lod0.glow.pos.length > 0;
  return {
    id,
    name: label,
    label,
    kind,
    biomes: [],
    desc: label,
    size: b.size.map((n) => Math.round(n * 100) / 100),
    base: 0,
    scale: Array.isArray(modelSpec.scale) && modelSpec.scale.length === 2 ? modelSpec.scale : [0.92, 1.12],
    sink: typeof modelSpec.sink === 'number' ? modelSpec.sink : 0.08,
    collide: modelSpec.collide === null || modelSpec.collide === false ? false : { r: Math.round(radius * 100) / 100, h: Math.round(Math.max(1, b.size[1]) * 100) / 100 },
    material: { roughness: 0.84, metalness: 0 },
    castShadow: true,
    farCut: kind === 'landmark' ? 92 : 66,
    glow: hasGlow,
    tris: Math.round(lod0.base.idx.length / 3 + lod0.glow.idx.length / 3),
    lod1Tris: Math.round(lod1.base.idx.length / 3 + lod1.glow.idx.length / 3),
    source: 'blender',
    url: `/generated/${id}.glb`,
  };
}

// --------------------------------------------------------------------------- CLI entrypoint

function main() {
  const args = process.argv.slice(2);
  let specPath = '';
  let outDir = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--spec' && args[i + 1]) specPath = args[++i];
    else if (args[i] === '--out' && args[i + 1]) outDir = args[++i];
  }
  if (!specPath || !outDir) {
    console.error('Usage: node server/blender-builtin.mjs --spec <spec.json> --out <outDir>');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  const list = Array.isArray(raw.models) ? raw.models : [];
  fs.mkdirSync(outDir, { recursive: true });
  const catalogPath = path.join(outDir, 'models.json');
  let catalog = { models: {} };
  try {
    if (fs.existsSync(catalogPath)) catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  } catch {
    catalog = { models: {} };
  }
  if (!catalog.models || typeof catalog.models !== 'object') catalog.models = {};

  for (const m of list) {
    const entry = buildModelFromSpec(m, outDir);
    catalog.models[entry.id] = entry;
    console.log(`[builtin-3d] built ${entry.id} (${entry.tris} tris, ${entry.size.join('x')} BU)`);
  }
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
