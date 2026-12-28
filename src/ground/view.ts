// "Onder dit pand": the ground under the chosen building comes up out of the map with the houses that stand on it, and the
// rest of the city around it goes down (map/controller.ts opens it, engine/ground.ts draws the block, facts.ts words it).
// Only in a build with VITE_GROUND, and fetched the first time a building is chosen. A trial.
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { BuildingLayer, TileView } from '@/engine/scene';
import type { GroundPile, GroundScene } from '@/engine/ground';
import type { Mode } from '@/engine/basemap';
import { factsOf, SOIL, type GroundBuilding, type GroundFacts, type GroundUi } from './facts';
import { GroundSource, toRd } from './tiles';
import './ground.css';

/** what this needs of the map's controller */
export interface GroundHost {
  map: MapLibreMap;
  ui: { ground: GroundUi; mode: Mode; flat: boolean };
  layer(): BuildingLayer | null;
  views(): Iterable<TileView>;
  chosen(): { id: string; at: [number, number]; view: TileView | null; feature: number } | null;
  building(id: string): GroundBuilding;
  /** show the 3D view and choose this building in it */
  to3d(id: string, at: [number, number]): void;
  /** everything else of the 3D view that would stand in the way, away or back */
  quiet(on: boolean): void;
}

type XY = [number, number];
/** the ground is drawn this far under the deep sand's upper side, and this deep when there is none */
const UNDER_SAND = 7;
const NO_SAND = 24;
/** the houses this close to the block (metres) go down into the ground, so nothing stands in front of the cut */
const CLEAR = 160;

const phone = () => matchMedia('(max-width: 640px)').matches;

export class GroundView {
  private source: GroundSource;
  private scene: GroundScene | null = null;
  private asked = 0;
  private pill: HTMLButtonElement;
  private labels: HTMLDivElement;
  private anchors: { el: HTMLElement; beside: boolean; at: [number, number, number]; to?: [number, number, number] }[] = [];
  private pillAt: XY | null = null;
  private before: { center: [number, number]; zoom: number; pitch: number; bearing: number } | null = null;
  /** which buildings come up with the block, around where the others go down, and which way the cut faces */
  private lift: { inside: Set<string>; x: number; y: number; down: number; front: XY } | null = null;
  private leaving = 0;

  constructor(private host: GroundHost, base: string) {
    this.source = new GroundSource(base);
    const box = host.map.getContainer();
    this.pill = Object.assign(document.createElement('button'), { type: 'button', className: 'ground-pill', hidden: true });
    this.pill.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h16M4 13h16M4 18h16M12 3v2"/></svg><span>Onder dit pand</span>';
    this.pill.addEventListener('click', () => void this.open());
    this.labels = Object.assign(document.createElement('div'), { className: 'ground-labels' });
    this.labels.setAttribute('aria-hidden', 'true');
    box.append(this.pill, this.labels);
    host.map.on('render', () => this.place());
  }

  /** bytes of ground received so far */
  get bytes() { return this.source.bytes; }

  /** another building was chosen, or none */
  async choose() {
    const { ui } = this.host, c = this.host.chosen(), turn = ++this.asked;
    if (ui.ground.on && !ui.ground.busy) this.close();
    ui.ground.can = false;
    this.pillAt = null;
    this.pill.hidden = true;
    if (!c) return;
    const ok = await this.source.covers(...toRd(...c.at));
    if (turn !== this.asked) return;
    ui.ground.can = ok;
    this.pillAt = ok ? c.at : null;
    this.place();
  }

  async open() {
    const { ui } = this.host;
    let c = this.host.chosen();
    if (!c || ui.ground.busy) return;
    ui.ground.busy = true;
    this.pill.hidden = true;
    try {
      const at = c.at, rd = toRd(...at);
      const [column, about] = await Promise.all([this.source.column(...rd), this.source.about()]);
      if (!column) return;
      const b = this.host.building(c.id);
      // without the 3D view (it could not be shown) the words and the drawing of the layers still stand
      ui.ground.facts = factsOf(column, column.surface, b, about);
      ui.ground.on = true;
      if (!c.view) {
        this.host.to3d(c.id, at);
        for (let i = 0; i < 80 && !(c = this.host.chosen())?.view; i++) await new Promise((r) => setTimeout(r, 150));
      }
      if (!c?.view || !ui.ground.on) return;
      const street = c.view.tile.features[c.feature].groundLevel ?? column.surface;
      ui.ground.facts = factsOf(column, street, b, about);
      await this.raise(c.view, c.feature, c.id, street, b, ui.ground.facts);
    } catch (err) {
      console.error(err);
    } finally {
      ui.ground.busy = false;
    }
  }

  close() {
    const { ui, map } = this.host, layer = this.host.layer();
    ui.ground.on = false;
    ui.ground.facts = null;
    this.anchors = [];
    this.labels.replaceChildren();
    this.lift = null;
    this.host.quiet(false);
    if (layer) {
      layer.setSinkScale(0);
      // the block goes once it is back in the ground
      const t = ++this.leaving, wait = () => {
        if (t !== this.leaving) return;
        if (Math.abs(layer.sinkScale) > 0.05) { requestAnimationFrame(wait); return; }
        layer.setGuest(null);
        this.scene?.setBlock(null);
        layer.setGlass(0, false);
        for (const v of this.host.views()) layer.setSink(v, null);
      };
      wait();
    }
    if (this.before) { map.easeTo({ ...this.before, padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration: 900, essential: true }); this.before = null; }
    void this.choose();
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

  private async raise(view: TileView, feature: number, id: string, street: number, b: GroundBuilding, facts: GroundFacts) {
    const layer = this.host.layer()!, { map } = this.host;
    const { GroundScene } = await import('@/engine/ground');
    const model = this.modelOf(view, feature), walls = layer.footprint(view, model);
    if (!walls.length) return;
    const [a, m] = this.front(layer, walls, id, view);
    // the block: along the front, from just before it to behind the houses
    const small = phone();
    const n: XY = [Math.cos(a), Math.sin(a)], u: XY = [-n[1], n[0]];
    const of = (x: number, y: number): XY => [(x - m[0]) * u[0] + (y - m[1]) * u[1], (x - m[0]) * n[0] + (y - m[1]) * n[1]];
    let u0 = Infinity, u1 = -Infinity, face = -Infinity;
    for (let i = 0; i < walls.length; i += 2) { const [s, t] = of(walls[i], walls[i + 1]); u0 = Math.min(u0, s); u1 = Math.max(u1, s); face = Math.max(face, t); }
    face += 0.35;
    const width = Math.min(110, Math.max(small ? 30 : 58, u1 - u0 + (small ? 10 : 24))), mid = (u0 + u1) / 2;
    const deep = Math.min(80, Math.max(small ? 24 : 34, 1.5 * (u1 - u0)));
    const down = Math.ceil((facts.sand ?? NO_SAND - UNDER_SAND) + UNDER_SAND);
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
    if (!patch || !this.host.ui.ground.on) return;

    this.scene ??= new GroundScene(layer.shared);
    this.leaving++;
    this.scene.setMode(this.host.ui.mode);
    this.scene.setBlock({
      a: A, b: B, back: [-n[0], -n[1]], deep, down, street, water: b.water, patch,
      rd: [o[0] - k[0] * m[0] - k[1] * m[1], k[0], k[1], o[1] - k[2] * m[0] - k[3] * m[1], k[2], k[3]],
    });
    const from = u0 - (mid - width / 2), len = u1 - u0;
    this.scene.setPiles(this.pilesFor(b, facts, from, len), facts.piles !== 'known', b.kind === 'concrete', small ? 0.34 : 0.42);
    if (model !== feature) layer.setSelected(view, model);
    layer.setGuest(this.scene);
    this.host.quiet(true);
    this.lift = { inside, x: m[0], y: m[1], down, front: n };
    for (const v of this.host.views()) layer.setSink(v, this.rates(v));
    layer.setGlass(0, true);
    layer.setSinkScale(down, matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.label(facts, b, at, mid, width, face, down, from, len);
    this.look(layer, at(mid, face), n, width, down, small);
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

  private pilesFor(b: GroundBuilding, facts: GroundFacts, from: number, len: number): GroundPile[] {
    if (facts.piles !== 'known' && facts.piles !== 'maybe') return [];
    // wooden piles stand in pairs under a wall, concrete ones further apart; how many there are is not known either
    const step = b.kind === 'concrete' ? 2.6 : 1.25, n = Math.max(2, Math.round((len - 0.8) / step));
    const head = b.kind === 'concrete' ? 0.8 : b.kind === 'charger' ? 2.5 : 1.5;
    const reach = (facts.range ? facts.range[1] - facts.range[0] : 3) / 2;
    const foot = facts.piles === 'known' ? b.tip! : facts.sand! + reach;
    return Array.from({ length: n }, (_, i) => ({ along: from + 0.4 + ((len - 0.8) * (i + 0.5)) / n, head, foot, fade: facts.piles === 'known' ? 0 : 2 * reach }));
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
      add('sand', `<b>Zand rond ${Math.round(facts.sand)} m</b>${facts.range ? `<small>meestal ${Math.round(r0)}–${Math.round(r1)} m</small>` : ''}`, right, Math.max(0, r0), Math.min(down, r1));
    }
    if (b.water !== null) add('water', 'Grondwater', right, b.water);
    if (facts.piles === 'maybe') add('piles', 'zo zou het kunnen zijn', from + len / 2, (facts.sand ?? down) * 0.55);
    if (facts.piles === 'known') add('piles known', `${b.tip!.toLocaleString('nl-NL')} m, gemeten`, from + len / 2, (facts.sand ?? down) * 0.55);
  }

  /** put the pill and the words where their places are on the screen, every frame the map draws */
  private place() {
    const { map, ui } = this.host;
    if (this.pillAt && !ui.ground.on && !ui.ground.busy) {
      const p = map.project(this.pillAt);
      this.pill.hidden = false;
      this.pill.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, 18px)`;
    } else this.pill.hidden = true;
    const layer = this.host.layer();
    if (!layer || !this.lift || !this.anchors.length) return;
    const up = layer.sinkScale;
    // the words belong to the front: not seen while it still comes up, nor from the side or from behind
    const { down, front } = this.lift!, look = (map.getBearing() * Math.PI) / 180;
    const seen = -Math.sin(look) * front[0] + Math.cos(look) * front[1];
    this.labels.style.opacity = String(Math.min(1, Math.max(0, up / down - 0.75) * 4) * Math.min(1, Math.max(0, (seen - 0.35) * 5)));
    // turned so far that the block's own side comes behind them, the words beside the cut would stand on it
    const beside = phone() ? 1 : 1 - Math.min(1, Math.max(0, (-Math.sin(look) * front[1] - Math.cos(look) * front[0]) * 8));
    for (const a of this.anchors) {
      if (a.beside) a.el.style.opacity = String(beside);
      const p = layer.screenOf(a.at[0], a.at[1], a.at[2] + up);
      a.el.hidden = !p;
      if (!p) continue;
      a.el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px)`;
      if (a.to) {
        const q = layer.screenOf(a.to[0], a.to[1], a.to[2] + up);
        if (q) a.el.style.setProperty('--h', `${Math.max(2, q[1] - p[1]).toFixed(1)}px`);
      }
    }
  }

  /**
   * The camera low in front of the cut, a little from the side, with the middle of the block (and the houses on it) in the
   * middle of the free part of the map, as large as fits. The map is moved by the point on the ground it looks at; the
   * block stands above the ground and in front of that point, so it is worked out from where the camera has to be.
   */
  private look(layer: BuildingLayer, at: XY, n: XY, width: number, down: number, small: boolean, turn = small ? 12 : 20) {
    const { map } = this.host, c = map.getCenter(), w = map.getContainer().clientWidth, h = map.getContainer().clientHeight;
    this.before ??= { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    // the card is on the right, or over the foot of a phone; the panels are away
    const f = small ? { x0: 6, x1: w - 6, y0: 14, y1: h * 0.58 } : { x0: 20, x1: w - 410, y0: 20, y1: h - 50 };
    const pitch = 77, bearing = (Math.atan2(-n[0], n[1]) * 180) / Math.PI + turn;
    const t = (pitch * Math.PI) / 180, b = (bearing * Math.PI) / 180;
    const tall = down + 14, middle = tall / 2;
    // metres per pixel at the block; the near end and the words beside the cut need some room
    const s = Math.max((width * (small ? 1.16 : 1.4)) / (f.x1 - f.x0), (tall * 1.12) / (f.y1 - f.y0)), focal = 1.5 * h;
    const X = ((f.x0 + f.x1) / 2 - w / 2 - (small ? 0 : 36)) * s, Y = ((f.y0 + f.y1) / 2 - h / 2) * s, Z = s * focal;
    const go: XY = [Math.sin(b), -Math.cos(b)], right: XY = [Math.cos(b), Math.sin(b)];
    const height = middle + Z * Math.cos(t) + Y * Math.sin(t), ahead = height / Math.cos(t);
    const along = -Z * Math.sin(t) + Y * Math.cos(t) + ahead * Math.sin(t);
    const [lon, lat] = layer.toLngLat(at[0] + go[0] * along - right[0] * X, at[1] + go[1] * along - right[1] * X);
    const zoom = Math.log2((40075016.7 * Math.cos((lat * Math.PI) / 180)) / (512 * (ahead / focal)));
    map.easeTo({ center: [lon, lat], zoom, pitch, bearing, duration: 1700, essential: true, easing: (x) => 1 - (1 - x) ** 3 });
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
