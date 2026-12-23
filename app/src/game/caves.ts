import * as THREE from 'three';
import { mulberry32, clamp, smoothstep, lerp } from '../lib/noise';
import { SEA, TILE, type TileState } from './world';

/**
 * Walkable 3D Cave & Subterranean Ecology System.
 *
 * Refined stylized low-poly craft:
 *   - Smooth-sculpted biome-tinted portal boulders anchored flush into hillside terrain (zero poking slabs)
 *   - Organic terrain-conforming mouth floor lip (zero gaps under the cave entrance)
 *   - Soft Fresnel-faded volumetric skylight sunbeam shader (zero sharp cylinder borders)
 *   - Soft radial-faded animated underground mineral pool shader
 *   - Grounded pointed hexagonal crystal geodes, wall-anchored glowing moss cushions, and ceiling-anchored stalactites
 */

export type CaveTheme = 'lush' | 'crystal' | 'dripstone';

export interface CaveSpineNode {
  x: number;
  y: number;
  z: number;
  radius: number;
  ceilH: number;
}

export interface CaveSpec {
  id: number;
  theme: CaveTheme;
  name: string;
  mouthX: number;
  mouthY: number;
  mouthZ: number;
  inDirX: number;
  inDirZ: number;
  mouthRadius: number;
  spine: CaveSpineNode[];
  hallX: number;
  hallY: number;
  hallZ: number;
  hallRadius: number;
  hallCeilH: number;
  skylightX: number;
  skylightTopY: number;
  skylightZ: number;
  skylightRadius: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CaveInteriorSample {
  inside: boolean;
  depthFactor: number;
  floorY: number;
  ceilingY: number;
  pushX: number;
  pushZ: number;
  caveId: number;
}

export class CaveField {
  readonly caves: CaveSpec[] = [];
  private minX = Infinity;
  private maxX = -Infinity;
  private minZ = Infinity;
  private maxZ = -Infinity;

  clear(): void {
    this.caves.length = 0;
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.minZ = Infinity;
    this.maxZ = -Infinity;
  }

  plan(
    tiles: TileState[],
    heightFn: (x: number, z: number) => number,
    slopeFn: (x: number, z: number) => number,
    seed: number,
    hydrology?: { sample(x: number, z: number): { inWater: number; bankWet: number; dist: number } } | null,
  ): void {
    this.clear();
    if (!tiles.length) return;
    const rng = mulberry32((seed ^ 0x517cc1b7) >>> 0);

    interface CaveCand {
      mouthX: number;
      mouthY: number;
      mouthZ: number;
      inDirX: number;
      inDirZ: number;
      theme: CaveTheme;
      score: number;
    }

    const cands: CaveCand[] = [];
    for (const t of tiles) {
      if (t.biome === 'ocean' || t.biome === 'beach' || t.biome === 'swamp') continue;
      const cx = t.x * TILE;
      const cz = t.z * TILE;
      for (let gx = -1; gx <= 1; gx++) {
        for (let gz = -1; gz <= 1; gz++) {
          const mx = cx + gx * 11 + (rng() - 0.5) * 4;
          const mz = cz + gz * 11 + (rng() - 0.5) * 4;
          const spawnDist = Math.hypot(mx, mz - 12);
          if (spawnDist < 16) continue;
          // Keep caves strictly away from rivers, alpine tarns, and waterfall plunge pools
          if (hydrology) {
            const hs = hydrology.sample(mx, mz);
            if (hs.inWater > 0.01 || hs.bankWet > 0.04 || hs.dist < 10.5) continue;
          }

          const my = heightFn(mx, mz);
          if (my < 2.2 || my > 9.5) continue;

          const sl = slopeFn(mx, mz);
          if (sl < 0.18 || sl > 0.78) continue;

          const d = 3.0;
          const gxH = heightFn(mx + d, mz) - heightFn(mx - d, mz);
          const gzH = heightFn(mx, mz + d) - heightFn(mx, mz - d);
          const gLen = Math.hypot(gxH, gzH);
          if (gLen < 0.65) continue;
          const inX = gxH / gLen;
          const inZ = gzH / gLen;

          const midH = heightFn(mx + inX * 9, mz + inZ * 9);
          const hallH = heightFn(mx + inX * 17, mz + inZ * 17);
          const frontH = heightFn(mx - inX * 5, mz - inZ * 5);
          if (frontH < SEA + 0.6) continue;
          if (midH < my + 2.8 || hallH < my + 3.4) continue;
          // Confirm entrance apron & forward tunnel path stay clear of river water
          if (hydrology) {
            const fhs = hydrology.sample(mx - inX * 3.5, mz - inZ * 3.5);
            const mhs = hydrology.sample(mx + inX * 7.5, mz + inZ * 7.5);
            if (fhs.inWater > 0.01 || fhs.bankWet > 0.08 || mhs.inWater > 0.01) continue;
          }

          const theme: CaveTheme =
            t.biome === 'snow' || t.biome === 'glacier' || t.biome === 'tundra' || t.biome === 'highland'
              ? 'crystal'
              : t.biome === 'desert' || t.biome === 'badlands' || t.biome === 'volcanic'
                ? 'dripstone'
                : 'lush';

          const cover = Math.min(hallH - my, 9);
          const score = cover * 1.4 - spawnDist * 0.045 + (theme === 'lush' ? 1.5 : 0.8) + rng();
          cands.push({ mouthX: mx, mouthY: my, mouthZ: mz, inDirX: inX, inDirZ: inZ, theme, score });
        }
      }
    }

    cands.sort((a, b) => b.score - a.score);
    const targetCount = Math.min(3, Math.max(2, Math.floor(tiles.length / 7)));
    const names: Record<CaveTheme, string[]> = {
      lush: ['苔光幽穴', '青藤秘窟'],
      crystal: ['霜晶溶洞', '琉璃晶窟'],
      dripstone: ['石钟岩厅', '风蚀古洞'],
    };

    for (const c of cands) {
      if (this.caves.length >= targetCount) break;
      let tooClose = false;
      for (const prev of this.caves) {
        if (Math.hypot(c.mouthX - prev.mouthX, c.mouthZ - prev.mouthZ) < 32) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const id = this.caves.length;
      const mouthRadius = 2.65;
      const spine: CaveSpineNode[] = [];
      const segCount = 6;
      const totalLen = 17.5;
      const rightX = -c.inDirZ;
      const rightZ = c.inDirX;
      const curveSign = rng() < 0.5 ? 1 : -1;

      for (let i = 0; i <= segCount; i++) {
        const t = i / segCount;
        const along = -0.65 + t * (totalLen + 0.65);
        const bend = Math.sin(t * Math.PI) * 2.4 * curveSign;
        const nx = c.mouthX + c.inDirX * along + rightX * bend;
        const nz = c.mouthZ + c.inDirZ * along + rightZ * bend;
        const ny = Math.max(SEA + 0.9, c.mouthY - 0.12 - t * 0.85);
        const isHall = t > 0.78;
        const radius = isHall ? lerp(3.0, 5.6, (t - 0.78) / 0.22) : lerp(2.55, 2.95, Math.sin(t * Math.PI));
        const ceilH = isHall ? lerp(3.8, 5.4, (t - 0.78) / 0.22) : lerp(3.35, 3.7, Math.sin(t * Math.PI));
        spine.push({ x: nx, y: ny, z: nz, radius, ceilH });
      }

      const hall = spine[spine.length - 1];
      const skyTopY = heightFn(hall.x, hall.z);
      const skylightRadius = 2.05;

      let cMinX = Infinity, cMaxX = -Infinity, cMinZ = Infinity, cMaxZ = -Infinity;
      for (const n of spine) {
        const pad = n.radius + 3.2;
        cMinX = Math.min(cMinX, n.x - pad);
        cMaxX = Math.max(cMaxX, n.x + pad);
        cMinZ = Math.min(cMinZ, n.z - pad);
        cMaxZ = Math.max(cMaxZ, n.z + pad);
      }

      const pool = names[c.theme];
      const spec: CaveSpec = {
        id,
        theme: c.theme,
        name: pool[id % pool.length],
        mouthX: c.mouthX,
        mouthY: c.mouthY,
        mouthZ: c.mouthZ,
        inDirX: c.inDirX,
        inDirZ: c.inDirZ,
        mouthRadius,
        spine,
        hallX: hall.x,
        hallY: hall.y,
        hallZ: hall.z,
        hallRadius: hall.radius,
        hallCeilH: hall.ceilH,
        skylightX: hall.x,
        skylightTopY: Math.max(hall.y + hall.ceilH + 0.8, skyTopY),
        skylightZ: hall.z,
        skylightRadius,
        minX: cMinX,
        maxX: cMaxX,
        minZ: cMinZ,
        maxZ: cMaxZ,
      };

      this.caves.push(spec);
      this.minX = Math.min(this.minX, cMinX);
      this.maxX = Math.max(this.maxX, cMaxX);
      this.minZ = Math.min(this.minZ, cMinZ);
      this.maxZ = Math.max(this.maxZ, cMaxZ);
    }
  }

  /**
   * Appends a prompt-stamped walkable 3D hillside cave onto a newly generated island
   * without disturbing existing starter caves. Returns true when a new cave was added.
   */
  addCaveStamp(
    mouthX: number,
    mouthZ: number,
    dirX: number,
    dirZ: number,
    length: number,
    radius: number,
    crystal: boolean,
    heightFn: (x: number, z: number) => number,
    biome = 'highland',
  ): boolean {
    for (const prev of this.caves) {
      if (Math.hypot(prev.mouthX - mouthX, prev.mouthZ - mouthZ) < 8) return false;
    }
    const len = Math.hypot(dirX, dirZ) || 1;
    let inX = dirX / len;
    let inZ = dirZ / len;

    // Ensure tunnel drives uphill into solid mountain cover rather than out into air/sea
    const fwdH = heightFn(mouthX + inX * 10, mouthZ + inZ * 10);
    const backH = heightFn(mouthX - inX * 10, mouthZ - inZ * 10);
    if (backH > fwdH + 1.2) {
      inX = -inX;
      inZ = -inZ;
    }

    const mouthY = Math.max(SEA + 1.4, Math.min(11, heightFn(mouthX, mouthZ)));
    const id = this.caves.length;
    const mouthRadius = clamp(radius, 2.1, 3.8);
    const totalLen = clamp(length, 12, 26);
    const segCount = 6;
    const rightX = -inZ;
    const rightZ = inX;
    const curveSign = id % 2 === 0 ? 1 : -1;
    const spine: CaveSpineNode[] = [];

    for (let i = 0; i <= segCount; i++) {
      const t = i / segCount;
      const along = -1.1 + t * (totalLen + 1.1);
      const bend = Math.sin(t * Math.PI) * 2.1 * curveSign;
      const nx = mouthX + inX * along + rightX * bend;
      const nz = mouthZ + inZ * along + rightZ * bend;
      const ny = Math.max(SEA + 0.9, mouthY - 0.12 - t * 0.75);
      const isHall = t > 0.78;
      const r = isHall ? lerp(mouthRadius * 1.12, mouthRadius * 1.95, (t - 0.78) / 0.22) : lerp(mouthRadius * 0.96, mouthRadius * 1.1, Math.sin(t * Math.PI));
      const ceilH = isHall ? lerp(3.8, 5.4, (t - 0.78) / 0.22) : lerp(3.2, 3.7, Math.sin(t * Math.PI));
      spine.push({ x: nx, y: ny, z: nz, radius: r, ceilH });
    }

    const hall = spine[spine.length - 1];
    const skyTopY = heightFn(hall.x, hall.z);
    const skylightRadius = 2.05;

    let cMinX = Infinity, cMaxX = -Infinity, cMinZ = Infinity, cMaxZ = -Infinity;
    for (const n of spine) {
      const pad = n.radius + 3.2;
      cMinX = Math.min(cMinX, n.x - pad);
      cMaxX = Math.max(cMaxX, n.x + pad);
      cMinZ = Math.min(cMinZ, n.z - pad);
      cMaxZ = Math.max(cMaxZ, n.z + pad);
    }

    const theme: CaveTheme = crystal
      ? 'crystal'
      : biome === 'desert' || biome === 'badlands' || biome === 'volcanic'
        ? 'dripstone'
        : biome === 'snow' || biome === 'glacier' || biome === 'highland'
          ? 'crystal'
          : 'lush';

    const spec: CaveSpec = {
      id,
      theme,
      name: theme === 'crystal' ? '星晶秘窟' : theme === 'dripstone' ? '石钟岩洞' : '苔光秘洞',
      mouthX,
      mouthY,
      mouthZ,
      inDirX: inX,
      inDirZ: inZ,
      mouthRadius,
      spine,
      hallX: hall.x,
      hallY: hall.y,
      hallZ: hall.z,
      hallRadius: hall.radius,
      hallCeilH: hall.ceilH,
      skylightX: hall.x,
      skylightTopY: Math.max(hall.y + hall.ceilH + 0.8, skyTopY),
      skylightZ: hall.z,
      skylightRadius,
      minX: cMinX,
      maxX: cMaxX,
      minZ: cMinZ,
      maxZ: cMaxZ,
    };

    this.caves.push(spec);
    this.minX = Math.min(this.minX, cMinX);
    this.maxX = Math.max(this.maxX, cMaxX);
    this.minZ = Math.min(this.minZ, cMinZ);
    this.maxZ = Math.max(this.maxZ, cMaxZ);
    return true;
  }

  shouldCutTriangle(cx: number, cz: number): boolean {
    if (this.caves.length === 0) return false;
    if (cx < this.minX || cx > this.maxX || cz < this.minZ || cz > this.maxZ) return false;

    for (let i = 0; i < this.caves.length; i++) {
      const c = this.caves[i];
      if (cx < c.minX || cx > c.maxX || cz < c.minZ || cz > c.maxZ) continue;
      // Cut cleanly across the full arched doorway tunnel envelope so no hillside curtain hangs across the entrance,
      // while remaining tightly tucked behind the wide layered buttress walls & overhead lintel stones.
      const rx = cx - c.mouthX;
      const rz = cz - c.mouthZ;
      const along = rx * c.inDirX + rz * c.inDirZ;
      const side = Math.abs(-rx * c.inDirZ + rz * c.inDirX);
      if (along >= -0.35 && along <= 6.2 && side < c.mouthRadius * 0.88) return true;
    }
    return false;
  }

  isNearEntrance(x: number, z: number, pad = 3.2): boolean {
    if (this.caves.length === 0) return false;
    if (x < this.minX - pad || x > this.maxX + pad || z < this.minZ - pad || z > this.maxZ + pad) return false;
    for (let i = 0; i < this.caves.length; i++) {
      const c = this.caves[i];
      if (Math.hypot(x - c.mouthX, z - c.mouthZ) < c.mouthRadius + pad) return true;
      if (Math.hypot(x - c.skylightX, z - c.skylightZ) < c.skylightRadius + pad) return true;
    }
    return false;
  }

  sampleInterior(x: number, y: number, z: number, entityRadius = 0.55): CaveInteriorSample {
    const out: CaveInteriorSample = {
      inside: false,
      depthFactor: 0,
      floorY: -999,
      ceilingY: 999,
      pushX: 0,
      pushZ: 0,
      caveId: -1,
    };
    if (this.caves.length === 0) return out;
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return out;

    for (let ci = 0; ci < this.caves.length; ci++) {
      const c = this.caves[ci];
      if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;

      let bestD = Infinity;
      let bestCx = 0;
      let bestCz = 0;
      let bestFloor = 0;
      let bestCeil = 0;
      let bestRadius = 0;
      let bestT = 0;

      const sp = c.spine;
      for (let i = 0; i < sp.length - 1; i++) {
        const a = sp[i];
        const b = sp[i + 1];
        const vx = b.x - a.x;
        const vz = b.z - a.z;
        const len2 = vx * vx + vz * vz;
        const tSeg = len2 > 1e-6 ? clamp(((x - a.x) * vx + (z - a.z) * vz) / len2, 0, 1) : 0;
        const px = a.x + vx * tSeg;
        const pz = a.z + vz * tSeg;
        const d = Math.hypot(x - px, z - pz);
        if (d < bestD) {
          bestD = d;
          bestCx = px;
          bestCz = pz;
          bestFloor = lerp(a.y, b.y, tSeg);
          bestCeil = bestFloor + lerp(a.ceilH, b.ceilH, tSeg);
          bestRadius = lerp(a.radius, b.radius, tSeg);
          bestT = (i + tSeg) / (sp.length - 1);
        }
      }

      if (bestD < bestRadius + 0.85 && y >= bestFloor - 1.6 && y <= bestCeil + 0.8) {
        const normR = clamp(bestD / Math.max(0.5, bestRadius), 0, 1);
        const archCeil = bestFloor + (bestCeil - bestFloor) * Math.sqrt(Math.max(0.08, 1 - normR * normR * 0.72));
        const finalCeil = archCeil;

        let pushX = 0;
        let pushZ = 0;
        const maxWalkR = Math.max(0.6, bestRadius - entityRadius - 0.18);
        if (bestT >= 0.12 && bestD > maxWalkR) {
          const invD = 1 / Math.max(0.001, bestD);
          const excess = bestD - maxWalkR;
          pushX = (bestCx - x) * invD * excess;
          pushZ = (bestCz - z) * invD * excess;
        }

        out.inside = true;
        out.depthFactor = smoothstep(0.04, 0.42, bestT);
        out.floorY = bestFloor;
        out.ceilingY = finalCeil;
        out.pushX = pushX;
        out.pushZ = pushZ;
        out.caveId = c.id;
        return out;
      }
    }
    return out;
  }
}

/* -------------------------------------------------------------------------- */
/*  Soft Volumetric Sunbeam & Feathered Underground Pool Shaders              */
/* -------------------------------------------------------------------------- */

const SUNBEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const SUNBEAM_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    // Smooth Fresnel edge dissolve so cylinder sides NEVER show hard geometric borders!
    float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
    float softEdge = pow(facing, 2.35);
    // Gentle vertical fade at top rim and floor touch
    float vFade = smoothstep(0.0, 0.24, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
    // Subtle sunbeam dust streaks
    float shimmer = 0.84 + 0.16 * sin(vUv.x * 18.0 + uTime * 0.75) * cos(vUv.y * 6.0 - uTime * 0.5);
    float alpha = softEdge * vFade * shimmer * uOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const CAVE_POOL_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float r1 = sin(r * 14.0 - uTime * 1.9) * 0.5 + 0.5;
    float r2 = cos(p.x * 9.0 + p.y * 7.0 + uTime * 1.4) * 0.5 + 0.5;
    float caustic = smoothstep(0.62, 0.94, r1 * 0.55 + r2 * 0.45) * (1.0 - r * 0.7);
    vec3 deepCol = vec3(0.09, 0.44, 0.54);
    vec3 glowCol = vec3(0.38, 0.88, 0.92);
    vec3 col = mix(deepCol, glowCol, caustic * 0.65 + (1.0 - r) * 0.22);
    // Organic soft shore feathering so pool blends smoothly into cave stone floor with ZERO sharp square/straight cut
    float alpha = (1.0 - smoothstep(0.28, 0.88, r)) * (0.72 + caustic * 0.18);
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export class CaveWorld {
  readonly group = new THREE.Group();
  private shellMat: THREE.MeshStandardMaterial;
  private boulderMat: THREE.MeshStandardMaterial;
  private mossMat: THREE.MeshStandardMaterial;
  private crystalMat: THREE.MeshStandardMaterial;
  private poolMat: THREE.ShaderMaterial;
  private beamMat: THREE.ShaderMaterial;
  private caveLights: { light: THREE.PointLight; x: number; z: number }[] = [];

  constructor() {
    this.group.name = 'Caves_World';

    // Smooth-weighted stratified cavern rock with crisp moody slate depth (readable stone, never pinched dome fans!)
    this.shellMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0x0f181c,
      emissiveIntensity: 0.28,
      flatShading: false,
      roughness: 0.94,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    this.boulderMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: false,
      roughness: 0.88,
      metalness: 0.03,
    });

    this.mossMat = new THREE.MeshStandardMaterial({
      color: 0x4bc8a8,
      emissive: 0x1e8c74,
      emissiveIntensity: 0.42,
      roughness: 0.82,
      flatShading: false,
    });

    this.crystalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0x2e88d6,
      emissiveIntensity: 0.48,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.92,
      flatShading: true,
    });

    this.poolMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: CAVE_POOL_FRAG,
      transparent: true,
      depthWrite: false,
    });

    this.beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0xfff5dc) },
        uOpacity: { value: 0.24 },
      },
      vertexShader: SUNBEAM_VERT,
      fragmentShader: SUNBEAM_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  rebuild(
    field: CaveField,
    seed: number,
    heightFn?: (x: number, z: number) => number,
    colorFn?: (x: number, z: number, h: number) => THREE.Color,
  ): void {
    this.clearMeshes();
    const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);

    for (const c of field.caves) {
      const cg = new THREE.Group();
      cg.name = `Cave_${c.id}_${c.theme}`;

      const mouthTerrainCol = colorFn ? colorFn(c.mouthX, c.mouthZ, c.mouthY) : new THREE.Color(0x9a9c88);

      // 1. Lofted organic 3D tunnel + vaulted hall + skylight chimney (blended smoothly at entrance!)
      const shellGeo = this.buildCaveShellGeometry(c, mouthTerrainCol, rng, heightFn);
      const shellMesh = new THREE.Mesh(shellGeo, this.shellMat);
      shellMesh.receiveShadow = true;
      shellMesh.castShadow = true;
      cg.add(shellMesh);

      // 2. Smooth-sculpted biome-tinted portal arch boulders anchored flush to hillside terrain (zero poking boxes!)
      this.addPortalArchBoulders(cg, c, mouthTerrainCol, rng, heightFn);

      // 3. Soft ambient light shaft kept strictly inside the cave hall (never pokes through the hillside above)
      const beamH = Math.max(2.6, c.hallCeilH - 0.35);
      const beamGeo = new THREE.CylinderGeometry(c.skylightRadius * 0.58, c.skylightRadius * 1.35, beamH, 24, 1, true);
      const beamMesh = new THREE.Mesh(beamGeo, this.beamMat);
      beamMesh.position.set(c.skylightX, c.hallY + beamH * 0.5, c.skylightZ);
      beamMesh.rotation.set(0.07, 0, -0.05);
      beamMesh.renderOrder = 4;
      cg.add(beamMesh);

      // 4. Grounded & wall-anchored cavern ecology: soft pool, moss cushions, stalactites, pointed crystal geodes
      this.populateCaveInterior(cg, c, mouthTerrainCol, rng);

      // 5. Balanced physical PointLights: warm amber-cyan depth contrast without washing out the stone ceiling
      const lightColor = c.theme === 'crystal' ? 0x8ad8ff : c.theme === 'dripstone' ? 0xffdfa8 : 0x7ee8ce;
      const pt = new THREE.PointLight(lightColor, 14.5, 24, 1.55);
      pt.position.set(c.hallX, c.hallY + c.hallCeilH * 0.52, c.hallZ);
      cg.add(pt);
      this.caveLights.push({ light: pt, x: c.hallX, z: c.hallZ });

      const mid = c.spine[Math.min(c.spine.length - 2, 2)];
      const midPt = new THREE.PointLight(0xffe6c0, 6.2, 15, 1.7);
      midPt.position.set(mid.x, mid.y + 1.6, mid.z);
      cg.add(midPt);
      this.caveLights.push({ light: midPt, x: mid.x, z: mid.z });

      this.group.add(cg);
    }
  }

  private buildCaveShellGeometry(
    c: CaveSpec,
    mouthTerrainCol: THREE.Color,
    rng: () => number,
    heightFn?: (x: number, z: number) => number,
  ): THREE.BufferGeometry {
    const sp = c.spine;
    const radialSegs = 18;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const col = new THREE.Color();

    // Rich, atmospheric stylized stone palettes (readable sunlit-to-cool depth, never dead black)
    const rockTop = new THREE.Color(
      c.theme === 'crystal' ? 0x72849e : c.theme === 'dripstone' ? 0xa38c72 : 0x788a82,
    ).lerp(mouthTerrainCol, 0.35);
    const rockMid = new THREE.Color(
      c.theme === 'crystal' ? 0x566882 : c.theme === 'dripstone' ? 0x7a6856 : 0x576964,
    );
    const rockDeep = new THREE.Color(
      c.theme === 'crystal' ? 0x3e4f6a : c.theme === 'dripstone' ? 0x5a4c3e : 0x3d4f4e,
    );

    for (let i = 0; i < sp.length; i++) {
      const n = sp[i];
      const prev = sp[Math.max(0, i - 1)];
      const next = sp[Math.min(sp.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;
      const rx = -tz;
      const rz = tx;
      const depthT = i / (sp.length - 1);

      for (let r = 0; r <= radialSegs; r++) {
        const ang = (r / radialSegs) * Math.PI * 2;
        const sinA = Math.sin(ang);
        const cosA = Math.cos(ang);
        const jitter = 0.88 + Math.sin(i * 2.4 + r * 1.8 + c.id) * 0.10;
        const horizOff = sinA * n.radius * jitter;
        let vertOff: number;
        if (cosA > 0.35) {
          vertOff = -0.05;
        } else {
          const archT = (0.35 - cosA) / 1.35;
          vertOff = Math.pow(archT, 0.85) * n.ceilH * jitter;
        }

        const vx = n.x + rx * horizOff;
        let vy = n.y + vertOff;
        const vz = n.z + rz * horizOff;

        if (i === 0 && cosA > 0.25 && heightFn) {
          vy = lerp(vy, heightFn(vx, vz) - 0.04, 0.72);
        }
        positions.push(vx, vy, vz);

        col.copy(rockTop).lerp(rockMid, smoothstep(0.0, 0.45, depthT)).lerp(rockDeep, smoothstep(0.45, 1.0, depthT));
        // Distinct slightly lighter dry stone floor so player, pebbles & crystal geodes read cleanly on solid ground
        if (cosA > 0.35) col.multiplyScalar(1.22);
        const strata = 0.90 + Math.sin(vy * 2.2 + depthT * 3.5) * 0.09 + (rng() - 0.5) * 0.06;
        col.multiplyScalar(strata);
        colors.push(col.r, col.g, col.b);
      }

      if (i < sp.length - 1) {
        const stride = radialSegs + 1;
        const row0 = i * stride;
        const row1 = (i + 1) * stride;
        for (let r = 0; r < radialSegs; r++) {
          // Seal hall ceiling completely — zero un-cut hillside sky-void leaks inside the cave
          indices.push(row0 + r, row0 + r + 1, row1 + r);
          indices.push(row0 + r + 1, row1 + r + 1, row1 + r);
        }
      }
    }

    // Smooth dome closing the far wall of the terminal hall
    const hall = sp[sp.length - 1];
    const lastRowStart = (sp.length - 1) * (radialSegs + 1);
    const backCenterIdx = positions.length / 3;
    const lastPrev = sp[sp.length - 2];
    const bdx = hall.x - lastPrev.x;
    const bdz = hall.z - lastPrev.z;
    const blen = Math.hypot(bdx, bdz) || 1;
    positions.push(
      hall.x + (bdx / blen) * (hall.radius * 0.92),
      hall.y + hall.ceilH * 0.46,
      hall.z + (bdz / blen) * (hall.radius * 0.92),
    );
    colors.push(rockDeep.r, rockDeep.g, rockDeep.b);
    for (let r = 0; r < radialSegs; r++) {
      indices.push(lastRowStart + r, lastRowStart + r + 1, backCenterIdx);
    }

    // Keep cave hall dome cleanly sealed underground without poking a chimney through the hilltop.

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private addPortalArchBoulders(
    cg: THREE.Group,
    c: CaveSpec,
    terrainCol: THREE.Color,
    rng: () => number,
    heightFn?: (x: number, z: number) => number,
  ): void {
    const rx = -c.inDirZ;
    const rz = c.inDirX;
    const yaw = Math.atan2(c.inDirX, c.inDirZ);

    // 1. Wide layered buttress walls gripping deeply into the hillside on both flanks
    //    and extending back to +4.8 BU to seal the entire terrain cut seam from every angle.
    for (const side of [-1, 1]) {
      for (let d = 0; d < 4; d++) {
        const along = -0.3 + d * 1.45;
        const lat = side * (c.mouthRadius * (d === 0 ? 1.02 : 0.94) + 0.35 + rng() * 0.15);
        const bx = c.mouthX + rx * lat + c.inDirX * along;
        const bz = c.mouthZ + rz * lat + c.inDirZ * along;
        const gy = heightFn ? heightFn(bx, bz) : c.mouthY;
        const hScale = d === 0 ? 1.45 : lerp(1.55, 1.25, d / 3);
        const rock = this.makeSculptedCaveBoulder(1.28 + rng() * 0.34, c.theme, terrainCol, rng, 1.15, hScale, 1.25);
        // Anchor bottom solidly below terrain so walls never float on slopes
        rock.position.set(bx, Math.min(gy, c.mouthY + 0.5) + hScale * 0.52 - 0.55, bz);
        rock.rotation.y = yaw + (rng() - 0.5) * 0.45;
        cg.add(rock);
      }
    }

    // 2. Sculpted arched slate brow / lintel roof slabs spanning cleanly across the doorway and recessed into hill
    const crownCount = 9;
    for (let i = 0; i < crownCount; i++) {
      const frac = i / (crownCount - 1);
      const ang = lerp(0.14, Math.PI - 0.14, frac);
      const lat = Math.cos(ang) * (c.mouthRadius + 0.38);
      const archUp = Math.sin(ang) * (c.mouthRadius * 1.24);
      const fwd = lerp(0.4, 2.2, Math.sin(ang)) + (rng() - 0.5) * 0.35;
      const bx = c.mouthX + rx * lat + c.inDirX * fwd;
      const bz = c.mouthZ + rz * lat + c.inDirZ * fwd;
      const size = (i === 4 ? 1.55 : 1.18) + rng() * 0.25;
      const rock = this.makeSculptedCaveBoulder(size, c.theme, terrainCol, rng, 1.38, 0.78, 1.65);
      rock.position.set(bx, c.mouthY + archUp + 0.35, bz);
      rock.rotation.set((rng() - 0.5) * 0.18, yaw + (rng() - 0.5) * 0.25, Math.cos(ang) * -0.45);
      cg.add(rock);
    }

    // 3. Upper hillside collar slabs behind the lintel sealing the top edge of the terrain cut
    for (let k = -2; k <= 2; k++) {
      const lat = k * (c.mouthRadius * 0.46);
      const along = 3.85 + Math.abs(k) * 0.25;
      const bx = c.mouthX + rx * lat + c.inDirX * along;
      const bz = c.mouthZ + rz * lat + c.inDirZ * along;
      const gy = heightFn ? heightFn(bx, bz) : c.mouthY + 3.0;
      const rock = this.makeSculptedCaveBoulder(1.45 + rng() * 0.32, c.theme, terrainCol, rng, 1.35, 0.92, 1.45);
      rock.position.set(bx, Math.max(c.mouthY + 3.0, gy) - 0.35, bz);
      rock.rotation.y = yaw + (rng() - 0.5) * 0.5;
      cg.add(rock);
    }

    // 4. Grounded stone threshold & stepping apron leading cleanly into the cave mouth (eliminates floating door lip!)
    for (let k = 0; k < 5; k++) {
      const lat = (k - 2) * 0.95 + (rng() - 0.5) * 0.25;
      const along = -0.75 + Math.abs(k - 2) * 0.2 + rng() * 0.35;
      const sx = c.mouthX + rx * lat + c.inDirX * along;
      const sz = c.mouthZ + rz * lat + c.inDirZ * along;
      const sy = heightFn ? heightFn(sx, sz) : c.mouthY;
      const slab = this.makeSculptedCaveBoulder(0.68 + rng() * 0.22, c.theme, terrainCol, rng, 1.3, 0.24, 1.15);
      slab.position.set(sx, lerp(c.mouthY, sy, 0.65) - 0.08, sz);
      slab.rotation.y = rng() * Math.PI;
      cg.add(slab);
    }

    // 5. Biome-specific entrance accents (muted natural moss vines hanging under arch / frost crystals on crystal caves)
    if (c.theme === 'lush') {
      const vineMat = new THREE.MeshStandardMaterial({ color: 0x3f6e46, roughness: 0.88 });
      for (let v = 0; v < 5; v++) {
        const lat = lerp(-c.mouthRadius * 0.56, c.mouthRadius * 0.56, v / 4);
        const h = 0.62 + rng() * 0.72;
        const vineGeo = new THREE.ConeGeometry(0.11 + rng() * 0.05, h, 5);
        vineGeo.rotateX(Math.PI);
        const vine = new THREE.Mesh(vineGeo, vineMat);
        const archH = Math.sin(lerp(0.32, Math.PI - 0.32, v / 4)) * (c.mouthRadius * 1.16);
        const vx = c.mouthX + rx * lat + c.inDirX * 0.15;
        const vz = c.mouthZ + rz * lat + c.inDirZ * 0.15;
        vine.position.set(vx, c.mouthY + archH - h * 0.45, vz);
        cg.add(vine);
      }
    } else if (c.theme === 'crystal') {
      for (const side of [-1, 1]) {
        const shardGeo = this.buildCrystalShardGeometry(0.22, 1.15 + rng() * 0.35, 'crystal');
        const shard = new THREE.Mesh(shardGeo, this.crystalMat);
        const sx = c.mouthX + rx * side * (c.mouthRadius * 0.88) + c.inDirX * 0.12;
        const sz = c.mouthZ + rz * side * (c.mouthRadius * 0.88) + c.inDirZ * 0.12;
        const sy = heightFn ? heightFn(sx, sz) : c.mouthY;
        shard.position.set(sx, sy + 0.1, sz);
        shard.rotation.set(0.18, rng() * Math.PI, side * -0.28);
        cg.add(shard);
      }
    }
  }

  private populateCaveInterior(cg: THREE.Group, c: CaveSpec, terrainCol: THREE.Color, rng: () => number): void {
    // 1. Soft-feathered circular mineral pool strictly inside hall floor (zero straight cut edge!)
    const poolR = c.hallRadius * 0.42;
    const poolGeo = new THREE.PlaneGeometry(poolR * 2.1, poolR * 2.1, 1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(poolGeo, this.poolMat);
    pool.position.set(c.hallX + 0.15, c.hallY + 0.015, c.hallZ - 0.15);
    pool.renderOrder = 2;
    cg.add(pool);

    for (let s = 0; s < 7; s++) {
      const ang = (s / 7) * Math.PI * 2 + rng() * 0.4;
      const pebble = this.makeSculptedCaveBoulder(0.30 + rng() * 0.24, c.theme, terrainCol, rng, 1.2, 0.42, 1.1);
      pebble.position.set(
        c.hallX + 0.15 + Math.cos(ang) * poolR * (0.78 + rng() * 0.16),
        c.hallY - 0.04,
        c.hallZ - 0.15 + Math.sin(ang) * poolR * (0.78 + rng() * 0.16),
      );
      cg.add(pebble);
    }

    // 2. Subtle moss cushions tucked directly into tunnel wall rock (never floating inward!)
    for (let i = 2; i < c.spine.length; i++) {
      const n = c.spine[i];
      const patches = i === c.spine.length - 1 ? 5 : 2;
      for (let p = 0; p < patches; p++) {
        const ang = (p / patches) * Math.PI * 2 + rng() * 0.7;
        const r = n.radius * 1.04;
        const mossGeo = new THREE.IcosahedronGeometry(0.28 + rng() * 0.18, 1);
        mossGeo.scale(1.0, 0.22, 0.78);
        const moss = new THREE.Mesh(mossGeo, this.mossMat);
        moss.position.set(n.x + Math.cos(ang) * r, n.y + 0.30 + rng() * 0.52, n.z + Math.sin(ang) * r);
        moss.lookAt(n.x, moss.position.y, n.z);
        cg.add(moss);
      }
    }

    // 3. Ceiling-anchored stalactites & floor-anchored stalagmites (exact arched ceiling math -> zero floating!)
    const coneCount = 6;
    for (let k = 0; k < coneCount; k++) {
      const node = c.spine[Math.min(c.spine.length - 1, 2 + (k % (c.spine.length - 2)))];
      const ang = (k / coneCount) * Math.PI * 2 + rng() * 0.4;
      const fracR = 0.62 + rng() * 0.20;
      const sx = node.x + Math.cos(ang) * node.radius * fracR;
      const sz = node.z + Math.sin(ang) * node.radius * fracR;
      const archCeilY = node.y + node.ceilH * Math.sqrt(Math.max(0.25, 1 - fracR * fracR * 0.72));

      const h = 0.85 + rng() * 1.15;
      const topCone = new THREE.ConeGeometry(0.24 + rng() * 0.14, h, 7);
      topCone.rotateX(Math.PI);
      const stalactite = new THREE.Mesh(topCone, this.makeSimpleRockMat(c.theme, terrainCol));
      // Embed base 0.22 BU into the rock ceiling so it never detaches
      stalactite.position.set(sx, archCeilY - h * 0.5 + 0.22, sz);
      cg.add(stalactite);

      if (k % 2 === 0) {
        const bh = 0.65 + rng() * 0.95;
        const botCone = new THREE.ConeGeometry(0.28 + rng() * 0.14, bh, 7);
        const stalagmite = new THREE.Mesh(botCone, this.makeSimpleRockMat(c.theme, terrainCol));
        stalagmite.position.set(sx, node.y + bh * 0.5 - 0.12, sz);
        cg.add(stalagmite);
      }
    }

    // 4. Sculpted pointed hexagonal crystal geode clusters seated solidly on DRY cave rock OUTSIDE the mineral pool
    const crystalClusters = c.theme === 'crystal' ? 6 : 3;
    for (let k = 0; k < crystalClusters; k++) {
      const ang = (k / crystalClusters) * Math.PI * 2 + rng() * 0.45;
      const dist = c.hallRadius * (0.70 + rng() * 0.12);
      const cluster = new THREE.Group();
      cluster.position.set(c.hallX + Math.cos(ang) * dist, c.hallY - 0.02, c.hallZ + Math.sin(ang) * dist);

      // Substantial rocky geode mound anchoring every crystal shard solidly onto the cave floor
      const base = this.makeSculptedCaveBoulder(0.68, c.theme, terrainCol, rng, 1.25, 0.58, 1.25);
      base.position.y = 0.04;
      cluster.add(base);

      for (let s = 0; s < 5; s++) {
        const sh = 0.72 + rng() * 1.15;
        const rad = 0.12 + rng() * 0.08;
        const shardGeo = this.buildCrystalShardGeometry(rad, sh, c.theme);
        const shard = new THREE.Mesh(shardGeo, this.crystalMat);
        // Embed shard base firmly INSIDE the rock mound so zero gap ever appears from any angle
        shard.position.set((rng() - 0.5) * 0.34, -0.05, (rng() - 0.5) * 0.34);
        shard.rotation.set((rng() - 0.5) * 0.46, rng() * Math.PI, (rng() - 0.5) * 0.46);
        cluster.add(shard);
      }
      cg.add(cluster);
    }
  }

  /** Pointed 6-sided faceted crystal prism (deep base -> luminous glowing tip). */
  private buildCrystalShardGeometry(radius: number, height: number, theme: CaveTheme): THREE.BufferGeometry {
    const sides = 6;
    const shaftH = height * 0.72;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const baseCol = new THREE.Color(theme === 'dripstone' ? 0x52a8b8 : 0x3b86dc);
    const tipCol = new THREE.Color(theme === 'dripstone' ? 0xc8fff2 : 0xd8f8ff);

    // Ring 0 (base), Ring 1 (shoulder), Apex (tip)
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      positions.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      colors.push(baseCol.r, baseCol.g, baseCol.b);
    }
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      positions.push(Math.cos(a) * radius * 0.82, shaftH, Math.sin(a) * radius * 0.82);
      const m = baseCol.clone().lerp(tipCol, 0.62);
      colors.push(m.r, m.g, m.b);
    }
    const apexIdx = sides * 2;
    positions.push(0, height, 0);
    colors.push(tipCol.r, tipCol.g, tipCol.b);

    for (let s = 0; s < sides; s++) {
      const ns = (s + 1) % sides;
      indices.push(s, sides + s, ns, ns, sides + s, sides + ns);
      indices.push(sides + s, apexIdx, sides + ns);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private makeSimpleRockMat(theme: CaveTheme, terrainCol: THREE.Color): THREE.MeshStandardMaterial {
    const base = new THREE.Color(theme === 'crystal' ? 0x62748e : theme === 'dripstone' ? 0x8a7662 : 0x667670);
    base.lerp(terrainCol, 0.25);
    return new THREE.MeshStandardMaterial({ color: base, roughness: 0.86, flatShading: false });
  }

  private makeSculptedCaveBoulder(
    radius: number,
    theme: CaveTheme,
    terrainCol: THREE.Color,
    rng: () => number,
    sx = 1.0,
    sy = 0.78,
    sz = 1.0,
  ): THREE.Mesh {
    const geo = new THREE.IcosahedronGeometry(radius, 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const seedOff = rng() * 31.4;
    const cols = new Float32Array(pos.count * 3);

    // Rich cohesive granite/slate rock palette matching Mist Isles' smooth painterly boulders
    const stoneBase = new THREE.Color(
      theme === 'crystal' ? 0x74859d : theme === 'dripstone' ? 0xa38b72 : 0x7b8682,
    ).lerp(terrainCol, 0.14);
    const darkBot = stoneBase.clone().multiplyScalar(0.68);
    const mossCap = theme === 'lush' ? stoneBase.clone().lerp(new THREE.Color(0x668e5c), 0.36) : stoneBase.clone().multiplyScalar(1.16);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      const s = 0.90 + Math.sin(vx * 3.4 + vy * 2.6 + seedOff) * 0.10 + Math.cos(vz * 3.8 + seedOff) * 0.08;
      const ny = vy * s * sy;
      pos.setXYZ(i, vx * s * sx, ny, vz * s * sz);
      const hFrac = clamp((ny / Math.max(0.2, radius * sy)) * 0.5 + 0.5, 0, 1);
      c.copy(darkBot).lerp(stoneBase, smoothstep(0.08, 0.55, hFrac)).lerp(mossCap, smoothstep(0.68, 0.96, hFrac));
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, this.boulderMat);
    m.rotation.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2, (rng() - 0.5) * 0.22);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  update(elapsed: number, px: number, pz: number, dayNightFactor: number): void {
    this.mossMat.emissiveIntensity = 0.38 + Math.sin(elapsed * 1.35) * 0.14;
    this.crystalMat.emissiveIntensity = 0.44 + Math.sin(elapsed * 1.1 + 1.2) * 0.16;
    this.poolMat.uniforms.uTime.value = elapsed;
    this.beamMat.uniforms.uTime.value = elapsed;
    this.beamMat.uniforms.uOpacity.value = lerp(0.20, 0.08, dayNightFactor);
    this.beamMat.uniforms.uColor.value.setHex(dayNightFactor > 0.55 ? 0xb4dcff : 0xfff5dc);

    for (let i = 0; i < this.caveLights.length; i++) {
      const cl = this.caveLights[i];
      const base = i % 2 === 0 ? 14.5 : 6.2;
      const d = Math.hypot(px - cl.x, pz - cl.z);
      cl.light.intensity = d < 36 ? lerp(base, 0.0, smoothstep(18, 36, d)) : 0;
    }
  }

  private clearMeshes(): void {
    while (this.group.children.length > 0) {
      const child = this.group.children.pop()!;
      child.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).geometry.dispose();
        }
      });
    }
    this.caveLights = [];
  }

  dispose(): void {
    this.clearMeshes();
    this.shellMat.dispose();
    this.boulderMat.dispose();
    this.mossMat.dispose();
    this.crystalMat.dispose();
    this.poolMat.dispose();
    this.beamMat.dispose();
  }
}
