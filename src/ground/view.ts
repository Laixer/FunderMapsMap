// "Ondergrond" of the building panel in the 3D view: the ground under the chosen building comes up out of the map with the
// houses that stand on it, and the houses close around it go down (map/controller.ts opens it, engine/ground.ts draws the
// block, facts.ts has the words). Fetched the first time somebody who may see it opens that view.
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { BuildingLayer, TileView } from '@/engine/scene';
import type { GroundPile, GroundScene } from '@/engine/ground';
import type { Mode } from '@/engine/basemap';
import { startOrbit, type Orbit } from '@/map/orbit';
import { factsOf, SOIL, type GroundBuilding, type GroundFacts } from './facts';
import type { GroundUi } from './state';
import { toRd, type GroundSource } from './tiles';
import { FrameWatch, rememberWeak, weakDevice } from './device';
import './ground.css';

/** what this needs of the map's controller */
export interface GroundHost {
  map: MapLibreMap;
  ui: { ground: GroundUi; mode: Mode; flat: boolean };
  layer(): BuildingLayer | null;
  views(): Iterable<TileView>;
  chosen(): { id: string; at: [number, number]; view: TileView | null; feature: number } | null;
  /** the 3D view for as long as the block is up, with only the buildings around it; or back to what the visitor had */
  borrow3d(at: { id: string; at: [number, number] } | null): void;
  /** everything else of the 3D view that would stand in the way, away or back */
  quiet(on: boolean): void;
}

type XY = [number, number];
/** the ground is drawn this far under what it has to show, and this deep when there is no sand */
const UNDER = 7;
const NO_SAND = 24;
/** the houses this close to the block (metres) go down into the ground, so nothing stands in front of the cut */
const CLEAR = 160;
/** how deep piles go into the sand when nobody knows: the middle of the recorded ones (wood; concrete and steel) */
const INTO_SAND = { wood: 1.5, concrete: 4 };

const phone = () => matchMedia('(max-width: 640px)').matches;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class GroundView {
  private scene: GroundScene | null = null;
  private labels: HTMLDivElement;
  private anchors: { el: HTMLElement; beside: boolean; at: [number, number, number]; to?: [number, number, number]; is?: string; high?: number }[] = [];
  private before: { center: [number, number]; zoom: number; pitch: number; bearing: number } | null = null;
  /** which buildings come up with the block, around where the others go down, and which way the cut faces */
  private lift: { inside: Set<string>; x: number; y: number; down: number; front: XY } | null = null;
  /** what the block on the map was drawn from, to draw its piles and words again when more is known */
  private drawn: { building: GroundBuilding; label: (f: GroundFacts, b: GroundBuilding) => void; look: (turn?: number) => void } | null = null;
  private turn = 0;
  private leaving = 0;
  private asked = 0;
  /** a phone (asked when the block is made, not for every frame) */
  private small = false;

  constructor(private host: GroundHost, private source: GroundSource) {
    this.labels = Object.assign(document.createElement('div'), { className: 'ground-labels' });
    // the panel says the same in words
    this.labels.setAttribute('aria-hidden', 'true');
    host.map.getContainer().append(this.labels);
    host.map.on('render', () => this.place());
  }

  /**
   * The block for the chosen building. Not on a device that cannot draw it smoothly (device.ts), unless it was asked for
   * in so many words (`wanted`): the panel's own drawing of the layers says the same.
   */
  async raise(b: GroundBuilding, wanted = false) {
    const { ui } = this.host, turn = ++this.asked, still = () => turn === this.asked && ui.ground.state === 'ready';
    if (ui.ground.up) return this.know(b);
    let c = this.host.chosen();
    if (!c || !ui.ground.column || (!wanted && weakDevice())) return;
    ui.ground.rising = true;
    try {
      if (!c.view) {
        this.host.borrow3d(c);
        for (let i = 0; i < 100 && still() && !(c = this.host.chosen())?.view; i++) await new Promise((r) => setTimeout(r, 150));
      }
      if (still() && c?.view) await this.build(c.view, c.feature, c.id, b, still, wanted);
    } catch (err) {
      console.error(err);
    } finally {
      if (turn === this.asked) ui.ground.rising = false;
      // it did not come: a map that was 2D goes back to that
      if (turn === this.asked && !ui.ground.up) this.host.borrow3d(null);
    }
  }

  /** more is known of the building (its reports came in): the piles and the words again, the block stays */
  private know(b: GroundBuilding) {
    const { ui } = this.host;
    if (!this.drawn || !ui.ground.column) return;
    this.drawn.building = b;
    this.drawn.label(factsOf(ui.ground.column, b, ui.ground.margin), b);
  }

  /** the block goes back into the ground, and the camera to where it was */
  lower() {
    const { ui, map } = this.host, layer = this.host.layer();
    this.asked++;
    ui.ground.rising = false;
    if (!ui.ground.up) { this.host.borrow3d(null); return; }
    ui.ground.up = false;
    this.anchors = [];
    this.labels.replaceChildren();
    this.lift = null;
    this.drawn = null;
    this.host.quiet(false);
    if (layer) {
      layer.setSinkScale(0, calm());
      // the block goes once it is back in the ground
      const t = ++this.leaving, wait = () => {
        if (t !== this.leaving) return;
        if (Math.abs(layer.sinkScale) > 0.05) { requestAnimationFrame(wait); return; }
        layer.setGuest(null);
        this.scene?.setBlock(null);
        layer.setGlass(0, false);
        for (const v of this.host.views()) layer.setSink(v, null);
        this.host.borrow3d(null);
      };
      wait();
    }
    if (this.before) { map.easeTo({ ...this.before, duration: calm() ? 0 : 900, essential: true }); this.before = null; }
  }

  /** "Rondkijken" while the block is up: around the block itself */
  orbit(onEnd: () => void): Orbit | null {
    if (!this.drawn) return null;
    const look = this.drawn.look, from = this.turn;
    return startOrbit(this.host.map, [0, 0], 28, (whole) => { if (!whole) this.turn = from; onEnd(); }, (degrees) => look(from + degrees));
  }

  /** a tile that came while the block is up: its houses go up or down too */
  tileCame(view: TileView) {
    if (this.lift) this.host.layer()?.setSink(view, this.rates(view));
  }

  // ---- the block ----------------------------------------------------------------------------------------------------------
  private rates(view: TileView): Float32Array {
    const { inside, x, y, down } = this.lift!;
    const out = new Float32Array(view.tile.features.length);
    for (const part of view.tile.parts) for (let f = 0; f < part.featureTriStart.length - 1; f++) {
      if (part.featureTriStart[f + 1] <= part.featureTriStart[f]) continue;
      if (inside.has(view.tile.features[f].id)) { out[f] = 1; continue; }
      const b = part.featureBoxes.subarray(f * 6, f * 6 + 6);
      if (Math.hypot((b[0] + b[3]) / 2 - x, (b[1] + b[4]) / 2 - y) < CLEAR) out[f] = -(b[5] + 1) / down;
    }
    return out;
  }

  private async build(view: TileView, feature: number, id: string, b: GroundBuilding, still: () => boolean, wanted: boolean) {
    const layer = this.host.layer()!, { ui, map } = this.host, column = ui.ground.column!;
    const { GroundScene } = await import('@/engine/ground');
    const facts = factsOf(column, b, ui.ground.margin), street = b.street ?? column.surface;
    const model = this.modelOf(view, feature), walls = layer.footprint(view, model);
    if (!walls.length) return;
    const [a, m] = this.front(layer, walls, id, view);
    // the block: along the front, from just before it to behind the houses
    const small = (this.small = phone());
    const n: XY = [Math.cos(a), Math.sin(a)], u: XY = [-n[1], n[0]];
    const of = (x: number, y: number): XY => [(x - m[0]) * u[0] + (y - m[1]) * u[1], (x - m[0]) * n[0] + (y - m[1]) * n[1]];
    let u0 = Infinity, u1 = -Infinity, face = -Infinity;
    for (let i = 0; i < walls.length; i += 2) { const [s, t] = of(walls[i], walls[i + 1]); u0 = Math.min(u0, s); u1 = Math.max(u1, s); face = Math.max(face, t); }
    face += 0.35;
    const width = Math.min(110, Math.max(small ? 30 : 58, u1 - u0 + (small ? 10 : 24))), mid = (u0 + u1) / 2;
    const deep = Math.min(80, Math.max(small ? 24 : 34, 1.5 * (u1 - u0)));
    const down = Math.min(48, Math.ceil(Math.max(facts.sand ?? NO_SAND - UNDER, facts.foot ?? 0) + UNDER));
    const at = (s: number, t: number): XY => [m[0] + u[0] * s + n[0] * t, m[1] + u[1] * s + n[1] * t];

    // the houses that stand on it (almost) whole
    const inside = new Set<string>([id]);
    for (const v of this.host.views()) for (const part of v.tile.parts) for (let f = 0; f < part.featureTriStart.length - 1; f++) {
      if (part.featureTriStart[f + 1] <= part.featureTriStart[f]) continue;
      const box = part.featureBoxes.subarray(f * 6, f * 6 + 6);
      if (Math.hypot((box[0] + box[3]) / 2 - m[0], (box[1] + box[4]) / 2 - m[1]) > width) continue;
      const w = layer.footprint(v, f);
      let ok = w.length > 0;
      for (let i = 0; ok && i < w.length; i += 2) { const [s, t] = of(w[i], w[i + 1]); ok = Math.abs(s - mid) < width / 2 + 1.5 && t < face + 0.8 && t > face - deep - 1.5; }
      if (ok) inside.add(v.tile.features[f].id);
    }

    const A = at(mid - width / 2, face), B = at(mid + width / 2, face);
    const rd = (p: XY) => toRd(...layer.toLngLat(...p));
    const o = rd(m), ex = rd([m[0] + 100, m[1]]), ey = rd([m[0], m[1] + 100]);
    const k = [(ex[0] - o[0]) / 100, (ey[0] - o[0]) / 100, (ex[1] - o[1]) / 100, (ey[1] - o[1]) / 100];
    const corners = [A, B, at(mid - width / 2, face - deep), at(mid + width / 2, face - deep)].map(rd);
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    const patch = await this.source.patch(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    if (!patch || !still()) return;

    this.scene ??= new GroundScene(layer.shared);
    this.leaving++;
    this.scene.setMode(this.host.ui.mode);
    this.scene.setBlock({
      a: A, b: B, back: [-n[0], -n[1]], deep, down, street, water: b.water !== null && b.water >= 0 && b.water < down ? b.water : null, patch,
      rd: [o[0] - k[0] * m[0] - k[1] * m[1], k[0], k[1], o[1] - k[2] * m[0] - k[3] * m[1], k[2], k[3]],
    });
    const from = u0 - (mid - width / 2), len = u1 - u0;
    if (model !== feature) layer.setSelected(view, model);
    layer.setGuest(this.scene);
    this.host.quiet(true);
    this.lift = { inside, x: m[0], y: m[1], down, front: n };
    for (const v of this.host.views()) layer.setSink(v, this.rates(v));
    layer.setGlass(0, true);
    const scene = this.scene;
    const label = (f: GroundFacts, known: GroundBuilding) => {
      scene.setPiles(this.pilesFor(known, f, from, len, down), f.piles === 'maybe', known.kind ?? 'wood', small ? 0.34 : 0.42);
      this.label(f, known, at, mid, width, face, down, from, len);
      map.triggerRepaint();
    };
    const look = (turn = small ? 12 : 20, move = false) => this.look(layer, at(mid, face), n, width, down, small, turn, move);
    this.drawn = { building: b, label, look: (turn) => look(turn) };
    label(facts, b);
    ui.ground.up = true;
    layer.setSinkScale(down, calm());
    const c = map.getCenter();
    this.before = { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    look(undefined, true);
    // a device that turns out too slow keeps the drawing in the panel, also the next time (device.ts)
    if (!wanted) new FrameWatch(map, () => { rememberWeak(); if (this.drawn) this.lower(); });
  }

  /** the building's model: the 3D tiles hold a building twice, as its flat footprint and as its model, and either can be the chosen one */
  private modelOf(view: TileView, feature: number): number {
    const { id } = view.tile.features[feature];
    let best = feature, high = -1;
    for (const part of view.tile.parts) for (let f = 0; f < part.featureTriStart.length - 1; f++) {
      if (view.tile.features[f].id !== id || part.featureTriStart[f + 1] <= part.featureTriStart[f]) continue;
      if (part.featureBoxes[f * 6 + 5] > high) { high = part.featureBoxes[f * 6 + 5]; best = f; }
    }
    return best;
  }

  /**
   * The front to cut along: of the four ways the building faces the one that looks at the camera, unless a neighbour
   * stands against it (a house in a row is cut along the street or the gardens, not through the row).
   */
  private front(layer: BuildingLayer, walls: number[], id: string, own: TileView): [number, XY] {
    const bins = new Float64Array(90);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < walls.length; i += 4) {
      const dx = walls[i + 2] - walls[i], dy = walls[i + 3] - walls[i + 1];
      bins[Math.round((((Math.atan2(dy, dx) * 180) / Math.PI) % 90 + 90) % 90) % 90] += Math.hypot(dx, dy);
      for (const [x, y] of [[walls[i], walls[i + 1]], [walls[i + 2], walls[i + 3]]]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    let best = 0, most = -1;
    for (let d = 0; d < 90; d++) { const v = bins[d] + bins[(d + 1) % 90] + bins[(d + 89) % 90]; if (v > most) { most = v; best = d; } }
    const m: XY = [(x0 + x1) / 2, (y0 + y1) / 2];
    // towards the camera in the local frame (y = south)
    const look = (this.host.map.getBearing() * Math.PI) / 180, cam: XY = [-Math.sin(look), Math.cos(look)];
    const near: number[][] = [];
    for (const v of this.host.views()) for (const part of v.tile.parts) for (let f = 0; f < part.featureTriStart.length - 1; f++) {
      if (part.featureTriStart[f + 1] <= part.featureTriStart[f] || (v === own && v.tile.features[f].id === id) || v.tile.features[f].id === id) continue;
      const b = part.featureBoxes.subarray(f * 6, f * 6 + 6);
      if (b[3] < x0 - 6 || b[0] > x1 + 6 || b[4] < y0 - 6 || b[1] > y1 + 6) continue;
      near.push(layer.footprint(v, f));
    }
    let angle = 0, score = -Infinity;
    for (let q = 0; q < 4; q++) {
      const a = ((best + q * 90) * Math.PI) / 180, n: XY = [Math.cos(a), Math.sin(a)], u: XY = [-n[1], n[0]];
      let out = -Infinity, s0 = Infinity, s1 = -Infinity;
      for (let i = 0; i < walls.length; i += 2) { const x = walls[i] - m[0], y = walls[i + 1] - m[1]; out = Math.max(out, x * n[0] + y * n[1]); s0 = Math.min(s0, x * u[0] + y * u[1]); s1 = Math.max(s1, x * u[0] + y * u[1]); }
      let shut = 0;
      for (const s of [0.2, 0.5, 0.8]) {
        const t = s0 + (s1 - s0) * s, x = m[0] + n[0] * (out + 1.5) + u[0] * t, y = m[1] + n[1] * (out + 1.5) + u[1] * t;
        if (near.some((w) => holds(w, x, y))) shut++;
      }
      const v = n[0] * cam[0] + n[1] * cam[1] - shut * 1.5;
      if (v > score) { score = v; angle = a; }
    }
    return [angle, m];
  }

  private pilesFor(b: GroundBuilding, f: GroundFacts, from: number, len: number, down: number): GroundPile[] {
    if (f.piles === 'none') return [];
    // wooden piles stand close together under a wall, concrete ones further apart; how many there are is not known either
    const wood = b.kind !== 'concrete', step = wood ? 1.25 : 2.6, n = Math.max(2, Math.round((len - 0.8) / step));
    const head = b.kind === 'concrete' ? 0.8 : b.kind === 'charger' ? 2.5 : 1.5;
    const doubt = f.range ? Math.min(4, (f.range[1] - f.range[0]) / 2) : 3;
    const foot = f.piles === 'known' ? f.foot! : Math.min(down - 1, f.sand! + INTO_SAND[wood ? 'wood' : 'concrete'] + doubt);
    return Array.from({ length: n }, (_, i) => ({ along: from + 0.4 + ((len - 0.8) * (i + 0.5)) / n, head: Math.min(head, foot - 1), foot, fade: f.piles === 'known' ? 0 : 2 * doubt }));
  }

  // ---- words on the block ---------------------------------------------------------------------------------------------------
  private label(facts: GroundFacts, b: GroundBuilding, at: (s: number, t: number) => XY, mid: number, width: number, face: number, down: number, from: number, len: number) {
    this.labels.replaceChildren();
    this.anchors = [];
    // seen from the front, `along` runs from right to left (the frame is mirrored: y = south)
    const left = width * 0.97, right = 0;
    const add = (cls: string, html: string, s: number, d: number, d2?: number) => {
      const el = document.createElement('span');
      el.className = `gl ${cls}`;
      el.innerHTML = html;
      this.labels.append(el);
      const p = at(mid - width / 2 + s, face), q: [number, number, number] = [p[0], p[1], -d];
      this.anchors.push({ el, beside: s === right, at: q, to: d2 === undefined ? undefined : [p[0], p[1], -d2] });
    };
    for (const l of facts.layers) {
      const to = Math.min(down, l.to);
      if (to - l.from >= 1.4) add(`soil ${l.soil}`, SOIL[l.soil].name, left, (l.from + to) / 2);
    }
    if (facts.sand !== null) {
      const [r0, r1] = facts.range ?? [facts.sand, facts.sand];
      add('beside range', facts.range ? `<b>Zand</b> ${Math.round(r0)}–${Math.round(r1)} m` : `<b>Zand</b> rond ${Math.round(facts.sand)} m`, right, Math.max(0, r0), Math.min(down, r1));
    }
    if (b.water !== null && b.water >= 0 && b.water < down) add('beside water', 'Grondwater', right, b.water);
    const middle = Math.min(down, facts.foot ?? facts.sand ?? down) * 0.55;
    if (facts.piles === 'maybe') add('piles', 'Zo zou het kunnen zijn', from + len / 2, middle);
    if (facts.piles === 'known') add('piles', `${facts.footText.replace(' onder de straat', '')}, uit ${b.foot!.archive ? 'archiefstukken' : 'onderzoek'}`, from + len / 2, middle);
  }

  /** put the words where their places are on the screen, every frame the map draws */
  private place() {
    const { map } = this.host, layer = this.host.layer();
    if (!layer || !this.lift || !this.anchors.length) return;
    const up = layer.sinkScale;
    // the words belong to the front: not seen while it still comes up, nor from the side or from behind
    const { down, front } = this.lift, look = (map.getBearing() * Math.PI) / 180;
    const seen = -Math.sin(look) * front[0] + Math.cos(look) * front[1];
    const opacity = (Math.round(Number(Math.min(1, Math.max(0, up / down - 0.75) * 4) * Math.min(1, Math.max(0, (seen - 0.35) * 5))) * 20) / 20).toString();
    if (this.labels.style.opacity !== opacity) this.labels.style.opacity = opacity;
    // nothing to put anywhere while they cannot be seen
    if (opacity === '0') return;
    // turned so far that the block's own side comes behind them, the words beside the cut would stand on it
    const beside = this.small ? 1 : 1 - Math.min(1, Math.max(0, (-Math.sin(look) * front[1] - Math.cos(look) * front[0]) * 8));
    for (const a of this.anchors) {
      if (a.beside && a.el.style.opacity !== String(beside)) a.el.style.opacity = String(beside);
      const p = layer.screenOf(a.at[0], a.at[1], a.at[2] + up);
      if (a.el.hidden !== !p) a.el.hidden = !p;
      if (!p) continue;
      // (a whole pixel at a time, and only what changed: a phone lays the words out again for every one)
      const at = `translate(${Math.round(p[0])}px, ${Math.round(p[1])}px)`;
      if (a.is !== at) a.el.style.transform = a.is = at;
      if (a.to) {
        const q = layer.screenOf(a.to[0], a.to[1], a.to[2] + up), high = q ? Math.max(2, Math.round(q[1] - p[1])) : 0;
        if (q && a.high !== high) { a.high = high; a.el.style.setProperty('--h', `${high}px`); }
      }
    }
  }

  /**
   * The camera low in front of the cut, a little from the side, with the middle of the block (and the houses on it) in the
   * middle of the free part of the map, as large as fits. The map is moved by the point on the ground it looks at; the
   * block stands above the ground and in front of that point, so it is worked out from where the camera has to be.
   */
  private look(layer: BuildingLayer, at: XY, n: XY, width: number, down: number, small: boolean, turn: number, move: boolean) {
    const { map } = this.host, box = map.getContainer().getBoundingClientRect(), w = box.width, h = box.height;
    this.turn = turn;
    // what the panels leave free: the building panel on the right (over the foot of a phone), the layer panel folded
    const panel = document.querySelector('.bp')?.getBoundingClientRect(), head = document.querySelector('.panel .search')?.getBoundingClientRect();
    const top = (head?.bottom ?? 0) - box.top;
    const f = small ? { x0: 6, x1: w - 6, y0: top + 4, y1: Math.min(h * 0.62, (panel?.top ?? h * 0.55) - box.top) - 8 }
      : { x0: 20, x1: (panel?.left ?? w - 448) - box.left - 16, y0: Math.min(h * 0.2, top + 8), y1: h - 50 };
    const pitch = 77, bearing = (Math.atan2(-n[0], n[1]) * 180) / Math.PI + turn;
    const t = (pitch * Math.PI) / 180, b = (bearing * Math.PI) / 180;
    const tall = down + (small ? 10 : 14), middle = tall / 2;
    // metres per pixel at the block; the near end and the words beside the cut need some room
    const s = Math.max((width * (small ? 1.16 : 1.4)) / (f.x1 - f.x0), (tall * 1.12) / (f.y1 - f.y0)), focal = 1.5 * h;
    const X = ((f.x0 + f.x1) / 2 - w / 2 - (small ? 0 : 36)) * s, Y = ((f.y0 + f.y1) / 2 - h / 2) * s, Z = s * focal;
    const go: XY = [Math.sin(b), -Math.cos(b)], right: XY = [Math.cos(b), Math.sin(b)];
    const height = middle + Z * Math.cos(t) + Y * Math.sin(t), ahead = height / Math.cos(t);
    const along = -Z * Math.sin(t) + Y * Math.cos(t) + ahead * Math.sin(t);
    const [lon, lat] = layer.toLngLat(at[0] + go[0] * along - right[0] * X, at[1] + go[1] * along - right[1] * X);
    const zoom = Math.log2((40075016.7 * Math.cos((lat * Math.PI) / 180)) / (512 * (ahead / focal)));
    if (move && !calm()) map.easeTo({ center: [lon, lat], zoom, pitch, bearing, duration: 1700, essential: true, easing: (x) => 1 - (1 - x) ** 3 });
    else map.jumpTo({ center: [lon, lat], zoom, pitch, bearing });
  }
}

/** is a point inside these wall segments (x1, y1, x2, y2 …)? */
function holds(w: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0; i < w.length; i += 4) {
    const [x1, y1, x2, y2] = [w[i], w[i + 1], w[i + 2], w[i + 3]];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}
