// The map: MapLibre draws the basemap, labels and controls; three.js draws the 3D BAG buildings in a custom layer
// (engine/scene.ts); every building is coloured by the live map app's rules from our own `buildings` tiles. This class
// owns everything heavy (not reactive) and writes a small, plain UI state that the Vue components render.
import { Map as MapLibreMap, NavigationControl, ScaleControl, GeolocateControl, setWorkerUrl, type GeoJSONSource, type VectorTileSource } from 'maplibre-gl';
// MapLibre 6 looks for its worker as `maplibre-gl-worker.mjs` next to its own file, a name the bundler cannot see, so
// the worker never ends up in the build ("Worker failed to load"). Ship it as an asset and say where it is.
import maplibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { makeFrame, type Frame } from '@/engine/frame';
import { softwareRenderer } from '@/engine/gpu';
// Of the 3D engine only types are imported here: the engine itself is fetched when the 3D view is shown (load3d).
import type { Engine3d } from '@/engine/engine3d';
import type { TileFeature } from '@/engine/tiles';
import type { BuildingLayer, Mode, TileView } from '@/engine/scene';
import { prepareStyle, restyle, LOOKS } from '@/engine/basemap';
import { GROUPS, THEMES, NONE, countLegend, evaluateTheme, layerStyle, legendColors, legendRows, legendTitle, mapsetThemes, offExpressions, setLegends, stackThemes, subjectsOf, updateOwners, type Theme, type ThemeResult } from '@/engine/themes';
import AREA_LAYERS from '@/config/area-layers.json';
import { toHex } from '@/engine/palette';
import * as L from '@/engine/labels';
import { BuildingData, type Props } from '@/data/building-data';
import { Cells } from '@/data/cells';
import { treesOfTile } from '@/data/trees';
import { bgtWaterTest, cellBox, markWater, neighbourKeys, publicSpaceOfTile, waterTest, type BridgeShape, type PublicSpaceCell, type QuayShape } from '@/data/public-space';
import { bagId, buildingInfo, type BuildingInfo } from '@/search/search';
import { fenceExpression, fenceHolds, fenceTest, findMapset, listMapsets, loadMapset, namesMapset, renewMapset, type AreaCodes, type Mapset } from '@/map/mapsets';
import { loadPosition, savePosition, type Position } from '@/map/position';
import { loadSession, session, toLogin } from '@/api/session';
import { parseRoute, writeRoute, type Route } from '@/map/route';
import type { GroundBuilding } from '@/ground/facts';
import { initialGround, type GroundUi } from '@/ground/state';
import { GroundSource, toRd } from '@/ground/tiles';
import type { GroundView } from '@/ground/view';
import { SIM_SLIDER, parseLink, simLabel, writeLink, type LinkSim } from '@/map/link';
import { startOrbit, type Orbit } from '@/map/orbit';
import { countAreaKm2, countAreaOutline } from '@/map/count-area';
import { markdown } from '@/lib/markdown';
import { FIELDS, conditionLabel, groups, matcher, pandIn, toExpression, validConditions, type Condition, type Field, type Match } from '@/map/filter';
import type { AskMessage } from '@/map/ask';
import { HISTORY_SOURCE, changedCount, changedLine, drawnColor, hasHistory, initialHistory, monthLabel, monthView, parseMonths as historyMonths, repainted, type HistoryUi } from '@/map/history';
import type { LeafTile } from '@/engine/bag3d-tileset';
import { ALL_LAYERS, BASEMAP, BUILDINGS_3D, TILESERVER, GROUND } from '@/config';
import { buildingsSource, modelOf, namedSources, setTileToken, tileBase, tokenIn, tokenScope, tokenSources, withTileToken } from '@/data/tile-token';
import { CANDIDATE_SOURCE } from '@/engine/themes';
import {
  initialSim, simInput, dryness, dryColor, sunkCm, sinkColor, legendFor, noteFor, gridFrom, fmtCount,
  KIND_COLOR, HEAD_DEPTH, TIP_DEPTH, SINK_EXAGGERATION, NOW_YEAR, PILE_STRIDE, UNDER_EXAGGERATION, DRAWN_DEPTH, QUAY_DEPTH, type SimMode, type SimUi, type SimInput, type Sample,
} from '@/map/sim';
import { REACH, WATER_CLASSES, isRain, netMm, rainOf, waterAt, waterClass, waterWords, type Ground, type RainChoice } from '@/map/flood';

setWorkerUrl(maplibreWorker);

// ---- UI state (plain data, made reactive by the caller) ------------------------------------------------------------
export interface LegendRowView {
  color: string; name: string; count: string; width: number; empty: boolean;
  /** the row's key (ThemeResult.rows) when it can be switched off on the map, else null ("Overig", "Niet in deze laag") */
  key: number | null;
  off: boolean;
}
export interface LegendSectionView { title: string; rows: LegendRowView[]; /** the id of the layer of the list it is shown under */ layer: string }
export interface UiState {
  mode: Mode;
  groups: string[];
  group: string;
  themeId: string;
  /**
   * `on`: on the map now. `stackable`: can be shown together with other layers (a layer that colours buildings).
   * `fixed`: its box cannot be changed now: 'last' the only layer on, 'part' on as a part of a layer that is on
   * (the combined foundation layer brings its four).
   */
  layers: { id: string; name: string; ramp: string; on: boolean; stackable: boolean; fixed: null | 'last' | 'part' }[];
  shadows: boolean;
  /** the building-block outlines ("Bouwkundige eenheid") on the ground */
  clusters: boolean;
  /** the open mapset (/map/<slug>): its name, note and disclaimer as HTML */
  mapset: null | { id: string; name: string; note: string; consent: string; model: string };
  /** the mapsets to choose from (a user's organisation's), for the picker */
  mapsets: { id: string; slug: string; name: string }[];
  /** the trees of the BGT in the 3D view */
  trees: boolean;
  /** the quay walls and bridges of the BGT in the 3D view */
  quays: boolean;
  /** the outline of the area the legend counts is drawn on the map */
  countArea: boolean;
  /** buildings as plain blocks from our own tiles instead of 3D models: the visitor's choice, or the device's default */
  flat: boolean;
  /** what `flat` is on this device when the visitor chose nothing: 2D on a phone and without a GPU */
  flatDefault: boolean;
  /** "Weergave", the switches at the foot of the layer panel, is open */
  settingsOpen: boolean;
  /** nobody looked at a map in this browser before this page was opened */
  firstVisit: boolean;
  /** the organisation whose buildings "Filter op eigendom" keeps, and whether it is on */
  owner: string | null;
  ownerOnly: boolean;
  /** a message above the layers, e.g. a mapset in the address that could not be opened */
  notice: string;
  /** a logged-in user whose organisation has no map: nothing to show but that, and the way out */
  noMapsets: boolean;
  /**
   * The classes of what is on, with their counts. Each section is shown under a layer of the list (`layer`, its id): the
   * layer whose own legend it is, when that layer is in the list, else the chosen one. So the classes of a combined
   * layer stand under its parts, and no name is in the panel twice. The closing rows ("Niet in deze laag", "Buiten het
   * filter") are a section with a blank title, under the last layer with classes.
   */
  legend: { title: string; total: string; note: string; sections: LegendSectionView[]; message: string; anyOff: boolean; /** the row under the pointer, by its key */ focus: number | null };
  /** `quiet`: nothing is loading and the line only counts what is drawn: shown with ?debug, otherwise left out */
  status: { text: string; busy: boolean; quiet: boolean };
  /** the camera is circling ("Rondkijken") */
  orbiting: boolean;
  /** the simulation ("Wat als"): its mode, sliders, counters and legend (map/sim.ts) */
  sim: SimUi;
  /** the open mapset has "Wat als": every one but a public one */
  simHere: boolean;
  /**
   * The filter on the map (map/filter.ts): its conditions, how they combine, a label per condition for the chips, and
   * how many of the buildings counted pass ("312 van 4.210 panden"; empty without a filter or without buildings).
   */
  filter: { conditions: Condition[]; match: Match; chips: string[]; summary: string };
  /**
   * "Vraag de kaart" (map/ask.ts): the card open or not, the conversation, an answer on its way, what went wrong.
   * `front`: the chat and the building panel share the right side; the one opened last is shown.
   */
  ask: { open: boolean; messages: AskMessage[]; busy: boolean; error: string; front: 'ask' | 'panel' };
  /** "Tijdlijn" (map/history.ts): the buildings coloured by an earlier month's classes */
  history: HistoryUi;
  /** "Ondergrond" in the building panel (ground/facts.ts) */
  ground: GroundUi;
  /** `valueNone`: the building has no class in the active layer (not in it, outside the area, no data) */
  tooltip: null | { x: number; y: number; title: string; more: string; swatch: string; valueTitle: string; valueLabel: string; valueNone: boolean; facts: [string, string][] };
  info: null | {
    eyebrow: string; title: string; sub: string; swatch: string; valueTitle: string; valueLabel: string; valueNone: boolean;
    id: string;
    /** what the map knows of the building, and the layer whose class it is shown in (null: none): the panel's text must not deny it */
    tile: Props; layer: string | null;
  };
  /** a guest chose a building (its pand number): the card that says what logging in gives; null when none or closed */
  loginCard: string | null;
  /** a search took the view outside the open mapset's area: the notice with the way back (the mapset's name) */
  away: null | { name: string };
}

export function initialUi(): UiState {
  return {
    mode: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    // shadows, the surroundings and our own colours are simply on (Yorick 2026-11-12): no switches for them
    groups: GROUPS, group: THEMES[0].group, themeId: THEMES[0].id, layers: [],
    // no building outlines (Yorick 2026-10-22: "remove the outline on the 3d buildings, its convoluted") but those of the
    // selected and the hovered building
    shadows: true, clusters: false, mapset: null, mapsets: [], owner: null, ownerOnly: false, flat: false, flatDefault: false,
    settingsOpen: store.get('fm-settings') === 'open', firstVisit: store.get('fm-last-mapset') === null, trees: store.get('fm-trees') !== 'off', quays: store.get('fm-quays') !== 'off', countArea: store.get('fm-count-area') === 'on', notice: '', noMapsets: false,
    legend: { title: '', total: '', note: '', sections: [], message: 'Gegevens laden…', anyOff: false, focus: null },
    status: { text: 'Laden…', busy: true, quiet: false }, orbiting: false, sim: initialSim(), simHere: false,
    filter: { conditions: [], match: 'all', chips: [], summary: '' },
    ask: { open: false, messages: [], busy: false, error: '', front: 'ask' },
    history: initialHistory(), ground: initialGround(),
    tooltip: null, info: null, loginCard: null, away: null,
  };
}

// ---- constants ------------------------------------------------------------------------------------------------------
const START = { center: [4.4655, 51.9145] as [number, number], zoom: 15.5, pitch: 66, bearing: 72 };
const MIN_ZOOM_3D = 13.5;
/** trees, quay walls and bridges are loaded from this zoom on: further out there are too many for what they add */
const MIN_ZOOM_TREES = 15;
/** load 3D tiles up to this many metres from the view centre: the far horizon of a tilted view stays empty */
const tileDistance = (zoom: number) => Math.min(4500, Math.max(1200, 2200 * 2 ** (16 - zoom)));
/** at most this many 3D tiles in memory; the farthest go first */
const MAX_TILES = 40;
/** past this distance from the frame origin the scene starts over around the view (keeps float32 metres small) */
const REFRAME_METRES = 40000;
/**
 * An empty layer that keeps the place of the 3D buildings in the style, above the ground layers and under the 2D
 * buildings: the 3D layer itself is only there once its engine is loaded.
 */
const SLOT_3D = 'fm-3d-slot';
const NEUTRAL: Record<Mode, { noData: number; context: number }> = {
  light: { noData: 0xdcdfe4, context: 0xeeeff1 },
  dark: { noData: 0x4a525d, context: 0x2b313a },
};
const ATTRIBUTION = `${BUILDINGS_3D.attribution} · Bomen <a href="https://www.pdok.nl/introductie/-/article/basisregistratie-grootschalige-topografie-bgt-" target="_blank" rel="noopener">BGT</a> · Gegevens FunderMaps`;

/** MapLibre's own words (the controls' names for a screen reader, their tooltips), in Dutch */
const LOCALE = {
  'AttributionControl.ToggleAttribution': 'Bronvermelding tonen',
  'AttributionControl.MapFeedback': 'Opmerking over de kaart',
  'FullscreenControl.Enter': 'Volledig scherm',
  'FullscreenControl.Exit': 'Volledig scherm sluiten',
  'GeolocateControl.FindMyLocation': 'Mijn locatie',
  'GeolocateControl.LocationNotAvailable': 'Locatie niet beschikbaar',
  'LogoControl.Title': 'MapLibre-logo',
  'Map.Title': 'Kaart',
  'Marker.Title': 'Markering',
  'NavigationControl.ResetBearing': 'Noorden boven',
  'NavigationControl.ZoomIn': 'Inzoomen',
  'NavigationControl.ZoomOut': 'Uitzoomen',
  'Popup.Close': 'Sluiten',
  'CooperativeGesturesHandler.WindowsHelpText': 'Gebruik Ctrl + scrollen om in en uit te zoomen',
  'CooperativeGesturesHandler.MacHelpText': 'Gebruik ⌘ + scrollen om in en uit te zoomen',
  'CooperativeGesturesHandler.MobileHelpText': 'Gebruik twee vingers om de kaart te bewegen',
};

const nf = new Intl.NumberFormat('nl-NL');
const nf1 = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/**
 * Whether this device draws WebGL in software, asked of a throwaway context: when the first view is chosen the map is
 * not there yet. The context is given back at once (a page gets only a few).
 */
function softwareDevice(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  const software = softwareRenderer(gl);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return software;
}

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

interface TileEntry {
  uri: string;
  bounds: number[];
  state: 'loading' | 'ready' | 'error';
  view?: TileView;
  /** building index (BuildingData.buildings) per feature, -1 = no FunderMaps data (yet) */
  featureBuilding?: Int32Array;
  /** the pand numbers of a tile whose 3D model cannot be used (LoadedTile.broken): drawn as blocks, it has no view */
  blocks?: string[];
}
type Hit = { view: TileView; feature: number };
/** a rectangle on the map's box, in px */
type Box = { x0: number; x1: number; y0: number; y1: number };

function metres(a: [number, number], b: [number, number]): number {
  const dx = (a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
}

/** metres from the view centre to the nearest point of a tile */
function distanceTo(bounds: number[], c: { lng: number; lat: number }): number {
  const cx = Math.min(Math.max(c.lng, bounds[0]), bounds[2]);
  const cy = Math.min(Math.max(c.lat, bounds[1]), bounds[3]);
  return metres([c.lng, c.lat], [cx, cy]);
}

function ramp(colors: number[]): string {
  const step = 100 / colors.length;
  return `linear-gradient(90deg, ${colors.map((c, i) => `${toHex(c)} ${(i * step).toFixed(1)}% ${((i + 1) * step).toFixed(1)}%`).join(', ')})`;
}

function hexRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function fmt(value: unknown, labels?: Record<string, string>): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (labels) return labels[String(value)] ?? String(value);
  return String(value);
}

/** "Hoosbui" works out the water at the buildings this far around the middle of the view, metres */
const FLOOD_RADIUS = 560;

// ---- the controller --------------------------------------------------------------------------------------------------
export class MapController {
  map: MapLibreMap;
  private frame: Frame;
  /**
   * The 3D view. Its engine (three.js, the tile workers, the walk over the 3D tileset) is a part of the build of its
   * own, fetched the first time the 3D view is shown (load3d); its layer is put on the map then (addLayer3d). A 2D map
   * has neither, and downloads nothing of them.
   */
  private engine: Engine3d | null = null;
  private layer: BuildingLayer | null = null;
  private loading3d: Promise<Engine3d | null> | null = null;
  /** this device draws in software (no GPU): the 3D models cost too much there */
  private software = false;
  private data: BuildingData;
  /** the 3D BAG leaf tiles of the last walk, by uri */
  private leaves = new Map<string, LeafTile>();
  private walkSeq = 0;
  private walking = false;
  private entries = new Map<string, TileEntry>();
  private entryOfView = new Map<TileView, TileEntry>();
  private queue: string[] = [];
  private active = 0;
  /** the tabs and their layers: every layer by subject, or the layer set of the open mapset */
  private catalog: { groups: string[]; themes: Theme[] } = { groups: GROUPS, themes: THEMES };
  private theme: Theme = THEMES[0];
  /**
   * The layer chosen by name, and the layers switched on along with it (ids). `theme` above is what is on the map: the
   * chosen layer by itself, or all of them as one (stackThemes), the list's order deciding which colours a building.
   */
  private chosen: Theme = THEMES[0];
  private also = new Set<string>();
  private mapset: Mapset | null = null;
  /** the tile token in use (the open mapset's), and the timer that renews it */
  private tileToken: string | null = null;
  /** the tile source the buildings on the map were read from (`buildings`, or another model's buildings) */
  private buildingsAt = 'buildings';
  private renewTimer = 0;
  /** the renewal under way, for which mapset (one at a time per mapset) */
  private renewing: { id: string; done: Promise<void> } | null = null;
  /** when a refused tile last asked for a fresh token: at most once in two minutes, so a refusing server makes no loop */
  private refusedAt = 0;
  /** tiles of the map's own sources (2D) that were refused, per source: asked again after the next renewal */
  private flatRefused = new Map<string, { z: number; x: number; y: number }[]>();
  private retryTimer = 0;
  /** the open mapset's fence as a MapLibre filter (flat mode) */
  private fence: unknown[] | null = null;
  /** the mapset, building and panel in the address */
  private route: Route;
  private result: ThemeResult | null = null;
  private selected: Hit | null = null;
  private hovered: Hit | null = null;
  /** pand to select once its tile has loaded (after a search), and where it is (lon, lat) */
  private pendingSelect: string | null = null;
  private pendingAt: [number, number] | null = null;
  /** the view before a search went outside the open mapset's area: "Terug naar …" returns to it */
  private awayFrom: { center: [number, number]; zoom: number; pitch: number; bearing: number } | null = null;
  private infoFor: string | null = null;
  private infoAbort: AbortController | null = null;
  private place: BuildingInfo | null = null;
  private themeTimer = 0;
  private hoverFrame = 0;
  /**
   * Flat mode: our own `buildings` tiles drawn as blocks with the live map's rules (MapLibre fill-extrusion), when 3D
   * BAG cannot be reached (on 2026-10-21 it could not, from anywhere we tested). Back to 3D as soon as it answers.
   */
  private trees: Cells<Float64Array>;
  private treeCells = new Map<string, Float64Array>();
  /**
   * quay walls and bridges, per map cell as the trees; a cell without the BGT's water in its tile waits for the base
   * map's water before it is drawn
   */
  private publicSpace: Cells<PublicSpaceCell>;
  /** some tile had a water layer: the tile server gives the BGT's water (a cell without it has none near a quay) */
  private bgtWater = false;
  private spaceCells = new Map<string, PublicSpaceCell>();
  /** cells that wait for the water, with how often they were tried */
  private spaceWaiting = new Map<string, number>();
  /** cells drawn before a neighbour was loaded whose water they need (data/public-space.ts markWater): marked again when it is */
  private spaceUnsure = new Set<string>();
  private spaceTimer = 0;
  private flat = false;
  /** the map has had its 'load': there is a view to ask data for (it stays true while tiles are on their way) */
  private started = false;
  /** flat because it was chosen (or is this device's default), not because the 3D models cannot be reached */
  private wantFlat = false;
  private flatLayers: string[] = [];
  /** the building chosen on our own tiles; `at`: where it was clicked or searched, when its shape is not loaded */
  private flatSelected: { id: string; props: Props; at?: [number, number] | null } | null = null;
  /** in the 3D view: the buildings of the loaded tiles without a usable 3D model, drawn as blocks (renderFlat) */
  private blockIds = new Set<string>();
  /**
   * Legend rows switched off (keys as in ThemeResult.rows): their buildings count as not in this layer, so only the
   * rows that are on stand out. Kept per mapset and layer; a change of either starts with every row on.
   */
  private offRows = new Set<number>();
  /** the simulation's inputs per pand number, made once per data change (map/sim.ts) */
  private simInputs = new Map<string, SimInput>();
  /** "Hoosbui": the water depth at each building's foot (metres), by pand number */
  private water = new Map<string, number>();
  private simGeoTimer = 0;
  private simColorTimer = 0;
  /** the legend row under the pointer: while set, only its buildings keep their colour */
  private soloRow: number | null = null;
  private soloTimer = 0;
  private orbit: Orbit | null = null;
  /** an orbit that waits for the camera to tilt first */
  private orbitStart: (() => void) | null = null;
  private offFor = '';
  /** the filter (map/filter.ts): its conditions and how they combine */
  private filter: { conditions: Condition[]; match: Match } = { conditions: [], match: 'all' };
  /** the active layer's answer before the filter; `result` is this with the buildings that do not pass taken out */
  private raw: ThemeResult | null = null;
  /** per building (BuildingData.buildings) 1 when it passes the filter; null when there is no filter */
  private pass: Uint8Array | null = null;
  /**
   * What a link says besides the route (map/link.ts): its layers, taken once by restoreTheme, and its "Wat als", kept
   * until the 3D view can show it (with the line that says so in 2D). `linkTimer`: the address follows a moment later.
   */
  private linkLayers: string[] | null = null;
  private linkSim: LinkSim | null = null;
  private simNotice = '';
  private linkTimer = 0;
  /** the Tijdlijn's month while it colours the map, its buildings that were not in the model then, and the answer of now */
  private historyAt: { month: string; absent: Uint8Array; absentCount: number } | null = null;
  private historyNow: ThemeResult | null = null;
  private historyFrame = 0;
  /** "Ondergrond": its files, the block in the 3D view (fetched when first shown), the building it is about, and the place a 2D map borrowed the 3D view for */
  private groundSource: GroundSource | null = null;
  private ground: Promise<GroundView | null> | null = null;
  private groundFor: string | null = null;
  private borrowed: [number, number] | null = null;
  /** the chosen building is on its way from the 2D map to the 3D view or back: its panel stays as it is (what it shows is not asked again) */
  private moving = false;

  /**
   * Start the map on the basemap already restyled, so the original basemap never shows while it loads. A mapset and a
   * building in the address are looked up at the same time, so the map opens on them.
   */
  static async create(container: HTMLElement, ui: UiState, route: Route): Promise<MapController | null> {
    const style = fetch(BASEMAP)
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((json) => prepareStyle(json, ui.mode))
      .catch(() => BASEMAP as any); // the plain style URL then; it is restyled once loaded
    const target = route.building ? locate(route.building, AbortSignal.timeout(8000)) : null;
    // 3D or 2D: what the visitor chose before; else 2D on a phone and without a GPU, where the 3D models cost too much
    // (the current map app works on any phone), and 3D everywhere else. ?view=3d|flat tries the other. Known before the
    // map is made, so a 2D map opens as one, and a 3D map's engine comes down while the session and the mapset are
    // looked up, as it did when it was part of the page's script.
    const software = softwareDevice();
    const asked = new URLSearchParams(location.search).get('view') ?? store.get('fm-view');
    ui.flatDefault = software || matchMedia('(max-width: 640px)').matches;
    const flat = asked === 'flat' || (asked !== '3d' && ui.flatDefault);
    if (!flat) void import('@/engine/engine3d').catch(() => undefined);
    // Who is looking decides which mapsets there are: a user has their organisation's, and any public one by its
    // link; a guest only public ones. Every view is a mapset's view, as on the current map: its layers, inside its
    // fence. Without one there is no data on the map.
    const user = await loadSession();
    const own = user ? await listMapsets(AbortSignal.timeout(8000)).catch(() => [] as Mapset[]) : [];
    const open = async (idOrSlug: string): Promise<Mapset | null> =>
      findMapset(own, idOrSlug) ?? (await loadMapset(idOrSlug, !!user, AbortSignal.timeout(8000)).catch(() => null));
    const mapset = (async (): Promise<Mapset | null> => {
      // The one in the address; else the one looked at last; else a user's first. "Last" is this map's own note of it,
      // and for someone coming from the current map that app's two notes, a public one first as it does. A guest has
      // no private one: theirs does not open, and the next is tried.
      let m = route.mapset ? await open(route.mapset) : null;
      for (const key of user ? ['fm-last-mapset', 'last-viewed-public-mapset', 'last-viewed-private-mapset'] : ['fm-last-mapset', 'last-viewed-public-mapset']) {
        const last = m ? null : store.get(key);
        if (last && last !== route.mapset) m = await open(last);
      }
      return m ?? own[0] ?? null;
    })();
    // where the visitor last was, unless the address already says where to look
    const position = route.building || route.lat !== null || location.hash.length > 1 ? null : loadPosition(!!user);
    const [s, m, t, p] = await Promise.all([style, mapset, target, position]);
    if (!m && !ALL_LAYERS) {
      // nothing to show. A guest logs in (and comes back to this address); a user is told, and can log out.
      if (!user) { toLogin(); return new Promise<null>(() => { /* the page is leaving */ }); }
      ui.noMapsets = true;
      return null;
    }
    if (route.mapset && m && !namesMapset(m, route.mapset)) ui.notice = `De kaartbundel “${route.mapset}” is niet gevonden of niet voor u beschikbaar. U ziet “${m.name}”.`;
    const all = m && !own.some((x) => x.id === m.id) ? [m, ...own] : own;
    ui.mapsets = all.map((x) => ({ id: x.id, slug: x.slug, name: x.name }));
    ui.owner = user?.organizations[0]?.name ?? null;
    return new MapController(container, ui, s, m ? { ...route, mapset: m.slug } : route, m, t, p, !!user, software, flat, all);
  }

  private constructor(container: HTMLElement, private ui: UiState, style: any, route: Route, mapset: Mapset | null,
    target: { pand: string; lon: number; lat: number } | null, saved: Position | null, private isUser: boolean, software: boolean, flat: boolean,
    /** the mapsets this visitor can switch between: a user's own, and the one a link opened */
    private mapsets: Mapset[] = []) {
    this.software = software;
    this.wantFlat = flat;
    ui.flat = flat;
    // the opening sweep is for a first visit; someone coming back to where they were just gets their view
    const intro = location.hash.length <= 1 && !saved;
    // the sweep belongs to the 3D view: a first visit in 2D opens seen from straight above, without a jump
    const sweep = intro && !flat;
    // where to open (the hash, when there is one, wins inside MapLibre): the building, ?lat&lng, the mapset, Rotterdam
    const start = target ? { ...START, center: [target.lon, target.lat] as [number, number], zoom: 17.4, pitch: 60 }
      : route.lat !== null && route.lng !== null ? { ...START, center: [route.lng, route.lat] as [number, number], zoom: 17, pitch: 60 }
      : saved ? { center: [saved.lng, saved.lat] as [number, number], zoom: saved.zoom, pitch: saved.pitch, bearing: saved.bearing }
      : mapset?.center ? { ...START, center: mapset.center, zoom: 15, pitch: 58 }
      : START;
    // a 2D map is seen from straight above, also when it opens on a building (a remembered view keeps its own tilt)
    const pitch = flat && !saved ? 0 : start.pitch;
    this.route = { ...route, building: target?.pand ?? route.building };
    this.pendingSelect = target?.pand ?? null;
    this.pendingAt = target ? [target.lon, target.lat] : null;
    this.frame = makeFrame(start.center[0], start.center[1]);
    this.data = new BuildingData(tileBase, () => this.onData(), () => this.dataSources(), (url) => this.onTileRefused(url));
    // the trees of each cell go to whichever scene is current (the scene starts over far across the country); a scene
    // that comes later gets the cells kept here
    this.trees = new Cells('trees', treesOfTile, (key, lonLat) => {
      if (lonLat) this.treeCells.set(key, lonLat); else this.treeCells.delete(key);
      this.layer?.setTrees(key, lonLat);
      this.renderStatus();
    });
    this.publicSpace = new Cells('public_space', publicSpaceOfTile, (key, cell) => {
      if (cell) {
        this.spaceCells.set(key, cell);
        if (cell.water) this.bgtWater = true;
        // an empty cell has nothing to draw and no water to wait for
        if (cell.quays.length || cell.bridges.length) this.spaceWaiting.set(key, 0);
        // the neighbours that looked for water in this cell before it was there
        for (const k of neighbourKeys(key)) if (this.spaceUnsure.has(k) && !this.spaceWaiting.has(k)) this.spaceWaiting.set(k, 0);
        if (this.spaceWaiting.size) this.markSpace();
        return;
      }
      this.spaceCells.delete(key);
      this.spaceWaiting.delete(key);
      this.spaceUnsure.delete(key);
      this.layer?.publicSpace.setCell(key, null);
      this.renderStatus();
    });
    this.map = new MapLibreMap({
      container,
      style,
      center: start.center,
      zoom: sweep ? start.zoom - 0.4 : start.zoom,
      pitch: sweep ? 38 : intro ? 0 : pitch,
      bearing: sweep ? start.bearing - 78 : intro ? 0 : start.bearing,
      maxPitch: 78,
      hash: true,
      canvasContextAttributes: { antialias: true },
      attributionControl: { compact: true, customAttribution: ATTRIBUTION },
      locale: LOCALE,
      // our data tiles are asked with the open mapset's tile token
      transformRequest: (url) => ({ url: withTileToken(url) }),
    });
    this.map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    this.map.addControl(new GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right');
    this.map.addControl(new ScaleControl({ maxWidth: 110 }), 'bottom-right');
    // on a phone the credits start folded behind their button, one tap away: MapLibre shows them in full until the map
    // is first dragged, and there that covers a fifth of the map
    if (matchMedia('(max-width: 640px)').matches) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    // a 3D map has asked for its engine already (create): this takes it from there and starts its workers
    if (!this.wantFlat) void this.load3d();
    // a link's layers, filter and "Wat als" (map/link.ts); "Wat als" starts once the 3D view is there (applyLinkSim)
    const link = parseLink();
    this.linkLayers = link.layers;
    // a public mapset has no "Wat als": its link opens the map as it is now, and the address loses the simulation
    if (link.sim && !mapset?.public) {
      if (link.sim.value !== null) ui.sim[SIM_SLIDER[link.sim.mode].key] = link.sim.value;
      if (link.sim.mode === 'flood') ui.sim.rain = link.sim.rain ?? (link.sim.value !== null ? 'own' : ui.sim.rain);
      this.linkSim = link.sim;
      // in 2D it waits, and says so as "Vraag de kaart" does
      if (flat) ui.notice = [ui.notice, (this.simNotice = `“Wat als” (${simLabel(link.sim.mode, ui.sim)}) werkt in de 3D-weergave: zet 3D-panden aan.`)].filter(Boolean).join(' ');
    }
    if (mapset) this.setMapset(mapset);
    else { ui.simHere = true; this.restoreTheme(); ui.group = this.chosen.group; ui.themeId = this.chosen.id; this.renderLayers(); this.renderLegend(); }
    if (link.filter) this.setFilter(link.filter.conditions, link.filter.match);
    // the address follows the map from here: canonical form (old /kaart/… and …/gebouw/… links), Back and Forward. An
    // address naming a mapset that did not open is left as it was.
    if (!route.mapset || mapset) writeRoute(this.route, false);
    addEventListener('popstate', () => { this.followRoute(parseRoute()); this.scheduleLink(); });
    // The renewal timer alone misses a computer that slept or a tab the browser froze: the token can end while nothing
    // runs, and the tiles asked on waking are refused. So also look when the page is seen again, comes back from the
    // back-forward cache or the network returns, and when the tile server refuses a tile.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.renewIfEnding(); });
    addEventListener('pageshow', () => this.renewIfEnding());
    addEventListener('online', () => this.renewIfEnding());
    this.map.on('error', (e) => {
      const { error: err, sourceId } = e as { error?: { status?: number; url?: string }; sourceId?: string };
      if (err?.status === 403 && err.url) this.onTileRefused(err.url, sourceId);
    });

    this.map.on('load', () => {
      this.started = true;
      const firstSymbol = this.firstSymbol();
      this.map.addSource('selection', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({
        id: 'selection-ring', type: 'circle', source: 'selection',
        paint: { 'circle-pitch-alignment': 'map', 'circle-color': LOOKS[ui.mode].selection, 'circle-opacity': 0.1, 'circle-stroke-color': LOOKS[ui.mode].selection, 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.8, 'circle-radius': 0 },
      }, firstSymbol);
      // the area the legend counts (the loaded data tiles): a dashed outline, drawn when the visitor asks for it
      this.map.addSource('count-area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({
        id: 'count-area-line', type: 'line', source: 'count-area', layout: { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#E9EDF2', 'line-width': 2, 'line-dasharray': [1.5, 2.5], 'line-opacity': 0.9 },
      }, firstSymbol);
      // the place of the 3D buildings: they are put here once their engine is loaded (addLayer3d)
      this.map.addLayer({ id: SLOT_3D, type: 'background', layout: { visibility: 'none' } }, firstSymbol);
      // flat mode: our own building tiles (layers added by renderFlat) and the outline of a building picked there
      this.map.addSource('fm', { type: 'vector', url: `${TILESERVER}/buildings` });
      this.map.addLayer({
        id: 'fm-flat-selected', type: 'line', source: 'fm', 'source-layer': 'buildings', minzoom: 13,
        filter: ['==', ['get', 'building_id'], ''], paint: { 'line-color': LOOKS[ui.mode].selection, 'line-width': 3 },
      }, firstSymbol);
      // without a GPU the shadow pass costs seconds per frame: start with shadows off there (?shadows=on forces them)
      const forced = new URLSearchParams(location.search).get('shadows');
      ui.shadows = forced ? forced === 'on' : !this.software;
      this.applyMode(false);
      // the opening sweep belongs to the 3D view; a 2D map just opens, seen from straight above (unless the address
      // or a remembered position says how to look)
      if (intro && !this.wantFlat) this.map.easeTo({ ...start, duration: 3200, easing: (t) => 1 - Math.pow(1 - t, 3) });
      else {
        if (intro) this.map.jumpTo({ center: start.center, zoom: start.zoom, pitch: 0, bearing: 0 });
        this.onMoveEnd();
      }
    });
    this.map.on('moveend', () => this.onMoveEnd());
    this.map.on('mousemove', (e) => {
      // A guest on a public map gets no information per building, as on the map before this one: the colours and the
      // legend are what is public. So no hover card, no hover mark and no pointer that says "click me".
      if (!this.isUser) return;
      if (this.hoverFrame || this.ui.ground.up) return;
      this.hoverFrame = requestAnimationFrame(() => {
        this.hoverFrame = 0;
        if (this.flat) {
          const p = this.flatAt(e.point.x, e.point.y);
          this.map.getCanvas().style.cursor = p ? 'pointer' : '';
          if (!p) { this.ui.tooltip = null; return; }
          const id = String(p.building_id).slice(-16);
          const b = this.data.index.get(id) ?? -1;
          this.tooltipFor(b, b >= 0 ? this.data.buildings[b] : this.data.outside.has(id) ? {} : p, null, e.point.x, e.point.y, id);
          return;
        }
        const building = this.layer?.pick(e.point.x, e.point.y) ?? null;
        // a quay wall or a bridge in front of the building (or with none behind it): only what it is
        const found = this.ui.quays ? this.layer?.pickPublicSpace(e.point.x, e.point.y) ?? null : null;
        const space = found && (!building || found.distance < building.distance) ? found : null;
        const hit = space ? null : building;
        this.setHover(hit);
        if (space) { this.ui.tooltip = spaceTip(space.shape, e.point.x, e.point.y); return; }
        // a building drawn as a block (its 3D model is unusable) is found the way the flat map finds one
        const block = !hit && this.blockIds.size ? this.flatAt(e.point.x, e.point.y) : null;
        if (block) {
          this.map.getCanvas().style.cursor = 'pointer';
          const id = String(block.building_id).slice(-16);
          const b = this.data.index.get(id) ?? -1;
          this.tooltipFor(b, b >= 0 ? this.data.buildings[b] : this.data.outside.has(id) ? {} : block, null, e.point.x, e.point.y, id);
          return;
        }
        this.renderTooltip(hit, e.point.x, e.point.y);
      });
    });
    // (the frame that would still draw the last hover is dropped too)
    const noTip = () => { cancelAnimationFrame(this.hoverFrame); this.hoverFrame = 0; this.renderTooltip(null, 0, 0); };
    this.map.on('mouseout', () => { this.setHover(null); noTip(); });
    this.map.on('movestart', noTip);
    this.map.on('click', (e) => {
      // A user's click opens the building's panel. A guest's marks the building and opens the card that says logging in
      // shows its data (renderLoginCard); a click beside the buildings takes the mark away.
      const at: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      // the houses are not where they were: nothing is chosen while the ground is up
      if (this.ui.ground.up || this.ui.ground.rising) return;
      if (!this.flat) {
        const hit = this.layer?.pick(e.point.x, e.point.y) ?? null;
        const block = !hit && this.blockIds.size ? this.flatAt(e.point.x, e.point.y) : null;
        if (block) return this.selectFlat({ id: String(block.building_id).slice(-16), props: block, at });
        return this.select(hit);
      }
      const p = this.flatAt(e.point.x, e.point.y);
      this.selectFlat(p ? { id: String(p.building_id).slice(-16), props: p, at } : null);
    });
    if (location.search.includes('debug')) {
      Object.assign(window as any, { __pick: (x: number, y: number) => this.layer?.pick(x, y) ?? null, __ctl: this });
      // the 3D layer comes later, and another one when the scene starts over: always the one there is now (or null)
      Object.defineProperty(window, '__layer', { get: () => this.layer, configurable: true });
    }
  }

  private firstSymbol() {
    return this.map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  }

  // ---- view changes -------------------------------------------------------------------------------------------------
  private onMoveEnd() {
    const c = this.map.getCenter();
    if (metres([c.lng, c.lat], [this.frame.lon, this.frame.lat]) > REFRAME_METRES) this.reframe(c.lng, c.lat);
    if (this.map.getZoom() >= MIN_ZOOM_3D) {
      const b = this.map.getBounds();
      this.data.update([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], [c.lng, c.lat]);
    }
    this.updateTiles();
    this.updateTrees();
    this.updatePublicSpace();
    if (this.ui.sim.mode !== 'off') this.scheduleSimGeometry();
    savePosition(this.isUser, { lng: c.lng, lat: c.lat, zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() });
  }

  /** start the 3D scene over around a new origin (far across the country) */
  private reframe(lon: number, lat: number) {
    this.select(null);
    this.setHover(null);
    this.queue.length = 0;
    for (const e of this.entries.values()) if (e.view) this.layer?.removeTile(e.view);
    this.entries.clear();
    this.entryOfView.clear();
    this.syncBlocks();
    this.frame = makeFrame(lon, lat);
    // a map that has not shown 3D yet has no scene to start over: its layer is made around the new origin when it comes
    if (!this.engine || !this.layer) return;
    this.map.removeLayer(this.layer.id);
    this.addLayer3d(this.engine);
  }

  /**
   * The 3D engine, fetched once. Null when it could not be fetched, or when 2D was chosen while it was on its way: it
   * is asked for again the next time the 3D view is shown. Does not touch the map, so it can start before the map has
   * loaded.
   */
  private load3d(): Promise<Engine3d | null> {
    if (this.engine) return Promise.resolve(this.engine);
    this.loading3d ??= import('@/engine/engine3d')
      .then(({ createEngine3d }) => {
        // back in 2D by the time it arrives: no workers are started for a view that is not shown
        if (this.wantFlat) return null;
        return (this.engine = createEngine3d(BUILDINGS_3D.base, BUILDINGS_3D.root));
      })
      .catch((err) => { console.error(err); return null; })
      .finally(() => { this.loading3d = null; });
    return this.loading3d;
  }

  /** a new 3D layer around the frame origin, in its place in the style, set as the map is now */
  private addLayer3d(engine: Engine3d) {
    const layer = (this.layer = engine.makeLayer(this.frame));
    layer.shadows = this.ui.shadows;
    this.map.addLayer(layer, SLOT_3D);
    // while our own tiles draw the buildings (2D, or blocks when the 3D models cannot be reached) it is hidden: setFlat
    if (this.flat) this.map.setLayoutProperty(layer.id, 'visibility', 'none');
    layer.setMode(this.ui.mode);
    for (const [key, lonLat] of this.treeCells) layer.setTrees(key, lonLat);
    for (const [key, cell] of this.spaceCells) if (!this.spaceWaiting.has(key)) layer.publicSpace.setCell(key, cell);
    // a scene started over (far across the country) picks the simulation up where it was
    if (this.ui.sim.mode !== 'off') queueMicrotask(() => this.setSim(this.ui.sim.mode));
    else if (this.linkSim) queueMicrotask(() => this.applyLinkSim());
  }

  // ---- trees ----
  /** trees belong to the 3D view, from close by: in 2D and from far away there are none */
  private updateTrees() {
    if (!this.ui.trees || this.wantFlat || this.flat || this.map.getZoom() < MIN_ZOOM_TREES) {
      if (this.treeCells.size) this.trees.clear();
      return;
    }
    const b = this.map.getBounds(), c = this.map.getCenter();
    this.trees.update([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], [c.lng, c.lat]);
  }

  // ---- quay walls and bridges ----
  /** as the trees: the 3D view, from close by */
  private updatePublicSpace() {
    if (!this.ui.quays || this.wantFlat || this.flat || this.map.getZoom() < MIN_ZOOM_TREES) {
      if (this.spaceCells.size) this.publicSpace.clear();
      return;
    }
    const b = this.map.getBounds(), c = this.map.getCenter();
    this.publicSpace.update([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], [c.lng, c.lat]);
  }

  /**
   * Tell each waiting cell where the water is (the BGT's water in the tiles of the cell and its neighbours, else the base
   * map's water areas: data/public-space.ts markWater) and hand it to the 3D scene. Cells that come together are done
   * together: the base map is asked once. A cell without the BGT's water and with no base-map water near it while the
   * base map is still loading waits for it a little (a few tries), so its walls do not first show on the wrong side;
   * after that it is drawn as it is.
   */
  private markSpace(ms = 60) {
    clearTimeout(this.spaceTimer);
    this.spaceTimer = window.setTimeout(() => {
      const water = this.map.getLayer('water');
      const source = water?.source;
      const features = source ? this.map.querySourceFeatures(source, { sourceLayer: water.sourceLayer }) : [];
      const settled = !source || this.map.isSourceLoaded(source);
      // older tiles have no water layer: then only the base map knows
      const bgt = this.bgtWater ? bgtWaterTest(this.spaceCells, true) : null;
      let later = false;
      for (const [key, tries] of this.spaceWaiting) {
        const cell = this.spaceCells.get(key);
        if (!cell) { this.spaceWaiting.delete(key); continue; }
        const box = cellBox(key);
        // a little around the cell: a wall on its edge looks a few metres out
        const m = 0.0002;
        const test = waterTest(features, [box[0] - m, box[1] - m, box[2] + m, box[3] + m]);
        if (!cell.water && !test && !settled && tries < 4) { this.spaceWaiting.set(key, tries + 1); later = true; continue; }
        if (markWater(cell, bgt, test)) this.spaceUnsure.add(key); else this.spaceUnsure.delete(key);
        this.layer?.publicSpace.setCell(key, cell);
        this.spaceWaiting.delete(key);
      }
      if (later) this.markSpace(900);
      this.renderStatus();
    }, ms);
  }

  /** quay walls and bridges on or off; remembered in this browser */
  setQuays(on: boolean) {
    this.ui.quays = on;
    store.set('fm-quays', on ? 'on' : 'off');
    this.updatePublicSpace();
    this.renderStatus();
  }

  /** the outline of the area the legend counts: the data tiles that are loaded (map/count-area.ts) */
  private renderCountArea() {
    const source = this.map.getSource('count-area') as GeoJSONSource | undefined;
    if (!source || !this.map.getLayer('count-area-line')) return;
    this.map.setLayoutProperty('count-area-line', 'visibility', this.ui.countArea ? 'visible' : 'none');
    if (!this.ui.countArea) return;
    this.map.setPaintProperty('count-area-line', 'line-color', this.ui.mode === 'dark' ? '#E9EDF2' : '#151A21');
    source.setData(countAreaOutline(this.data.readyTiles(), this.data.zoom));
  }

  /** draw the outline of the counted area, or not; remembered in this browser */
  setCountArea(on: boolean) {
    this.ui.countArea = on;
    store.set('fm-count-area', on ? 'on' : 'off');
    this.renderCountArea();
  }

  /** "Weergave" open or folded; remembered in this browser */
  setSettingsOpen(on: boolean) {
    this.ui.settingsOpen = on;
    store.set('fm-settings', on ? 'open' : 'closed');
  }

  setTrees(on: boolean) {
    this.ui.trees = on;
    store.set('fm-trees', on ? 'on' : 'off');
    this.updateTrees();
    this.renderStatus();
  }

  // ---- 3D tiles -----------------------------------------------------------------------------------------------------
  private async updateTiles() {
    if (!this.map.getLayer(SLOT_3D)) return this.renderStatus();
    if (this.wantFlat) {
      if (!this.flat) this.setFlat(true);
      return this.renderStatus();
    }
    // the 3D view is shown: the first time, its engine comes first
    let engine = this.engine;
    if (!engine) {
      const fetched = this.load3d();
      this.renderStatus();
      engine = await fetched;
      // 2D was chosen while it was on its way
      if (this.wantFlat) return this.renderStatus();
    }
    if (!engine) {
      // it could not be fetched (offline, or a newer version is live): blocks, as when the 3D models cannot be reached
      if (!this.flat) this.setFlat(true);
      return this.renderStatus();
    }
    // one layer, also when two view changes waited for the engine
    if (!this.layer) this.addLayer3d(engine);
    if (this.map.getZoom() < MIN_ZOOM_3D) return this.renderStatus();
    const view = this.map.getBounds();
    const seq = ++this.walkSeq;
    let found: LeafTile[];
    this.walking = true;
    this.renderStatus();
    try {
      found = await engine.tileset.leaves([view.getWest(), view.getSouth(), view.getEast(), view.getNorth()]);
    } catch (err) {
      console.error(err);
      if (seq !== this.walkSeq) return;
      this.walking = false;
      if (!this.flat) this.setFlat(true);
      return this.renderStatus();
    }
    // a newer view change already asked again, or 2D was chosen meanwhile
    if (seq !== this.walkSeq) return;
    this.walking = false;
    if (this.flat) this.setFlat(false);
    for (const t of found) this.leaves.set(t.uri, t);
    // a 2D map that borrowed the 3D view for the ground needs the block's own houses, not the city
    const c = this.borrowed ? { lng: this.borrowed[0], lat: this.borrowed[1] } : this.map.getCenter();
    const limit = this.borrowed ? 60 : tileDistance(this.map.getZoom());
    const wanted = found
      .map((t) => ({ t, d: distanceTo(t.bounds, c) }))
      .filter((x) => x.d < limit)
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_TILES);
    this.queue.length = 0;
    for (const { t } of wanted) if (!this.entries.has(t.uri)) this.queue.push(t.uri);
    this.evict(new Set(wanted.map((w) => w.t.uri)));
    this.pump();
    this.renderStatus();
  }

  private evict(wanted: Set<string>) {
    const room = MAX_TILES - this.queue.length;
    if (this.entries.size <= room) return;
    const c = this.map.getCenter();
    const spare = [...this.entries.values()]
      .filter((e) => e.state === 'ready' && !wanted.has(e.uri) && (!e.view || e.view !== this.selected?.view))
      .sort((a, b) => distanceTo(b.bounds, c) - distanceTo(a.bounds, c));
    for (const e of spare.slice(0, this.entries.size - room)) {
      // a tile drawn as blocks has no view
      if (e.view) {
        if (e.view === this.hovered?.view) this.setHover(null);
        this.layer?.removeTile(e.view);
        this.entryOfView.delete(e.view);
      }
      this.entries.delete(e.uri);
    }
    this.syncBlocks();
  }

  /** the buildings of the loaded tiles without a usable 3D model; the blocks are drawn again when the set changed */
  private syncBlocks() {
    const ids = new Set<string>();
    if (!this.flat) for (const e of this.entries.values()) for (const id of e.blocks ?? []) ids.add(id);
    if (ids.size === this.blockIds.size && [...ids].every((id) => this.blockIds.has(id))) return;
    this.blockIds = ids;
    this.renderFlat();
  }

  private pump() {
    // tiles are only queued by the 3D view, which has its engine and its layer by then
    const engine = this.engine;
    if (!engine) return;
    while (this.active < 4 && this.queue.length) {
      const uri = this.queue.shift()!;
      const t = this.leaves.get(uri);
      if (this.entries.has(uri) || !t) continue;
      const loaded = engine.workers.request(engine.tileset.base + uri, this.frame, t.transform);
      const entry: TileEntry = { uri, bounds: t.bounds, state: 'loading' };
      const layer = this.layer;
      this.entries.set(uri, entry);
      this.active++;
      loaded
        .then((tile) => {
          if (this.entries.get(uri) !== entry || layer !== this.layer || !layer) return;
          entry.state = 'ready';
          if (tile.broken) {
            // nothing of this tile's model can be drawn: its buildings become blocks on our own tiles
            entry.blocks = [...new Set(tile.features.map((f) => f.id))];
            this.syncBlocks();
            this.trySelectPendingFlat();
            return;
          }
          entry.view = layer.addTile(tile, new Uint8Array(tile.features.length * 4));
          this.entryOfView.set(entry.view, entry);
          this.linkFeatures(entry);
          layer.setColors(entry.view, this.tileColors(entry), false);
          if (this.ui.sim.mode === 'sink') layer.setSink(entry.view, this.sinkRates(entry));
          else if (this.ui.ground.up) void this.ground?.then((g) => g?.tileCame(entry.view!));
          // the water and the piles know this tile's buildings too, once no more tiles come in
          else if (this.ui.sim.mode !== 'off') this.scheduleSimGeometry();
          this.trySelectPending(entry);
        })
        .catch((err) => {
          console.error(err);
          entry.state = 'error';
          // a tile that failed (a hiccup at the 3D server) left a hole for the rest of the visit: forget it after a
          // while, so the next view change asks for it again
          setTimeout(() => { if (this.entries.get(uri) === entry) this.entries.delete(uri); }, 8000);
        })
        .finally(() => {
          this.active--;
          this.pump();
          this.renderStatus();
        });
    }
  }

  private linkFeatures(entry: TileEntry) {
    const features = entry.view!.tile.features;
    entry.featureBuilding = new Int32Array(features.length);
    for (let i = 0; i < features.length; i++) entry.featureBuilding[i] = this.data.index.get(features[i].id) ?? -1;
  }

  private tileColors(entry: TileEntry): Uint8Array {
    if (this.ui.sim.mode !== 'off' && entry.view) return this.simTileColors(entry);
    const n = entry.featureBuilding!.length;
    const out = new Uint8Array(n * 4);
    const neutral = NEUTRAL[this.ui.mode];
    for (let i = 0; i < n; i++) {
      const b = entry.featureBuilding![i];
      let c = b >= 0 ? neutral.noData : neutral.context;
      if (b >= 0 && this.result && this.result.colors[b] !== NONE && !this.offRows.has(this.result.rows[b]) && (this.soloRow === null || this.result.rows[b] === this.soloRow)) c = this.result.colors[b];
      out[i * 4] = c >> 16;
      out[i * 4 + 1] = (c >> 8) & 255;
      out[i * 4 + 2] = c & 255;
      out[i * 4 + 3] = 255;
    }
    return out;
  }

  private repaintAll(animate: boolean) {
    const sink = this.ui.sim.mode === 'sink';
    for (const entry of this.entries.values()) if (entry.view) {
      this.layer?.setColors(entry.view, this.tileColors(entry), animate);
      if (sink) this.layer?.setSink(entry.view, this.sinkRates(entry));
    }
  }

  // ---- data -----------------------------------------------------------------------------------------------------------
  /** new data tiles arrived (or were dropped): relink every 3D tile, then recolour (at most a few times a second) */
  private onData() {
    if (this.themeTimer) return;
    this.themeTimer = window.setTimeout(() => {
      this.themeTimer = 0;
      this.simInputs.clear();
      for (const e of this.entries.values()) if (e.view) this.linkFeatures(e);
      this.applyTheme(false);
      this.renderCountArea();
      for (const e of this.entries.values()) this.trySelectPending(e);
      this.trySelectPendingFlat();
      this.renderStatus();
    }, 250);
  }

  private applyTheme(animate = true) {
    // the ownership layer names the owners among the buildings loaded: rank them before colouring. When that changed
    // its rule, renderFlat below draws the 2D layers with the new one (it draws them again on every call).
    if (this.theme.layers.includes('owner')) updateOwners(this.data.buildings);
    const shown = `${this.mapset?.id ?? 'all'}:${this.theme.id}`;
    if (shown !== this.offFor) { this.offFor = shown; this.offRows.clear(); this.soloRow = null; this.ui.legend.focus = null; }
    // an area theme colours no buildings (they stay neutral) and draws its layer on the ground. With the Tijdlijn on, the
    // buildings as they were in its month.
    const then = this.historyView();
    this.raw = this.data.buildings.length && !this.theme.area ? evaluateTheme(this.theme, then?.buildings ?? this.data.buildings) : null;
    this.result = this.filtered();
    this.renderHistory();
    this.renderLayers();
    this.renderLegend();
    this.repaintAll(animate);
    this.renderArea();
    this.renderFlat();
    this.renderInfo();
    if (this.ui.sim.mode !== 'off') { this.simStats(); this.scheduleSimGeometry(); }
  }

  // ---- the filter (map/filter.ts) -----------------------------------------------------------------------------------------
  /** the layer's answer with the buildings that do not pass the filter taken out: they count and draw as not in it */
  private filtered(): ThemeResult | null {
    this.pass = null;
    if (!this.filter.conditions.length) return this.raw;
    const test = matcher(this.filter.conditions, this.filter.match);
    const buildings = this.data.buildings;
    const pass = new Uint8Array(buildings.length);
    for (let i = 0; i < buildings.length; i++) pass[i] = test(buildings[i]) ? 1 : 0;
    this.pass = pass;
    if (!this.raw) return null;
    const rows = this.raw.rows.slice(), colors = this.raw.colors.slice();
    for (let i = 0; i < pass.length; i++) if (!pass[i]) { rows[i] = -1; colors[i] = NONE; }
    return { ...this.raw, rows, colors };
  }

  /** a building (index in BuildingData.buildings) that the filter takes out */
  private filteredOut(b: number): boolean {
    return b >= 0 && this.pass !== null && this.pass[b] === 0;
  }

  /**
   * Keep only the buildings that pass these conditions (all of them, or any one); the rest draw and count as not in the
   * layer. Replaces the filter there was. Gives back the conditions that made sense (the rest is left out).
   */
  setFilter(conditions: Condition[], match: Match = 'all'): Condition[] {
    const kept = validConditions(conditions);
    this.filter = { conditions: kept, match: match === 'any' ? 'any' : 'all' };
    this.applyFilter();
    return kept;
  }

  clearFilter() {
    if (!this.filter.conditions.length) return;
    this.filter = { conditions: [], match: 'all' };
    this.applyFilter();
  }

  /** one condition out of the filter (a chip's ×) */
  removeCondition(index: number) {
    const conditions = this.filter.conditions.filter((_, i) => i !== index);
    this.filter = { conditions, match: this.filter.match };
    this.applyFilter();
  }

  private applyFilter() {
    const f = this.filter;
    this.ui.filter.conditions = f.conditions;
    this.ui.filter.match = f.match;
    this.ui.filter.chips = f.conditions.map(conditionLabel);
    this.result = this.filtered();
    this.renderHistory();
    this.renderLegend();
    this.repaintAll(true);
    this.renderFlat();
    this.renderInfo();
    this.scheduleLink();
  }

  /**
   * How many of the buildings loaded around the view (the legend's area, inside the mapset's fence) pass the map's
   * filter and these conditions as well, out of how many; with `groupBy` also per class of that field.
   */
  count(conditions: Condition[] = [], groupBy?: Field): { matched: number; total: number; labels: string[]; groups: { name: string; count: number }[]; loaded: boolean } {
    const extra = validConditions(conditions);
    // the map's filter (all or any one of its conditions) and every one of these
    const onMap = matcher(this.filter.conditions, this.filter.match);
    const also = matcher(extra);
    const passes = (p: Props) => onMap(p) && also(p);
    const split = groupBy && Object.hasOwn(FIELDS, groupBy) ? groups(groupBy) : null;
    const tally = split ? new Array<number>(split.names.length).fill(0) : [];
    let matched = 0;
    for (const p of this.data.buildings) {
      if (!passes(p)) continue;
      matched++;
      if (split) tally[split.of(p)]++;
    }
    const labels = [...this.filter.conditions, ...extra].map(conditionLabel);
    return {
      matched, total: this.data.buildings.length, labels, loaded: this.data.buildings.length > 0 && this.map.getZoom() >= MIN_ZOOM_3D,
      groups: split ? split.names.map((name, i) => ({ name, count: tally[i] })).filter((g) => g.count > 0) : [],
    };
  }

  /**
   * Resolves once the camera has stopped and the data around the view is in (true), or after `ms` (false): a count right
   * after a flight counts the buildings of where it went.
   */
  async settled(ms = 15000): Promise<boolean> {
    const end = Date.now() + ms;
    const wait = (t: number) => new Promise((r) => setTimeout(r, t));
    await wait(60);
    while (Date.now() < end) {
      if (!this.map.isMoving() && !this.data.busy && !this.themeTimer) return true;
      await wait(150);
    }
    return false;
  }

  /** resolves once the 3D view is drawn (its engine loaded), or after `ms` (false) */
  async ready3d(ms = 10000): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.layer && !this.flat) return true;
      if (this.wantFlat) return false;
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  }

  /** every layer of the open mapset (or of the whole map), to choose from by id */
  get layerChoices(): { id: string; name: string }[] {
    return this.catalog.themes.map((t) => ({ id: t.id, name: t.name }));
  }

  /** show a layer by its id, in its own tab; its name, or null when there is no such layer */
  showLayer(id: string): string | null {
    const t = this.catalog.themes.find((x) => x.id === id);
    if (!t) return null;
    if (t.group !== this.ui.group) this.setGroup(t.group);
    this.setTheme(t.id);
    return t.name;
  }

  get zoom(): number { return this.map.getZoom(); }

  zoomBy(step: 1 | -1) {
    if (step > 0) this.map.zoomIn(); else this.map.zoomOut();
  }

  // ---- ground layers (areas, building blocks) ----------------------------------------------------------------------------
  /** a vector source on our tileserver by name, added once ('buildings' is the flat-mode source 'fm') */
  private sourceFor(name: string): string {
    if (name === 'buildings') return 'fm';
    const id = `fm-${name}`;
    if (this.map.getSource(id)) return id;
    // a source for some readers only has no tile list to read: its tiles are named here (the address gets the token
    // as every data tile's does, in transformRequest)
    if (name === CANDIDATE_SOURCE) this.map.addSource(id, { type: 'vector', tiles: [`${TILESERVER}/${name}/{z}/{x}/{y}`], minzoom: 12, maxzoom: 16 });
    else this.map.addSource(id, { type: 'vector', url: `${TILESERVER}/${name}` });
    return id;
  }

  /** one of the current map app's own layers (area-layers.json) on the ground, under the 3D buildings */
  private addGround(layerId: string, id: string) {
    const spec = (AREA_LAYERS as Record<string, any>)[layerId];
    if (!spec || !this.map.getLayer(SLOT_3D)) return;
    // the current map app keeps its layers hidden until a user turns them on: here they are on when added. Under the 3D
    // layer, or under its place when it is not there (yet): it then comes above them.
    this.map.addLayer({ ...spec, id, source: this.sourceFor(spec.source), layout: { ...spec.layout, visibility: 'visible' } }, this.layer?.id ?? SLOT_3D);
  }

  private renderArea() {
    if (!this.map.getSource('fm')) return;
    if (this.map.getLayer('fm-area')) this.map.removeLayer('fm-area');
    if (this.theme.area) this.addGround(this.theme.area, 'fm-area');
  }

  setClusters(on: boolean) {
    this.ui.clusters = on;
    if (this.map.getLayer('fm-cluster')) this.map.removeLayer('fm-cluster');
    if (on) this.addGround('building-cluster', 'fm-cluster');
  }

  // ---- flat mode --------------------------------------------------------------------------------------------------------
  private setFlat(on: boolean) {
    this.flat = on;
    if (on) this.select(null);
    else this.selectFlat(null);
    if (this.layer) this.map.setLayoutProperty(this.layer.id, 'visibility', on ? 'none' : 'visible');
    // the flat map draws every building itself; back in 3D the tiles without a usable model are found again
    this.blockIds = new Set();
    this.renderFlat();
    this.syncBlocks();
    this.renderStatus();
    if (!on) this.applyLinkSim();
  }

  /** the visitor's choice between the 3D models and plain blocks; remembered in this browser */
  setView(flat: boolean) {
    // the simulation lives in the 3D scene: the blocks have nothing to show it on
    if (flat && this.ui.sim.mode !== 'off') this.setSim('off');
    this.borrowed = null;
    if (flat) void this.ground?.then((g) => g?.lower());
    store.set('fm-view', flat ? 'flat' : '3d');
    if (flat) this.toFlat();
    else {
      this.wantFlat = this.ui.flat = false;
      this.setFlat(false);
      if (this.map.getPitch() < 20) this.map.easeTo({ pitch: START.pitch, duration: 600 });
      void this.updateTiles();
    }
  }

  private toFlat(tilt = true) {
    this.wantFlat = this.ui.flat = true;
    // the 3D models go: nothing of them is kept in memory while the blocks are shown
    this.walkSeq++;
    this.walking = false;
    this.queue.length = 0;
    this.setHover(null);
    for (const e of this.entries.values()) if (e.view) this.layer?.removeTile(e.view);
    this.entries.clear();
    this.entryOfView.clear();
    this.setFlat(true);
    this.updateTrees();
    this.updatePublicSpace();
    // a 2D map is looked at from straight above
    if (tilt) this.map.easeTo({ pitch: 0, duration: 600 });
  }

  /** the active theme's layers as fill-extrusions on our tiles; the first layer of the theme is drawn on top */
  private renderFlat() {
    if (!this.map.getSource('fm')) return;
    for (const id of this.flatLayers) if (this.map.getLayer(id)) this.map.removeLayer(id);
    this.flatLayers = [];
    // In the 3D view only the buildings without a usable 3D model are drawn here, as blocks between the models.
    const some = !this.flat && this.blockIds.size > 0;
    if (!this.flat && !some) return;
    const only = some ? ['in', ['get', 'building_id'], ['literal', [...this.blockIds].map((id) => `NL.IMBAG.PAND.${id}`)]] : null;
    const within = (filter: unknown) => (only ? (filter && filter !== true ? ['all', filter, only] : only) : filter);
    // By choice ("3D-panden" off) the buildings are flat shapes on the ground, a plain 2D map. Only when the 3D models
    // cannot be reached do they stand up as blocks, so the map still reads as the 3D one.
    const planes = this.flat && this.wantFlat;
    const paint = (color: unknown, lift: number) => (planes
      ? { 'fill-color': color, 'fill-opacity': 0.92 }
      : { 'fill-extrusion-color': color, 'fill-extrusion-height': ['+', ['coalesce', ['get', 'height'], 8], lift], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.92 }) as any;
    // one of two layer types: the style spec's types cannot say "either"
    const type: any = planes ? 'fill' : 'fill-extrusion';
    // A layer's name says its type. MapLibre keeps a layer's tile data by its name: a block added under the name a flat
    // shape had a moment ago is drawn with that shape's data for a frame or two, and that draw throws.
    const name = (rule: string) => `${planes ? 'fm-flat' : 'fm-block'}-${rule}`;
    // "Omgeving": every building no layer of the theme draws, in the neutral grey of the 3D view (never under a
    // coloured block, so the two never fight over the same walls). Layers on other sources (facade scan, incidents) are
    // drawn on their own tiles, so the grey cannot exclude their buildings: there the coloured blocks sit just above it.
    // A legend row that is switched off: its buildings are not drawn by the layer whose row it is, nor by the layers
    // under it (in 3D the first layer that draws a building decides, and there it turns grey).
    const offs = offExpressions(this.theme, this.rowsOff());
    const offAbove: unknown[] = [];
    const kept = this.flatFilter();
    const styles = this.theme.layers.map((rule) => {
      const style = layerStyle(rule);
      const hide = style.source === 'buildings' ? offs.get(rule) : undefined;
      const parts: unknown[] = [];
      if (style.filter) parts.push(style.filter);
      if (hide) parts.push(['!', hide]);
      if (style.source === 'buildings') for (const h of offAbove) parts.push(['!', h]);
      if (hide) offAbove.push(style.filter ? ['all', style.filter, hide] : hide);
      // outside the mapset's fence a building stays grey, as in 3D
      if (this.fence) parts.push(this.fence);
      // and so does a building the filter takes out
      if (kept) parts.push(style.source === 'buildings' ? kept.buildings : kept.other());
      const filter = parts.length > 1 ? ['all', ...parts] : parts[0] ?? null;
      return { rule, ...style, filter };
    });
    const filters = styles.filter((s) => s.source === 'buildings').map((s) => s.filter ?? true);
    // between the 3D models a building no layer draws stands there in grey, as its neighbours do
    if (!filters.includes(true)) {
      const rest = within(filters.length ? ['!', ['any', ...filters]] : null);
      this.map.addLayer({
        id: name('context'), type, source: 'fm', 'source-layer': 'buildings', minzoom: 13,
        ...(rest ? { filter: rest as any } : {}),
        paint: paint(toHex(NEUTRAL[this.ui.mode].noData), 0),
      }, 'fm-flat-selected');
      this.flatLayers.push(name('context'));
    }
    for (const { rule, filter: plain, color, source } of [...styles].reverse()) {
      const id = name(rule);
      const own = source !== 'buildings';
      // the layers on other tiles (facade scan, incidents) carry no pand number to pick the blocks by: 3D view, not drawn
      if (some && own) continue;
      const filter = within(plain);
      this.map.addLayer({
        id, type, source: this.sourceFor(source), 'source-layer': source, minzoom: 13,
        ...(filter ? { filter: filter as any } : {}),
        // as blocks: a few centimetres higher than the grey context blocks, which share these buildings' walls
        paint: paint(color, own ? 0.05 : 0),
      }, 'fm-flat-selected');
      this.flatLayers.push(id);
    }
    // The Tijdlijn: the layers above draw the values of now from the tiles; the buildings whose colour in the chosen
    // month is another are painted over them in that colour.
    const then = this.historyPaint();
    if (then) {
      this.map.addLayer({
        id: name('history'), type, source: 'fm', 'source-layer': 'buildings', minzoom: 13,
        filter: within(['in', ['get', 'building_id'], ['literal', then.ids]]) as any, paint: paint(then.color, 0.1),
      }, 'fm-flat-selected');
      this.flatLayers.push(name('history'));
    }
  }

  // ---- the Tijdlijn (map/history.ts) ---------------------------------------------------------------------------------
  /** the sources asked along with the ordinary data tiles: those the token names, and the history for a user */
  private dataSources(): string[] {
    const named = namedSources();
    return this.isUser && !named.includes(HISTORY_SOURCE) ? [...named, HISTORY_SOURCE] : named;
  }

  /**
   * The Tijdlijn's state from what is loaded, and, when its month colours this layer, every building as it was then.
   * It follows the model in use: on a map of another model it leaves the colours alone.
   */
  private historyView(): { buildings: Props[] } | null {
    const h = this.ui.history;
    const months = historyMonths(this.data.months);
    if (months.join() !== h.months.join()) h.months = months;
    h.available = months.length > 0 && this.dataSources().includes(HISTORY_SOURCE);
    h.index = Math.min(h.index, Math.max(0, months.length - 1));
    h.label = months[h.index] ? monthLabel(months[h.index]) : '';
    const layer = hasHistory(this.theme), model = this.buildingsAt === 'buildings';
    h.note = !h.on || !h.available ? '' : !layer ? 'Deze laag heeft geen tijdlijn: kies een funderings- of risicolaag.'
      : !model ? 'De tijdlijn volgt het huidige model, niet het model van deze kaart.' : '';
    this.historyAt = null;
    if (!h.on || !h.available || !layer || !model || !this.data.buildings.length) return null;
    const view = monthView(this.data.buildings, months[h.index]);
    this.historyAt = { month: months[h.index], absent: view.absent, absentCount: view.absentCount };
    return view;
  }

  /** the answer of now next to the month's, with the same filter, and the line that counts the difference */
  private renderHistory() {
    this.historyNow = null;
    this.ui.history.line = '';
    if (!this.historyAt || !this.result) return;
    const now = evaluateTheme(this.theme, this.data.buildings);
    if (this.pass) for (let i = 0; i < this.pass.length; i++) if (!this.pass[i]) { now.rows[i] = -1; now.colors[i] = NONE; }
    this.historyNow = now;
    this.ui.history.line = changedLine(changedCount(now, this.result, this.historyAt.absent), this.historyAt.absentCount, this.historyAt.month);
  }

  /** for the flat map: the buildings to paint over, and their colours in the month as one MapLibre expression */
  private historyPaint(): { ids: string[]; color: unknown } | null {
    if (!this.historyNow || !this.result) return null;
    const off = this.rowsOff(), neutral = NEUTRAL[this.ui.mode].noData;
    const groups = repainted(this.data.buildings, this.historyNow, this.result, (r, i) => drawnColor(r, i, off, neutral));
    if (!groups.size) return null;
    return {
      ids: [...groups.values()].flat(),
      color: ['match', ['get', 'building_id'], ...[...groups].flatMap(([c, ids]) => [ids, toHex(c)]), toHex(neutral)],
    };
  }

  /** the Tijdlijn on or off; on, it starts at the first month */
  setHistory(on: boolean) {
    if (on === this.ui.history.on) return;
    this.ui.history.on = on;
    if (on) this.ui.history.index = 0;
    this.applyTheme();
  }

  /** the Tijdlijn's month (its index in ui.history.months); while the slider moves, at most one colouring per frame */
  setHistoryMonth(index: number) {
    const h = this.ui.history;
    const i = Math.max(0, Math.min(h.months.length - 1, Math.round(index)));
    if (i === h.index) return;
    h.index = i;
    h.label = monthLabel(h.months[i]);
    if (!h.on || this.historyFrame) return;
    this.historyFrame = requestAnimationFrame(() => { this.historyFrame = 0; this.applyTheme(); });
  }

  /**
   * The filter for the 2D map: an expression on our building tiles and, for a layer drawn from tiles of its own (facade
   * scans, meldingen), the pand numbers of the loaded buildings it draws that pass. Null without a filter.
   */
  private flatFilter(): { buildings: unknown; other: () => unknown } | null {
    if (!this.filter.conditions.length) return null;
    const incidents = this.data.buildings.filter((p) => p.incident === true).map((p) => String(p.id));
    const buildings = toExpression(this.filter.conditions, this.filter.match, incidents);
    if (buildings === null) return null;
    let other: unknown = null;
    return {
      buildings,
      other: () => {
        if (other !== null) return other;
        const ids: string[] = [];
        const pass = this.pass, raw = this.raw;
        if (pass && raw) for (let i = 0; i < pass.length; i++) if (pass[i] && raw.rows[i] !== -1) ids.push(String(this.data.buildings[i].id));
        return (other = pandIn(ids));
      },
    };
  }

  /** properties of the building under the pointer in flat mode */
  private flatAt(x: number, y: number): Props | null {
    if (!this.flatLayers.length) return null;
    const f = this.map.queryRenderedFeatures([x, y], { layers: this.flatLayers })[0];
    if (!f) return null;
    // the pand id is building_id on buildings, external_id on facade_scan, id on incident
    const p = f.properties as Props;
    return { ...p, building_id: p.building_id ?? p.external_id ?? p.id };
  }

  private selectFlat(sel: { id: string; props: Props; at?: [number, number] | null } | null) {
    this.flatSelected = sel;
    if (sel) { this.selected = null; this.layer?.setSelected(null, -1); }
    if (this.map.getLayer('fm-flat-selected')) {
      this.map.setFilter('fm-flat-selected', ['==', ['get', 'building_id'], sel ? String(sel.props.building_id) : '']);
    }
    this.loadPlace();
    this.renderInfo();
    this.renderLoginCard();
    this.writeSelection();
    if (sel) this.frameSelection();
    if (this.selected || this.flatSelected) void this.mayGround();
  }

  /** the middle of a building's shape on our own tiles (lon, lat); null while no loaded tile holds it */
  private flatCentre(pand: string): [number, number] | null {
    if (!this.map.getSource('fm')) return null;
    // a building on a tile edge comes in parts, one per tile: their extent together
    const parts = this.map.querySourceFeatures('fm', { sourceLayer: 'buildings', filter: ['in', pand, ['to-string', ['get', 'building_id']]] });
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    const add = (c: number[]) => { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); };
    for (const f of parts) {
      const g = f.geometry;
      if (g.type === 'Polygon') g.coordinates.forEach((ring) => ring.forEach(add));
      else if (g.type === 'MultiPolygon') g.coordinates.forEach((poly) => poly.forEach((ring) => ring.forEach(add)));
    }
    return w <= e ? [(w + e) / 2, (s + n) / 2] : null;
  }

  /** where the chosen building is (lon, lat): its 3D model's middle, or the middle of its shape on our own tiles */
  private selectionAt(): [number, number] | null {
    const s = this.selected ? this.layer?.selection : null;
    if (s) return this.layer!.toLngLat(s.x, s.y);
    if (!this.flatSelected) return null;
    return this.flatCentre(this.flatSelected.id) ?? this.flatSelected.at ?? null;
  }

  // ---- picking --------------------------------------------------------------------------------------------------------
  private same(a: Hit | null, b: Hit | null) {
    return a?.view === b?.view && a?.feature === b?.feature;
  }

  select(hit: Hit | null) {
    if (!hit && this.flatSelected) return this.selectFlat(null);
    if (hit && this.flatSelected) {
      // from a block to a 3D model: the block's outline goes
      this.flatSelected = null;
      if (this.map.getLayer('fm-flat-selected')) this.map.setFilter('fm-flat-selected', ['==', ['get', 'building_id'], '']);
    }
    this.stopOrbit();
    this.selected = hit;
    this.layer?.setSelected(hit?.view ?? null, hit?.feature ?? -1);
    this.renderRing();
    this.loadPlace();
    this.renderInfo();
    this.renderLoginCard();
    this.writeSelection();
    if (hit) this.frameSelection();
    if (this.selected || this.flatSelected) void this.mayGround();
  }

  /**
   * The part of the map no panel covers once a building is chosen (px, in the map's box): `free` is where a building
   * is brought, `covers` what lies over the map. The building panel and the guest's login card open after the choice,
   * so their place is known by rule: the panel on the right for a user, the card in the top right corner for a guest;
   * on a phone either one over the lower part, under the layer panel folded to its head and the search.
   */
  private freeArea(): { free: Box; covers: Box[]; width: number; height: number } {
    const box = this.map.getContainer().getBoundingClientRect();
    const width = box.width, height = box.height;
    const rect = (r: DOMRect): Box => ({ x0: r.left - box.left, x1: r.right - box.left, y0: r.top - box.top, y1: r.bottom - box.top });
    const covers: Box[] = [];
    let x0 = 0, x1 = width, y0 = 0, y1 = height;
    if (matchMedia('(max-width: 640px)').matches) {
      const search = document.querySelector('.panel .search')?.getBoundingClientRect();
      y0 = search ? search.bottom - box.top + 10 : 120;
      const card = document.querySelector('.login-card')?.getBoundingClientRect();
      y1 = this.isUser ? height * 0.32 : height - (card?.height || 176) - 8;
      covers.push({ x0: 0, x1: width, y0: 0, y1: y0 }, { x0: 0, x1: width, y0: y1, y1: height });
    } else {
      const panel = document.querySelector('.panel')?.getBoundingClientRect();
      if (panel?.width) {
        covers.push(rect(panel));
        // a tall panel takes the left side; a folded one only its corner
        if (panel.height > height / 2) x0 = panel.right - box.left;
      }
      if (this.isUser) {
        x1 = width - 448;
        covers.push({ x0: x1, x1: width, y0: 0, y1: height });
      } else {
        const card = document.querySelector('.login-card')?.getBoundingClientRect();
        covers.push(card?.width ? rect(card) : { x0: width - 384, x1: width - 64, y0: 16, y1: 204 });
      }
    }
    return { free: { x0: x0 + 32, x1: x1 - 32, y0: y0 + 32, y1: y1 - 32 }, covers, width, height };
  }

  /** the shift (px) that brings the middle of the view to the middle of the free part */
  private freeOffset(): [number, number] {
    const { free, width, height } = this.freeArea();
    if (free.x1 <= free.x0 || free.y1 <= free.y0) return [0, 0];
    return [(free.x0 + free.x1) / 2 - width / 2, (free.y0 + free.y1) / 2 - height / 2];
  }

  /**
   * After a building is chosen (on the map, by the search or a link; in 3D and in 2D): when it sits under a panel or at
   * the edge of the window, the map brings it to the middle of the part that is free. A building in plain sight stays
   * where it is: the map does not move under the pointer for nothing.
   */
  private frameSelection() {
    const at = this.selectionAt();
    if (!at || this.map.isMoving()) return;
    const p = this.map.project(at);
    const { free, covers, width, height } = this.freeArea();
    if (free.x1 <= free.x0 || free.y1 <= free.y0) return;
    const inView = p.x >= 32 && p.x <= width - 32 && p.y >= 32 && p.y <= height - 32;
    const covered = covers.some((c) => p.x >= c.x0 - 16 && p.x <= c.x1 + 16 && p.y >= c.y0 - 16 && p.y <= c.y1 + 16);
    if (inView && !covered) return;
    this.map.easeTo({ center: at, offset: this.freeOffset(), duration: 700, essential: true });
  }

  /**
   * "Rondkijken": the camera circles once around the chosen building (around the middle of the view when none is
   * chosen), and stops when the visitor touches the map, chooses something, or asks again.
   */
  async toggleOrbit() {
    if (this.ui.orbiting) { this.stopOrbit(); return; }
    if (this.ui.ground.up) {
      this.orbit = (await this.ground)?.orbit(() => { this.orbit = null; this.ui.orbiting = false; }) ?? null;
      this.ui.orbiting = !!this.orbit;
      return;
    }
    const s = this.layer?.selection;
    const c: [number, number] = s ? this.layer!.toLngLat(s.x, s.y) : [this.map.getCenter().lng, this.map.getCenter().lat];
    this.ui.orbiting = true;
    const begin = () => { this.orbit = startOrbit(this.map, c, 28, () => { this.orbit = null; this.ui.orbiting = false; }); };
    if (!this.wantFlat && !this.flat && this.map.getPitch() < 45) {
      this.orbitStart = begin;
      this.map.easeTo({ center: c, pitch: 58, duration: 900, essential: true });
      this.map.once('moveend', () => { const start = this.orbitStart; this.orbitStart = null; start?.(); });
    } else begin();
  }

  /** stop circling, also when the camera is still on its way to the start */
  private stopOrbit() {
    this.orbitStart = null;
    if (this.orbit) this.orbit.stop();
    else this.ui.orbiting = false;
  }

  private setHover(hit: Hit | null) {
    if (this.same(hit, this.hovered)) return;
    const previous = this.hovered?.view ?? null;
    this.hovered = hit;
    this.layer?.setHovered(hit?.view ?? null, hit?.feature ?? -1, previous);
    this.map.getCanvas().style.cursor = hit ? 'pointer' : '';
  }

  private trySelectPending(entry: TileEntry) {
    if (!this.pendingSelect || !entry.view) return;
    const f = entry.view.tile.features.findIndex((x) => x.id === this.pendingSelect);
    if (f < 0) return;
    this.pendingSelect = null;
    this.select({ view: entry.view, feature: f });
  }

  /**
   * Fly to a place from the search; select its pand once its tile is there. It lands in the middle of the part of the
   * map no panel covers; a 2D map keeps looking straight down. `away`: the place lies outside the open mapset's area,
   * and the map offers the way back.
   */
  goTo(target: { lon: number; lat: number; zoom: number; buildingId?: string }, opts: { away?: boolean } = {}) {
    this.pendingSelect = target.buildingId ?? null;
    this.pendingAt = [target.lon, target.lat];
    this.select(null);
    this.setAway(!!opts.away);
    this.map.flyTo({
      center: [target.lon, target.lat], zoom: Math.max(this.map.getZoom(), target.zoom), ...(this.wantFlat ? {} : { pitch: 60 }),
      bearing: this.map.getBearing(), offset: this.freeOffset(), duration: 2600, essential: true,
    });
    // the tile or the data may be there already (a building close by): then nothing arrives any more to select it on
    this.map.once('moveend', () => { for (const e of this.entries.values()) this.trySelectPending(e); this.trySelectPendingFlat(); this.frameSelection(); });
  }

  /** whether a place with these area codes (CBS: GM…, WK…, BU…) lies outside the open mapset's area; false when they cannot tell */
  outsideArea(codes: AreaCodes): boolean {
    return fenceHolds(this.mapset?.fence ?? null, codes) === false;
  }

  /** the view went outside the open mapset's area (keep the view to come back to: the one before the first step out), or not */
  private setAway(on: boolean) {
    if (!on || !this.mapset) { this.awayFrom = null; this.ui.away = null; return; }
    if (!this.awayFrom) {
      const c = this.map.getCenter();
      this.awayFrom = { center: [c.lng, c.lat], zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() };
    }
    this.ui.away = { name: this.mapset.name };
  }

  /** "Terug naar …": the view from before the search that went outside the map's area, without the building found there */
  goBack() {
    const view = this.awayFrom;
    this.setAway(false);
    this.pendingSelect = null;
    this.select(null);
    if (view) this.map.flyTo({ ...view, duration: 2000, essential: true });
    else if (this.mapset?.center) this.map.flyTo({ center: this.mapset.center, zoom: 15, duration: 2000, essential: true });
  }

  /** the notice about being outside the map's area, closed: the view stays where it is */
  closeAway() {
    this.setAway(false);
  }

  /** a guest's chosen building: the login card (renderInfo is a user's); closed by the visitor until the next choice */
  private renderLoginCard() {
    if (this.isUser) return;
    this.ui.loginCard = this.selected ? this.selected.view.tile.features[this.selected.feature].id : this.flatSelected?.id ?? null;
  }

  /** close the login card; the building stays marked */
  closeLoginCard() {
    this.ui.loginCard = null;
  }

  get centre(): { lon: number; lat: number } {
    const c = this.map.getCenter();
    return { lon: c.lng, lat: c.lat };
  }

  private renderRing() {
    const source = this.map.getSource('selection') as GeoJSONSource | undefined;
    if (!source) return;
    const s = this.layer?.selection;
    source.setData({ type: 'FeatureCollection', features: s ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: this.layer!.toLngLat(s.x, s.y) } }] : [] });
    if (!s) return;
    const px = (zoom: number) => (s.radius + 3) * this.frame.scale * 512 * 2 ** zoom;
    this.map.setPaintProperty('selection-ring', 'circle-radius', ['interpolate', ['exponential', 2], ['zoom'], 10, px(10), 22, px(22)]);
    const colour = LOOKS[this.ui.mode].selection;
    this.map.setPaintProperty('selection-ring', 'circle-color', colour);
    this.map.setPaintProperty('selection-ring', 'circle-stroke-color', colour);
  }

  // ---- mapsets and the address ----------------------------------------------------------------------------------------
  /** open a mapset: its layer set becomes the layer list (names and legends from the API), its fence limits the data */
  private setMapset(m: Mapset) {
    this.mapset = m;
    // "Wat als" is not in a public mapset: one that was on (or waits for the 3D view) ends here
    this.ui.simHere = !m.public;
    if (m.public && (this.ui.sim.mode !== 'off' || this.linkSim)) this.setSim('off');
    setLegends(m.layers);
    // the tabs are the subjects of the mapset's own layers: a click on one stays inside the mapset and its fence
    const themes = mapsetThemes(m.layers, tokenSources(m.tileToken));
    this.catalog = themes.length ? { groups: subjectsOf(themes), themes } : { groups: GROUPS, themes: THEMES };
    this.chosen = this.catalog.themes[0];
    this.also.clear();
    this.restoreTheme();
    this.ui.groups = this.catalog.groups;
    this.ui.group = this.chosen.group;
    this.ui.themeId = this.chosen.id;
    this.ui.mapset = { id: m.id, name: m.name, note: m.note ? markdown(m.note) : '', consent: m.consent ? markdown(m.consent) : '', model: modelOf(buildingsSource(tokenSources(m.tileToken))) };
    store.set(m.public ? 'last-viewed-public-mapset' : 'last-viewed-private-mapset', m.id);
    store.set('fm-last-mapset', m.id);
    this.useTileToken(m);
    this.applyFence();
    document.title = `${m.name} · FunderMaps`;
    this.applyTheme(false);
  }

  /**
   * The open mapset's tile token: the data tiles are asked with it from here on. Tiles that were loaded for other
   * areas (another mapset's token) are dropped and asked again; a token for the same areas keeps what is loaded.
   */
  private useTileToken(m: Mapset) {
    // what a token gives: its areas, and the sources for some readers only that it names
    const gives = (t: string | null) => `${tokenScope(t)} ${tokenSources(t).join(',')}`;
    const before = gives(this.tileToken);
    this.tileToken = m.tileToken;
    setTileToken(m.tileToken);
    if (gives(m.tileToken) !== before) this.reloadDataTiles();
    this.scheduleTokenRenewal(m);
  }

  /**
   * The 2D map's buildings source again, with nothing loaded, and every layer drawn from it back in its place. For
   * when the buildings are read somewhere else than before (another model): then no tile that is loaded may stay.
   * Asking the source to load again is not enough for that: a tile that is being redrawn at that moment keeps what it
   * holds, and the map would show one model under the other's name.
   */
  private rebuildBuildingsSource() {
    if (!this.map.getSource('fm')) return;
    const all = this.map.getStyle()?.layers ?? [];
    const from = (l: unknown) => (l as { source?: string }).source === 'fm';
    // each layer of the source, with the first layer above it that stays
    const mine = all.map((l, i) => ({ l, before: all.slice(i + 1).find((n) => !from(n))?.id })).filter(({ l }) => from(l));
    for (const { l } of mine) this.map.removeLayer(l.id);
    this.map.removeSource('fm');
    this.map.addSource('fm', { type: 'vector', url: `${TILESERVER}/buildings` });
    for (const { l, before } of mine) this.map.addLayer(l, before);
  }

  /** every data tile again: our own per-building data and the map's vector sources on our tile server */
  private reloadDataTiles() {
    this.data.reset();
    // where the buildings are read from now on, also when the map's style is not there yet
    const at = buildingsSource(namedSources());
    const moved = at !== this.buildingsAt;
    this.buildingsAt = at;
    try {
      if (moved) this.rebuildBuildingsSource();
      // a source for some readers only that the token of now does not name leaves the map, with the layer drawn from
      // it: asked with this token the tile server has nothing to give
      const named = `fm-${CANDIDATE_SOURCE}`;
      if (this.map.getSource(named) && !namedSources().includes(CANDIDATE_SOURCE)) {
        for (const id of this.flatLayers) if (this.map.getLayer(id)?.source === named) this.map.removeLayer(id);
        this.flatLayers = this.flatLayers.filter((id) => this.map.getLayer(id));
        this.map.removeSource(named);
      }
      for (const id of Object.keys(this.map.getStyle()?.sources ?? {})) {
        const source = this.map.getSource(id) as (VectorTileSource & { url?: string }) | undefined;
        // (the buildings source that was just made again loads by itself)
        if (moved && id === 'fm') continue;
        if (source?.type === 'vector' && typeof source.url === 'string' && source.url.startsWith(`${TILESERVER}/`) && !source.url.includes('/style/')) source.setUrl(source.url);
        // a source without a tile list (sourceFor): the same tiles again, asked with the token of now
        else if (source?.type === 'vector' && id === named) source.setTiles(source.tiles);
      }
    } catch { /* the map's style is not there yet: nothing is loaded that could be stale */ }
    // The view's data again. Not "when the map is loaded": the sources above have just started loading again, so it
    // never is at this point, and the buildings stayed without data until the map was moved.
    if (this.started) this.onMoveEnd();
  }

  /** ask for a fresh tile token ten minutes before this one ends (and at once when it already has) */
  private scheduleTokenRenewal(m: Mapset) {
    clearTimeout(this.renewTimer);
    if (!m.tileToken || !m.tileTokenExpires) return;
    this.renewTimer = window.setTimeout(() => this.renewNow(), Math.max(0, m.tileTokenExpires - Date.now() - 10 * 60_000));
  }

  /** the open mapset's token ends within ten minutes, or has ended: a fresh one now, not when the timer says */
  private renewIfEnding() {
    const m = this.mapset;
    if (!m?.tileToken || !m.tileTokenExpires || m.tileTokenExpires - Date.now() > 10 * 60_000) return;
    this.renewNow();
  }

  /** a fresh tile token for the open mapset now; a renewal for it that is under way already is not started again */
  private renewNow() {
    const id = this.mapset?.id;
    if (!id) return;
    clearTimeout(this.renewTimer);
    if (this.renewing?.id === id) return;
    const done: Promise<void> = this.renewTileToken(id).finally(() => { if (this.renewing?.done === done) this.renewing = null; });
    this.renewing = { id, done };
  }

  /**
   * The tile server refused a data tile (403). Asked with an earlier token (it was renewed meanwhile): only the tile
   * again. Asked with the token in use: that token has ended, most likely (the machine slept past the timer), so a
   * fresh one, and the refused tiles again once it is there. Once in two minutes at most: a server that refuses every
   * token gets no stream of renewals.
   */
  private onTileRefused(url: string, flatSource?: string) {
    const used = tokenIn(url);
    if (!used || !this.mapset) return;
    const zxy = /\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
    if (flatSource && zxy) {
      const list = this.flatRefused.get(flatSource) ?? [];
      list.push({ z: Number(zxy[1]), x: Number(zxy[2]), y: Number(zxy[3]) });
      this.flatRefused.set(flatSource, list);
    }
    if (used !== this.tileToken) { this.retryRefused(); return; }
    if (this.renewing?.id === this.mapset.id) return;   // its end asks for the tiles again
    if (Date.now() - this.refusedAt < 120_000) return;
    this.refusedAt = Date.now();
    this.renewNow();
  }

  /** the refused tiles again, asked with the token of now (once for a burst of refusals) */
  private retryRefused() {
    if (this.retryTimer) return;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = 0;
      this.data.retryFailed();
      for (const [source, tiles] of this.flatRefused) {
        try { if (this.map.getSource(source)) this.map.refreshTiles(source, tiles); } catch { /* gone meanwhile */ }
      }
      this.flatRefused.clear();
      if (this.started) this.onMoveEnd();
    }, 300);
  }

  private async renewTileToken(id: string) {
    if (this.mapset?.id !== id) return;
    const fresh = await renewMapset(this.mapset, this.isUser, AbortSignal.timeout(8000), (all) => this.freshTokens(all)).catch(() => null);
    if (this.mapset?.id !== id) return;
    if (!fresh?.tileToken) {
      // not now (offline, the API busy): the tiles already on the map stay; try again in a minute
      this.renewTimer = window.setTimeout(() => this.renewNow(), 60_000);
      return;
    }
    this.mapset.tileToken = fresh.tileToken;
    this.mapset.tileTokenExpires = fresh.tileTokenExpires;
    const held = this.mapsets.find((x) => x.id === id);
    if (held) { held.tileToken = fresh.tileToken; held.tileTokenExpires = fresh.tileTokenExpires; }
    const readBefore = buildingsSource(tokenSources(this.tileToken));
    this.tileToken = fresh.tileToken;
    setTileToken(fresh.tileToken);
    const readNow = buildingsSource(tokenSources(fresh.tileToken));
    if (readNow !== readBefore) {
      // the mapset reads its buildings somewhere else than an hour ago: what is loaded is the other model's
      if (this.ui.mapset?.id === id) this.ui.mapset.model = modelOf(readNow);
      this.reloadDataTiles();
    } else {
      // tiles that were refused while the old token had ended are asked again
      this.retryRefused();
    }
    this.scheduleTokenRenewal(this.mapset);
  }

  /** the user's other mapsets keep a fresh token too: switching to one after hours would otherwise use an ended one */
  private freshTokens(all: Mapset[]) {
    for (const held of this.mapsets) {
      const f = all.find((x) => x.id === held.id);
      if (f?.tileToken) { held.tileToken = f.tileToken; held.tileTokenExpires = f.tileTokenExpires; }
    }
  }

  /**
   * Which buildings carry data: those inside the open mapset's fence and, with "Filter op eigendom" on, those whose
   * owner in our tiles is the user's organisation (as the current map app filters). The rest stays neutral.
   */
  private applyFence() {
    const fence = this.mapset ? fenceTest(this.mapset.fence) : null;
    const owner = this.ui.ownerOnly ? this.ui.owner : null;
    const expressions = [this.mapset ? fenceExpression(this.mapset.fence) : null, owner ? ['==', ['get', 'owner'], owner] : null].filter(Boolean) as unknown[][];
    this.fence = expressions.length > 1 ? ['all', ...expressions] : expressions[0] ?? null;
    this.data.setFence(fence || owner ? (p) => (!fence || fence(p)) && (!owner || p.owner === owner) : null);
    if (this.flat || this.blockIds.size) this.renderFlat();
  }

  /**
   * "Filter op eigendom" on or off. `owner` (Gebiedscijfers, for the organisation chosen there) names which of the
   * user's own organisations it keeps; a name that is not one of the user's organisations is ignored: the filter is
   * only ever for the user's own buildings.
   */
  setOwnerOnly(on: boolean, owner?: string) {
    if (owner && session.user?.organizations.some((o) => o.name === owner)) this.ui.owner = owner;
    this.ui.ownerOnly = on && !!this.ui.owner;
    this.applyFence();
  }

  /**
   * Another of the visitor's mapsets, in place: the map, the view and the buildings' data stay; the layers, the legend
   * and the boundary become the other mapset's. (It used to load the page again, which showed an empty map for a
   * while and lost the eye's place: two mapsets could not be compared.) Back returns to the previous one.
   */
  openMapset(slug: string) {
    const m = findMapset(this.mapsets, slug);
    // not one we hold: its own page decides whether it opens
    if (!m) { location.assign(`/map/${encodeURIComponent(slug)}`); return; }
    if (m.id === this.mapset?.id) return;
    this.ui.notice = '';
    this.setAway(false);
    this.setMapset(m);
    this.route = { ...this.route, mapset: m.slug };
    writeRoute(this.route, true);
    this.renderStatus();
  }

  /** the selected building into the address (a new history entry, so Back closes it) */
  private writeSelection() {
    const pand = this.selected ? this.selected.view.tile.features[this.selected.feature].id : this.flatSelected?.id ?? null;
    if (pand === this.route.building) return;
    // The building the address names (or one just searched for) is still on its way to being selected. Until it is, the
    // address keeps naming it, with its panel: clearing it here lost the panel of a link opened in the 2D view.
    if (!pand && this.pendingSelect) return;
    // a building link names a mapset; without one the camera in the hash is the link
    this.route = { ...this.route, building: pand, panel: pand ? this.route.panel : null };
    if (this.mapset) writeRoute(this.route, true);
  }

  /** Back or Forward: open or close the building the address names */
  private followRoute(r: Route) {
    // across a change of mapset: the same switch in place, or that mapset's own page when it is not one we hold
    if (r.mapset && this.mapset && !namesMapset(this.mapset, r.mapset)) {
      const m = findMapset(this.mapsets, r.mapset);
      if (!m) { location.reload(); return; }
      this.setMapset(m);
      this.route = { ...this.route, mapset: m.slug };
      this.renderStatus();
    }
    this.route = { ...this.route, building: r.building, panel: r.panel };
    const current = this.selected ? this.selected.view.tile.features[this.selected.feature].id : this.flatSelected?.id ?? null;
    if (r.building === current) return;
    if (!r.building) { this.pendingSelect = null; this.select(null); return; }
    // (another Back or Forward may have come before the place)
    locate(r.building).then((t) => { if (t && this.route.building === r.building) this.goTo({ lon: t.lon, lat: t.lat, zoom: 17.4, buildingId: t.pand }); });
  }

  /** flat mode: select the building from the address or a search once its data is there */
  private trySelectPendingFlat() {
    if (!this.pendingSelect) return;
    // in the 3D view only a building that is drawn as a block is selected this way; the others wait for their model
    if (!this.flat && !this.blockIds.has(this.pendingSelect)) return;
    const b = this.data.index.get(this.pendingSelect);
    if (b === undefined) {
      // Not in our data, or outside this map's area. Once the map has arrived and nothing is loading any more, the
      // building still opens, on its address alone.
      if (this.data.loading > 0 || this.map.isMoving()) return;
      const id = this.pendingSelect;
      this.pendingSelect = null;
      this.selectFlat({ id, props: { building_id: `NL.IMBAG.PAND.${id}` }, at: this.pendingAt });
      return;
    }
    const props = this.data.buildings[b];
    this.pendingSelect = null;
    this.selectFlat({ id: String(props.id), props, at: this.pendingAt });
  }

  // ---- settings -------------------------------------------------------------------------------------------------------
  /** the layer chosen on this mapset (or on the map without one) the last time, when it still exists */
  private restoreTheme() {
    const key = this.mapset?.id ?? 'all';
    // the layers a link names come first, once, when this mapset has them
    const link = this.linkLayers && this.catalog.themes.some((x) => x.id === this.linkLayers![0]) ? this.linkLayers : null;
    this.linkLayers = null;
    const id = link?.[0] ?? store.get(`fm-layer-${key}`);
    const t = id ? this.catalog.themes.find((x) => x.id === id) : undefined;
    if (t) this.chosen = t;
    // the layers that were on along with it, when it is the same layer and they still exist
    this.also = new Set(t ? (link?.slice(1) ?? (store.get(`fm-layers-also-${key}`) ?? '').split(',')).filter((x) => this.stackable(this.catalog.themes.find((y) => y.id === x))) : []);
    this.compose();
  }

  /** can this layer be shown together with the chosen one: it colours buildings, as the chosen one does, in its group */
  private stackable(t: Theme | undefined): t is Theme {
    return !!t && !t.area && !this.chosen.area && t.group === this.chosen.group;
  }

  /** what is on the map: the chosen layer, with the layers switched on along with it, in the list's order */
  private compose() {
    const on = this.catalog.themes.filter((t) => t.id === this.chosen.id || (this.also.has(t.id) && this.stackable(t)));
    this.theme = stackThemes(on.length ? on : [this.chosen]);
    this.scheduleLink();
  }

  /**
   * The layers, the filter and "Wat als" into the address, in place (map/link.ts). A moment later: a slider that moves
   * writes once, and a switch of mapset writes into its own history entry. An address naming a mapset that did not
   * open is left as it was.
   */
  private scheduleLink() {
    window.clearTimeout(this.linkTimer);
    this.linkTimer = window.setTimeout(() => {
      if (this.route.mapset && !this.mapset) return;
      const also = this.catalog.themes.filter((t) => t.id !== this.chosen.id && this.also.has(t.id) && this.stackable(t)).map((t) => t.id);
      const mode = this.linkSim?.mode ?? this.ui.sim.mode;
      writeLink({
        layers: [this.chosen.id, ...also], conditions: this.filter.conditions, match: this.filter.match,
        sim: mode === 'off' ? null : { mode, value: mode === 'flood' && isRain(this.ui.sim.rain) ? this.ui.sim.rain : this.ui.sim[SIM_SLIDER[mode].key] },
      });
    }, 150);
  }

  private rememberLayers() {
    const key = this.mapset?.id ?? 'all';
    store.set(`fm-layer-${key}`, this.chosen.id);
    store.set(`fm-layers-also-${key}`, [...this.also].join(','));
  }

  /**
   * A layer on or off next to the others (the box beside its name). The last layer on stays on. Switching off the
   * layer that was chosen by name hands that to the highest one left.
   */
  toggleLayer(id: string) {
    const t = this.catalog.themes.find((x) => x.id === id);
    if (!t) return;
    // a part of a layer that is on is on already: nothing to switch
    if (id !== this.chosen.id && !this.also.has(id) && t.layers.every((l) => this.theme.layers.includes(l))) return;
    if (id === this.chosen.id) {
      const next = this.catalog.themes.find((x) => this.also.has(x.id) && this.stackable(x));
      if (!next) return;
      this.also.delete(next.id);
      this.chosen = next;
      this.ui.themeId = next.id;
    } else if (this.also.has(id)) this.also.delete(id);
    else if (this.stackable(t)) this.also.add(id);
    else return;
    this.compose();
    this.rememberLayers();
    this.applyTheme();
  }

  /** a legend row on or off. Off: its buildings count as not in this layer (grey in 3D; on the flat map with "Omgeving") */
  toggleRow(key: number) {
    if (this.offRows.has(key)) this.offRows.delete(key);
    else this.offRows.add(key);
    // a row that goes off under the pointer no longer has anything to show: its focus goes with it
    if (this.offRows.has(key)) { window.clearTimeout(this.soloTimer); if (this.soloRow === key) { this.soloRow = null; this.ui.legend.focus = null; } }
    this.applyRows();
  }

  /** every legend row on again */
  showAllRows() {
    if (!this.offRows.size) return;
    this.offRows.clear();
    this.applyRows();
  }

  /**
   * A legend row under the pointer (null: none): only its buildings keep their colour, so the eye finds them on the map.
   * After a short wait, so sliding over the rows does not repaint the view for each one. A row that is switched off has
   * nothing to show.
   */
  focusRow(key: number | null) {
    window.clearTimeout(this.soloTimer);
    const next = key !== null && this.offRows.has(key) ? null : key;
    if (next === this.soloRow) return;
    this.soloTimer = window.setTimeout(() => {
      // the row may have been switched off in the meantime (a click right after the pointer arrived)
      const row = next !== null && this.offRows.has(next) ? null : next;
      if (row === this.soloRow) return;
      this.soloRow = row;
      this.ui.legend.focus = row;
      this.repaintAll(true);
      this.renderFlat();
    }, next === null ? 60 : 140);
  }

  /** the row under the pointer, for a check */
  get focusedRow(): number | null { return this.soloRow; }

  /** the rows that draw as "not in this layer": the ones switched off and, with a row under the pointer, every other row */
  private rowsOff(): Set<number> {
    if (this.soloRow === null || !this.result) return this.offRows;
    const off = new Set<number>(this.offRows);
    this.result.sections.forEach((s, si) => s.rows.forEach((_, k) => { if (si * 256 + k !== this.soloRow) off.add(si * 256 + k); }));
    return off;
  }

  private applyRows() {
    this.renderLegend();
    this.repaintAll(true);
    this.renderFlat();
  }

  setGroup(g: string) {
    if (g === this.ui.group) return;
    this.ui.group = g;
    if (this.chosen.group !== g) { this.chosen = this.catalog.themes.find((t) => t.group === g)!; this.also.clear(); }
    this.ui.themeId = this.chosen.id;
    this.compose();
    this.rememberLayers();
    this.applyTheme();
  }

  setTheme(id: string) {
    // a layer's name shows that layer by itself: also when it was one of several
    if (id === this.chosen.id && !this.also.size) return;
    this.chosen = this.catalog.themes.find((t) => t.id === id)!;
    this.also.clear();
    this.ui.themeId = id;
    this.compose();
    this.rememberLayers();
    this.applyTheme();
  }

  toggleMode() {
    this.ui.mode = this.ui.mode === 'dark' ? 'light' : 'dark';
    store.set('fm-mode', this.ui.mode);
    this.applyMode(true);
  }

  private applyMode(animate: boolean) {
    document.documentElement.dataset.theme = this.ui.mode;
    restyle(this.map, this.ui.mode);
    this.layer?.setMode(this.ui.mode);
    this.repaintAll(animate);
    this.renderRing();
    this.renderLegend();
    this.renderFlat();
    this.renderCountArea();
    if (this.map.getLayer('fm-flat-selected')) this.map.setPaintProperty('fm-flat-selected', 'line-color', LOOKS[this.ui.mode].selection);
  }

  // ---- the simulation ("Wat als", map/sim.ts) ----------------------------------------------------------------------------
  /** switch the simulation's mode; 'off' = the map as it is. `ease`: the camera leans in (not for a link's own view) */
  setSim(mode: SimMode, ease = true) {
    const sim = this.ui.sim;
    if (mode !== 'off' && !this.ui.simHere) return;
    if (mode !== 'off') void this.ground?.then((g) => g?.lower());
    // a choice made here replaces the one a link brought
    if (this.linkSim) { this.linkSim = null; this.scheduleLink(); }
    if (this.simNotice) { this.ui.notice = this.ui.notice.replace(this.simNotice, '').trim(); this.simNotice = ''; }
    if (mode !== 'off' && (this.flat || !this.layer)) return;
    const was = sim.mode;
    sim.mode = mode;
    sim.legend = legendFor(mode);
    sim.note = noteFor(mode, sim.demo, sim.rain);
    const layer = this.layer;
    if (layer) {
      layer.setGlass(mode === 'under' ? 0.8 : 0, mode === 'sink');
      layer.setSinkScale(mode === 'sink' ? (sim.year - NOW_YEAR) * SINK_EXAGGERATION : 0);
      // the underground view has its own light: no sun shadows on a street you look through
      layer.shadows = mode === 'under' ? false : this.ui.shadows;
      layer.showTrees(mode !== 'under');
      // underground the quay walls go deeper, as the piles do
      layer.publicSpace.setUnder(mode === 'under' ? QUAY_DEPTH * UNDER_EXAGGERATION : 0);
      if (mode !== 'under') { layer.sim.setPiles(null); layer.sim.setBeams(null); layer.sim.setTable(null); layer.sim.setSoil(null); }
      if (mode !== 'flood') { layer.sim.setFlood(null); layer.sim.setRain(0, null); }
    }
    this.repaintAll(true);
    this.simGeometry();
    this.simStats();
    this.scheduleLink();
    // the camera leans in for a look under the street, and back when leaving
    if (mode !== was && ease) {
      const pitch = mode === 'under' ? 70 : mode === 'off' ? undefined : 62;
      const zoom = mode === 'under' ? Math.max(this.map.getZoom(), 16.6) : undefined;
      if (pitch !== undefined) this.map.easeTo({ pitch, zoom, duration: 1100, easing: (t) => 1 - Math.pow(1 - t, 3) });
    }
  }

  /** "Hoosbui": a rain event, or 'own' for the slider's water level */
  setRain(rain: RainChoice) {
    const sim = this.ui.sim;
    if (sim.rain === rain) return;
    sim.rain = rain;
    if (sim.mode === 'flood') { sim.note = noteFor('flood', sim.demo, rain); this.scheduleSimGeometry(0); }
    this.scheduleLink();
  }

  /** move one of the simulation's sliders; the one of "Hoosbui" chooses its own water level instead of an event */
  setSimValue(key: 'year' | 'water' | 'flood', value: number) {
    const sim = this.ui.sim;
    sim[key] = value;
    if (key === 'flood') this.setRain('own');
    if (key === 'year') this.layer?.setSinkScale((value - NOW_YEAR) * SINK_EXAGGERATION);
    // colours and geometry follow at most a few times a second while the slider moves
    if (!this.simColorTimer) this.simColorTimer = window.setTimeout(() => {
      this.simColorTimer = 0;
      this.repaintAll(true);
      this.simStats();
    }, 120);
    if (key !== 'year') this.scheduleSimGeometry(140);
    this.scheduleLink();
  }

  /** a link's "Wat als", once the 3D view is there to show it, on the link's own camera */
  private applyLinkSim() {
    if (this.linkSim && !this.flat && this.layer) this.setSim(this.linkSim.mode, false);
  }

  private simIn(id: string, b: number): SimInput {
    let s = this.simInputs.get(id);
    if (!s) this.simInputs.set(id, (s = simInput(b >= 0 ? this.data.buildings[b] : undefined, id, this.ui.sim.demo)));
    return s;
  }

  /** per feature its subsidence rate, metres a year (negative = down) */
  private sinkRates(entry: TileEntry): Float32Array {
    const features = entry.view!.tile.features;
    const out = new Float32Array(features.length);
    for (let i = 0; i < features.length; i++) {
      const b = entry.featureBuilding?.[i] ?? -1;
      if (b < 0 && !this.ui.sim.demo) continue;
      const v = this.simIn(features[i].id, b).velocity;
      if (v !== null) out[i] = Math.min(0, v) / 1000;
    }
    return out;
  }

  private simTileColors(entry: TileEntry): Uint8Array {
    const features = entry.view!.tile.features;
    const n = features.length;
    const out = new Uint8Array(n * 4);
    const neutral = NEUTRAL[this.ui.mode];
    const sim = this.ui.sim;
    for (let i = 0; i < n; i++) {
      const b = entry.featureBuilding?.[i] ?? -1;
      // a building the filter takes out stays out of the simulation's colours too
      const kept = !this.filteredOut(b);
      const known = (b >= 0 || sim.demo) && kept;
      let c = known || b >= 0 ? neutral.noData : neutral.context;
      let half = false;
      if (known) {
        const s = this.simIn(features[i].id, b);
        if (sim.mode === 'under') {
          const d = dryness(s, sim.water);
          if (d > 0) { c = parseInt(dryColor(d).slice(1), 16); half = true; }
          else if (s.kind) c = parseInt(KIND_COLOR[s.kind].slice(1), 16);
        } else if (sim.mode === 'sink') {
          if (s.velocity !== null) c = parseInt(sinkColor(sunkCm(s, sim.year)).slice(1), 16);
        }
      }
      if (sim.mode === 'flood' && kept) {
        const w = this.water.get(features[i].id);
        if (w !== undefined) c = parseInt(WATER_CLASSES[waterClass(w)].color.slice(1), 16);
      }
      out[i * 4] = c >> 16;
      out[i * 4 + 1] = (c >> 8) & 255;
      out[i * 4 + 2] = c & 255;
      // underground: a building with dry wood stays half there, the rest turns to glass
      out[i * 4 + 3] = sim.mode !== 'under' ? 255 : half ? 222 : 180;
    }
    return out;
  }

  private scheduleSimGeometry(ms = 350) {
    clearTimeout(this.simGeoTimer);
    this.simGeoTimer = window.setTimeout(() => this.simGeometry(), ms);
  }

  /** each 3D feature near the view centre, nearest first: its tile, index, centre (local metres) and distance */
  private featuresNear(radius: number): { entry: TileEntry; f: number; x: number; y: number; d: number }[] {
    const layer = this.layer!;
    const c = this.map.getCenter();
    const centre = layer.toLocal(c.lng, c.lat);
    const out: { entry: TileEntry; f: number; x: number; y: number; d: number }[] = [];
    for (const entry of this.entries.values()) {
      const view = entry.view;
      if (!view) continue;
      for (const part of view.tile.parts) {
        const boxes = part.featureBoxes;
        for (let f = 0; f < part.featureTriStart.length - 1; f++) {
          if (part.featureTriStart[f + 1] <= part.featureTriStart[f]) continue;
          const x = (boxes[f * 6] + boxes[f * 6 + 3]) / 2, y = (boxes[f * 6 + 1] + boxes[f * 6 + 4]) / 2;
          const d = Math.hypot(x - centre.x, y - centre.y);
          if (d <= radius) out.push({ entry, f, x, y, d });
        }
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /** piles and the groundwater table ("Grondwater"), or the street water and the rain ("Hoosbui"), around the view */
  private simGeometry() {
    const layer = this.layer;
    const sim = this.ui.sim;
    if (!layer || this.flat) return;
    const c = this.map.getCenter();
    const l = layer.toLocal(c.lng, c.lat);
    const centre: [number, number] = [l.x, l.y];
    if (sim.mode === 'under') {
      const near = this.featuresNear(380);
      const pieces: number[] = [];
      const beams: number[] = [];
      const U = UNDER_EXAGGERATION;
      const samples: Sample[] = [];
      const seen = new Set<string>();
      const shift = sim.water / 100;
      let piled = 0;
      for (const { entry, f, x, y, d } of near) {
        const view = entry.view!;
        const id = view.tile.features[f].id;
        const b = entry.featureBuilding?.[f] ?? -1;
        if (b < 0 && !sim.demo) continue;
        const s = this.simIn(id, b);
        if (s.water !== null && !seen.has(id)) { seen.add(id); samples.push({ x, y, v: -(s.water - shift) * U }); }
        if (!s.kind || d > 240 || piled > 1400 || pieces.length > 60000 * PILE_STRIDE) continue;
        piled++;
        const head = -HEAD_DEPTH[s.kind] * U, tip = -Math.min(TIP_DEPTH[s.kind], DRAWN_DEPTH) * U;
        const water = s.water === null ? null : -(s.water - shift) * U;
        const dry = dryness(s, sim.water);
        const wet = hexRgb(s.kind === 'concrete' ? KIND_COLOR.concrete : s.kind === 'shallow' ? '#B9A48F' : KIND_COLOR.wood);
        const dryRgb = dry > 0 ? hexRgb(dryColor(dry)) : wet;
        const spacing = s.kind === 'shallow' ? 0.9 : 1.7;
        const segments = layer.footprint(view, f);
        for (let k = 0; k < segments.length; k += 4) {
          const [x1, y1, x2, y2] = [segments[k], segments[k + 1], segments[k + 2], segments[k + 3]];
          const len = Math.hypot(x2 - x1, y2 - y1);
          // the beam on the pile heads along this wall (the footing, for a shallow foundation)
          if (s.kind !== 'concrete') beams.push(x1, y1, x2, y2, s.kind === 'shallow' ? -0.5 * U : head, ...(dry > 0 ? dryRgb : wet));
          const count = Math.max(1, Math.floor(len / spacing));
          for (let i = 0; i < count; i++) {
            const t = (i + 0.5) / count;
            const px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t;
            if (s.kind === 'charger') pieces.push(px, py, -0.3 * U, head, ...hexRgb(KIND_COLOR.concrete));
            if (water !== null && water < head && dry > 0) {
              // the dry part of the wood, from its top down to the water, then the wet part
              const w = Math.max(water, tip);
              pieces.push(px, py, head, w, ...dryRgb);
              if (w > tip) pieces.push(px, py, w, tip, ...wet);
            } else if (s.kind !== 'shallow') pieces.push(px, py, head, tip, ...wet);
          }
        }
      }
      layer.sim.setPiles(pieces.length ? new Float32Array(pieces) : null);
      layer.sim.setBeams(beams.length ? new Float32Array(beams) : null);
      layer.sim.setTable(samples.length > 3 ? gridFrom(samples, centre, 360, 6, 48) : null);
      layer.sim.setSoil(centre, 460);
    } else if (sim.mode === 'flood') {
      // each building once (a tile holds it more than once), nearest first; the ones past the edge only as neighbours
      const grounds: Ground[] = [];
      const ids: string[] = [];
      const seen = new Set<string>();
      let count = 0;
      for (const { entry, f, x, y, d } of this.featuresNear(FLOOD_RADIUS + REACH)) {
        const { id, groundLevel: g } = entry.view!.tile.features[f];
        if (seen.has(id) || g === null || !Number.isFinite(g) || g < -8 || g > 330) continue;
        seen.add(id);
        grounds.push({ x, y, g });
        ids.push(id);
        if (d <= FLOOD_RADIUS) count++;
      }
      this.water.clear();
      const event = rainOf(sim.rain);
      if (grounds.length > 10) {
        const water = waterAt(grounds, count, event ? { net: netMm(event) / 1000 } : { rise: sim.flood / 100 });
        const samples: Sample[] = [];
        let wet = false;
        for (let i = 0; i < count; i++) {
          this.water.set(ids[i], water[i]);
          samples.push({ x: grounds[i].x, y: grounds[i].y, v: water[i] });
          if (water[i] >= 0.001) wet = true;
        }
        layer.sim.setFlood(wet ? gridFrom(samples, centre, FLOOD_RADIUS - 20, 6, 38) : null);
      } else layer.sim.setFlood(null);
      this.repaintAll(true);
      // the harder it rains, the thicker the rain: 60 mm an hour and more is all of it
      layer.sim.setRain(Math.min(1, event ? event.mm / event.minutes : sim.flood / 60), centre);
    }
    this.simStats();
    this.map.triggerRepaint();
  }

  /** the simulation's counters, over the buildings whose data is loaded (as the legend counts them) */
  private simStats() {
    const sim = this.ui.sim;
    const stats: SimUi['stats'] = [];
    if (sim.mode === 'under' || sim.mode === 'sink') {
      let wood = 0, dryNow = 0, dryThen = 0, deep = 0, total = 0, sum = 0;
      this.data.buildings.forEach((p, i) => {
        const s = this.simIn(String(p.id), i);
        if (sim.mode === 'under') {
          if (s.kind === 'wood' || s.kind === 'charger') wood++;
          if (dryness(s, 0) > 0) dryNow++;
          if (dryness(s, sim.water) > 0) dryThen++;
        } else if (s.velocity !== null) {
          const cm = sunkCm(s, sim.year);
          total++; sum += cm;
          if (cm >= 10) deep++;
        }
      });
      if (sim.mode === 'under') {
        stats.push({ value: fmtCount(wood), label: 'panden op houten palen', worse: false });
        stats.push({ value: fmtCount(dryThen), label: sim.water ? `met droge paalkoppen (nu ${fmtCount(dryNow)})` : 'met droge paalkoppen', worse: dryThen > dryNow });
      } else {
        stats.push({ value: fmtCount(deep), label: `panden ≥ 10 cm gezakt in ${sim.year}`, worse: sim.year > NOW_YEAR && deep > 0 });
        stats.push({ value: total ? `${(sum / total).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} cm` : '–', label: 'gemiddeld gezakt', worse: false });
      }
    } else if (sim.mode === 'flood') {
      // the buildings the classes colour: not those a filter takes out
      const classes = [0, 0, 0, 0, 0];
      let deepest = 0;
      for (const [id, w] of this.water) {
        const b = this.data.index.get(id) ?? -1;
        if (this.filteredOut(b)) continue;
        classes[waterClass(w)]++;
        deepest = Math.max(deepest, w);
      }
      sim.classes = classes;
      stats.push({ value: fmtCount(classes[3] + classes[4]), label: 'panden met water aan de gevel', worse: classes[3] + classes[4] > 0 });
      stats.push({ value: `${Math.round(deepest * 100)} cm`, label: 'diepste water aan de gevel', worse: false });
    }
    this.renderSimBuilding();
    sim.stats = stats;
  }

  /** the class of the building's own water at a pand, while "Hoosbui" is on */
  private waterOf(pand: string | null): { class: number; water: string } | null {
    const w = this.ui.sim.mode === 'flood' && pand ? this.water.get(pand) : undefined;
    return w === undefined ? null : { class: waterClass(w), water: waterWords(w) };
  }

  /** the chosen building's part of "Hoosbui", for its panel: none of it for a guest */
  private renderSimBuilding() {
    this.ui.sim.building = this.isUser ? this.waterOf(this.selected ? this.selected.view.tile.features[this.selected.feature].id : this.flatSelected?.id ?? null) : null;
  }

  // ---- "Ondergrond" in the building panel (ground/) --------------------------------------------------------------------------
  /** may this user see the ground? Asked once, the first time a building is chosen; never for a guest */
  private async mayGround() {
    const { ground } = this.ui;
    if (ground.who !== 'wait') return;
    const user = session.user;
    if (!this.isUser || !user) { ground.who = 'no'; return; }
    this.groundSource ??= new GroundSource(GROUND);
    const { for: who } = await this.groundSource.switch();
    ground.trial = who === 'staff';
    ground.who = who === 'users' || (who === 'staff' && user.staff) ? 'yes' : 'no';
  }

  /**
   * "Ondergrond" is open in the building panel (what the panel knows of the building; again when it knows more), or it is
   * not any more (null). `wanted`: the visitor asks for the block in the 3D view, whatever this device is.
   */
  async showGround(b: GroundBuilding | null, wanted = false) {
    const { ground } = this.ui, at = this.selectionAt();
    if (!b) {
      this.groundFor = null;
      if (ground.state !== 'off') Object.assign(ground, { state: 'off', column: null, margin: null });
      void this.ground?.then((g) => g?.lower());
      return;
    }
    if (ground.who !== 'yes' || !at || !this.groundSource) return;
    const pand = this.selected ? this.selected.view.tile.features[this.selected.feature].id : this.flatSelected?.id ?? '', source = this.groundSource;
    if (this.groundFor !== pand) {
      this.groundFor = pand;
      ground.state = 'loading';
      try {
        const [x, y] = toRd(...at);
        const [column, margin, name] = await Promise.all([source.column(x, y), source.margin(x, y), source.source()]);
        if (this.groundFor !== pand) return;
        Object.assign(ground, { column, margin, source: name, state: column ? 'ready' : 'none' });
      } catch (err) {
        console.error(err);
        if (this.groundFor === pand) { ground.state = 'failed'; this.groundFor = null; }
        return;
      }
    }
    if (ground.state !== 'ready') return;
    this.ground ??= import('@/ground/view').then(({ GroundView }) => new GroundView({
      map: this.map, ui: this.ui, layer: () => (this.flat ? null : this.layer), views: () => this.entryOfView.keys(),
      chosen: () => {
        const where = this.selectionAt(), s = this.selected;
        return where && { id: s ? s.view.tile.features[s.feature].id : this.flatSelected!.id, at: where, view: s?.view ?? null, feature: s?.feature ?? -1 };
      },
      borrow3d: (to) => this.borrow3d(to),
      quiet: (on) => this.quietForGround(on),
    }, source)).catch((err) => { console.error(err); this.ground = null; return null; });
    await this.ground.then((g) => (this.groundFor === pand ? g?.raise(b, wanted) : undefined));
  }

  /** a 2D map shows the 3D view for as long as the ground is up, with only the 3D tiles around that building; the visitor's own choice stays as it is */
  private borrow3d(to: { id: string; at: [number, number] } | null) {
    if (to && this.wantFlat) {
      this.borrowed = to.at;
      this.wantFlat = this.ui.flat = false;
      this.moving = true;
      this.pendingSelect = to.id;
      this.pendingAt = to.at;
      this.setFlat(false);
      void this.updateTiles();
    } else if (!to && this.borrowed) {
      const chosen = this.selected ? { id: this.selected.view.tile.features[this.selected.feature].id, at: this.borrowed } : null;
      this.borrowed = null;
      if (chosen) { this.moving = true; this.pendingSelect = chosen.id; this.pendingAt = chosen.at; }
      this.toFlat(false);
      // (one that is not in the data is chosen once the map stands still)
      if (chosen) { this.trySelectPendingFlat(); this.map.once('moveend', () => this.trySelectPendingFlat()); }
    }
  }

  private hushed: string[] = [];
  /** the street names, the ring, the trees, quays, shadows on a phone and the simulation go while the ground is up */
  private quietForGround(on: boolean) {
    const small = matchMedia('(max-width: 640px)').matches;
    if (on && this.ui.sim.mode !== 'off') this.setSim('off');
    if (on && !this.hushed.length) {
      // on a phone the finer lines of the base map as well: around the block there are streets, water and parks, no more
      const fine = small ? /^(highway_(path|motorway)|road_|railway|tunnel|aeroway|boundary|waterway)|_(casing|subtle)$/ : /^$/;
      this.hushed = this.map.getStyle().layers.filter((l) => (l.type === 'symbol' || l.id === 'selection-ring' || fine.test(l.id)) && l.layout?.visibility !== 'none').map((l) => l.id);
      for (const id of this.hushed) this.map.setLayoutProperty(id, 'visibility', 'none');
    } else if (!on) {
      for (const id of this.hushed) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', 'visible');
      this.hushed = [];
    }
    if (!this.layer) return;
    this.layer.showTrees(!on);
    this.layer.publicSpace.group.visible = !on;
    // the shadows are drawn again for every frame of the houses going up and down: too much for a phone
    this.layer.shadows = on && small ? false : this.ui.shadows;
  }

  // ---- UI state -------------------------------------------------------------------------------------------------------
  private renderLayers() {
    const own = (t: Theme) => t.id === this.chosen.id || (this.also.has(t.id) && this.stackable(t));
    const alone = this.catalog.themes.filter(own).length === 1;
    // on without being switched on itself: every layer it draws is drawn by a layer that is on
    const part = (t: Theme) => !own(t) && this.stackable(t) && t.layers.every((l) => this.theme.layers.includes(l));
    this.ui.layers = this.catalog.themes.filter((t) => t.group === this.ui.group).map((t) => ({
      id: t.id, name: t.name, ramp: ramp(legendColors(t)),
      on: own(t) || part(t), stackable: this.stackable(t), fixed: part(t) ? 'part' as const : own(t) && alone ? 'last' as const : null,
    }));
  }

  private renderLegend() {
    const legendUi = this.ui.legend;
    legendUi.title = this.theme.name;
    legendUi.note = this.theme.note ?? '';
    this.ui.filter.summary = '';
    if (this.theme.area) {
      // an area layer: the database legend, no counts (it counts meldingen per area, not buildings)
      legendUi.total = '';
      legendUi.message = '';
      legendUi.note = this.theme.note ?? `${legendTitle(this.theme.area)}, zichtbaar tot zoomniveau 14.`;
      legendUi.sections = [{ title: '', layer: this.chosen.id, rows: legendRows(this.theme.area).map((r) => ({ color: toHex(r.color), name: r.name, count: '', width: 0, empty: false, key: null, off: false })) }];
      legendUi.anyOff = false;
      return;
    }
    if (!this.result) {
      legendUi.total = '';
      legendUi.sections = [];
      // with the ownership filter on, tiles that arrived with nothing of the organisation in them are an answer
      legendUi.message = this.map.getZoom() < MIN_ZOOM_3D ? 'Zoom in voor de panden'
        : this.ui.ownerOnly && this.data.outside.size ? `Geen panden van ${this.ui.owner} in beeld.` : 'Gegevens laden…';
      return;
    }
    const n = this.data.buildings.length;
    const legend = countLegend(this.result);
    // the buildings the filter takes out are a row of their own, apart from those the layer does not draw
    let out = 0;
    if (this.pass) for (const v of this.pass) out += v ? 0 : 1;
    const none = legend.none - out;
    const max = Math.max(1, ...legend.sections.flatMap((s) => s.rows.map((r) => r.count)), none, out);
    if (this.pass) this.ui.filter.summary = `${nf.format(n - out)} van ${nf.format(n)} panden`;
    const row = (color: number, name: string, count: number, key: number | null = null): LegendRowView => ({
      color: toHex(color), name, count: nf.format(count), width: count ? Math.max(1.5, (count / max) * 100) : 0, empty: !count,
      key, off: key !== null && this.offRows.has(key),
    });
    // where they are, in plain words: the size of the area that is loaded around the view (its outline can be drawn)
    legendUi.total = `${nf.format(n)} panden in ± ${nf.format(countAreaKm2(this.data.readyTiles(), this.data.zoom))} km² rond het beeld`;
    legendUi.message = '';
    // each section under the layer of the list whose own legend it is (a part of a combined layer), else the chosen one;
    // its title only where that layer's name does not already say it
    const listed = new Map(this.catalog.themes.filter((t) => t.group === this.ui.group).map((t) => [t.id, t.name]));
    const defs = this.theme.sections ?? this.theme.layers.map((id) => ({ legend: id }));
    legendUi.sections = legend.sections.map((s, si) => {
      const layer = listed.has(defs[si]?.legend) ? defs[si].legend : this.chosen.id;
      return {
        title: s.title === listed.get(layer) || legend.sections.length === 1 ? '' : s.title, layer,
        rows: [...s.rows.map((r, k) => row(r.color, r.name, r.count, si * 256 + k)), ...(s.other ? [row(0x71decc, 'Overig', s.other)] : [])],
      };
    });
    legendUi.anyOff = this.offRows.size > 0;
    const rest = [
      ...(none ? [row(NEUTRAL[this.ui.mode].noData, this.theme.stacked ? 'Niet in deze lagen' : 'Niet in deze laag', none)] : []),
      ...(out ? [row(NEUTRAL[this.ui.mode].noData, 'Buiten het filter', out)] : []),
    ];
    if (rest.length) legendUi.sections.push({ title: ' ', rows: rest, layer: legendUi.sections.at(-1)?.layer ?? this.chosen.id });
  }

  private renderStatus() {
    const ready = [...this.entries.values()].filter((e) => e.state === 'ready');
    const loading = [...this.entries.values()].filter((e) => e.state === 'loading').length + this.queue.length + this.data.loading + (this.walking ? 1 : 0) + (this.loading3d ? 1 : 0);
    const panden = ready.reduce((s, e) => s + (e.view?.tile.buildings ?? 0), 0);
    const mb = ready.reduce((s, e) => s + (e.view?.tile.bytes ?? 0), 0) / 1e6;
    let text: string;
    // the lines that only say what is drawn: of use when looking into the map (?debug), not to its visitors
    let counts = false;
    if (this.wantFlat) { counts = this.map.getZoom() >= 13; text = counts ? 'Panden in 2D' : 'Zoom in voor de panden'; }
    else if (this.flat) text = '3D-modellen niet bereikbaar · panden als blokken';
    // the 3D engine itself is on its way (the first time the 3D view is shown)
    else if (this.loading3d) text = '3D-panden laden…';
    else if (this.map.getZoom() < MIN_ZOOM_3D) text = 'Zoom in om de panden in 3D te laden';
    else if (loading) text = `3D-panden laden… ${nf.format(panden)} in beeld`;
    else { counts = true; text = `${nf.format(panden)} panden in 3D${this.blockIds.size ? ` · ${nf.format(this.blockIds.size)} als blok` : ''}${this.layer?.treeCount ? ` · ${nf.format(this.layer.treeCount)} bomen` : ''}${this.layer?.publicSpace.quays ? ` · ${nf.format(this.layer.publicSpace.quays)} kademuren` : ''}${this.layer?.publicSpace.bridges ? ` · ${nf.format(this.layer.publicSpace.bridges)} brugdelen` : ''} · ${ready.length} tegels · ${nf1.format(mb)} MB`; }
    this.ui.status = { text, busy: loading > 0, quiet: counts && loading === 0 };
  }

  /** the legend row a building falls in for the active layer */
  private valueOf(b: number, pand?: string): { color: number; label: string; title: string; none: boolean; layer?: string } {
    const neutral = NEUTRAL[this.ui.mode].noData;
    if (b < 0 && pand && this.data.outside.has(pand)) return { color: neutral, label: this.ui.ownerOnly ? 'Niet in de selectie (eigendom of gebied)' : 'Buiten het gebied van deze kaart', title: this.theme.name, none: true };
    if (b < 0 || !this.result) return { color: neutral, label: 'Geen FunderMaps-gegevens', title: this.theme.name, none: true };
    if (this.filteredOut(b)) return { color: neutral, label: 'Buiten het filter', title: this.theme.name, none: true };
    const r = this.result.rows[b];
    if (r === -1) return { color: neutral, label: this.theme.stacked ? 'Niet in deze lagen' : 'Niet in deze laag', title: this.theme.name, none: true };
    if (r === -2) return { color: this.result.colors[b], label: 'Overig', title: this.theme.name, none: false };
    const section = this.result.sections[r >> 8];
    return { color: section.rows[r & 255].color, label: section.rows[r & 255].name, title: this.result.sections.length > 1 ? section.title : this.theme.name, none: false, layer: this.theme.sections?.[r >> 8]?.legend ?? this.theme.layers[r >> 8] };
  }

  private props(hit: Hit): { b: number; p: Props } {
    const b = this.entryOfView.get(hit.view)?.featureBuilding?.[hit.feature] ?? -1;
    return { b, p: b >= 0 ? this.data.buildings[b] : {} };
  }

  /** hover card: everything from our tile and the 3D BAG tile, no request */
  private renderTooltip(hit: Hit | null, x: number, y: number) {
    if (!hit) { this.ui.tooltip = null; return; }
    const { b, p } = this.props(hit);
    const f = hit.view.tile.features[hit.feature];
    this.tooltipFor(b, p, f, x, y, f.id);
  }

  /** f = the 3D BAG feature, null in flat mode */
  private tooltipFor(b: number, p: Props, f: TileFeature | null, x: number, y: number, pand: string) {
    const v = this.valueOf(b, pand);
    // "Hoosbui" colours the buildings: the card says that class, and which risk the other letter is
    const wet = this.waterOf(pand);
    const height = heightOf(f, p);
    const rel = p.foundation_type_reliability ? L.RELIABILITY[String(p.foundation_type_reliability)] ?? String(p.foundation_type_reliability) : null;
    const facts: [string, string | null][] = [
      ['Bouwjaar', p.construction_year ? String(p.construction_year) : f?.builtYear ? String(f.builtYear) : null],
      ['Hoogte', height !== null ? `${nf1.format(height)} m${f?.storeys ? ` · ${f.storeys} lagen` : ''}` : null],
      ['Fundering', p.foundation_type ? `${fmt(p.foundation_type, L.FOUNDATION_TYPE)}${rel ? ` (${rel})` : ''}` : null],
      ['Herstel', fmt(p.recovery_type, L.RECOVERY_TYPE)],
      ['Pandzakking', typeof p.velocity === 'number' ? `${nf1.format(p.velocity)} mm/jaar` : null],
      ['Waterstand', wet && wet.water],
      [wet ? 'Funderingsrisico' : 'Risico', p.unclassified_risk ? fmt(p.unclassified_risk, L.RISK) : p.drystand_risk ? `Droogstand ${String(p.drystand_risk).toUpperCase()}` : null],
      ['Oppervlak', f?.area ? `${nf.format(Math.round(f.area))} m²${f.roofType ? ` · ${(L.ROOF_TYPE[f.roofType] ?? f.roofType).toLowerCase()}` : ''}` : null],
    ];
    const count = typeof p.address_count === 'number' ? p.address_count : 0;
    this.ui.tooltip = {
      x, y,
      title: b >= 0 ? 'Pand' : 'Pand zonder FunderMaps-gegevens',
      more: count > 1 ? `${nf.format(count)} adressen` : count === 1 ? '1 adres' : '',
      ...(wet ? { swatch: WATER_CLASSES[wet.class].color, valueTitle: 'Kans op waterschade', valueLabel: WATER_CLASSES[wet.class].name, valueNone: false }
        : { swatch: toHex(v.color), valueTitle: v.title, valueLabel: v.label, valueNone: v.none }),
      facts: facts.filter((x): x is [string, string] => !!x[1]).slice(0, 6),
    };
  }

  /** address, buurt, wijk and gemeente of the selected pand (our public geocoder) */
  private loadPlace() {
    // a guest gets no building panel (see renderInfo), so there is nothing to look the address up for
    if (!this.isUser) return;
    const id = this.selected ? this.selected.view.tile.features[this.selected.feature].id : this.flatSelected?.id ?? null;
    if (id === this.infoFor) return;
    this.infoFor = id;
    this.place = null;
    this.infoAbort?.abort();
    if (!id) return;
    const abort = (this.infoAbort = new AbortController());
    buildingInfo(`NL.IMBAG.PAND.${id}`, abort.signal).then((info) => {
      if (abort.signal.aborted || this.infoFor !== id) return;
      this.place = info;
      this.renderInfo();
    });
  }

  private renderInfo() {
    this.renderSimBuilding();
    // What we know of a building is for a logged-in user, in the building panel. A guest on a public map gets nothing
    // of it: the building is marked, and its login card (renderLoginCard) says logging in shows the rest.
    if (!this.isUser) { this.ui.info = null; return; }
    if (this.selected || this.flatSelected) this.moving = false;
    else if (this.moving) return;
    let f: TileFeature | null = null, b = -1, p: Props = {}, pandId: string;
    if (this.selected) {
      f = this.selected.view.tile.features[this.selected.feature];
      ({ b, p } = this.props(this.selected));
      pandId = f.id;
    } else if (this.flatSelected) {
      pandId = this.flatSelected.id;
      b = this.data.index.get(pandId) ?? -1;
      p = b >= 0 ? this.data.buildings[b] : this.data.outside.has(pandId) ? {} : this.flatSelected.props;
    } else {
      this.ui.info = null;
      return;
    }
    const v = this.valueOf(b, pandId);
    const place = this.place;
    const address = place?.street ? `${place.street} ${place.building_number ?? ''}`.trim() : null;
    const count = typeof p.address_count === 'number' ? p.address_count : 0;
    this.ui.info = {
      eyebrow: [place?.neighborhood_name, place?.municipality_name].filter(Boolean).join(' · '),
      title: address ?? (this.infoFor && !place ? 'Adres laden…' : 'Pand zonder adres'),
      sub: [place?.postal_code ? `${place.postal_code.slice(0, 4)} ${place.postal_code.slice(4)}` : null, count > 1 ? `en ${nf.format(count - 1)} ander${count > 2 ? 'e' : ''} adres${count > 2 ? 'sen' : ''}` : null].filter(Boolean).join(' · '),
      swatch: toHex(v.color), valueTitle: v.title, valueLabel: v.label, valueNone: v.none,
      tile: { ...p }, layer: v.layer ?? null,
      id: `NL.IMBAG.Pand.${pandId}`,
    };
  }
}

/** a building from the address (a pand number, or another BAG number the geocoder resolves) → its pand number and where it is (our geocoder) */
async function locate(id: string, signal?: AbortSignal): Promise<{ pand: string; lon: number; lat: number } | null> {
  // a pand number, or what the current map put in its links after an address search: the address's own BAG number
  const info = await buildingInfo(bagId(id) ?? id, signal);
  if (!info?.building_id || typeof info.building_lon !== 'number' || typeof info.building_lat !== 'number') return null;
  return { pand: info.building_id.slice(-16), lon: info.building_lon, lat: info.building_lat };
}

/** the hover card of a quay wall or bridge part (BGT): what it is, no layer value */
function spaceTip(shape: QuayShape | BridgeShape, x: number, y: number): UiState['tooltip'] {
  const base = { x, y, swatch: '', valueTitle: '', valueLabel: '', valueNone: true, facts: [] as [string, string][] };
  if (!('part' in shape)) return { ...base, title: 'Kademuur', more: '' };
  const title = shape.movable ? 'Beweegbare brug' : shape.kind === 'viaduct' || shape.kind === 'fly-over' ? 'Viaduct' : 'Brug';
  return { ...base, title, more: shape.part === 'deck' ? 'Brugdek' : shape.part === 'abutment' ? 'Landhoofd' : 'Pijler' };
}

/** ridge height above ground from 3D BAG, else the height in our own data */
function heightOf(f: TileFeature | null, p: Props): number | null {
  if (f && f.ridgeHeight !== null && f.groundLevel !== null) return f.ridgeHeight - f.groundLevel;
  return typeof p.height === 'number' ? p.height : null;
}
