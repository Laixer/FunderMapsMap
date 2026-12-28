// The ground under one building, pulled up out of the map: a block of soil cut along the front of the building, with the
// houses on it standing on its top. The faces of the block read the kinds of soil from a small 3D texture (GeoTOP's
// probabilities per 100 x 100 x 0.5 m, ground/tiles.ts), smoothed between the blocks by the texture's own filter: where
// the model is less sure, the colours run into each other. Built in the layer's local frame (x east, y south, z up,
// metres); how far it is lifted is the houses' own sinking turned round (uSinkScale, scene.ts), so both move as one.
import * as THREE from 'three';
import type { Patch } from '@/ground/tiles';
import type { SceneGuest } from './scene';

type Mode = 'light' | 'dark';

/** the block: its front runs from a to b (local metres), `back` is the way into the block (a unit vector) */
export interface GroundBlock {
  a: [number, number];
  b: [number, number];
  back: [number, number];
  /** metres from the front to the back, and from the street down */
  deep: number;
  down: number;
  /** the street at the building, m NAP */
  street: number;
  /** groundwater, metres under the street; null = not drawn */
  water: number | null;
  /** local x, y → RD metres: X = m[0] + m[1]·x + m[2]·y, Y = m[3] + m[4]·x + m[5]·y */
  rd: [number, number, number, number, number, number];
  patch: Patch;
}

/** a pile on the front of the block: metres along it, its head and foot under the street, and over how many metres the foot fades */
export interface GroundPile { along: number; head: number; foot: number; fade: number }

const LOOK: Record<Mode, { soils: string[]; top: string; edge: string; light: number; water: string; wood: string; stone: string }> = {
  light: { soils: ['#A79C90', '#6E4B38', '#93A189', '#B6B28C', '#E4C688'], top: '#E9E5DC', edge: '#7C7368', light: 1, water: '#2F8FE8', wood: '#A8683A', stone: '#B9BEC8' },
  dark: { soils: ['#8C8379', '#5E4132', '#76877A', '#9B9876', '#CDAF74'], top: '#2A313B', edge: '#0E1116', light: 0.86, water: '#4DA8FF', wood: '#B0713F', stone: '#A3A9B4' },
};

const SOIL_VERTEX = /* glsl */ `
  uniform float uSinkScale;
  uniform vec3 uRdX;
  uniform vec3 uRdY;
  uniform vec3 uOrigin;   // x, y of the first column (RD) and the top of the grid under the street (m)
  uniform vec3 uGrid;     // columns, rows, layers
  attribute float along;
  varying vec3 vCell;
  varying vec2 vAt;
  varying vec3 vN;
  varying float vDepth;
  void main() {
    vec3 p = position;
    vec3 h = vec3(1.0, p.xy);
    vCell = vec3((dot(uRdX, h) - uOrigin.x) / 100.0, (dot(uRdY, h) - uOrigin.y) / 100.0, (uOrigin.z - p.z) / 0.5) / uGrid;
    vAt = vec2(along, -p.z);
    vN = normal;
    p.z += uSinkScale;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    vDepth = gl_Position.w;
  }`;
const SOIL_FRAGMENT = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D uSoil;
  uniform vec3 uGrid;
  uniform vec3 uColor[5];
  uniform vec3 uEdge;
  uniform vec3 uWaterColor;
  uniform float uWater;   // metres under the street, < 0 = none
  uniform float uDown;
  uniform float uLight;
  uniform vec3 uSunDir;
  varying vec3 vCell;
  varying vec2 vAt;
  varying vec3 vN;
  varying float vDepth;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    // a layer is not a ruled line: its drawn edge waves some decimetres, less than half a block
    vec2 q = vAt;
    float wave = (noise(vec2(q.x * 0.16, q.y * 0.3)) - 0.5) * 0.9 + (noise(q * vec2(0.55, 0.9) + 7.0) - 0.5) * 0.35;
    vec3 at = vCell + vec3(0.0, 0.0, wave / 0.5 / uGrid.z);
    vec4 p = texture(uSoil, at);
    float sand = max(0.0, 1.0 - p.r - p.g - p.b - p.a);
    // the most likely soil wins softly: sure = one colour, in doubt = two that run into each other
    vec4 w = p * p * p; float ws = sand * sand * sand;
    float sum = w.r + w.g + w.b + w.a + ws + 1e-5;
    vec3 col = (uColor[0] * w.r + uColor[1] * w.g + uColor[2] * w.b + uColor[3] * w.a + uColor[4] * ws) / sum;
    // each soil its own grain, gone before it gets finer than a pixel
    float px = max(fwidth(q.x), fwidth(q.y));
    float fine = 1.0 - smoothstep(0.05, 0.16, px), mid = 1.0 - smoothstep(0.12, 0.4, px);
    float dots = step(0.86, hash(floor(q * 9.0))) * fine;
    float streaks = smoothstep(0.62, 0.8, noise(q * vec2(1.3, 7.0))) * mid;
    float bands = (noise(q * vec2(0.25, 3.2)) - 0.5) * mid;
    col *= 1.0 - 0.16 * dots * (ws + 0.5 * w.a) / sum;
    col *= 1.0 - 0.3 * streaks * w.g / sum;
    col *= 1.0 + 0.1 * bands * (w.b + w.a) / sum;
    col *= 1.0 + 0.14 * (noise(q * 2.3) - 0.5) * mid * w.r / sum;
    // below the water the ground is wet: a little darker and cooler, with the level as one thin line
    if (uWater >= 0.0) {
      float under = q.y - uWater;
      col = mix(col, col * vec3(0.87, 0.9, 0.94), smoothstep(-0.05, 0.25, under));
      float line = 1.0 - smoothstep(0.0, max(0.06, fwidth(q.y) * 1.3), abs(under));
      col = mix(col, uWaterColor, line);
    }
    // the street's own edge, and darker towards the foot of the block
    col = mix(uEdge, col, smoothstep(0.1, 0.22 + px, q.y));
    col *= mix(1.0, 0.84, smoothstep(0.55, 1.0, q.y / uDown));
    float side = 0.86 + 0.18 * max(0.0, dot(normalize(vN), normalize(vec3(uSunDir.xy, 0.0))));
    gl_FragColor = vec4(min(col * side * uLight, vec3(1.0)), 1.0);
  }`;

const TOP_VERTEX = /* glsl */ `
  uniform float uSinkScale;
  uniform mat4 uShadowMatrix;
  varying vec4 vShadow;
  void main() {
    vec3 p = position;
    p.z += uSinkScale;
    vShadow = uShadowMatrix * vec4(p + vec3(0.0, 0.0, 0.25), 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const TOP_FRAGMENT = /* glsl */ `
  uniform vec3 uTop;
  uniform float uShadowOn;
  uniform float uShadowBias;
  uniform vec2 uShadowTexel;
  uniform float uShadowStrength;
  uniform sampler2DShadow uShadowMap;
  varying vec4 vShadow;
  void main() {
    float lit = 1.0;
    if (uShadowOn > 0.5) {
      vec3 s = vShadow.xyz / vShadow.w * 0.5 + 0.5;
      lit = 0.0;
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
        lit += texture(uShadowMap, vec3(s.xy + vec2(float(x), float(y)) * uShadowTexel, s.z - uShadowBias)) / 9.0;
    }
    gl_FragColor = vec4(uTop * mix(1.0 - uShadowStrength, 1.0, lit), 1.0);
  }`;

// piles: the front half of a round pile against the cut, drawn as flat strips with the light of a cylinder. One whose
// length is not known loses its lower end over the metres in doubt.
const PILE_VERTEX = /* glsl */ `
  uniform float uSinkScale;
  attribute vec2 across;  // -1..1 over the pile, metres under the street
  attribute vec2 foot;    // where it is gone, and over how many metres it goes
  varying vec2 vAcross;
  varying vec2 vFoot;
  void main() {
    vec3 p = position;
    p.z += uSinkScale;
    vAcross = across; vFoot = foot;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;
const PILE_FRAGMENT = /* glsl */ `
  uniform vec3 uPile;
  uniform float uMaybe;
  uniform float uLight;
  varying vec2 vAcross;
  varying vec2 vFoot;
  void main() {
    float r = vAcross.x;
    vec3 col = uPile * (0.62 + 0.5 * sqrt(max(0.0, 1.0 - (r + 0.3) * (r + 0.3) * 0.75)));
    float a = 1.0;
    if (uMaybe > 0.5) {
      // as it could be: open dashes with a clear rim, thinning out where the foot could be
      float body = 0.34 + 0.5 * smoothstep(0.55, 0.95, abs(r));
      float dash = smoothstep(0.42, 0.5, abs(fract(vAcross.y / 1.1) - 0.5) + 0.12);
      a = mix(0.9, body, dash);
      a *= 1.0 - smoothstep(vFoot.x - vFoot.y, vFoot.x, vAcross.y);
      col = mix(col, vec3(1.0), 0.22);
    }
    if (a < 0.01) discard;
    gl_FragColor = vec4(col * uLight, a);
  }`;

/** a colour as it is written: this scene's shaders write to the screen themselves, three's own conversion would darken it */
const vec = (hex: string) => { const v = parseInt(hex.slice(1), 16); return new THREE.Vector3((v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255); };

export class GroundScene implements SceneGuest {
  group = new THREE.Group();
  private mode: Mode = 'light';
  private meshes: THREE.Mesh[] = [];
  private texture: THREE.Data3DTexture | null = null;
  private soil: THREE.ShaderMaterial;
  private top: THREE.ShaderMaterial;
  private pile: THREE.ShaderMaterial;
  private stone = false;
  private piles: THREE.Mesh | null = null;
  private block: GroundBlock | null = null;

  constructor(private shared: Record<string, THREE.IUniform>) {
    const v3 = () => ({ value: new THREE.Vector3() });
    const light = { value: 1 };
    this.soil = new THREE.ShaderMaterial({
      vertexShader: SOIL_VERTEX, fragmentShader: SOIL_FRAGMENT, side: THREE.DoubleSide,
      uniforms: {
        uSinkScale: shared.uSinkScale, uSunDir: shared.uSunDir, uSoil: { value: null }, uGrid: v3(), uOrigin: v3(), uRdX: v3(), uRdY: v3(),
        uColor: { value: LOOK.light.soils.map(vec) }, uEdge: v3(), uWaterColor: v3(), uWater: { value: -1 }, uDown: { value: 1 }, uLight: light,
      },
    });
    this.top = new THREE.ShaderMaterial({
      vertexShader: TOP_VERTEX, fragmentShader: TOP_FRAGMENT, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
      uniforms: { ...shared, uTop: v3() },
    });
    this.pile = new THREE.ShaderMaterial({
      vertexShader: PILE_VERTEX, fragmentShader: PILE_FRAGMENT, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      uniforms: { uSinkScale: shared.uSinkScale, uPile: v3(), uMaybe: { value: 1 }, uLight: light },
    });
    this.setMode('light');
  }

  setMode(mode: Mode) {
    this.mode = mode;
    const l = LOOK[mode];
    this.soil.uniforms.uColor.value = l.soils.map(vec);
    this.soil.uniforms.uEdge.value.copy(vec(l.edge));
    this.soil.uniforms.uWaterColor.value.copy(vec(l.water));
    this.soil.uniforms.uLight.value = l.light;
    this.top.uniforms.uTop.value.copy(vec(l.top));
    this.pile.uniforms.uPile.value.copy(vec(this.stone ? l.stone : l.wood));
  }

  /** the block, or null: gone */
  setBlock(b: GroundBlock | null) {
    for (const m of this.meshes) { this.group.remove(m); m.geometry.dispose(); }
    this.meshes = [];
    this.texture?.dispose();
    this.texture = null;
    this.block = b;
    this.setPiles([], true, false);
    if (!b) return;
    const { patch: p } = b;
    const t = new THREE.Data3DTexture(p.rgba, p.nx, p.ny, p.nz);
    t.format = THREE.RGBAFormat;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    this.texture = t;
    const u = this.soil.uniforms;
    u.uSoil.value = t;
    u.uGrid.value.set(p.nx, p.ny, p.nz);
    u.uOrigin.value.set(0, 0, p.top - b.street);
    // RD relative to the grid's corner: six figures of metres are too many for the shader's floats
    u.uRdX.value.set(b.rd[0] - p.x, b.rd[1], b.rd[2]);
    u.uRdY.value.set(b.rd[3] - p.y, b.rd[4], b.rd[5]);
    u.uWater.value = b.water ?? -1;
    u.uDown.value = b.down;
    const c = [b.a, b.b, [b.b[0] + b.back[0] * b.deep, b.b[1] + b.back[1] * b.deep], [b.a[0] + b.back[0] * b.deep, b.a[1] + b.back[1] * b.deep]] as [number, number][];
    const position: number[] = [], normal: number[] = [], along: number[] = [], index: number[] = [];
    let from = 0;
    for (let i = 0; i < 4; i++) {
      const [p1, p2] = [c[i], c[(i + 1) % 4]], len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const mid = [(p1[0] + p2[0]) / 2 - (c[0][0] + c[2][0]) / 2, (p1[1] + p2[1]) / 2 - (c[0][1] + c[2][1]) / 2], ml = Math.hypot(mid[0], mid[1]) || 1;
      const at = position.length / 3;
      for (const [q, s, z] of [[p1, from, 0], [p2, from + len, 0], [p2, from + len, -b.down], [p1, from, -b.down]] as const) {
        position.push(q[0], q[1], z); normal.push(mid[0] / ml, mid[1] / ml, 0); along.push(s);
      }
      index.push(at, at + 1, at + 2, at, at + 2, at + 3);
      from += len;
    }
    const sides = new THREE.BufferGeometry();
    sides.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    sides.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    sides.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    sides.setIndex(index);
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.Float32BufferAttribute(c.flatMap((q) => [q[0], q[1], 0]), 3));
    top.setIndex([0, 1, 2, 0, 2, 3]);
    this.meshes = [new THREE.Mesh(sides, this.soil), new THREE.Mesh(top, this.top)];
    for (const m of this.meshes) { m.frustumCulled = false; m.matrixAutoUpdate = false; this.group.add(m); }
  }

  /** the piles on the front, `width` metres each. `maybe`: as they could be, drawn so nobody takes them for a fact */
  setPiles(list: GroundPile[], maybe: boolean, stone: boolean, width = 0.42) {
    if (this.piles) { this.group.remove(this.piles); this.piles.geometry.dispose(); this.piles = null; }
    const b = this.block;
    if (!b || !list.length) return;
    this.stone = stone;
    this.pile.uniforms.uMaybe.value = maybe ? 1 : 0;
    this.setMode(this.mode);
    const len = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]), ux = (b.b[0] - b.a[0]) / len, uy = (b.b[1] - b.a[1]) / len;
    const position: number[] = [], across: number[] = [], foot: number[] = [], index: number[] = [];
    for (const p of list) {
      const at = position.length / 3;
      for (const [s, d] of [[-1, p.head], [1, p.head], [1, p.foot], [-1, p.foot]]) {
        // a hand in front of the cut
        const x = p.along + (s * width) / 2;
        position.push(b.a[0] + ux * x - b.back[0] * 0.06, b.a[1] + uy * x - b.back[1] * 0.06, -d);
        across.push(s, d); foot.push(p.foot, p.fade);
      }
      index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute('across', new THREE.Float32BufferAttribute(across, 2));
    g.setAttribute('foot', new THREE.Float32BufferAttribute(foot, 2));
    g.setIndex(index);
    this.piles = new THREE.Mesh(g, this.pile);
    this.piles.renderOrder = 5;
    this.piles.frustumCulled = false;
    this.piles.matrixAutoUpdate = false;
    this.group.add(this.piles);
  }

  /** the top reads the shadow map, so it cannot be drawn into it; the sides may cast */
  depthPass(on: boolean) {
    if (this.meshes[1]) this.meshes[1].visible = !on;
    if (this.piles) this.piles.visible = !on;
  }

  dispose() {
    this.setBlock(null);
    for (const m of [this.soil, this.top, this.pile]) m.dispose();
  }
}
