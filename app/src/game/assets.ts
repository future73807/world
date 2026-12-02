import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { FaunaRig } from './faunaAI';

/**
 * The model library: Blender-exported prefabs plus any model an AI had Blender
 * build at runtime. Everything is vertex-coloured, flat-shaded geometry; materials
 * are created here so every mesh in the game shares one set of shader patches.
 */
export interface ModelEntry {
  id: string;
  label: string;
  kind: string;
  biomes: string[];
  desc: string;
  tris: number;
  lod1Tris: number | null;
  glow: boolean;
  /** [width, height, depth] in BU */
  size: [number, number, number];
  base: number;
  /** collision cylinder (r, h) or false for walk-through detail */
  /** one cylinder around the origin, or one per foot (an arch stands on two) */
  collide: { r: number; h: number } | { x: number; z: number; r: number; h: number }[] | false;
  material: { roughness?: number; metalness?: number };
  scale: [number, number];
  castShadow: boolean;
  sink: number;
  /** past this distance the far LOD is drawn */
  farCut: number;
  source?: 'prefab' | 'blender';
  /** where the game server serves a Blender-built model from (kept in the save) */
  url?: string;
}

export interface ModelGeos {
  entry: ModelEntry;
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  glowNear: THREE.BufferGeometry | null;
  glowFar: THREE.BufferGeometry | null;
}

export interface LibraryManifest {
  version: number;
  blender?: string;
  generated?: string;
  glb?: string;
  models: Record<string, ModelEntry>;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();

const propUnderwaterUniforms = {
  uTime: { value: 0 },
  uCamY: { value: 6 },
  uSun: { value: 1 },
  uFogCol: { value: new THREE.Color(0x166d85) },
};

export function setPropUnderwaterState(time: number, camY: number, sunStrength: number, fogHex: number) {
  propUnderwaterUniforms.uTime.value = time;
  propUnderwaterUniforms.uCamY.value = camY;
  propUnderwaterUniforms.uSun.value = sunStrength;
  propUnderwaterUniforms.uFogCol.value.setHex(fogHex);
}

interface StyleProfile {
  key: string;
  rim: number;
  trans: number;
  wash: number;
  shadowLift: number;
  planeMix: number;
}

function styleForKind(kind: string, glow: boolean): StyleProfile {
  if (glow) return { key: 'glow', rim: 0.35, trans: 0.2, wash: 0.0, shadowLift: 0.10, planeMix: 0.0 };
  if (kind === 'tree' || kind === 'shrub' || kind === 'plant') {
    return { key: 'foliage', rim: 0.52, trans: 0.44, wash: 0.065, shadowLift: 0.20, planeMix: 0.48 };
  }
  if (kind === 'fauna' || kind === 'prop') {
    return { key: 'fauna', rim: 0.46, trans: 0.08, wash: 0.035, shadowLift: 0.16, planeMix: 0.42 };
  }
  if (kind === 'detail') {
    return { key: 'detail', rim: 0.38, trans: 0.18, wash: 0.045, shadowLift: 0.16, planeMix: 0.35 };
  }
  // rocks, cliffs, landmarks
  return { key: 'stone', rim: 0.26, trans: 0.0, wash: 0.075, shadowLift: 0.15, planeMix: 0.54 };
}

/**
 * Per-instance opacity fade for the camera (`aFade`) plus the stylized painterly
 * look studied from `majo-no-tabitabi`: broad painted light planes, cool sky-tinted
 * shadow fill, sunlit Fresnel rim, foliage back-light translucency, and subtle
 * world-space painterly brush wash (zero high-frequency speckle).
 */
function patchMaterial(m: THREE.MeshStandardMaterial, glow: boolean, style: StyleProfile) {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uStyleA = { value: new THREE.Vector4(style.rim, style.trans, style.wash, style.shadowLift) };
    shader.uniforms.uPlaneMix = { value: style.planeMix };
    shader.uniforms.uUwTime = propUnderwaterUniforms.uTime;
    shader.uniforms.uUwCamY = propUnderwaterUniforms.uCamY;
    shader.uniforms.uUwSun = propUnderwaterUniforms.uSun;
    shader.uniforms.uUwFogCol = propUnderwaterUniforms.uFogCol;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aFade;
varying float vFade;
varying vec3 vPropWorldPos;
varying vec3 vPropWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vFade = aFade;
{
  vec4 propWp = vec4( transformed, 1.0 );
  vec3 propWn = objectNormal;
  #ifdef USE_INSTANCING
    propWp = instanceMatrix * propWp;
    propWn = mat3( instanceMatrix ) * propWn;
  #endif
  vPropWorldPos = ( modelMatrix * propWp ).xyz;
  vPropWorldNormal = normalize( mat3( modelMatrix ) * propWn );
}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec4 uStyleA;
uniform float uPlaneMix;
uniform float uUwTime;
uniform float uUwCamY;
uniform float uUwSun;
uniform vec3 uUwFogCol;
varying float vFade;
varying vec3 vPropWorldPos;
varying vec3 vPropWorldNormal;

float propPainterlyWash( vec3 p ) {
  float w1 = sin( p.x * 0.72 + sin( p.z * 0.58 + p.y * 0.44 ) * 1.4 );
  float w2 = cos( p.z * 1.15 - p.y * 0.85 + sin( p.x * 0.92 ) * 1.1 );
  return ( w1 * 0.62 + w2 * 0.38 );
}

float propCaustic( vec2 p, float t ) {
  vec2 p1 = p * 0.48 + vec2( t * 0.34, -t * 0.21 );
  vec2 p2 = p * 0.64 + vec2( -t * 0.26, t * 0.31 );
  float c1 = abs( sin( p1.x + sin( p1.y * 1.35 + t * 0.65 ) ) + cos( p1.y + cos( p1.x * 1.25 - t * 0.55 ) ) );
  float c2 = abs( sin( p2.x - cos( p2.y * 1.45 - t * 0.72 ) ) + cos( p2.y + sin( p2.x * 1.18 + t * 0.48 ) ) );
  return pow( clamp( 1.0 - min( c1, c2 ) * 0.48, 0.0, 1.0 ), 3.2 );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if ( uStyleA.z > 0.001 ) {
  float wash = propPainterlyWash( vPropWorldPos );
  diffuseColor.rgb *= ( 1.0 + wash * uStyleA.z );
}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 wn = normalize( vPropWorldNormal );
  float upHem = clamp( wn.y * 0.5 + 0.5, 0.0, 1.0 );
  #if NUM_DIR_LIGHTS > 0
    vec3 sunL = directionalLights[ 0 ].direction;
    vec3 sunCol = directionalLights[ 0 ].color;
    float rawNdl = dot( geometryNormal, sunL );
    float posNdl = clamp( rawNdl, 0.0, 1.0 );
    float directMag = dot( reflectedLight.directDiffuse, vec3( 0.3333 ) );
    float albMag = max( 0.04, dot( diffuseColor.rgb, vec3( 0.3333 ) ) );
    float litK = clamp( directMag / ( albMag * 0.55 ), 0.0, 1.0 );

    if ( uPlaneMix > 0.001 ) {
      // Broad painted light planes (majo-no-tabitabi veilhook.js formula)
      float planes = 0.28 + 0.32 * smoothstep( 0.14, 0.34, posNdl ) + 0.40 * smoothstep( 0.56, 0.80, posNdl );
      float smoothInc = 0.18 + 0.82 * posNdl;
      float ratio = clamp( mix( 1.0, planes / max( 0.18, smoothInc ), uPlaneMix ), 0.68, 1.38 );
      reflectedLight.directDiffuse *= ratio;
    }

    // Cool sky-tinted shadow fill so undersides stay airy and painterly
    vec3 coolShadow = vec3( 0.42, 0.58, 0.82 ) * diffuseColor.rgb * ( uStyleA.w * ( 1.0 - litK * 0.85 ) * ( 0.45 + 0.55 * upHem ) );
    reflectedLight.indirectDiffuse += coolShadow;

    // Warm sunlit Fresnel rim (harmonizes world props with the luminous slime)
    float ndv = clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
    float fres = pow( 1.0 - ndv, 3.2 );
    float sunAlign = clamp( rawNdl * 0.55 + 0.58, 0.0, 1.0 );
    vec3 rimTint = mix( diffuseColor.rgb, vec3( 1.0, 0.97, 0.88 ), 0.42 );
    reflectedLight.directDiffuse += sunCol * rimTint * ( uStyleA.x * fres * sunAlign * ( 0.32 + 0.68 * litK ) * 0.26 );

    // Foliage back-light translucency
    if ( uStyleA.y > 0.001 ) {
      float backDot = clamp( dot( -geometryViewDir, sunL ), 0.0, 1.0 );
      float bt = backDot * backDot * backDot;
      float wrapMask = clamp( 0.78 - rawNdl * 0.5, 0.0, 1.0 );
      reflectedLight.directDiffuse += sunCol * diffuseColor.rgb * ( uStyleA.y * ( 0.22 + 0.78 * bt ) * wrapMask * ( 0.45 + 0.55 * litK ) * 0.26 );
    }
  #endif

  // Submerged corals, boulders, and arches catch dancing underwater caustics
  if ( vPropWorldPos.y < 0.05 ) {
    float sub = smoothstep( 0.05, -0.22, vPropWorldPos.y );
    float depth = max( 0.0, -vPropWorldPos.y );
    float cWeb = propCaustic( vPropWorldPos.xz, uUwTime );
    float upMask = clamp( wn.y * 0.65 + 0.45, 0.0, 1.0 );
    reflectedLight.directDiffuse += vec3( 0.44, 0.92, 0.95 ) * cWeb * upMask * exp( -depth * 0.14 ) * ( 0.3 + 0.7 * uUwSun ) * sub * 0.44;
  }
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if ( vFade < 0.02 ) discard;
diffuseColor.a *= vFade;
if ( uUwCamY < 0.0 ) {
  float uwDist = length( cameraPosition - vPropWorldPos );
  float uwFog = smoothstep( 4.0, 44.0, uwDist );
  outgoingLight = mix( outgoingLight, uUwFogCol, uwFog * 0.88 );
}
#include <opaque_fragment>`,
      );

    if (glow) {
      // the glowing parts carry their own light colour in the vertex colour
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 totalEmissiveRadiance = emissive;',
        'vec3 totalEmissiveRadiance = emissive * vColor.rgb;',
      );
    }
  };
  m.customProgramCacheKey = () => (glow ? `mist-glow-${style.key}-uw1` : `mist-painterly-${style.key}-uw1`);
}

export function materialFor(entry: ModelEntry, glow: boolean): THREE.MeshStandardMaterial {
  const style = styleForKind(entry.kind, glow);
  const mat = entry.material ?? {};
  const rough = glow ? 0.55 : entry.kind === 'tree' || entry.kind === 'shrub' || entry.kind === 'plant'
    ? Math.max(0.78, mat.roughness ?? 0.86)
    : mat.roughness ?? 0.84;
  const metal = glow ? 0 : mat.metalness ?? 0;
  const key = `${glow ? 'g' : 'b'}:${style.key}:${rough}:${metal}`;
  let m = matCache.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    roughness: rough,
    metalness: metal,
    // blades and fronds are single-surface ribbons
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    forceSinglePass: true,
    // The mist wall owns the frontier; distance fog must not wash out authored prop colours.
    fog: false,
  });
  if (glow) {
    m.emissive = new THREE.Color(0xffffff);
    m.emissiveIntensity = 0.92;
  }
  patchMaterial(m, glow, style);
  matCache.set(key, m);
  return m;
}

const faunaMatCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Animated wildlife material: preserves the exact painterly shading & `aFade`
 * camera fade of `materialFor()`, while adding per-instance GPU skeletal
 * vertex deformation driven by `aAnim` (phase, moveAmp, eatBlend, sleepBlend)
 * and `aAnim2` (headYaw, tailAmp, breathPhase, alertBlend).
 */
export function materialForFauna(entry: ModelEntry, rig: FaunaRig, glow: boolean): THREE.MeshStandardMaterial {
  const style = styleForKind(entry.kind, glow);
  const rough = glow ? 0.55 : entry.material.roughness ?? 0.84;
  const metal = glow ? 0 : entry.material.metalness ?? 0;
  const key = `fauna:${entry.id}:${glow ? 'g' : 'b'}:${rough}:${metal}`;
  const cached = faunaMatCache.get(key);
  if (cached) return cached;

  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    roughness: rough,
    metalness: metal,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    forceSinglePass: true,
    fog: false,
  });
  if (glow) {
    m.emissive = new THREE.Color(0xffffff);
    m.emissiveIntensity = 0.92;
  }

  m.onBeforeCompile = (shader) => {
    shader.uniforms.uStyleA = { value: new THREE.Vector4(style.rim, style.trans, style.wash, style.shadowLift) };
    shader.uniforms.uPlaneMix = { value: style.planeMix };
    shader.uniforms.uRigA = { value: new THREE.Vector4(rig.hipY, rig.frontLegZ, rig.rearLegZ, rig.halfW) };
    shader.uniforms.uRigB = { value: new THREE.Vector4(rig.neckY, rig.neckZ, rig.headMaxZ, rig.tailZ) };
    shader.uniforms.uRigC = { value: new THREE.Vector4(rig.bodyH, rig.legTuckDrop, rig.eatDipRad, rig.sleepCurl) };
    shader.uniforms.uRigMode = { value: rig.mode };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aFade;
attribute vec4 aAnim;
attribute vec4 aAnim2;
uniform vec4 uRigA;
uniform vec4 uRigB;
uniform vec4 uRigC;
uniform float uRigMode;
varying float vFade;
varying vec3 vPropWorldPos;
varying vec3 vPropWorldNormal;

vec3 faunaRotX( vec3 v, float a ) {
  float c = cos( a );
  float s = sin( a );
  return vec3( v.x, v.y * c - v.z * s, v.y * s + v.z * c );
}
vec3 faunaRotY( vec3 v, float a ) {
  float c = cos( a );
  float s = sin( a );
  return vec3( v.x * c + v.z * s, v.y, -v.x * s + v.z * c );
}
vec3 faunaRotZ( vec3 v, float a ) {
  float c = cos( a );
  float s = sin( a );
  return vec3( v.x * c - v.y * s, v.x * s + v.y * c, v.z );
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
{
  float fHipY = uRigA.x;
  float fNeckY = uRigB.x;
  float fNeckZ = uRigB.y;
  float fHeadMaxZ = uRigB.z;
  float fTailZ = uRigB.w;
  float fBodyH = uRigC.x;
  float fEatDip = uRigC.z;
  float fSpanZ = max( 0.25, fHeadMaxZ - fTailZ );
  float fEatW = aAnim.z;
  float fSleepW = aAnim.w;
  float fHeadYaw = aAnim2.x;
  float fBreathPh = aAnim2.z;
  float fNeckMask = smoothstep( fNeckZ - 0.08 * fSpanZ, fNeckZ + 0.14 * fSpanZ, position.z )
                  * smoothstep( fHipY - 0.08 * fBodyH, fNeckY + 0.04 * fBodyH, position.y );
  if ( fNeckMask > 0.001 ) {
    float nPitch = fEatDip * fEatW * ( uRigMode > 0.5 && uRigMode < 1.5
      ? ( 0.35 + 0.65 * pow( max( 0.0, sin( fBreathPh * 4.4 ) ), 2.2 ) )
      : ( 0.92 + 0.08 * sin( fBreathPh * 4.8 ) ) )
      + 0.45 * fSleepW;
    objectNormal = normalize( faunaRotY( faunaRotX( objectNormal, nPitch * fNeckMask ), fHeadYaw * fNeckMask ) );
  }
}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vFade = aFade;
{
  float fPhase = aAnim.x;
  float fMove = aAnim.y;
  float fEat = aAnim.z;
  float fSleep = aAnim.w;
  float fHeadYaw = aAnim2.x;
  float fTailAmp = aAnim2.y;
  float fBreathPh = aAnim2.z;
  float fAlert = aAnim2.w;

  float hipY = uRigA.x;
  float frontZ = uRigA.y;
  float rearZ = uRigA.z;
  float halfW = uRigA.w;
  float neckY = uRigB.x;
  float neckZ = uRigB.y;
  float headMaxZ = uRigB.z;
  float tailZ = uRigB.w;
  float bodyH = uRigC.x;
  float tuckDrop = uRigC.y;
  float eatDip = uRigC.z;
  float sleepCurl = uRigC.w;

  float spanZ = max( 0.22, headMaxZ - tailZ );
  float midZ = 0.5 * ( frontZ + rearZ );
  float awake = clamp( 1.0 - fSleep * 1.15, 0.0, 1.0 );
  vec3 orig = transformed;
  vec3 p = transformed;

  // Smooth anatomical region masks (continuous -> zero mesh seams)
  float legMask = smoothstep( hipY + 0.06 * bodyH, hipY - 0.11 * bodyH, orig.y );
  float footTip = smoothstep( hipY * 0.72, 0.0, orig.y );
  float frontSide = smoothstep( midZ - 0.07 * spanZ, midZ + 0.07 * spanZ, orig.z );
  float leftSide = smoothstep( -0.015, 0.015, orig.x );
  float neckMask = smoothstep( neckZ - 0.08 * spanZ, neckZ + 0.15 * spanZ, orig.z )
                 * smoothstep( hipY - 0.08 * bodyH, neckY + 0.04 * bodyH, orig.y );
  float tailMask = smoothstep( tailZ + 0.07 * spanZ, tailZ - 0.15 * spanZ, orig.z )
                 * smoothstep( hipY * 0.35, hipY * 0.92, orig.y );
  float torsoMask = clamp( 1.0 - legMask * 0.85, 0.0, 1.0 );

  // 1. Locomotion: species-tailored leg striding, galloping, wing-flapping & frog leaping
  if ( uRigMode < 0.5 ) {
    // QUADRUPEDS (deer, fox, cow, cat, hedgehog)
    float runMix = smoothstep( 0.78, 1.24, fMove );
    float strideAmp = clamp( fMove, 0.0, 1.45 ) * 0.52 * awake;

    // Walk/trot: diagonal legs paired (FL+RR, FR+RL). Gallop: front pair vs rear pair!
    float phWalk = fPhase
      + ( 1.0 - leftSide ) * 3.14159 * frontSide
      + leftSide * 3.14159 * ( 1.0 - frontSide )
      + ( 1.0 - frontSide ) * 0.35;
    float phGallop = fPhase
      + ( 1.0 - frontSide ) * 2.55
      + ( 1.0 - leftSide ) * 0.42;

    float swingSin = mix( sin( phWalk ), sin( phGallop ), runMix );
    float swingCos = mix( cos( phWalk ), cos( phGallop ), runMix );
    float legAng = -swingSin * strideAmp;

    // Sleep leg fold: front legs fold back (+), rear legs fold forward (-) neatly under belly
    float foldAng = mix( -1.08, 1.08, frontSide ) * fSleep;
    float totalLegAng = ( legAng + foldAng ) * legMask;

    if ( abs( totalLegAng ) > 0.0005 || fSleep > 0.001 ) {
      float pivotZ = mix( rearZ, frontZ, frontSide );
      vec3 pivot = vec3( orig.x, hipY, pivotZ );
      vec3 rel = p - pivot;
      rel = faunaRotX( rel, totalLegAng );
      p = pivot + rel;
      // Lift hoof/paw cleanly over grass during forward reach
      p.y += max( 0.0, swingCos ) * 0.17 * hipY * clamp( fMove, 0.0, 1.4 ) * footTip * awake;
      // Tuck folded legs snug against belly when sleeping
      p.y = mix( p.y, hipY * 0.84, fSleep * 0.68 * legMask );
    }

    // Dynamic spine arch & flex while bounding/running
    float zNorm = clamp( ( orig.z - midZ ) / max( 0.2, 0.5 * spanZ ), -1.0, 1.0 );
    float arch = sin( fPhase + 0.55 ) * ( 1.0 - zNorm * zNorm ) * 0.065 * bodyH * runMix * torsoMask * awake;
    p.y += arch;
    p.z += cos( fPhase + 0.55 ) * zNorm * 0.035 * spanZ * runMix * torsoMask * awake;

    // Subtle stable grazing stance widening on front legs
    p.x += sign( orig.x ) * 0.06 * halfW * fEat * frontSide * footTip;
  } else if ( uRigMode < 1.5 ) {
    // BIPEDAL BIRD (chicken)
    float phLeg = fPhase + ( 1.0 - leftSide ) * 3.14159;
    float legAng = -sin( phLeg ) * clamp( fMove, 0.0, 1.4 ) * 0.62 * awake + 0.95 * fSleep;
    if ( legMask > 0.001 ) {
      vec3 pivot = vec3( orig.x, hipY, frontZ );
      p = pivot + faunaRotX( p - pivot, legAng * legMask );
      p.y += max( 0.0, cos( phLeg ) ) * 0.24 * hipY * clamp( fMove, 0.0, 1.4 ) * footTip * awake;
      p.y = mix( p.y, hipY * 0.82, fSleep * 0.72 * legMask );
    }
    // Classic chicken head-bob on walk/run
    p.z += sin( fPhase * 2.0 ) * 0.032 * clamp( fMove, 0.0, 1.3 ) * neckMask * awake;

    // Excited wing flapping when running or fleeing!
    float wingMask = smoothstep( halfW * 0.36, halfW * 0.68, abs( orig.x ) )
                   * smoothstep( hipY * 0.9, hipY * 1.35, orig.y )
                   * ( 1.0 - smoothstep( neckY + 0.04, neckY + 0.13, orig.y ) );
    float flapAmp = smoothstep( 0.72, 1.22, fMove ) * awake;
    if ( wingMask > 0.001 && flapAmp > 0.001 ) {
      float sideSign = orig.x >= 0.0 ? 1.0 : -1.0;
      vec3 wPivot = vec3( sideSign * halfW * 0.36, hipY + 0.10, 0.0 );
      float flapAng = ( 0.22 + 0.72 * sin( fPhase * 2.3 ) ) * flapAmp * wingMask * sideSign;
      p = wPivot + faunaRotZ( p - wPivot, flapAng );
    }
  } else {
    // AMPHIBIAN (frog): explosive hind-leg stretch on leap + throat croak pulse
    float leap = max( 0.0, sin( fPhase ) ) * clamp( fMove, 0.0, 1.35 ) * awake;
    float crouch = max( 0.0, -sin( fPhase ) ) * clamp( fMove, 0.0, 1.1 ) * awake;
    float rearLimb = smoothstep( 0.02, -0.04, orig.z );
    p.z -= leap * 0.088 * rearLimb;
    p.y -= leap * 0.024 * rearLimb;
    p.z += leap * 0.024 * ( 1.0 - rearLimb );
    // Pre-jump crouch squash
    p.y *= ( 1.0 - crouch * 0.14 );
    p.x *= ( 1.0 + crouch * 0.09 );
    // Croaking throat puff while idle/resting
    float throatMask = smoothstep( 0.01, 0.07, orig.z ) * smoothstep( 0.08, 0.02, orig.y );
    float croak = pow( max( 0.0, sin( fBreathPh * 2.8 ) ), 3.0 ) * ( 1.0 - clamp( fMove, 0.0, 1.0 ) ) * awake;
    p.y -= croak * 0.014 * throatMask;
    p.x *= ( 1.0 + croak * 0.16 * throatMask );
  }

  // 2. Neck & Head: grazing/pecking dip, chewing bob, curious look, alert perk & sleep head-tuck
  if ( neckMask > 0.001 ) {
    vec3 nPivot = vec3( 0.0, neckY, neckZ );
    float eatAngle = 0.0;
    if ( uRigMode > 0.5 && uRigMode < 1.5 ) {
      // Chicken crisp rhythmic pecking motion
      float peckBeat = pow( max( 0.0, sin( fBreathPh * 4.4 ) ), 2.2 );
      float peckBurst = 0.55 + 0.45 * sin( fBreathPh * 1.35 );
      eatAngle = eatDip * fEat * ( 0.25 + 0.75 * peckBeat * peckBurst );
    } else {
      // Quadruped/frog deep grazing dip + gentle chewing rhythm
      float chew = sin( fBreathPh * 4.8 ) * 0.09 + sin( fBreathPh * 1.9 ) * 0.05;
      eatAngle = ( eatDip + chew ) * fEat;
    }
    float runBob = -sin( fPhase + 0.7 ) * 0.13 * clamp( fMove, 0.0, 1.4 ) * awake;
    float alertLift = -0.18 * fAlert * awake * ( 1.0 - fEat * 0.7 );
    float sleepRest = 0.54 * fSleep;
    float headPitch = ( eatAngle + runBob + alertLift + sleepRest ) * neckMask;

    float headTurn = ( fHeadYaw + 0.28 * fSleep ) * neckMask;
    vec3 nRel = p - nPivot;
    nRel = faunaRotX( nRel, headPitch );
    nRel = faunaRotY( nRel, headTurn );
    p = nPivot + nRel;
  }

  // 3. Tail: lively wagging/swishing, gallop bounce, and cozy curl-wrap while sleeping
  if ( tailMask > 0.001 ) {
    vec3 tPivot = vec3( 0.0, max( hipY * 0.92, neckY * 0.62 ), tailZ );
    float wagSpeed = mix( 2.4, 5.8, clamp( fTailAmp * 0.65, 0.0, 1.0 ) );
    float tailYaw = sin( fBreathPh * wagSpeed + fPhase * 0.4 ) * 0.34 * fTailAmp * awake
                  + 0.92 * fSleep;
    float tailPitch = ( -0.16 * clamp( fMove, 0.0, 1.3 ) * awake + sin( fPhase * 2.0 ) * 0.12 * clamp( fMove, 0.0, 1.2 ) * awake )
                    + 0.34 * fSleep;
    vec3 tRel = p - tPivot;
    tRel = faunaRotX( tRel, tailPitch * tailMask );
    tRel = faunaRotY( tRel, tailYaw * tailMask );
    p = tPivot + tRel;
  }

  // 4. Cozy sleeping spine curl, peaceful breathing ribcage motion & settling onto grass
  float zSleep = clamp( ( orig.z - midZ ) / max( 0.2, 0.5 * spanZ ), -1.0, 1.0 );
  p.x += ( zSleep * zSleep - 0.35 ) * sleepCurl * fSleep;

  float breathWave = sin( fBreathPh * 1.45 );
  float breathAmp = mix( 0.012, 0.036, fSleep ) * torsoMask;
  p.y += breathWave * breathAmp * bodyH;
  p.x *= ( 1.0 + breathWave * breathAmp * 0.85 );

  // Settle belly gently onto the meadow when sleeping, never sinking below terrain
  p.y -= tuckDrop * fSleep;
  p.y = max( p.y, mix( -0.02, 0.008, fSleep ) );

  transformed = p;

  vec4 propWp = vec4( transformed, 1.0 );
  vec3 propWn = objectNormal;
  #ifdef USE_INSTANCING
    propWp = instanceMatrix * propWp;
    propWn = mat3( instanceMatrix ) * propWn;
  #endif
  vPropWorldPos = ( modelMatrix * propWp ).xyz;
  vPropWorldNormal = normalize( mat3( modelMatrix ) * propWn );
}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec4 uStyleA;
uniform float uPlaneMix;
varying float vFade;
varying vec3 vPropWorldPos;
varying vec3 vPropWorldNormal;

float propPainterlyWash( vec3 p ) {
  float w1 = sin( p.x * 0.72 + sin( p.z * 0.58 + p.y * 0.44 ) * 1.4 );
  float w2 = cos( p.z * 1.15 - p.y * 0.85 + sin( p.x * 0.92 ) * 1.1 );
  return ( w1 * 0.62 + w2 * 0.38 );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if ( uStyleA.z > 0.001 ) {
  float wash = propPainterlyWash( vPropWorldPos );
  diffuseColor.rgb *= ( 1.0 + wash * uStyleA.z );
}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  vec3 wn = normalize( vPropWorldNormal );
  float upHem = clamp( wn.y * 0.5 + 0.5, 0.0, 1.0 );
  #if NUM_DIR_LIGHTS > 0
    vec3 sunL = directionalLights[ 0 ].direction;
    vec3 sunCol = directionalLights[ 0 ].color;
    float rawNdl = dot( geometryNormal, sunL );
    float posNdl = clamp( rawNdl, 0.0, 1.0 );
    float directMag = dot( reflectedLight.directDiffuse, vec3( 0.3333 ) );
    float albMag = max( 0.04, dot( diffuseColor.rgb, vec3( 0.3333 ) ) );
    float litK = clamp( directMag / ( albMag * 0.55 ), 0.0, 1.0 );

    if ( uPlaneMix > 0.001 ) {
      float planes = 0.28 + 0.32 * smoothstep( 0.14, 0.34, posNdl ) + 0.40 * smoothstep( 0.56, 0.80, posNdl );
      float smoothInc = 0.18 + 0.82 * posNdl;
      float ratio = clamp( mix( 1.0, planes / max( 0.18, smoothInc ), uPlaneMix ), 0.68, 1.38 );
      reflectedLight.directDiffuse *= ratio;
    }

    vec3 coolShadow = vec3( 0.42, 0.58, 0.82 ) * diffuseColor.rgb * ( uStyleA.w * ( 1.0 - litK * 0.85 ) * ( 0.45 + 0.55 * upHem ) );
    reflectedLight.indirectDiffuse += coolShadow;

    float ndv = clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
    float fres = pow( 1.0 - ndv, 3.2 );
    float sunAlign = clamp( rawNdl * 0.55 + 0.58, 0.0, 1.0 );
    vec3 rimTint = mix( diffuseColor.rgb, vec3( 1.0, 0.97, 0.88 ), 0.42 );
    reflectedLight.directDiffuse += sunCol * rimTint * ( uStyleA.x * fres * sunAlign * ( 0.32 + 0.68 * litK ) * 0.26 );
  #endif
}`,
      )
      .replace('#include <opaque_fragment>', 'if ( vFade < 0.02 ) discard;\ndiffuseColor.a *= vFade;\n#include <opaque_fragment>');

    if (glow) {
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 totalEmissiveRadiance = emissive;',
        'vec3 totalEmissiveRadiance = emissive * vColor.rgb;',
      );
    }
  };
  m.customProgramCacheKey = () => `mist-fauna-${entry.id}-${glow ? 'g' : 'b'}`;
  faunaMatCache.set(key, m);
  return m;
}

/**
 * GLB colour attribute -> float rgb. `getX()` & co. already return denormalised
 * 0..1 values for normalised integer attributes, so nothing is scaled here:
 * dividing again turned every vertex colour into near-zero (black) models.
 */
function rgbAttribute(src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const col = src as THREE.BufferAttribute;
  if (col.itemSize === 3 && col.array instanceof Float32Array && !col.normalized) return col;
  const out = new Float32Array(col.count * 3);
  for (let i = 0; i < col.count; i++) {
    out[i * 3] = col.getX(i);
    out[i * 3 + 1] = col.getY(i);
    out[i * 3 + 2] = col.getZ(i);
  }
  return new THREE.BufferAttribute(out, 3);
}

/**
 * Keep position, authored smooth/crease normal, colour and index for the
 * instanced renderer. Falls back to computed vertex normals if a generated
 * asset omits them.
 */
function slim(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos = src.getAttribute('position');
  geo.setAttribute('position', new THREE.BufferAttribute(pos.array as Float32Array, pos.itemSize));
  const nrm = src.getAttribute('normal');
  if (nrm) {
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm.array as Float32Array, nrm.itemSize));
  }
  const col = src.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (col) geo.setAttribute('color', rgbAttribute(col));
  geo.setIndex(src.index ? src.index : null);
  if (!nrm) geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class AssetLibrary {
  readonly models = new Map<string, ModelGeos>();
  manifest: LibraryManifest = { version: 0, models: {} };
  private loader = new GLTFLoader();
  private loading = new Map<string, Promise<ModelGeos>>();

  get(id: string): ModelGeos | undefined {
    return this.models.get(id);
  }

  /** Short catalog for the AI prompt: what already exists and what it looks like. */
  catalog(): { id: string; label: string; kind: string; biomes: string[]; desc: string; tris: number }[] {
    return Object.values(this.manifest.models).map((m) => ({ id: m.id, label: m.label, kind: m.kind, biomes: m.biomes, desc: m.desc, tris: m.tris }));
  }

  async loadPrefabs(url = '/models/prefabs.glb', manifestUrl = '/models/prefabs.json'): Promise<number> {
    // The library is regenerated by the Blender pipeline and by the CC0 merge, but both
    // files keep fixed names, so any cache layer can hand back a stale copy. A stale
    // manifest is worse than a slow load: every id the new world references is skipped as
    // "missing", which the player sees as props vanishing. Cache-bust on a build-stamped
    // query so a reload always sees the library that is actually on disk.
    const stamp = `?v=${__BUILD_STAMP__}`;
    const [gltf, man] = await Promise.all([
      this.loader.loadAsync(url + stamp),
      fetch(manifestUrl + stamp, { cache: 'no-store' }).then((r) => r.json() as Promise<LibraryManifest>),
    ]);
    this.manifest = man;
    const byName = new Map<string, THREE.BufferGeometry[]>();
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const list = byName.get(mesh.name) || [];
      list.push(mesh.geometry);
      byName.set(mesh.name, list);
    });
    let n = 0;
    for (const id of Object.keys(man.models)) {
      // a model may be nothing but light (the frost crystal landmark): no main mesh
      if (!byName.has(id) && !byName.has(id + '__glow')) continue;
      this.models.set(id, this.combine(man.models[id], byName));
      n++;
    }
    return n;
  }

  private combine(entry: ModelEntry, byName: Map<string, THREE.BufferGeometry[]>): ModelGeos {
    const pick = (name: string) => {
      const g = byName.get(name);
      return g && g.length ? slim(g[0]) : null;
    };
    const fallbackFirst = () => {
      for (const [k, g] of byName) {
        if (!k.includes('__lod1') && !k.includes('_LOD1') && !k.includes('glow') && g.length) return slim(g[0]);
      }
      return null;
    };
    const near = pick(entry.id) ?? pick(entry.id + '_LOD0') ?? fallbackFirst();
    const far = pick(entry.id + '__lod1') ?? pick(entry.id + '_LOD1');
    const glowNear = pick(entry.id + '__glow') ?? pick(entry.id + '_glow_LOD0');
    const glowFar = pick(entry.id + '__glow__lod1') ?? pick(entry.id + '_glow_LOD1') ?? glowNear;
    return {
      entry,
      near: near ?? new THREE.BufferGeometry(),
      far: far ?? near ?? new THREE.BufferGeometry(),
      glowNear,
      glowFar,
    };
  }

  /**
   * A model Blender built for an AI-designed region (served by the game server).
   * Loading the same address again is a no-op, so every tile may list its models.
   */
  async loadGenerated(entry: ModelEntry, url: string): Promise<ModelGeos> {
    const pending = this.loading.get(entry.id);
    if (pending) return pending;
    const have = this.models.get(entry.id);
    if (have && this.manifest.models[entry.id]?.url === url) return have;
    const stored: ModelEntry = { ...entry, url };
    const p = this.loader
      .loadAsync(url)
      .then((gltf) => {
        const byName = new Map<string, THREE.BufferGeometry[]>();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh && mesh.geometry) byName.set(mesh.name, [mesh.geometry]);
        });
        const g = this.combine(entry, byName);
        if (!g.near.attributes.position && !g.glowNear) throw new Error(`模型文件里没有「${entry.id}」的网格`);
        this.manifest.models[entry.id] = stored;
        this.models.set(entry.id, g);
        this.loading.delete(entry.id);
        return g;
      })
      .catch((e: unknown) => {
        // a failed load must not be remembered, or the model could never be fetched again
        this.loading.delete(entry.id);
        throw e;
      });
    this.loading.set(entry.id, p);
    return p;
  }

  /** The birth-island terrain as Blender exported it: chunk meshes keyed "cx,cz". */
  async loadTerrain(url: string): Promise<Map<string, THREE.BufferGeometry>> {
    const gltf = await this.loader.loadAsync(url);
    const out = new Map<string, THREE.BufferGeometry>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry && /^Chunk_-?\d+_-?\d+$/.test(mesh.name)) {
        const g = new THREE.BufferGeometry();
        const pos = mesh.geometry.getAttribute('position');
        g.setAttribute('position', new THREE.BufferAttribute(pos.array as Float32Array, 3));
        const col = mesh.geometry.getAttribute('color');
        if (col) g.setAttribute('color', rgbAttribute(col));
        g.setIndex(mesh.geometry.index ? mesh.geometry.index : null);
        // key "cx,cz" — the same spelling buildWorld() looks chunks up by
        g.name = mesh.name.replace('Chunk_', '').replace('_', ',');
        out.set(g.name, g);
      }
    });
    return out;
  }

  dispose() {
    for (const g of this.models.values()) {
      g.near.dispose();
      if (g.far !== g.near) g.far.dispose();
      g.glowNear?.dispose();
      g.glowFar?.dispose();
    }
    this.models.clear();
  }
}
