// The simulation's own objects in the 3D scene (map/sim.ts decides what they show):
//   piles       under each building, one cylinder per pile; a dry pile head is a second, coloured piece on top
//   table       the groundwater as one sheet under the city, piles poking through it where their heads are dry
//   soil        a veil over the street, so what is under it reads as underground
//   flood       water standing on the street: a sheet whose height is the water depth at each point
//   rain        streaks falling around the view while it rains
// Everything is lit and hazed like the buildings (the same shared uniforms) and is built in the layer's local frame
// (x east, y south, z up, metres). The data comes in plain typed arrays, so the map's own bundle never needs three.js.
import * as THREE from 'three';
import type { Map as MapLibreMap } from 'maplibre-gl';

type Mode = 'light' | 'dark';

/** one pile piece: x, y, top z, bottom z, r, g, b (0..1) */
export const PILE_STRIDE = 7;
/** one beam (the wood on the pile heads, along a wall): x1, y1, x2, y2, z, r, g, b */
export const BEAM_STRIDE = 8;

/** a regular grid of heights: (nx + 1) × (ny + 1) vertices from (x0, y0), `cell` metres apart; NaN = no surface there */
export interface Grid { x0: number; y0: number; cell: number; nx: number; ny: number; z: Float32Array }

const LOOK: Record<Mode, { soil: string; soilAlpha: number; table: string; flood: [string, string]; rain: string }> = {
  light: { soil: '#5C4E3E', soilAlpha: 0.26, table: '#2F8FE8', flood: ['#7CC3F0', '#1F64B5'], rain: '#5A7EA6' },
  dark: { soil: '#140F0B', soilAlpha: 0.4, table: '#4DA8FF', flood: ['#5FB4F5', '#1E5FB0'], rain: '#B9D2F0' },
};

const LIT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  vec3 lit(vec3 albedo, vec3 n, float depth) {
    float sun = max(dot(n, uSunDir), 0.0);
    vec3 ambient = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * n.z);
    vec3 col = albedo * (ambient + uSunColor * sun);
    return mix(col, uFogColor, smoothstep(uFogNear, uFogFar, depth) * 0.92);
  }`;

// piles: a unit cylinder (radius 1, z from -1 to 0) scaled per instance in z; its radius follows the zoom (uPileR), as
// a real pile (some 25 cm) would be thinner than a pixel from most heights
const PILE_VERTEX = /* glsl */ `
  uniform float uPileR;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vDepth;
  varying float vZ;
  void main() {
    vec3 local = vec3(position.xy * uPileR, position.z);
    vec4 p = instanceMatrix * vec4(local, 1.0);
    vNormal = normalize(vec3(normal.xy, normal.z * 0.3));
    vColor = instanceColor;
    vZ = p.z;
    gl_Position = projectionMatrix * modelViewMatrix * p;
    vDepth = gl_Position.w;
  }`;
// beams: a unit box (x from 0 to 1 along the wall, 1 wide, 1 high, centred on z = 0) placed and scaled per instance
const BEAM_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vDepth;
  varying float vZ;
  void main() {
    vec4 p = instanceMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(instanceMatrix) * normal);
    vColor = instanceColor;
    vZ = p.z;
    gl_Position = projectionMatrix * modelViewMatrix * p;
    vDepth = gl_Position.w;
  }`;
const PILE_FRAGMENT = /* glsl */ `${LIT}
  uniform vec3 uSoil;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vDepth;
  varying float vZ;
  void main() {
    vec3 col = lit(vColor, normalize(vNormal), vDepth);
    // deeper down, the soil swallows the colour
    col = mix(col, uSoil, smoothstep(2.0, 16.0, -vZ) * 0.6);
    gl_FragColor = vec4(col, 1.0);
  }`;

const SOIL_VERTEX = /* glsl */ `
  varying float vDepth;
  varying vec2 vXY;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vXY = w.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vDepth = gl_Position.w;
  }`;
const SOIL_FRAGMENT = /* glsl */ `
  uniform vec3 uSoil;
  uniform float uAlpha;
  uniform vec2 uCentre;
  uniform float uRadius;
  varying float vDepth;
  varying vec2 vXY;
  void main() {
    float edge = 1.0 - smoothstep(uRadius * 0.7, uRadius, distance(vXY, uCentre));
    gl_FragColor = vec4(uSoil, uAlpha * edge);
  }`;

// a height grid: the groundwater table (flat colour, see-through) or water on the street (deeper = darker)
const GRID_VERTEX = /* glsl */ `
  attribute float depth;
  uniform float uKind;
  uniform float uTime;
  varying float vD;
  varying float vDepth;
  varying vec2 vXY;
  void main() {
    vec3 p = position;
    vD = depth;
    vXY = p.xy;
    // a slow swell on standing water
    if (uKind > 0.5) p.z += 0.04 * sin(p.x * 0.35 + uTime * 1.3) * sin(p.y * 0.31 + uTime * 1.1) * step(0.02, depth);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    vDepth = gl_Position.w;
  }`;
const GRID_FRAGMENT = /* glsl */ `
  uniform float uKind;
  uniform float uTime;
  uniform vec3 uShallow;
  uniform vec3 uDeep;
  uniform float uAlpha;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying float vD;
  varying float vDepth;
  varying vec2 vXY;
  void main() {
    if (!(vD == vD)) discard;
    vec3 col; float a;
    if (uKind > 0.5) {
      if (vD < 0.01) discard;
      float k = smoothstep(0.0, 0.6, vD);
      col = mix(uShallow, uDeep, k);
      float glint = pow(max(0.0, sin(vXY.x * 0.9 + uTime * 2.0) * sin(vXY.y * 0.8 - uTime * 1.7)), 12.0);
      col += glint * 0.35;
      a = uAlpha * (0.55 + 0.45 * smoothstep(0.0, 0.12, vD));
    } else {
      // the water table: a soft grid of lines makes it read as a surface
      vec2 g = abs(fract(vXY / 8.0) - 0.5);
      float line = 1.0 - smoothstep(0.0, 0.05, min(g.x, g.y));
      col = mix(uDeep, uShallow, line * 0.7);
      a = uAlpha * (0.75 + 0.25 * line);
    }
    col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, vDepth) * 0.92);
    gl_FragColor = vec4(col, a);
  }`;

const RAIN_VERTEX = /* glsl */ `
  attribute vec4 seed;
  uniform float uTime;
  uniform vec2 uCentre;
  uniform float uBox;
  varying float vA;
  void main() {
    float fall = mod(seed.z * 140.0 - uTime * 38.0, 140.0);
    vec3 p = vec3(uCentre + (seed.xy - 0.5) * uBox, fall + seed.w * 2.6);
    vA = 1.0 - smoothstep(90.0, 140.0, fall);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const RAIN_FRAGMENT = /* glsl */ `
  uniform vec3 uRain;
  uniform float uIntensity;
  varying float vA;
  void main() { gl_FragColor = vec4(uRain, 0.42 * vA * uIntensity); }`;

const RAIN_DROPS = 6000;

function colorVec(hex: string) { const c = new THREE.Color(hex); return new THREE.Vector3(c.r, c.g, c.b); }

/** a unit pile: radius 1, from z = 0 down to z = -1, with a cap on top */
function pileGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, 1, 7, 1, false);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -0.5);
  return g;
}

export class SimScene {
  group = new THREE.Group();
  private piles: THREE.InstancedMesh | null = null;
  private pileGeometry = pileGeometry();
  private pileMaterial: THREE.ShaderMaterial;
  private beams: THREE.InstancedMesh | null = null;
  private beamGeometry = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0);
  private beamMaterial: THREE.ShaderMaterial;
  private soil: THREE.Mesh;
  private soilMaterial: THREE.ShaderMaterial;
  private table: THREE.Mesh | null = null;
  private tableMaterial: THREE.ShaderMaterial;
  private flood: THREE.Mesh | null = null;
  private floodMaterial: THREE.ShaderMaterial;
  private rain: THREE.LineSegments;
  private rainMaterial: THREE.ShaderMaterial;
  private time = { value: 0 };
  private mode: Mode = 'light';

  constructor(private shared: Record<string, THREE.IUniform>) {
    const soilColor = { value: new THREE.Vector3() };
    this.pileMaterial = new THREE.ShaderMaterial({
      vertexShader: PILE_VERTEX, fragmentShader: PILE_FRAGMENT,
      uniforms: { ...shared, uPileR: { value: 0.3 }, uSoil: soilColor },
      // built in the mirrored local frame (y = south): both sides, so no face is lost to the reversed winding
      side: THREE.DoubleSide,
    });
    this.beamMaterial = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERTEX, fragmentShader: PILE_FRAGMENT,
      uniforms: { ...shared, uSoil: soilColor },
      side: THREE.DoubleSide,
    });
    this.soilMaterial = new THREE.ShaderMaterial({
      vertexShader: SOIL_VERTEX, fragmentShader: SOIL_FRAGMENT,
      uniforms: { uSoil: soilColor, uAlpha: { value: 0.5 }, uCentre: { value: new THREE.Vector2() }, uRadius: { value: 600 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.soil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.soilMaterial);
    this.soil.renderOrder = 3;
    this.soil.frustumCulled = false;
    this.soil.visible = false;
    this.group.add(this.soil);
    const grid = (kind: number, alpha: number) => new THREE.ShaderMaterial({
      vertexShader: GRID_VERTEX, fragmentShader: GRID_FRAGMENT,
      uniforms: {
        ...shared, uKind: { value: kind }, uTime: this.time, uAlpha: { value: alpha },
        uShallow: { value: new THREE.Vector3() }, uDeep: { value: new THREE.Vector3() },
      },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.tableMaterial = grid(0, 0.58);
    this.floodMaterial = grid(1, 0.82);
    this.rainMaterial = new THREE.ShaderMaterial({
      vertexShader: RAIN_VERTEX, fragmentShader: RAIN_FRAGMENT,
      uniforms: { uTime: this.time, uCentre: { value: new THREE.Vector2() }, uBox: { value: 700 }, uRain: { value: new THREE.Vector3() }, uIntensity: { value: 0 } },
      transparent: true, depthWrite: false,
    });
    const seeds = new Float32Array(RAIN_DROPS * 2 * 4);
    for (let i = 0; i < RAIN_DROPS; i++) {
      const s = [Math.random(), Math.random(), Math.random()];
      seeds.set([...s, 0, ...s, 1], i * 8);
    }
    const rainGeometry = new THREE.BufferGeometry();
    rainGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_DROPS * 2 * 3), 3));
    rainGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
    this.rain = new THREE.LineSegments(rainGeometry, this.rainMaterial);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 8;
    this.rain.visible = false;
    this.group.add(this.rain);
    this.setMode('light');
  }

  setMode(mode: Mode) {
    this.mode = mode;
    const l = LOOK[mode];
    this.pileMaterial.uniforms.uSoil.value.copy(colorVec(l.soil));
    this.soilMaterial.uniforms.uAlpha.value = l.soilAlpha;
    this.tableMaterial.uniforms.uShallow.value.copy(colorVec('#BFE3FF'));
    this.tableMaterial.uniforms.uDeep.value.copy(colorVec(l.table));
    this.floodMaterial.uniforms.uShallow.value.copy(colorVec(l.flood[0]));
    this.floodMaterial.uniforms.uDeep.value.copy(colorVec(l.flood[1]));
    this.rainMaterial.uniforms.uRain.value.copy(colorVec(l.rain));
  }

  /** the pile pieces (PILE_STRIDE floats each), or null for none */
  setPiles(pieces: Float32Array | null) {
    if (this.piles) { this.group.remove(this.piles); this.piles.dispose(); this.piles = null; }
    const n = pieces ? pieces.length / PILE_STRIDE : 0;
    if (!pieces || !n) return;
    const mesh = new THREE.InstancedMesh(this.pileGeometry, this.pileMaterial, n);
    const m = new THREE.Matrix4(), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const o = i * PILE_STRIDE;
      const top = pieces[o + 2], bottom = pieces[o + 3];
      m.makeScale(1, 1, Math.max(0.05, top - bottom)).setPosition(pieces[o], pieces[o + 1], top);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.setRGB(pieces[o + 4], pieces[o + 5], pieces[o + 6]));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.piles = mesh;
    this.group.add(mesh);
  }

  /** the beams on the pile heads (BEAM_STRIDE floats each), `width` × `height` metres, or null for none */
  setBeams(beams: Float32Array | null, width = 0.7, height = 0.8) {
    if (this.beams) { this.group.remove(this.beams); this.beams.dispose(); this.beams = null; }
    const n = beams ? beams.length / BEAM_STRIDE : 0;
    if (!beams || !n) return;
    const mesh = new THREE.InstancedMesh(this.beamGeometry, this.beamMaterial, n);
    const m = new THREE.Matrix4(), r = new THREE.Matrix4(), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const o = i * BEAM_STRIDE;
      const dx = beams[o + 2] - beams[o], dy = beams[o + 3] - beams[o + 1];
      m.makeTranslation(beams[o], beams[o + 1], beams[o + 4])
        .multiply(r.makeRotationZ(Math.atan2(dy, dx)))
        .multiply(r.makeScale(Math.hypot(dx, dy), width, height));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.setRGB(beams[o + 5], beams[o + 6], beams[o + 7]));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.beams = mesh;
    this.group.add(mesh);
  }

  /** the soil veil around a centre (local metres), or off */
  setSoil(centre: [number, number] | null, radius = 600) {
    this.soil.visible = !!centre;
    if (!centre) return;
    this.soil.position.set(centre[0], centre[1], 0.02);
    this.soil.scale.set(radius, radius, 1);
    this.soil.updateMatrix();
    this.soil.matrixWorld.copy(this.soil.matrix);
    this.soilMaterial.uniforms.uCentre.value.set(centre[0], centre[1]);
    this.soilMaterial.uniforms.uRadius.value = radius;
  }

  /** the groundwater table: z per grid point is its height (negative = under the street), or null */
  setTable(grid: Grid | null) { this.table = this.setGrid(this.table, grid, this.tableMaterial, 4, (z) => z, () => 0); }

  /** water on the street: z per grid point is the water depth there (0 = dry), or null */
  setFlood(grid: Grid | null) { this.flood = this.setGrid(this.flood, grid, this.floodMaterial, 7, (z) => (z > 0 ? z : 0), (z) => z); }

  /** rain falling around a centre: intensity 0 (none) … 1 */
  setRain(intensity: number, centre: [number, number] | null) {
    this.rain.visible = intensity > 0.01 && !!centre;
    this.rainMaterial.uniforms.uIntensity.value = Math.min(1, intensity);
    if (centre) this.rainMaterial.uniforms.uCentre.value.set(centre[0], centre[1]);
    this.rain.geometry.setDrawRange(0, Math.round(RAIN_DROPS * 2 * Math.min(1, 0.25 + intensity * 0.75)));
  }

  /** advance what moves; true while something does (water, rain) */
  update(now: number, map: MapLibreMap | undefined): boolean {
    this.time.value = now / 1000;
    if (map) {
      // a pile some 2.5 pixels wide wherever the camera is, never thinner than 18 cm nor thicker than 70 cm
      const zoom = map.getZoom();
      const mpp = 40075016.7 * Math.cos((map.getCenter().lat * Math.PI) / 180) / (512 * 2 ** zoom);
      this.pileMaterial.uniforms.uPileR.value = Math.min(0.7, Math.max(0.18, mpp * 1.2));
    }
    return (!!this.flood && this.flood.visible) || this.rain.visible;
  }

  private setGrid(old: THREE.Mesh | null, grid: Grid | null, material: THREE.ShaderMaterial, order: number,
    height: (z: number) => number, depth: (z: number) => number): THREE.Mesh | null {
    if (old) { this.group.remove(old); old.geometry.dispose(); }
    if (!grid) return null;
    const { x0, y0, cell, nx, ny, z } = grid;
    const count = (nx + 1) * (ny + 1);
    const position = new Float32Array(count * 3), d = new Float32Array(count);
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const v = z[k];
      position[k * 3] = x0 + i * cell;
      position[k * 3 + 1] = y0 + j * cell;
      position[k * 3 + 2] = Number.isNaN(v) ? 0 : height(v);
      d[k] = Number.isNaN(v) ? NaN : depth(v);
    }
    const index: number[] = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, e = c + 1;
      // a quad with any corner off the surface is left out, so the sheet ends where the data ends
      if (Number.isNaN(z[a]) || Number.isNaN(z[b]) || Number.isNaN(z[c]) || Number.isNaN(z[e])) continue;
      index.push(a, c, b, b, c, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('depth', new THREE.BufferAttribute(d, 1));
    g.setIndex(index);
    const mesh = new THREE.Mesh(g, material);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    return mesh;
  }
}
