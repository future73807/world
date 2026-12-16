import * as THREE from 'three';
import { clamp, lerp, mulberry32, smoothstep } from '../lib/noise';
import { SEA, TILE, type IslandField } from './world';
import type { CaveField } from './caves';

/**
 * Aerial, Shoreline & Cavern Ambient Ecology System.
 *
 * Closes the biggest wildlife gap vs Minecraft's living atmosphere while honoring Mist Isles'
 * stylized low-poly, zero-combat aesthetic:
 *   1. Soaring & Tree-Perching Bird Flocks (articulated flapping/gliding vertex shader)
 *   2. Flower Butterflies & Pollinating Bees (pausing on blooms, resting at night/rain)
 *   3. Bioluminescent Night Fireflies (dusk-to-dawn + `queryNearestFireflies` + player swirl emote)
 *   4. Sideways-Scuttling Beach Crabs (raising claws in defense before darting sideways)
 *   5. Cave Glow-Moths fluttering around 3D cave skylights and glowing moss
 */

interface BirdAgent {
  centerX: number;
  centerZ: number;
  orbitR: number;
  baseY: number;
  angle: number;
  angularSpeed: number;
  phase: number;
  state: 'fly' | 'glide' | 'perch';
  stateTimer: number;
  perchX: number;
  perchY: number;
  perchZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bank: number;
  flapAmp: number;
}

interface InsectAgent {
  homeX: number;
  homeY: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
  speed: number;
  orbitR: number;
  pollinateTimer: number;
  isBee: boolean;
}

export interface FireflyAgent {
  homeX: number;
  homeY: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  phase: number;
  blinkHz: number;
  scale: number;
}

interface CrabAgent {
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: 'idle' | 'scuttle' | 'claws' | 'flee';
  timer: number;
  dirX: number;
  dirZ: number;
  phase: number;
}

interface CaveMothAgent {
  centerX: number;
  centerY: number;
  centerZ: number;
  orbitR: number;
  phase: number;
  speed: number;
}

function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const g of geos) totalVerts += g.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const g of geos) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const c = g.attributes.color as THREE.BufferAttribute | undefined;
    for (let i = 0; i < p.count; i++) {
      const k = (offset + i) * 3;
      pos[k] = p.getX(i);
      pos[k + 1] = p.getY(i);
      pos[k + 2] = p.getZ(i);
      norm[k] = n ? n.getX(i) : 0;
      norm[k + 1] = n ? n.getY(i) : 1;
      norm[k + 2] = n ? n.getZ(i) : 0;
      col[k] = c ? c.getX(i) : 1;
      col[k + 1] = c ? c.getY(i) : 1;
      col[k + 2] = c ? c.getZ(i) : 1;
    }
    offset += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function paintGeo(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function buildBirdGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Sculpted streamlined body facing +Z (smooth organic bird torso, zero BoxGeometry)
  const body = new THREE.SphereGeometry(0.17, 10, 7);
  body.scale(0.84, 0.74, 1.92);
  parts.push(paintGeo(body, 0xf2f7fb));

  // Rounded head & warm tapered beak
  const head = new THREE.SphereGeometry(0.105, 8, 6);
  head.translate(0, 0.095, 0.28);
  parts.push(paintGeo(head, 0xe4f0f8));

  const beak = new THREE.ConeGeometry(0.042, 0.16, 6);
  beak.rotateX(Math.PI / 2);
  beak.translate(0, 0.085, 0.41);
  parts.push(paintGeo(beak, 0xf2a541));

  // Tapered twin-fan tail feathers
  for (const side of [-1, 1]) {
    const feather = new THREE.ConeGeometry(0.075, 0.34, 5);
    feather.scale(1.0, 1.0, 0.22);
    feather.rotateX(-Math.PI / 2);
    feather.rotateY(side * 0.24);
    feather.translate(side * 0.055, 0.025, -0.34);
    parts.push(paintGeo(feather, 0x5c7c99));
  }

  // Swept 2-segment organic tapered airfoil wings (animated smoothly in vertex shader)
  for (const side of [-1, 1]) {
    const inner = new THREE.SphereGeometry(0.18, 8, 6);
    inner.scale(1.22, 0.14, 0.78);
    inner.translate(side * 0.25, 0.045, 0.02);
    parts.push(paintGeo(inner, 0xdbeaf6));

    const outer = new THREE.ConeGeometry(0.125, 0.44, 6);
    outer.scale(0.22, 1.0, 1.05);
    outer.rotateZ(-side * Math.PI * 0.5);
    outer.rotateY(-side * 0.20);
    outer.translate(side * 0.56, 0.04, -0.02);
    parts.push(paintGeo(outer, 0x4f7191));
  }
  return mergeGeos(parts);
}

function buildButterflyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Tapered organic body (head + thorax + slender abdomen)
  const thorax = new THREE.SphereGeometry(0.028, 8, 6);
  thorax.scale(0.9, 0.85, 3.6);
  parts.push(paintGeo(thorax, 0x3b3346));

  // Curved sculpted 4-lobe butterfly wings (rounded teardrop forewings + scalloped hindwings)
  for (const side of [-1, 1]) {
    const fore = new THREE.SphereGeometry(0.125, 10, 6);
    fore.scale(1.18, 0.10, 0.88);
    fore.rotateY(side * 0.28);
    fore.translate(side * 0.125, 0.012, 0.065);
    parts.push(paintGeo(fore, 0xffffff));

    const hind = new THREE.SphereGeometry(0.095, 8, 5);
    hind.scale(1.02, 0.10, 1.08);
    hind.rotateY(-side * 0.22);
    hind.translate(side * 0.09, 0.005, -0.075);
    parts.push(paintGeo(hind, 0xf4e4ff));
  }
  return mergeGeos(parts);
}

function buildBeeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Plump fuzzy banded ellipsoid bumblebee body (vertex-colored golden-yellow & dark espresso stripes)
  const body = new THREE.SphereGeometry(0.088, 12, 8).toNonIndexed();
  body.scale(0.88, 0.85, 1.38);
  body.computeVertexNormals();
  const pos = body.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const gold = new THREE.Color(0xffcd3c);
  const dark = new THREE.Color(0x2b221c);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const isStripe = (z > -0.045 && z < 0.015) || z < -0.085;
    c.copy(isStripe ? dark : gold);
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  body.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  parts.push(body);

  // Delicate translucent-tinted oval bee wings
  for (const side of [-1, 1]) {
    const wing = new THREE.SphereGeometry(0.075, 8, 5);
    wing.scale(1.15, 0.10, 0.65);
    wing.rotateZ(side * 0.28);
    wing.translate(side * 0.095, 0.068, 0.01);
    parts.push(paintGeo(wing, 0xeaf8ff));
  }
  return mergeGeos(parts);
}

function buildCrabGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Smooth domed coral-orange carapace with rounded shell curve
  const shell = new THREE.SphereGeometry(0.27, 12, 7);
  shell.scale(1.22, 0.48, 0.92);
  shell.translate(0, 0.14, 0);
  parts.push(paintGeo(shell, 0xe86442));

  // Tapered eyestalks + rounded dark eye beads
  for (const side of [-1, 1]) {
    const stalk = new THREE.CylinderGeometry(0.018, 0.024, 0.09, 6);
    stalk.translate(side * 0.10, 0.21, 0.17);
    parts.push(paintGeo(stalk, 0xe86442));

    const eye = new THREE.SphereGeometry(0.032, 7, 5);
    eye.translate(side * 0.10, 0.26, 0.17);
    parts.push(paintGeo(eye, 0x1e1d24));
  }
  // Curved pincer arms & tapered claws
  for (const side of [-1, 1]) {
    const arm = new THREE.CylinderGeometry(0.032, 0.04, 0.18, 6);
    arm.rotateZ(side * 0.85);
    arm.rotateY(-side * 0.55);
    arm.translate(side * 0.22, 0.15, 0.16);
    parts.push(paintGeo(arm, 0xd85638));

    const claw = new THREE.SphereGeometry(0.095, 8, 6);
    claw.scale(1.05, 0.72, 1.32);
    claw.rotateY(-side * 0.35);
    claw.translate(side * 0.28, 0.19, 0.26);
    parts.push(paintGeo(claw, 0xf5865a));
  }
  // 6 bent articulated tapered legs curving down cleanly to touch the sand
  for (const side of [-1, 1]) {
    for (let l = -1; l <= 1; l++) {
      const femur = new THREE.CylinderGeometry(0.022, 0.028, 0.17, 5);
      femur.rotateZ(-side * 1.12);
      femur.translate(side * 0.27, 0.12, l * 0.11);
      parts.push(paintGeo(femur, 0xcf5034));

      const tip = new THREE.ConeGeometry(0.022, 0.16, 5);
      tip.rotateZ(side * 2.75);
      tip.translate(side * 0.37, 0.06, l * 0.12);
      parts.push(paintGeo(tip, 0xb8442a));
    }
  }
  return mergeGeos(parts);
}

export class AmbientFaunaWorld {
  readonly group = new THREE.Group();

  private timeUniform = { value: 0 };
  private birds: BirdAgent[] = [];
  private birdMesh: THREE.InstancedMesh | null = null;
  private birdPhaseAttr: THREE.InstancedBufferAttribute | null = null;
  private birdFlapAttr: THREE.InstancedBufferAttribute | null = null;

  private butterflies: InsectAgent[] = [];
  private butterflyMesh: THREE.InstancedMesh | null = null;
  private bees: InsectAgent[] = [];
  private beeMesh: THREE.InstancedMesh | null = null;

  private fireflies: FireflyAgent[] = [];
  private fireflyMesh: THREE.InstancedMesh | null = null;
  private fireflyBlinkAttr: THREE.InstancedBufferAttribute | null = null;
  private fireflyMat: THREE.ShaderMaterial;
  private swirlTimer = 0;

  private crabs: CrabAgent[] = [];
  private crabMesh: THREE.InstancedMesh | null = null;

  private caveMoths: CaveMothAgent[] = [];
  private caveMothMesh: THREE.InstancedMesh | null = null;

  private dummy = new THREE.Object3D();
  private tmpCol = new THREE.Color();

  constructor() {
    this.group.name = 'Ambient_Fauna_World';
    // Soft bioluminescent orb shader (warm luminous core + wide dreamy chartreuse aura, zero polygon facets)
    this.fireflyMat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0.9 },
      },
      vertexShader: /* glsl */ `
        attribute float aBlink;
        varying vec2 vUv;
        varying float vBlink;
        varying float vFade;
        void main() {
          vUv = uv;
          vBlink = aBlink;
          vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float sz = length(instanceMatrix[0].xyz);
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 worldPos = center + (camRight * position.x + camUp * position.y) * sz;
          float d = length(cameraPosition - center);
          vFade = smoothstep(0.8, 2.2, d) * smoothstep(38.0, 20.0, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec2 vUv;
        varying float vBlink;
        varying float vFade;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float core = exp(-r * r * 16.0);
          float aura = exp(-r * r * 3.4) * 0.58;
          vec3 col = mix(vec3(0.38, 0.95, 0.22), vec3(1.0, 0.96, 0.52), core);
          float alpha = (core + aura) * vBlink * vFade * uOpacity;
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(col * (1.25 + core * 0.9), alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  rebuild(field: IslandField, caveField: CaveField, seed: number): void {
    this.clearMeshes();
    const rng = mulberry32((seed ^ 0x243f6a88) >>> 0);
    const tiles = field.list();
    if (!tiles.length) return;

    // 1. Plan 3 bird flocks (6 birds each = 18) circling scenic tiles
    this.birds = [];
    const flockCenters: { x: number; z: number; h: number }[] = [
      { x: 0, z: 12, h: 16 },
    ];
    for (const t of tiles) {
      if (flockCenters.length >= 3) break;
      const tx = t.x * TILE;
      const tz = t.z * TILE;
      if (Math.hypot(tx, tz - 12) > 35 && (t.biome === 'forest' || t.biome === 'meadow' || t.biome === 'highland')) {
        flockCenters.push({ x: tx, z: tz, h: Math.max(15, field.height(tx, tz) + 11) });
      }
    }
    for (const fc of flockCenters) {
      const baseR = 20 + rng() * 14;
      const dir = rng() < 0.5 ? 1 : -1;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + rng() * 0.5;
        const r = baseR + (rng() - 0.5) * 8;
        const px = fc.x + Math.cos(ang) * r;
        const pz = fc.z + Math.sin(ang) * r;
        const perchY = Math.max(2.5, field.height(px, pz) + 3.2);
        this.birds.push({
          centerX: fc.x,
          centerZ: fc.z,
          orbitR: r,
          baseY: fc.h + (rng() - 0.5) * 4.5,
          angle: ang,
          angularSpeed: (0.14 + rng() * 0.05) * dir,
          phase: rng() * Math.PI * 2,
          state: i % 3 === 0 ? 'glide' : 'fly',
          stateTimer: 4 + rng() * 9,
          perchX: px,
          perchY,
          perchZ: pz,
          x: px,
          y: fc.h,
          z: pz,
          yaw: ang,
          pitch: 0,
          bank: 0,
          flapAmp: 1,
        });
      }
    }

    // 2. Plan 20 butterflies & 14 pollinating bees around warm floral/meadow/forest spots
    this.butterflies = [];
    this.bees = [];
    for (let attempt = 0; attempt < 260 && (this.butterflies.length < 20 || this.bees.length < 14); attempt++) {
      const t = tiles[Math.floor(rng() * tiles.length)];
      if (t.biome !== 'meadow' && t.biome !== 'forest' && t.biome !== 'jungle' && t.biome !== 'swamp') continue;
      const hx = t.x * TILE + (rng() - 0.5) * 32;
      const hz = t.z * TILE + (rng() - 0.5) * 32;
      const hy = field.height(hx, hz);
      if (hy < 1.1 || hy > 10.5) continue;
      const isBee = this.butterflies.length >= 20 || (this.bees.length < 14 && rng() < 0.42);
      const agent: InsectAgent = {
        homeX: hx,
        homeY: hy + 0.9 + rng() * 1.1,
        homeZ: hz,
        x: hx,
        y: hy + 1.0,
        z: hz,
        yaw: rng() * Math.PI * 2,
        phase: rng() * Math.PI * 2,
        speed: isBee ? 1.5 + rng() * 0.6 : 1.1 + rng() * 0.7,
        orbitR: 2.0 + rng() * 3.2,
        pollinateTimer: 0,
        isBee,
      };
      if (isBee) this.bees.push(agent);
      else this.butterflies.push(agent);
    }

    // 3. Plan 80 bioluminescent night fireflies:
    //    FIRST guarantee 26 right around the starter meadow & coastal grove so dusk/night immediately glows!
    this.fireflies = [];
    for (let attempt = 0; attempt < 260 && this.fireflies.length < 26; attempt++) {
      const a = rng() * Math.PI * 2;
      const r = 2.8 + Math.sqrt(rng()) * 16.5;
      const fx = Math.cos(a) * r;
      const fz = 12 + Math.sin(a) * r;
      const fy = field.height(fx, fz);
      if (fy < 0.40 || fy > 9.5) continue;
      this.fireflies.push({
        homeX: fx, homeY: fy + 0.65 + rng() * 1.9, homeZ: fz, x: fx, y: fy + 0.9, z: fz,
        phase: rng() * Math.PI * 2, blinkHz: 0.50 + rng() * 0.85, scale: 0.90 + rng() * 0.55,
      });
    }
    //    Next add 4 fireflies outside each 3D cave mouth (up to 28)
    for (const c of caveField.caves) {
      if (this.fireflies.length >= 54) break;
      for (let k = 0; k < 4; k++) {
        const fx = c.mouthX + (rng() - 0.5) * 9;
        const fz = c.mouthZ + (rng() - 0.5) * 9;
        const fy = Math.max(SEA + 0.6, field.height(fx, fz) + 0.8 + rng() * 1.8);
        this.fireflies.push({
          homeX: fx, homeY: fy, homeZ: fz, x: fx, y: fy, z: fz,
          phase: rng() * Math.PI * 2, blinkHz: 0.65 + rng() * 0.9, scale: 0.8 + rng() * 0.55,
        });
      }
    }
    //    Fill remaining across outer islands
    for (let attempt = 0; attempt < 360 && this.fireflies.length < 80; attempt++) {
      const fx = tiles[Math.floor(rng() * tiles.length)].x * TILE + (rng() - 0.5) * 34;
      const fz = tiles[Math.floor(rng() * tiles.length)].z * TILE + (rng() - 0.5) * 34;
      const fy = field.height(fx, fz);
      if (fy < 0.55 || fy > 9.5) continue;
      this.fireflies.push({
        homeX: fx, homeY: fy + 0.75 + rng() * 1.8, homeZ: fz, x: fx, y: fy + 1.0, z: fz,
        phase: rng() * Math.PI * 2, blinkHz: 0.55 + rng() * 1.05, scale: 0.75 + rng() * 0.6,
      });
    }

    // 4. Plan 16 sideways-scuttling beach crabs along open sandy shores (avoiding tall swamp cattails)
    this.crabs = [];
    for (let attempt = 0; attempt < 560 && this.crabs.length < 16; attempt++) {
      const t = tiles[Math.floor(rng() * tiles.length)];
      if (t.biome === 'swamp' || t.biome === 'snow' || t.biome === 'glacier' || t.biome === 'volcanic') continue;
      const cx = t.x * TILE + (rng() - 0.5) * 36;
      const cz = t.z * TILE + (rng() - 0.5) * 36;
      const cy = field.height(cx, cz);
      if (cy < 0.22 || cy > 1.15 || field.slope(cx, cz) > 0.30) continue;
      this.crabs.push({
        homeX: cx, homeZ: cz, x: cx, y: cy, z: cz,
        yaw: rng() * Math.PI * 2,
        state: 'idle', timer: 1 + rng() * 2.5,
        dirX: 1, dirZ: 0, phase: rng() * Math.PI * 2,
      });
    }

    // 5. Plan cave glow-moths inside 3D cave terminal halls
    this.caveMoths = [];
    for (const c of caveField.caves) {
      for (let m = 0; m < 4; m++) {
        this.caveMoths.push({
          centerX: c.hallX,
          centerY: c.hallY + 1.6 + rng() * 2.2,
          centerZ: c.hallZ,
          orbitR: 1.2 + rng() * (c.hallRadius * 0.45),
          phase: rng() * Math.PI * 2,
          speed: 0.7 + rng() * 0.55,
        });
      }
    }

    // Build GPU instanced meshes
    this.buildInstancedMeshes(rng);
  }

  private buildInstancedMeshes(rng: () => number): void {
    // 1. Birds with GPU wing-flap vertex shader
    if (this.birds.length > 0) {
      const geo = buildBirdGeometry();
      const phases = new Float32Array(this.birds.length);
      const flaps = new Float32Array(this.birds.length);
      for (let i = 0; i < this.birds.length; i++) {
        phases[i] = this.birds[i].phase;
        flaps[i] = 1;
      }
      this.birdPhaseAttr = new THREE.InstancedBufferAttribute(phases, 1);
      this.birdFlapAttr = new THREE.InstancedBufferAttribute(flaps, 1);
      geo.setAttribute('aBirdPhase', this.birdPhaseAttr);
      geo.setAttribute('aBirdFlap', this.birdFlapAttr);

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.75,
        flatShading: true,
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uAmbientTime = this.timeUniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nuniform float uAmbientTime;\nattribute float aBirdPhase;\nattribute float aBirdFlap;`)
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float wingDist = max(0.0, abs(position.x) - 0.13);
            if (wingDist > 0.001) {
              float flap = sin(uAmbientTime * 11.0 + aBirdPhase) * 0.52 * aBirdFlap;
              transformed.y += wingDist * flap;
            }`,
          );
      };
      this.birdMesh = new THREE.InstancedMesh(geo, mat, this.birds.length);
      this.birdMesh.frustumCulled = false;
      this.birdMesh.castShadow = true;
      this.group.add(this.birdMesh);
    }

    // 2. Butterflies with fast pastel wing-flutter vertex shader
    if (this.butterflies.length > 0) {
      const geo = buildButterflyGeometry();
      const phases = new Float32Array(this.butterflies.length);
      for (let i = 0; i < this.butterflies.length; i++) phases[i] = this.butterflies[i].phase;
      geo.setAttribute('aFlyPhase', new THREE.InstancedBufferAttribute(phases, 1));
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.65,
        flatShading: true,
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uAmbientTime = this.timeUniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nuniform float uAmbientTime;\nattribute float aFlyPhase;`)
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float w = max(0.0, abs(position.x) - 0.02);
            if (w > 0.001) {
              float ang = sin(uAmbientTime * 22.0 + aFlyPhase) * 0.92;
              transformed.y += w * sin(ang);
              transformed.x *= mix(1.0, cos(ang), 0.55);
            }`,
          );
      };
      this.butterflyMesh = new THREE.InstancedMesh(geo, mat, this.butterflies.length);
      this.butterflyMesh.frustumCulled = false;
      const palette = [0xffe078, 0xff9ec4, 0x9de6ff, 0xd4a8ff, 0xffb36b];
      for (let i = 0; i < this.butterflies.length; i++) {
        this.tmpCol.setHex(palette[Math.floor(rng() * palette.length)]);
        this.butterflyMesh.setColorAt(i, this.tmpCol);
      }
      if (this.butterflyMesh.instanceColor) this.butterflyMesh.instanceColor.needsUpdate = true;
      this.group.add(this.butterflyMesh);
    }

    // 3. Pollinating bees
    if (this.bees.length > 0) {
      const geo = buildBeeGeometry();
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, flatShading: true });
      this.beeMesh = new THREE.InstancedMesh(geo, mat, this.bees.length);
      this.beeMesh.frustumCulled = false;
      this.group.add(this.beeMesh);
    }

    // 4. Soft bioluminescent night firefly orb billboards (zero sharp diamond facets!)
    if (this.fireflies.length > 0) {
      const geo = new THREE.PlaneGeometry(0.70, 0.70);
      const blinks = new Float32Array(this.fireflies.length).fill(1);
      this.fireflyBlinkAttr = new THREE.InstancedBufferAttribute(blinks, 1);
      geo.setAttribute('aBlink', this.fireflyBlinkAttr);
      this.fireflyMesh = new THREE.InstancedMesh(geo, this.fireflyMat, this.fireflies.length);
      this.fireflyMesh.frustumCulled = false;
      this.fireflyMesh.renderOrder = 5;
      this.group.add(this.fireflyMesh);
    }

    // 5. Beach crabs
    if (this.crabs.length > 0) {
      const geo = buildCrabGeometry();
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, flatShading: true });
      this.crabMesh = new THREE.InstancedMesh(geo, mat, this.crabs.length);
      this.crabMesh.frustumCulled = false;
      this.crabMesh.castShadow = true;
      this.group.add(this.crabMesh);
    }

    // 6. Cave glow-moths (delicate translucent glowing moths, half-size graceful silhouettes)
    if (this.caveMoths.length > 0) {
      const geo = buildButterflyGeometry();
      const mat = new THREE.MeshBasicMaterial({
        color: 0x9efce8,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.caveMothMesh = new THREE.InstancedMesh(geo, mat, this.caveMoths.length);
      this.caveMothMesh.frustumCulled = false;
      this.caveMothMesh.renderOrder = 5;
      this.group.add(this.caveMothMesh);
    }
  }

  /** Return a representative beach crab position for close-up inspection. */
  sampleCrabSpot(): { x: number; y: number; z: number } | null {
    const c = this.crabs[0];
    return c ? { x: c.x, y: c.y, z: c.z } : null;
  }

  /** Trigger nearby fireflies to swirl joyfully around the slime (called on gentle `E` interaction). */
  triggerFireflySwirl(durationSec = 9): number {
    this.swirlTimer = Math.max(this.swirlTimer, durationSec);
    return this.fireflies.length;
  }

  /** Query nearest lit fireflies to a position (used by Slime idle curiosity & `E` friendship prompt). */
  queryNearestFireflies(x: number, y: number, z: number, maxDist = 9, dayTime = 0.9): FireflyAgent | null {
    const nightVis = this.fireflyVisibility(dayTime);
    if (nightVis < 0.2) return null;
    let best: FireflyAgent | null = null;
    let bestD2 = maxDist * maxDist;
    for (const f of this.fireflies) {
      const d2 = (f.x - x) ** 2 + (f.y - y) ** 2 + (f.z - z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = f;
      }
    }
    return best;
  }

  private fireflyVisibility(dayTime: number): number {
    // Active dusk to dawn: fades in around 18:15 (0.76), stays bright through night, fades out ~05:30 (0.23)
    const duskIn = smoothstep(0.74, 0.82, dayTime);
    const dawnOut = 1 - smoothstep(0.20, 0.28, dayTime);
    return Math.max(duskIn, dawnOut);
  }

  update(
    dt: number,
    elapsed: number,
    field: IslandField,
    playerPos: THREE.Vector3,
    playerSpeed: number,
    dayTime: number,
    rainAmount: number,
    snowAmount: number,
  ): void {
    this.timeUniform.value = elapsed;
    const isNight = dayTime < 0.24 || dayTime > 0.78;
    const badWeather = rainAmount > 0.35 || snowAmount > 0.35;

    // 1. Update soaring & tree-perching birds
    if (this.birdMesh && this.birdFlapAttr) {
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        b.stateTimer -= dt;

        // Startle perched birds into flight if player sprints nearby
        const distPlayer = Math.hypot(b.x - playerPos.x, b.z - playerPos.z);
        if (b.state === 'perch' && distPlayer < 9 && playerSpeed > 2.8) {
          b.state = 'fly';
          b.stateTimer = 8;
        }

        if (b.stateTimer <= 0) {
          if (b.state === 'perch') {
            b.state = 'fly';
            b.stateTimer = 7 + (i % 4) * 2.5;
          } else if (badWeather || (isNight && i % 2 === 0)) {
            b.state = 'perch';
            b.stateTimer = 8;
          } else if (b.state === 'fly') {
            b.state = (i + Math.floor(elapsed)) % 5 === 0 ? 'perch' : 'glide';
            b.stateTimer = b.state === 'perch' ? 5.5 : 4.2;
          } else {
            b.state = 'fly';
            b.stateTimer = 6.5;
          }
        }

        if (b.state === 'perch') {
          b.x = lerp(b.x, b.perchX, clamp(dt * 1.6, 0, 1));
          b.y = lerp(b.y, b.perchY, clamp(dt * 1.6, 0, 1));
          b.z = lerp(b.z, b.perchZ, clamp(dt * 1.6, 0, 1));
          b.flapAmp = lerp(b.flapAmp, 0.06, clamp(dt * 4, 0, 1));
          b.bank = lerp(b.bank, 0, clamp(dt * 4, 0, 1));
          b.pitch = lerp(b.pitch, 0, clamp(dt * 4, 0, 1));
        } else {
          b.angle += b.angularSpeed * dt;
          const tx = b.centerX + Math.cos(b.angle) * b.orbitR;
          const tz = b.centerZ + Math.sin(b.angle) * b.orbitR;
          const terrainClear = Math.max(SEA + 5, field.height(tx, tz) + 7.5);
          const ty = Math.max(terrainClear, b.baseY + Math.sin(elapsed * 0.7 + b.phase) * 1.6);
          const dx = tx - b.x;
          const dz = tz - b.z;
          b.x = lerp(b.x, tx, clamp(dt * 2.2, 0, 1));
          b.y = lerp(b.y, ty, clamp(dt * 1.8, 0, 1));
          b.z = lerp(b.z, tz, clamp(dt * 2.2, 0, 1));
          if (Math.hypot(dx, dz) > 0.01) b.yaw = Math.atan2(dx, dz);
          b.bank = lerp(b.bank, b.angularSpeed > 0 ? -0.26 : 0.26, clamp(dt * 3, 0, 1));
          b.pitch = clamp((ty - b.y) * -0.12, -0.35, 0.35);
          b.flapAmp = lerp(b.flapAmp, b.state === 'glide' ? 0.12 : 1.0, clamp(dt * 4, 0, 1));
        }

        this.birdFlapAttr.setX(i, b.flapAmp);
        this.dummy.position.set(b.x, b.y, b.z);
        this.dummy.rotation.set(b.pitch, b.yaw, b.bank, 'YXZ');
        this.dummy.scale.setScalar(1.0);
        this.dummy.updateMatrix();
        this.birdMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.birdFlapAttr.needsUpdate = true;
      this.birdMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update butterflies & pollinating bees (hide at night or heavy rain/snow)
    const insectScale = isNight || badWeather ? 0.0001 : 1.0;
    if (this.butterflyMesh) {
      this.butterflyMesh.visible = insectScale > 0.01;
      if (this.butterflyMesh.visible) {
        for (let i = 0; i < this.butterflies.length; i++) {
          const bf = this.butterflies[i];
          const t = elapsed * bf.speed + bf.phase;
          const nx = bf.homeX + Math.sin(t) * bf.orbitR;
          const nz = bf.homeZ + Math.sin(t * 2) * (bf.orbitR * 0.55);
          const ny = bf.homeY + Math.sin(t * 2.6) * 0.45;
          bf.yaw = Math.atan2(nx - bf.x, nz - bf.z);
          bf.x = nx;
          bf.y = ny;
          bf.z = nz;
          this.dummy.position.set(bf.x, bf.y, bf.z);
          this.dummy.rotation.set(0, bf.yaw, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.butterflyMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.butterflyMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (this.beeMesh) {
      this.beeMesh.visible = insectScale > 0.01;
      if (this.beeMesh.visible) {
        for (let i = 0; i < this.bees.length; i++) {
          const bee = this.bees[i];
          bee.pollinateTimer -= dt;
          const pollinating = bee.pollinateTimer > 0 && bee.pollinateTimer < 2.2;
          if (bee.pollinateTimer <= -4.5) bee.pollinateTimer = 3.2 + (i % 3);
          if (!pollinating) {
            const t = elapsed * bee.speed + bee.phase;
            const nx = bee.homeX + Math.cos(t) * bee.orbitR;
            const nz = bee.homeZ + Math.sin(t * 1.3) * bee.orbitR;
            const ny = bee.homeY + Math.sin(t * 3.1) * 0.28;
            bee.yaw = Math.atan2(nx - bee.x, nz - bee.z);
            bee.x = nx;
            bee.y = ny;
            bee.z = nz;
          } else {
            // Gently hover low over flower bloom to pollinate
            bee.y = lerp(bee.y, bee.homeY - 0.52 + Math.sin(elapsed * 9 + bee.phase) * 0.04, clamp(dt * 4, 0, 1));
          }
          this.dummy.position.set(bee.x, bee.y, bee.z);
          this.dummy.rotation.set(0, bee.yaw, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.beeMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.beeMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 3. Update bioluminescent night fireflies (plus joyful swirl around player on `E`)
    if (this.swirlTimer > 0) this.swirlTimer = Math.max(0, this.swirlTimer - dt);
    const ffVis = Math.max(this.fireflyVisibility(dayTime), this.swirlTimer > 0 ? 0.9 : 0);
    if (this.fireflyMesh && this.fireflyBlinkAttr) {
      this.fireflyMesh.visible = ffVis > 0.02;
      if (this.fireflyMesh.visible) {
        this.fireflyMat.uniforms.uOpacity.value = clamp(ffVis * 0.96, 0, 1.0);
        for (let i = 0; i < this.fireflies.length; i++) {
          const f = this.fireflies[i];
          const nearPlayer = Math.hypot(f.homeX - playerPos.x, f.homeZ - playerPos.z) < 18;
          if (this.swirlTimer > 0 && nearPlayer) {
            const ang = elapsed * 2.1 + f.phase;
            const rad = 1.45 + (i % 5) * 0.32;
            const tx = playerPos.x + Math.cos(ang) * rad;
            const ty = playerPos.y + 0.85 + Math.sin(elapsed * 2.8 + f.phase) * 0.55;
            const tz = playerPos.z + Math.sin(ang) * rad;
            f.x = lerp(f.x, tx, clamp(dt * 3.5, 0, 1));
            f.y = lerp(f.y, ty, clamp(dt * 3.5, 0, 1));
            f.z = lerp(f.z, tz, clamp(dt * 3.5, 0, 1));
          } else {
            const tx = f.homeX + Math.sin(elapsed * 0.45 + f.phase) * 1.9;
            const ty = f.homeY + Math.sin(elapsed * 0.9 + f.phase * 1.7) * 0.55;
            const tz = f.homeZ + Math.cos(elapsed * 0.4 + f.phase) * 1.9;
            f.x = lerp(f.x, tx, clamp(dt * 1.5, 0, 1));
            f.y = lerp(f.y, ty, clamp(dt * 1.5, 0, 1));
            f.z = lerp(f.z, tz, clamp(dt * 1.5, 0, 1));
          }
          const blink = 0.25 + 0.75 * Math.pow(Math.sin(elapsed * Math.PI * 2 * f.blinkHz + f.phase) * 0.5 + 0.5, 1.5);
          this.fireflyBlinkAttr.setX(i, blink);
          this.dummy.position.set(f.x, f.y, f.z);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.setScalar(f.scale * (0.75 + 0.35 * blink) * ffVis);
          this.dummy.updateMatrix();
          this.fireflyMesh.setMatrixAt(i, this.dummy.matrix);
        }
        this.fireflyBlinkAttr.needsUpdate = true;
        this.fireflyMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 4. Update sideways-scuttling beach crabs
    if (this.crabMesh) {
      for (let i = 0; i < this.crabs.length; i++) {
        const c = this.crabs[i];
        c.timer -= dt;
        const dPlayer = Math.hypot(c.x - playerPos.x, c.z - playerPos.z);

        if (dPlayer < 2.8 && c.state !== 'claws' && c.state !== 'flee') {
          c.state = 'claws';
          c.timer = 0.28;
          c.yaw = Math.atan2(playerPos.x - c.x, playerPos.z - c.z);
        }

        if (c.timer <= 0) {
          if (c.state === 'claws') {
            c.state = 'flee';
            c.timer = 1.4;
            const ang = Math.atan2(c.z - playerPos.z, c.x - playerPos.x);
            c.dirX = Math.cos(ang);
            c.dirZ = Math.sin(ang);
            // Face sideways relative to travel direction (authentic crab scuttle!)
            c.yaw = Math.atan2(c.dirX, c.dirZ) + Math.PI * 0.5;
          } else if (c.state === 'flee' || c.state === 'scuttle') {
            c.state = 'idle';
            c.timer = 1.5 + (i % 3) * 0.9;
          } else {
            c.state = 'scuttle';
            c.timer = 0.9 + (i % 4) * 0.35;
            const toHomeX = c.homeX - c.x;
            const toHomeZ = c.homeZ - c.z;
            const ang = Math.hypot(toHomeX, toHomeZ) > 5 ? Math.atan2(toHomeZ, toHomeX) : c.phase + elapsed * 1.7;
            c.dirX = Math.cos(ang);
            c.dirZ = Math.sin(ang);
            c.yaw = Math.atan2(c.dirX, c.dirZ) + Math.PI * 0.5;
          }
        }

        const burrowDrop = rainAmount > 0.4 ? -0.10 : 0;
        if ((c.state === 'scuttle' || c.state === 'flee') && rainAmount <= 0.4) {
          const spd = c.state === 'flee' ? 4.2 : 2.1;
          const nx = c.x + c.dirX * spd * dt;
          const nz = c.z + c.dirZ * spd * dt;
          const nh = field.height(nx, nz);
          if (nh > 0.14 && nh < 1.55) {
            c.x = nx;
            c.z = nz;
            c.y = nh;
          } else {
            c.state = 'idle';
            c.timer = 1.0;
          }
        }
        const tilt = c.state === 'claws' ? -0.32 : (c.state === 'scuttle' || c.state === 'flee') ? Math.sin(elapsed * 22 + c.phase) * 0.12 : 0;
        this.dummy.position.set(c.x, c.y + burrowDrop, c.z);
        this.dummy.rotation.set(tilt, c.yaw, 0);
        this.dummy.scale.setScalar(1.0);
        this.dummy.updateMatrix();
        this.crabMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.crabMesh.instanceMatrix.needsUpdate = true;
    }

    // 5. Update glowing cave moths inside 3D cave halls (small delicate wing scale)
    if (this.caveMothMesh) {
      for (let i = 0; i < this.caveMoths.length; i++) {
        const m = this.caveMoths[i];
        const t = elapsed * m.speed + m.phase;
        const mx = m.centerX + Math.cos(t) * m.orbitR;
        const my = m.centerY + Math.sin(t * 2.1) * 0.45;
        const mz = m.centerZ + Math.sin(t) * m.orbitR;
        this.dummy.position.set(mx, my, mz);
        this.dummy.rotation.set(0, -t, 0);
        this.dummy.scale.setScalar(0.58);
        this.dummy.updateMatrix();
        this.caveMothMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.caveMothMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private clearMeshes(): void {
    const meshes = [this.birdMesh, this.butterflyMesh, this.beeMesh, this.fireflyMesh, this.crabMesh, this.caveMothMesh];
    for (const m of meshes) {
      if (!m) continue;
      this.group.remove(m);
      m.geometry.dispose();
      if (m.material !== this.fireflyMat && !Array.isArray(m.material)) {
        m.material.dispose();
      }
    }
    this.birdMesh = null;
    this.birdPhaseAttr = null;
    this.birdFlapAttr = null;
    this.butterflyMesh = null;
    this.beeMesh = null;
    this.fireflyMesh = null;
    this.crabMesh = null;
    this.caveMothMesh = null;
  }

  dispose(): void {
    this.clearMeshes();
    this.fireflyMat.dispose();
  }
}
