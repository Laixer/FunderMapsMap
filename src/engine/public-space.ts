// Quay walls and bridges in the 3D scene, from the BGT shapes of data/public-space.ts, one mesh per map cell:
//   quay wall   a stone coping a little above the street and the wall face down to the canal water, which lies some
//               1.6 m under the street: MapLibre draws the water at street level, so a face below it reads as the
//               canal lying lower than the street. The face darkens towards the water line.
//   bridge      a deck on its level (just above the street over a canal, higher over a road), the piers and abutments
//               as blocks from under the deck down to the water.
// A wall goes down only on the side where the water is (data/public-space.ts, markWater: the BGT's water from the same
// tiles, else the base map's): the ground of the map hides nothing under it, so a wall under the street would show
// through it. A wall between two waters (a lock) goes down on both sides. In the groundwater view ("Grondwater") the walls
// go deeper, on both sides, as the piles do. Lit and hazed like the buildings (the same shared uniforms), in the layer's
// local frame (x east, y south, z up, metres).
import * as THREE from 'three';
import type { BridgeShape, PublicSpaceCell, QuayShape, Shape } from '@/data/public-space';

type Mode = 'light' | 'dark';

/** the edge marks of data/public-space.ts (EDGE_*), the same */
const EDGE_LAND = 2;
const EDGE_SEAM = 3;

/** heights in metres from the street (z = 0) */
const COPING = 0.2;
/** the canal water under the street: where the face of a quay wall ends */
const WATER_LINE = 1.6;
const DECK_THICKNESS = 0.6;
/** the top of a deck at street level (over a canal) */
const DECK_TOP = 0.35;
/** a deck that crosses a road rises this much per level */
const LEVEL_RISE = 5.5;
/** the top of a pier or abutment with no deck over it in its tile */
const SUPPORT_TOP = 0.15;
/** crossings over a road rather than over water: their deck is up from the first level */
const RAISED = new Set(['viaduct', 'fly-over', 'flyover', 'ecoduct']);

/** the parts, each with its own colour (uPalette) */
const COPING_PART = 0, FACE_PART = 1, DECK_PART = 2, DECK_SIDE_PART = 3, SUPPORT_PART = 4;
/** how a vertex sits: at its own height, at the water line (deeper underground), or at the street (deeper underground) */
const FIXED = 0, TO_WATER = 1, TO_STREET = 2;

/**
 * Per part: coping (natural stone), wall face (brick), deck top (the street's surface), deck side, piers. Drawn as
 * given, as the buildings' colours are; the soil is the piles' own (sim.ts).
 */
const PALETTE: Record<Mode, { parts: string[]; soil: string }> = {
  light: { parts: ['#D8D3CA', '#9C8C7D', '#F2F0EC', '#CFCAC1', '#B3ABA0'], soil: '#5C4E3E' },
  dark: { parts: ['#69707A', '#57524E', '#3B424C', '#4F5660', '#4D525A'], soil: '#140F0B' },
};

const VERTEX = /* glsl */ `
  attribute float part;
  attribute float drop;
  uniform float uUnder;
  uniform float uUnderDepth;
  uniform mat4 uShadowMatrix;
  uniform float uShadowOffset;
  varying vec3 vNormal;
  varying vec3 vPos;
  varying float vPart;
  varying float vDepth;
  varying vec4 vShadow;
  void main() {
    vec3 p = position;
    // the foot of a wall: at the water line, or (on the street side) at the street; underground both go deeper
    if (drop > 1.5) p.z = -uUnderDepth * uUnder;
    else if (drop > 0.5) p.z = -mix(${WATER_LINE.toFixed(2)}, uUnderDepth, uUnder);
    vNormal = normal;
    vPos = p;
    vPart = part;
    vShadow = uShadowMatrix * vec4(p + normal * uShadowOffset, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    vDepth = gl_Position.w;
  }`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uShadowOn;
  uniform float uShadowBias;
  uniform vec2 uShadowTexel;
  uniform sampler2DShadow uShadowMap;
  uniform vec3 uPalette[5];
  uniform vec3 uSoil;
  uniform vec3 uEye;
  varying vec3 vNormal;
  varying vec3 vPos;
  varying float vPart;
  varying float vDepth;
  varying vec4 vShadow;
  float sunShadow() {
    if (uShadowOn < 0.5) return 1.0;
    vec3 s = vShadow.xyz / vShadow.w * 0.5 + 0.5;
    vec2 e = abs(s.xy * 2.0 - 1.0);
    float inside = 1.0 - smoothstep(0.8, 1.0, max(e.x, e.y));
    if (inside <= 0.0 || s.z >= 1.0) return 1.0;
    float sum = 0.0;
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++)
        sum += texture(uShadowMap, vec3(s.xy + vec2(float(x), float(y)) * uShadowTexel, s.z - uShadowBias));
    return mix(1.0, sum / 9.0, inside);
  }
  void main() {
    vec3 n = normalize(vNormal);
    // only the side of a wall that faces the camera: the back of a wall under the street would show through it
    if (dot(n, uEye - vPos) < 0.0) discard;
    int i = int(vPart + 0.5);
    vec3 albedo = uPalette[i];
    if (i == ${FACE_PART} || i == ${SUPPORT_PART}) {
      // darker down to the water line, and a wet band just above it
      albedo *= mix(0.58, 1.0, smoothstep(-${WATER_LINE.toFixed(2)}, 0.2, vPos.z));
      albedo *= 1.0 - 0.3 * (1.0 - smoothstep(-1.5, -1.05, vPos.z)) * smoothstep(-2.2, -1.7, vPos.z);
    }
    float ndl = dot(n, uSunDir);
    float sun = ndl > 0.0 ? ndl * sunShadow() : 0.0;
    vec3 ambient = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * n.z);
    vec3 col = albedo * (ambient + uSunColor * sun);
    // underground the soil swallows the colour, as on the piles
    col = mix(col, uSoil, smoothstep(2.0, 16.0, -vPos.z) * 0.6);
    col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, vDepth) * 0.92);
    gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
  }`;

const DEPTH_VERTEX = /* glsl */ `
  attribute float drop;
  uniform float uUnder;
  uniform float uUnderDepth;
  void main() {
    vec3 p = position;
    if (drop > 1.5) p.z = -uUnderDepth * uUnder;
    else if (drop > 0.5) p.z = -mix(${WATER_LINE.toFixed(2)}, uUnderDepth, uUnder);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }`;

/** a colour as the piles and trees take theirs (three.js's colour management) */
function colorVec(hex: string) { const c = new THREE.Color(hex); return new THREE.Vector3(c.r, c.g, c.b); }
/** a colour as the buildings take theirs: the bytes as they are */
function rawVec(hex: string) { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); }

/** the top of a deck, metres above the street */
function deckTop(b: BridgeShape): number {
  if (b.kind && RAISED.has(b.kind)) return LEVEL_RISE * Math.max(1, b.level);
  return DECK_TOP + LEVEL_RISE * Math.max(0, b.level - 1);
}

/** the triangles of one shape in a cell's mesh (vertices first to last, three a triangle), for the pointer */
interface Pick { shape: QuayShape | BridgeShape; first: number; last: number; box: THREE.Box3 }

/** collects the triangles of one cell */
class Builder {
  position: number[] = [];
  normal: number[] = [];
  part: number[] = [];
  drop: number[] = [];
  picks: Pick[] = [];
  private first = 0;

  /** the triangles from here on are of one shape … */
  begin() { this.first = this.part.length; }

  /** … until here */
  end(shape: QuayShape | BridgeShape) {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = this.first; i < this.part.length; i++) box.expandByPoint(v.fromArray(this.position, i * 3));
    if (this.part.length > this.first) this.picks.push({ shape, first: this.first, last: this.part.length, box });
  }

  private vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, part: number, drop: number) {
    this.position.push(x, y, z);
    this.normal.push(nx, ny, nz);
    this.part.push(part);
    this.drop.push(drop);
  }

  /** a flat top at height z over the outline and its holes */
  top(rings: THREE.Vector2[][], z: number, part: number) {
    const [outline, ...holes] = rings;
    const all = rings.flat();
    for (const t of THREE.ShapeUtils.triangulateShape(outline, holes)) {
      for (const k of t) this.vertex(all[k].x, all[k].y, z, 0, 0, 1, part, FIXED);
    }
  }

  /** the walls along a ring, from z down to the foot that `foot` gives per edge (null = no wall) */
  walls(ring: THREE.Vector2[], outline: boolean, z: number, part: number, foot: (edge: number) => { z: number; drop: number } | null) {
    const n = ring.length;
    let a = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
    // outward: to the right of an edge on an outline that turns positively, to the left on a hole that does
    const s = (a > 0) === outline ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const f = foot(i);
      if (!f) continue;
      const p = ring[i], q = ring[(i + 1) % n];
      const dx = q.x - p.x, dy = q.y - p.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;
      const nx = (dy / len) * s, ny = (-dx / len) * s;
      this.vertex(p.x, p.y, z, nx, ny, 0, part, FIXED);
      this.vertex(q.x, q.y, z, nx, ny, 0, part, FIXED);
      this.vertex(q.x, q.y, f.z, nx, ny, 0, part, f.drop);
      this.vertex(p.x, p.y, z, nx, ny, 0, part, FIXED);
      this.vertex(q.x, q.y, f.z, nx, ny, 0, part, f.drop);
      this.vertex(p.x, p.y, f.z, nx, ny, 0, part, f.drop);
    }
  }

  geometry(): THREE.BufferGeometry | null {
    if (!this.part.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(this.part), 1));
    g.setAttribute('drop', new THREE.BufferAttribute(new Float32Array(this.drop), 1));
    return g;
  }
}

export class PublicSpaceScene {
  group = new THREE.Group();
  private cells = new Map<string, { mesh: THREE.Mesh; picks: Pick[] }>();
  private material: THREE.ShaderMaterial;
  private depthMaterial: THREE.ShaderMaterial;
  private under = { value: 0 };
  private eye = new THREE.Vector4();
  private underTarget = 0;
  /** a cell came or went since the last frame */
  private changed = false;
  quays = 0;
  bridges = 0;

  constructor(shared: Record<string, THREE.IUniform>, private toLocal: (lon: number, lat: number) => THREE.Vector3) {
    const own = { uUnder: this.under, uUnderDepth: { value: 6 } };
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: { ...shared, ...own, uPalette: { value: PALETTE.light.parts.map(rawVec) }, uSoil: { value: colorVec(PALETTE.light.soil) }, uEye: { value: new THREE.Vector3() } },
      // which side is drawn is decided in the shader (towards the camera): the local frame is mirrored (y = south)
      side: THREE.DoubleSide,
    });
    this.depthMaterial = new THREE.ShaderMaterial({
      vertexShader: DEPTH_VERTEX, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
      uniforms: own, side: THREE.DoubleSide, colorWrite: false,
    });
  }

  setMode(mode: Mode) {
    const p = PALETTE[mode];
    (this.material.uniforms.uPalette.value as THREE.Vector3[]).forEach((v, i) => v.copy(rawVec(p.parts[i])));
    this.material.uniforms.uSoil.value.copy(colorVec(p.soil));
  }

  /** the underground view: walls down to `depth` metres (exaggerated as the piles are), or 0 for the city as it is */
  setUnder(depth: number) {
    this.underTarget = depth > 0 ? 1 : 0;
    if (depth > 0) this.material.uniforms.uUnderDepth.value = depth;
  }

  /** the shapes of one map cell, or null to take the cell away */
  setCell(key: string, cell: PublicSpaceCell | null) {
    const old = this.cells.get(key)?.mesh;
    if (old) {
      this.changed = true;
      this.group.remove(old);
      old.geometry.dispose();
      this.cells.delete(key);
      this.quays -= old.userData.quays;
      this.bridges -= old.userData.bridges;
    }
    if (!cell) return;
    const b = this.build(cell);
    const g = b.geometry();
    if (!g) return;
    const mesh = new THREE.Mesh(g, this.material);
    mesh.matrixAutoUpdate = false;
    // the walls get their depth in the shader: the stored heights do not bound them
    mesh.frustumCulled = false;
    mesh.userData = { quays: cell.quays.length, bridges: cell.bridges.length };
    this.quays += cell.quays.length;
    this.bridges += cell.bridges.length;
    this.cells.set(key, { mesh, picks: b.picks });
    this.changed = true;
    this.group.add(mesh);
  }

  /** the quay wall or bridge part a ray (local metres) meets first and how far along, or null */
  pick(ray: THREE.Ray): { shape: QuayShape | BridgeShape; distance: number } | null {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hit = new THREE.Vector3();
    let best: QuayShape | BridgeShape | null = null, bestDistance = Infinity;
    const d = ray.direction;
    for (const { mesh, picks } of this.cells.values()) {
      const pos = mesh.geometry.getAttribute('position').array as Float32Array;
      const nrm = mesh.geometry.getAttribute('normal').array as Float32Array;
      for (const p of picks) {
        if (!ray.intersectsBox(p.box)) continue;
        for (let v = p.first; v < p.last; v += 3) {
          // as drawn: a face turned away from the camera is not there
          if (nrm[v * 3] * d.x + nrm[v * 3 + 1] * d.y + nrm[v * 3 + 2] * d.z >= 0) continue;
          if (!ray.intersectTriangle(a.fromArray(pos, v * 3), b.fromArray(pos, v * 3 + 3), c.fromArray(pos, v * 3 + 6), false, hit)) continue;
          const far = hit.distanceToSquared(ray.origin);
          if (far < bestDistance) { bestDistance = far; best = p.shape; }
        }
      }
    }
    return best ? { shape: best, distance: Math.sqrt(bestDistance) } : null;
  }

  /** for the shadow pass: the depth-only material, or back */
  depthPass(on: boolean) {
    for (const { mesh } of this.cells.values()) mesh.material = on ? this.depthMaterial : this.material;
  }

  /** once per frame: the camera position (from the inverse of the layer's projection); true while gliding, and once after a cell came or went */
  update(inverse: THREE.Matrix4, dt: number): boolean {
    const e = this.eye.set(0, 0, 1, 0).applyMatrix4(inverse);
    if (Math.abs(e.w) > 1e-12) this.material.uniforms.uEye.value.set(e.x / e.w, e.y / e.w, e.z / e.w);
    const d = this.underTarget - this.under.value;
    if (Math.abs(d) < 1e-3) {
      const { changed } = this;
      this.changed = false;
      this.under.value = this.underTarget;
      return changed;
    }
    this.under.value += d * (1 - Math.exp(-3.6 * dt));
    return true;
  }

  private ringsOf(shape: Shape): THREE.Vector2[][] {
    return shape.rings.map((r) => {
      const out: THREE.Vector2[] = [];
      for (let i = 0; i < r.length; i += 2) { const v = this.toLocal(r[i], r[i + 1]); out.push(new THREE.Vector2(v.x, v.y)); }
      return out;
    });
  }

  private build(cell: PublicSpaceCell): Builder {
    const b = new Builder();
    for (const q of cell.quays) {
      const rings = this.ringsOf(q);
      b.begin();
      b.top(rings, COPING, COPING_PART);
      rings.forEach((ring, r) => b.walls(ring, r === 0, COPING, FACE_PART, (i) => {
        const e = q.edges[r][i];
        return e === EDGE_SEAM ? null : e === EDGE_LAND ? { z: 0, drop: TO_STREET } : { z: -WATER_LINE, drop: TO_WATER };
      }));
      b.end(q);
    }
    // decks first: a pier or abutment reaches up to the underside of the deck over it
    const decks: { top: number; box: THREE.Box2 }[] = [];
    const supports: { shape: BridgeShape; rings: THREE.Vector2[][]; box: THREE.Box2 }[] = [];
    for (const s of cell.bridges) {
      const rings = this.ringsOf(s);
      const box = new THREE.Box2().setFromPoints(rings[0]);
      if (s.part !== 'deck') { supports.push({ shape: s, rings, box }); continue; }
      const top = deckTop(s);
      decks.push({ top, box });
      b.begin();
      b.top(rings, top, DECK_PART);
      rings.forEach((ring, r) => b.walls(ring, r === 0, top, DECK_SIDE_PART, (i) => {
        const e = s.edges[r][i];
        if (e === EDGE_SEAM) return null;
        return { z: e === EDGE_LAND ? Math.max(0, top - DECK_THICKNESS) : top - DECK_THICKNESS, drop: FIXED };
      }));
      b.end(s);
    }
    for (const { shape, rings, box } of supports) {
      let top = -Infinity;
      for (const d of decks) if (d.box.intersectsBox(box)) top = Math.max(top, d.top - DECK_THICKNESS);
      if (!Number.isFinite(top)) top = SUPPORT_TOP;
      b.begin();
      b.top(rings, top, SUPPORT_PART);
      rings.forEach((ring, r) => b.walls(ring, r === 0, top, SUPPORT_PART, (i) => {
        const e = shape.edges[r][i];
        return e === EDGE_SEAM ? null : e === EDGE_LAND ? { z: 0, drop: TO_STREET } : { z: -WATER_LINE, drop: TO_WATER };
      }));
      b.end(shape);
    }
    return b;
  }
}
