<script setup lang="ts">
// Left panel: brand, address search, the mapset, its subject tabs, the layers with their classes and counts, "Tijdlijn",
// "Wat als", "Gebiedscijfers", and the display switches.
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { LegendRowView, MapController, UiState } from '@/map/controller';
import { session } from '@/api/session';
import SearchBox from './SearchBox.vue';
import UserMenu from './UserMenu.vue';
import FilterChips from './FilterChips.vue';
import HistoryCard from './HistoryCard.vue';
import { closeFigures, figures, openFigures } from '@/ui/figures';

// a logged-in user's dialog: a file of its own, fetched when first opened (MapView fetches it ahead for a user)
const AccountDialog = defineAsyncComponent(() => import('./AccountDialog.vue'));
// "Wat als" belongs to the 3D view: a file of its own, fetched when the 3D view is first shown
const SimCard = defineAsyncComponent(() => import('./SimCard.vue'));
// "Gebiedscijfers": a file of its own, fetched when first opened; the building panel opens it too (ui/figures.ts)
const AreaStatistics = defineAsyncComponent(() => import('./AreaStatistics.vue'));

const props = defineProps<{ ui: UiState; ctl: MapController }>();
const phone = () => matchMedia('(max-width: 640px)').matches;
const collapsed = ref(phone());
/** folded by the map itself for the ground (below) */
let foldedFor = false;
const toggle = () => { collapsed.value = !collapsed.value; foldedFor = false; };
// more below: the foot of the list fades while there is something under it to scroll to
const bodyEl = ref<HTMLElement | null>(null);
const endEl = ref<HTMLElement | null>(null);
const below = ref(false);
let seeEnd: IntersectionObserver | null = null;
onMounted(() => {
  if (!bodyEl.value || !endEl.value) return;
  seeEnd = new IntersectionObserver(([e]) => { below.value = !e.isIntersecting; }, { root: bodyEl.value });
  seeEnd.observe(endEl.value);
});
onBeforeUnmount(() => seeEnd?.disconnect());

// A legend row under the pointer shows only its buildings on the map; not on a touch screen, where a tap is the switch.
// Only when the pointer itself moved onto the row: a row that slides under a pointer standing still (a part of the
// panel above it opens, a filter comes over the layers, another layer opens, the list scrolls) shows nothing, and any
// such change of the panel's layout takes the focus away. The browser does tell such a row the pointer "entered" it.
const canHover = matchMedia('(hover: hover)').matches;
/** where the pointer was at its last move anywhere in the page, and the row asked for last */
let lastAt: [number, number] | null = null;
let asked: number | null = null;
const onPointerMove = (e: PointerEvent) => { lastAt = [e.clientX, e.clientY]; };
function rowMove(e: PointerEvent, key: number | null) {
  // (this runs before the page's own listener below has noted this move)
  const moved = !lastAt || lastAt[0] !== e.clientX || lastAt[1] !== e.clientY;
  if (!canHover || e.pointerType === 'touch' || !moved || key === asked) return;
  asked = key;
  props.ctl.focusRow(key);
}
function rowLeave() {
  if (asked === null) return;
  asked = null;
  props.ctl.focusRow(null);
}
let layout: ResizeObserver | null = null;
let parts: MutationObserver | null = null;
onMounted(() => {
  const body = bodyEl.value;
  if (!body) return;
  addEventListener('pointermove', onPointerMove, { passive: true });
  // every part of the list: one that grows, shrinks, comes or goes moves the legend's rows
  layout = new ResizeObserver(rowLeave);
  const watchParts = () => { layout!.disconnect(); for (const el of body.children) layout!.observe(el); };
  watchParts();
  parts = new MutationObserver(() => { rowLeave(); watchParts(); });
  parts.observe(body, { childList: true });
  body.addEventListener('scroll', rowLeave, { passive: true });
});
onBeforeUnmount(() => { removeEventListener('pointermove', onPointerMove); layout?.disconnect(); parts?.disconnect(); });
const dialog = ref<'profile' | 'password' | null>(null);
// "Kaartbundel": every mapset in one choice; under it the tabs are the subjects of the open mapset's own layers
// (Laixer/FunderMapsMap#98). The mapsets used to be the tabs themselves, so a tab under a mapset such as a municipality's
// public one read as a subject of it but left it.
const openSlug = computed(() => props.ui.mapsets.find((m) => m.id === props.ui.mapset?.id)?.slug ?? '');
const subjectColumns = computed(() => ({ gridTemplateColumns: `repeat(${Math.min(3, props.ui.groups.length)}, 1fr)` }));
// several layers at once: the boxes beside the names show when there is more than one layer that can be stacked
const boxTitle = (l: UiState['layers'][number]) => (!l.stackable ? undefined
  : l.fixed === 'part' ? 'Hoort bij een laag die aan staat' : l.fixed === 'last' ? 'Er staat altijd één laag aan'
  : l.on ? 'Niet meer samen tonen' : 'Samen met de andere lagen tonen');
const canStack = computed(() => props.ui.layers.filter((l) => l.stackable).length > 1);
// Classes without a building around the view fold into one line per part of the legend ("5 klassen zonder panden"),
// when there are two or more; one that is switched off stays in sight, so it can be switched on again.
const showEmpty = ref(false);
/** the legend's parts under the layer of the list each belongs to (controller: LegendSectionView.layer) */
const classes = computed(() => {
  const by = new Map<string, { key: number; title: string; rows: LegendRowView[]; empties: number }[]>();
  props.ui.legend.sections.forEach((s, i) => {
    const quiet = s.rows.filter((r) => r.empty && !r.off && r.key !== null);
    const fold = quiet.length >= 2;
    const rows = fold && !showEmpty.value ? s.rows.filter((r) => !quiet.includes(r)) : s.rows;
    by.set(s.layer, [...(by.get(s.layer) ?? []), { key: i, title: s.title, rows, empties: fold ? quiet.length : 0 }]);
  });
  return by;
});
/** a layer opens when classes stand under it, or it is the chosen one and the map has something to say (loading) */
const opens = (id: string) => classes.value.has(id) || (id === props.ui.themeId && !!props.ui.legend.message);
/** the layer whose classes come last: "Alles tonen" and the legend's note close the classes there */
const lastOpen = computed(() => props.ui.legend.sections.at(-1)?.layer ?? props.ui.themeId);
// on a phone the building's panel (a guest's login card) needs the room, and a place searched for wants to be seen: the
// layer panel folds when a building opens and after a choice in the search
watch(() => !!props.ui.info || !!props.ui.loginCard, (open) => { if (open && phone()) collapsed.value = true; });
// the block of ground in the 3D view needs the room too ("Ondergrond" in the building panel): folded while it is up, and
// open again after it, unless the visitor did something with it meanwhile
watch(() => props.ui.ground.up, (up) => {
  if (up && !collapsed.value) { collapsed.value = true; foldedFor = true; }
  else if (!up && foldedFor) { foldedFor = false; collapsed.value = false; }
});
const onPicked = () => { if (phone()) collapsed.value = true; };
// how to use the map, in the words of this device; a guest learns that the data per building comes with a login
const touch = matchMedia('(pointer: coarse)').matches;
const hint = computed(() => [
  session.user ? `${touch ? 'Tik' : 'Klik'} op een pand voor de gegevens` : 'Log in om de gegevens per pand te zien',
  touch ? 'draai en kantel de kaart met twee vingers.' : 'rechtermuisknop of Ctrl + slepen om te draaien.',
].join(' · '));
// "Weergave" folds. Folded, its row says which switch stands otherwise than this device starts with, the ones that take
// buildings off the map first; trees and quays only where they are drawn, in the 3D view.
const changed = computed(() => {
  const { ui } = props;
  const list: string[] = [];
  if (ui.ownerOnly) list.push('Filter op eigendom aan');
  if (ui.flat !== ui.flatDefault) list.push(`3D-panden ${ui.flat ? 'uit' : 'aan'}`);
  if (!ui.flat && !ui.trees) list.push('Bomen uit');
  if (!ui.flat && !ui.quays) list.push('Kades en bruggen uit');
  if (ui.clusters) list.push('Bouwkundige eenheid aan');
  return list.length > 1 ? `${list[0]} · nog ${list.length - 1}` : list[0] ?? '';
});
const settingsEl = ref<HTMLElement | null>(null);
async function toggleSettings() {
  props.ctl.setSettingsOpen(!props.ui.settingsOpen);
  if (!props.ui.settingsOpen) return;
  await nextTick();
  const body = bodyEl.value, el = settingsEl.value;
  if (!body || !el) return;
  // it is the last part of the list: on to the end, as far as its own heading stays in sight (a low window, a phone)
  const by = Math.min(body.scrollHeight - body.clientHeight - body.scrollTop, el.getBoundingClientRect().top - body.getBoundingClientRect().top);
  if (by > 0) body.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
</script>

<template>
  <aside class="panel glass" :class="{ collapsed }" aria-label="Kaartlagen en legenda">
    <header class="brand">
      <div class="mark" aria-hidden="true">
        <img src="/fundermaps-mark.svg" alt="" width="27" height="31" />
      </div>
      <div class="titles">
        <h1>FunderMaps</h1>
        <p>{{ ui.mapset?.name ?? 'Nederland in 3D, per pand' }}</p>
      </div>
      <UserMenu @profile="dialog = 'profile'" @password="dialog = 'password'" />
      <button class="icon" :aria-label="ui.mode === 'dark' ? 'Lichte weergave' : 'Donkere weergave'" @click="ctl.toggleMode()">
        <svg v-if="ui.mode === 'dark'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>
      </button>
      <button class="icon fold" aria-label="Paneel in- of uitklappen" :aria-expanded="!collapsed" @click="toggle">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6" /></svg>
      </button>
    </header>
    <SearchBox :ctl="ctl" @picked="onPicked" />
    <!-- folded, the body is out of reach of the keyboard and of a screen reader (inert), not only out of sight -->
    <div class="fold-wrap" :inert="collapsed || undefined">
    <div ref="bodyEl" class="body" :class="{ below: below && !collapsed }">
      <p v-if="ui.notice" class="notice" role="status">{{ ui.notice }}</p>
      <!-- the mapset first: every one in one choice, switched in place, without a new page -->
      <div v-if="ui.mapsets.length > 1" class="picker">
        <label for="mapset-choice" class="cap">Kaartbundel</label>
        <select id="mapset-choice" class="mapset" :value="openSlug" @change="ctl.openMapset(($event.target as HTMLSelectElement).value)">
          <option v-if="!openSlug" value="" disabled>Kies een kaartbundel</option>
          <option v-for="m in ui.mapsets" :key="m.id" :value="m.slug">{{ m.name }}</option>
        </select>
      </div>
      <!-- a mapset that shows another model than the one in use says so: the building panel keeps the one in use -->
      <p v-if="ui.mapset?.model" class="notice model" role="note">De kaart toont <strong>model {{ ui.mapset.model }}</strong>. Het pandpaneel toont het huidige model.</p>
      <details v-if="ui.mapset?.note" class="about">
        <summary>Over deze kaartbundel</summary>
        <div class="md" v-html="ui.mapset.note"></div>
      </details>
      <!-- the subjects of the open mapset's layers; one subject: no tabs -->
      <div v-if="ui.groups.length > 1" class="tabs" role="tablist" aria-label="Onderwerp" :style="subjectColumns">
        <button v-for="g in ui.groups" :key="g" role="tab" :aria-selected="g === ui.group" @click="ctl.setGroup(g)">{{ g }}</button>
      </div>
      <!-- One block for the layers and their classes (Laixer/FunderMapsMap#99). A layer's name shows that layer by itself;
           the box beside it shows it together with the others that are on: where they overlap, the layer highest in the
           list colours the building. A layer that is on opens and shows its classes under its name (the parts of a
           combined layer each under their own name), with their counts; a class is a switch. The count, its area and
           the filter are said once, at the head of the block. -->
      <section class="legend-card" aria-labelledby="layers-cap">
        <div class="legend-head"><span id="layers-cap" class="cap">Kaartlagen</span><span class="muted" aria-live="polite">{{ ui.legend.total }}</span></div>
        <!-- "Hoosbui" has five classes in the colours of a risk layer: which of the two the map shows is said here -->
        <p v-if="ui.sim.mode === 'flood'" class="notice flood" role="note">Op de kaart staan nu de kleuren van <strong>Wat als, Hoosbui</strong>: kans op waterschade. De klassen hieronder horen bij de kaartlaag.</p>
        <!-- the counts are of the buildings loaded around the view: this draws where that is -->
        <button v-if="ui.legend.total" type="button" class="area" :aria-pressed="ui.countArea" @click="ctl.setCountArea(!ui.countArea)">{{ ui.countArea ? 'Telgebied verbergen' : 'Telgebied tonen op de kaart' }}</button>
        <!-- the filter "Vraag de kaart" set: its buildings are the ones counted in the classes below -->
        <FilterChips v-if="ui.filter.chips.length" class="filtered" :ui="ui" :ctl="ctl" />
        <div class="layers" role="radiogroup" aria-label="Kaartlaag">
          <div v-for="l in ui.layers" :key="l.id" class="item" :class="{ open: opens(l.id) }">
            <button class="layer" :class="{ on: l.on }" role="radio" :aria-checked="l.id === ui.themeId" @click="ctl.setTheme(l.id)">
              <span>{{ l.name }}</span><span class="ramp" :style="{ background: l.ramp }"></span>
            </button>
            <label v-if="canStack" class="also" :class="{ none: !l.stackable, part: l.fixed === 'part', fixed: !!l.fixed }" :title="boxTitle(l)">
              <input v-if="l.stackable" type="checkbox" :checked="l.on" :disabled="!!l.fixed" :aria-label="`${l.name} samen met andere lagen tonen`" @change="ctl.toggleLayer(l.id)">
            </label>
            <div v-if="opens(l.id)" class="classes">
              <p v-if="l.id === ui.themeId && ui.legend.message" class="muted message" aria-live="polite">{{ ui.legend.message }}</p>
              <template v-for="s in classes.get(l.id) ?? []" :key="s.key">
                <div v-if="s.title" class="section" :class="{ rule: !s.title.trim() }">{{ s.title }}</div>
                <!-- a class is a switch: off, its buildings are no longer coloured, so the classes left on stand out -->
                <component :is="r.key === null ? 'div' : 'button'" v-for="r in s.rows" :key="r.name" class="row" :class="{ empty: r.empty, off: r.off, focus: r.key !== null && ui.legend.focus === r.key }"
                  v-bind="r.key === null ? {} : { type: 'button', 'aria-pressed': !r.off, title: r.off ? 'Weer tonen op de kaart' : 'Verbergen op de kaart' }"
                  @click="r.key !== null && ctl.toggleRow(r.key)" @pointermove="rowMove($event, r.key)" @pointerleave="rowLeave">
                  <span class="sw" :style="{ background: r.color }"></span><span class="name">{{ r.name }}</span><span class="count">{{ r.count }}</span>
                  <span class="bar"><i :style="{ width: r.width + '%', background: r.color }"></i></span>
                </component>
                <!-- classes without a building around the view: folded into one line, which opens them -->
                <button v-if="s.empties" type="button" class="empties" :aria-expanded="showEmpty" @click="showEmpty = !showEmpty">
                  {{ showEmpty ? 'Klassen zonder panden verbergen' : `${s.empties} klassen zonder panden` }}
                </button>
              </template>
              <template v-if="l.id === lastOpen">
                <button v-if="ui.legend.anyOff" type="button" class="all" @click="ctl.showAllRows()">Alles tonen</button>
                <p v-if="ui.legend.note" class="note">{{ ui.legend.note }}</p>
              </template>
            </div>
          </div>
        </div>
      </section>
      <!-- The past and a possible future, together. "Tijdlijn", the classes of an earlier month: for a reader who gets the
           history, once its months are known. "Wat als": in the 3D view, not in a public mapset (#97), so never for a guest;
           it draws from the data the open map's tiles carry, inside its fence. -->
      <div v-if="ui.history.available || (ui.simHere && !ui.flat && !ui.noMapsets)" class="when">
        <HistoryCard v-if="ui.history.available" :ui="ui" :ctl="ctl" />
        <SimCard v-if="ui.simHere && !ui.flat && !ui.noMapsets" :ui="ui" :ctl="ctl" />
      </div>
      <!-- The figures of the Stand van het Land for an area of the user's own organisation; a guest learns where they are -->
      <button v-if="!ui.noMapsets" type="button" class="figures" aria-haspopup="dialog" @click="openFigures()">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
        <span><strong>Gebiedscijfers</strong><small>Funderingen, risico en hotspots van uw gebied</small></span>
      </button>
      <section ref="settingsEl" class="settings">
        <button type="button" class="settings-head" :aria-expanded="ui.settingsOpen" aria-controls="settings-body" @click="toggleSettings">
          <span class="cap">Weergave</span><span v-if="!ui.settingsOpen && changed" class="changed">{{ changed }}</span>
        </button>
        <!-- how to use the map stays in sight on a first visit; after that it is in the part that folds -->
        <p v-if="ui.firstVisit && !ui.settingsOpen" class="hint first">{{ hint }}</p>
        <div v-show="ui.settingsOpen" id="settings-body">
        <div class="switches">
          <label class="switch">3D-panden<input type="checkbox" :checked="!ui.flat" @change="ctl.setView(!($event.target as HTMLInputElement).checked)"><span class="knob"></span></label>
          <label class="switch" :class="{ off: ui.flat }">Bomen<input type="checkbox" :checked="ui.trees" :disabled="ui.flat" @change="ctl.setTrees(($event.target as HTMLInputElement).checked)"><span class="knob"></span></label>
          <label class="switch" :class="{ off: ui.flat }">Kades en bruggen<input type="checkbox" :checked="ui.quays" :disabled="ui.flat" @change="ctl.setQuays(($event.target as HTMLInputElement).checked)"><span class="knob"></span></label>
          <label class="switch">Bouwkundige eenheid<input type="checkbox" :checked="ui.clusters" @change="ctl.setClusters(($event.target as HTMLInputElement).checked)"><span class="knob"></span></label>
          <label v-if="ui.owner" class="switch">Filter op eigendom<input type="checkbox" :checked="ui.ownerOnly" @change="ctl.setOwnerOnly(($event.target as HTMLInputElement).checked)"><span class="knob"></span></label>
        </div>
        <p class="hint">{{ hint }} Zonder 3D-panden is de kaart plat (2D) en lichter voor telefoon en oudere computers.</p>
        </div>
      </section>
      <span ref="endEl" class="end" aria-hidden="true"></span>
    </div>
    </div>
  </aside>
  <AccountDialog v-if="dialog" :key="dialog" :kind="dialog" @close="dialog = null" />
  <AreaStatistics v-if="figures.open" :ctl="ctl" :at="figures.at" @close="closeFigures" />
</template>

<style scoped>
/* 8 px grid: 16 px to the panel's edge, 16 px between its parts, 8 px inside a part */
.panel { position: absolute; z-index: 3; top: 16px; left: 16px; width: 400px; max-height: calc(100% - 80px); display: flex; flex-direction: column; }
.brand { position: relative; z-index: 2; display: flex; align-items: center; gap: 4px; padding: 14px 12px 12px 16px; }
/* the FunderMaps mark itself, no tile behind it (Yorick 2026-12-11) */
.mark { width: 32px; height: 36px; margin-right: 8px; display: grid; place-items: center; flex: none; }
.mark img { width: 27px; height: 31px; display: block; }
.titles { flex: 1; min-width: 0; }
h1 { margin: 0; font-size: 16px; font-weight: 680; letter-spacing: -0.015em; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.titles p { margin: 1px 0 0; font-size: 12.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fold svg { transition: transform var(--slow) var(--ease); }
.collapsed .fold svg { transform: rotate(180deg); }
/* folding: the row the body sits in goes from its own height to none, so the panel closes and opens in one movement */
.fold-wrap { display: grid; grid-template-rows: 1fr; min-height: 0; transition: grid-template-rows 0.26s cubic-bezier(0.3, 0, 0.1, 1); }
.collapsed .fold-wrap { grid-template-rows: 0fr; }
.body { min-height: 0; overflow: auto; padding: 4px 16px 16px; display: grid; gap: 16px; grid-auto-rows: max-content; align-content: start; scrollbar-width: thin;
  transition: padding 0.26s cubic-bezier(0.3, 0, 0.1, 1), opacity 0.2s ease, visibility 0s; }
.collapsed .body { overflow: hidden; padding-top: 0; padding-bottom: 0; opacity: 0; visibility: hidden;
  transition: padding 0.26s cubic-bezier(0.3, 0, 0.1, 1), opacity 0.2s ease, visibility 0s 0.26s; }
.body.below { -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 30px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 30px), transparent); }
/* the last thing in the list, without a height of its own: in sight = nothing more below */
.end { height: 1px; margin-top: -17px; pointer-events: none; }
.part { display: grid; gap: 8px; }
.when { display: grid; gap: 8px; }
/* the way to "Gebiedscijfers": a quiet card, as "Tijdlijn" and "Wat als" are */
.figures {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 48px; padding: 8px 12px; border: 0; border-radius: 12px;
  background: var(--raise); color: var(--ink); text-align: left; cursor: pointer; transition: background var(--fast) ease-out;
}
.figures:hover { background: var(--raise-2); }
.figures svg { flex: none; width: 20px; height: 20px; color: var(--accent-text); }
.figures span { display: grid; min-width: 0; }
.figures strong { font-size: 13.5px; font-weight: 650; }
.figures small { font-size: 12px; color: var(--muted); }
/* a row of tabs: one filled track, the open one in the accent */
.tabs { display: grid; gap: 2px; padding: 3px; border-radius: 12px; background: var(--raise); }
.tabs button {
  min-width: 0; min-height: 30px; border: 0; padding: 0 6px; border-radius: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  background: transparent; color: var(--ink-2); font-size: 12.5px; font-weight: 550; cursor: pointer;
  transition: background var(--fast) ease-out, color var(--fast) ease-out, box-shadow var(--fast) ease-out;
}
.tabs button:not([aria-selected="true"]):hover { background: var(--raise-2); color: var(--ink); }
.tabs button[aria-selected="true"] { background: var(--accent-soft); color: var(--accent-text); font-weight: 650; box-shadow: inset 0 0 0 1px var(--accent-line); }
.picker { display: grid; gap: 8px; }
/* the mapset: a select that reads as the name of what is open */
.mapset {
  appearance: none; -webkit-appearance: none; width: 100%; min-height: 40px; padding: 0 36px 0 12px; border-radius: 12px; border: 1px solid var(--line);
  background: var(--raise) var(--chevron) no-repeat right 12px center / 14px; color: var(--ink); font-size: 13.5px; font-weight: 600; cursor: pointer;
  transition: background-color var(--fast) ease-out, border-color var(--fast) ease-out;
}
.mapset:hover { background-color: var(--raise-2); }
.notice { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--raise); font-size: 12.5px; color: var(--ink-2); }
.notice strong { color: var(--ink); font-weight: 600; }
.about { border-radius: 12px; background: var(--raise); font-size: 13px; }
.about summary { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 12px; border-radius: 12px; cursor: pointer; font-weight: 600; color: var(--ink-2); list-style: none; transition: background var(--fast) ease-out; }
.about summary::-webkit-details-marker { display: none; }
.about summary::after { content: ""; margin-left: auto; width: 14px; height: 14px; background: var(--chevron) center / contain no-repeat; transition: transform var(--slow) var(--ease); }
.about[open] summary::after { transform: rotate(180deg); }
.about summary:hover { background: var(--raise); color: var(--ink); }
.about .md { padding: 0 12px 10px; color: var(--ink-2); line-height: 1.5; max-height: 40vh; overflow: auto; }
.about .md :deep(p) { margin: 0 0 8px; }
.about .md :deep(a) { color: var(--accent-text); }
/* ---- the layers, each with its classes under it when it is on ---- */
.legend-card { display: grid; gap: 8px; }
.legend-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; }
.legend-head .muted { font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.layers { display: grid; row-gap: 2px; margin: 0 -4px; }
/* a layer: its name, the box beside it, and under both its classes */
.item { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 4px; }
/* the classes hang under the name, a line along their left side ties them to it */
.classes { grid-column: 1 / -1; margin: 4px 12px 10px 16px; padding-left: 12px; border-left: 2px solid var(--line); }
.classes > :first-child { margin-top: 0; }
.message { margin: 2px 0; font-size: 13px; }
.layer {
  position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; width: 100%; min-height: 36px;
  text-align: left; border: 0; padding: 6px 12px; border-radius: 10px; background: transparent; color: var(--ink-2); font-size: 13.5px; font-weight: 500;
  cursor: pointer; transition: background var(--fast) ease-out, color var(--fast) ease-out;
}
.layer:hover { background: var(--raise); color: var(--ink); }
/* on next to the chosen layer: its name in full ink, and its box beside it says the rest */
.layer.on { color: var(--ink); font-weight: 600; }
/* the chosen layer: a fill and a bar in the accent */
.layer[aria-checked="true"] { background: var(--accent-soft); color: var(--accent-text); font-weight: 650; }
.layer::before { content: ""; position: absolute; left: 0; top: 9px; bottom: 9px; width: 3px; border-radius: 0 3px 3px 0; background: var(--accent); opacity: 0; transform: scaleY(0.4); transition: opacity var(--fast) ease-out, transform var(--fast) ease-out; }
.layer[aria-checked="true"]::before { opacity: 1; transform: none; }
.ramp { width: 56px; height: 6px; border-radius: 99px; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08); }
.also { display: grid; place-items: center; min-width: 36px; border-radius: 10px; cursor: pointer; transition: background var(--fast) ease-out; }
.also.none, .also.fixed { cursor: default; }
.also:not(.none):not(.fixed):hover { background: var(--raise); }
/* the box: drawn here, so it is the same box in every browser and in both looks */
.also input {
  appearance: none; -webkit-appearance: none; display: grid; place-content: center; width: 18px; height: 18px; margin: 0; border: 1.5px solid var(--control);
  border-radius: 6px; background: transparent; cursor: pointer; transition: background var(--fast) ease-out, border-color var(--fast) ease-out;
}
.also input::after { content: ""; width: 10px; height: 10px; background: var(--accent-ink); clip-path: polygon(13% 47%, 0 62%, 38% 100%, 100% 22%, 86% 9%, 37% 70%); transform: scale(0); transition: transform var(--fast) var(--ease); }
.also input:checked { background: var(--accent); border-color: var(--accent); }
.also input:checked::after { transform: none; }
.also input:disabled { opacity: 0.5; cursor: default; }
/* on, and not to be switched off here: grey, so it does not ask to be clicked */
.also input:disabled:checked { opacity: 1; background: var(--control); border-color: transparent; }
.also input:disabled:checked::after { background: var(--solid); }
/* ---- the classes ---- */
.area { display: block; justify-self: start; margin: -4px 0 0; padding: 0; border: 0; background: none; font: inherit; font-size: 12px; color: var(--accent-text, var(--accent)); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.area:hover { text-decoration-thickness: 2px; }
.filtered { margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--raise); }
.section { font-size: 11px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); margin: 12px 0 4px; }
/* a part without a name ("Niet in deze laag"): a line apart from the rows above */
.section.rule { height: 1px; margin: 8px 0; background: var(--line); }
.row { display: grid; grid-template-columns: 12px minmax(0, 1fr) auto; column-gap: 10px; align-items: center; margin: 0 -8px; padding: 4px 8px 5px; font-size: 13.5px; line-height: 1.4; font-variant-numeric: tabular-nums; }
button.row { width: calc(100% + 16px); border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; border-radius: 8px; transition: background var(--fast) ease-out; }
button.row:hover { background: var(--raise); }
button.row.focus { background: var(--accent-soft); }
.row .sw { width: 12px; height: 12px; border-radius: 4px; transition: background var(--fast) ease-out; }
.row .name { overflow-wrap: anywhere; }
.row .count { color: var(--ink-2); font-size: 12.5px; font-weight: 500; text-align: right; }
.row .bar { grid-column: 2 / 4; height: 4px; border-radius: 99px; background: var(--raise-2); margin-top: 3px; overflow: hidden; }
.row .bar i { display: block; height: 100%; border-radius: 99px; transition: width var(--slow) var(--ease), opacity var(--fast) ease-out; }
/* nothing of this class in view: quieter, in a grey that still reads (no see-through text) */
.row.empty .name, .row.empty .count { color: var(--muted); }
.row.empty .sw { opacity: 0.45; }
.row.off .name { text-decoration: line-through; color: var(--muted); }
.row.off .sw { background: transparent !important; box-shadow: inset 0 0 0 1.5px var(--muted); opacity: 1; }
.row.off .bar i { opacity: 0.25; }
/* the line that opens the classes without buildings: quiet, as those classes are */
.empties { display: block; margin: 2px -8px 0; padding: 4px 8px; border: 0; border-radius: 8px; background: none; font: inherit; font-size: 12.5px; color: var(--muted); text-align: left; cursor: pointer; transition: background var(--fast) ease-out, color var(--fast) ease-out; }
.empties:hover { background: var(--raise); color: var(--ink-2); }
.all { margin-top: 8px; border: 1px solid var(--line-2); background: transparent; color: var(--ink-2); font-size: 12.5px; font-weight: 550; padding: 0 12px; border-radius: 99px; cursor: pointer; min-height: 28px; transition: background var(--fast) ease-out, color var(--fast) ease-out; }
.all:hover { background: var(--raise); color: var(--ink); }
.note { font-size: 12px; color: var(--muted); margin: 8px 0 0; }
/* ---- how the map is drawn ---- */
.settings { border-top: 1px solid var(--line); padding-top: 16px; }
.settings, #settings-body { display: grid; gap: 4px; }
/* the heading is the button that folds the rest: its room to click lies in the space around it, so nothing moves */
.settings-head { display: flex; align-items: center; gap: 12px; width: 100%; margin: -10px 0 -4px; padding: 10px 0 4px; border: 0; border-radius: 6px; background: none; color: inherit; text-align: left; cursor: pointer; }
.settings-head::after { content: ""; flex: none; width: 14px; height: 14px; margin-left: auto; background: var(--chevron) center / contain no-repeat; transition: transform var(--slow) var(--ease); }
.settings-head[aria-expanded="true"]::after { transform: rotate(180deg); }
.settings-head .cap { transition: color var(--fast) ease-out; }
.settings-head:hover .cap { color: var(--ink); }
/* folded: a switch that is not as it was, in words */
.changed { flex: 1; min-width: 0; text-align: right; font-size: 12px; line-height: 16px; margin: -2px 0; color: var(--ink-2); }
/* one switch to a line: the name left, the switch right, as a list of settings */
.switches { display: grid; }
.switch { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; cursor: pointer; font-size: 13.5px; font-weight: 500; color: var(--ink); user-select: none; }
.switch input { position: absolute; opacity: 0; pointer-events: none; }
.switch .knob { width: 32px; height: 20px; border-radius: 99px; background: var(--control); position: relative; flex: none; transition: background var(--slow) ease-out; }
.switch .knob::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); transition: transform var(--slow) var(--ease); }
.switch input:checked + .knob { background: var(--accent); }
.switch input:checked + .knob::after { transform: translateX(12px); }
.switch input:focus-visible + .knob { outline: 2px solid var(--accent); outline-offset: 2px; }
.switch.off { color: var(--muted); cursor: default; }
.switch.off .knob { opacity: 0.5; }
.hint { font-size: 12px; line-height: 1.5; color: var(--muted); margin: 8px 0 0; }
.hint.first { margin-top: 4px; }
@media (max-width: 640px) {
  .panel { left: 8px; right: 54px; top: 8px; width: auto; max-height: 62%; }
  .brand { padding: 10px 8px 8px 12px; }
  .titles p { display: none; }
  .titles h1 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .titles { min-height: 1px; }
  /* the layers sit over the map here: nothing of it shows through */
  .panel:not(.collapsed) { background: var(--solid); }
  .body { padding: 4px 12px 12px; }
  .collapsed .body { padding-top: 0; padding-bottom: 0; }
  .layer { min-height: 44px; }
  .tabs button, .mapset { min-height: 40px; }
  .switch { min-height: 40px; }
}
/* under a finger every target is 44 px at least (WCAG 2.5.5); a small one keeps its look and gets the room around it */
@media (pointer: coarse) {
  .layer, .tabs button, .mapset, .about summary, .switch, button.row, .empties { min-height: 44px; }
  button.row { align-content: center; }
  .also { min-width: 44px; }
  .area { display: flex; align-items: center; min-height: 44px; margin: -6px 0 2px; }
  .settings-head { min-height: 44px; margin-top: -14px; padding: 0; }
  .all { position: relative; }
  .all::before { content: ""; position: absolute; inset: -8px 0; }
}
/* a phone's map controls are wider under a finger: the panel keeps its gap to them */
@media (max-width: 640px) and (pointer: coarse) { .panel { right: 62px; } }
</style>
