<script setup lang="ts">
// The map page: the map fills the window; the layer panel, the hover card, the building panel and the status float over it.
import { defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { prewarm } from 'maplibre-gl';
import { MapController, initialUi } from '@/map/controller';
import LayerPanel from '@/components/LayerPanel.vue';
import HoverCard from '@/components/HoverCard.vue';
import StatusPill from '@/components/StatusPill.vue';
import ConsentModal from '@/components/ConsentModal.vue';
import { parseRoute } from '@/map/route';
import { loadSession, session } from '@/api/session';
import ToastHost from '@/components/ToastHost.vue';
import ShortcutHelp from '@/components/ShortcutHelp.vue';
import { copyText } from '@/ui/toast';
import { HINTS, hintSeen } from '@/ui/hints';

// the first-time hints (ui/hints.ts): fetched after the map, and only while one is left in this browser
const Hint = defineAsyncComponent(() => import('@/components/Hint.vue'));
const hintsLeft = HINTS.some((h) => !hintSeen(h.id));

// What a first view does not need comes in files of its own, fetched when it is first shown: the building panel and
// "Vraag de kaart" are a logged-in user's, the note for a user without mapsets is rare ("Wat als", of the 3D view, is
// fetched by the layer panel).
const loadBuildingPanel = () => import('@/panel/BuildingPanel.vue');
const BuildingPanel = defineAsyncComponent(loadBuildingPanel);
const AskPanel = defineAsyncComponent(() => import('@/components/AskPanel.vue'));
const NoMapsets = defineAsyncComponent(() => import('@/components/NoMapsets.vue'));
// a guest's card for a chosen building, and the way back from a search outside the map's area: fetched when first shown
const LoginCard = defineAsyncComponent(() => import('@/components/LoginCard.vue'));
/** "Onder dit pand", a trial: in a build with VITE_GROUND only */
const GroundCard = import.meta.env.VITE_GROUND ? defineAsyncComponent(() => import('@/components/GroundCard.vue')) : null;
const AwayNotice = defineAsyncComponent(() => import('@/components/AwayNotice.vue'));

const ui = reactive(initialUi());
const mapEl = ref<HTMLElement>();
const ctl = shallowRef<MapController>();
const help = ref(false);

// The keys of the page itself (the map has its own for moving, turning and zooming): "/" goes to the search, "?" lists
// the keys, "L" copies the address of this view, "R" looks around, "V" opens "Vraag de kaart" (a user). Never while
// typing, and never with Ctrl, Alt or Cmd held.
function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement | null;
  const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  if (typing || document.querySelector('dialog[open], [aria-modal="true"]')) return;
  if (e.key === '/') { e.preventDefault(); document.querySelector<HTMLInputElement>('.search input')?.focus(); }
  else if (e.key === '?') { e.preventDefault(); help.value = true; }
  else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); void copyText(location.href, 'Link naar dit beeld gekopieerd'); }
  else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); ctl.value?.toggleOrbit(); }
  else if ((e.key === 'v' || e.key === 'V') && session.user && ctl.value) { e.preventDefault(); ui.ask.open = true; ui.ask.front = 'ask'; }
}
onMounted(() => document.addEventListener('keydown', onKey));
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));

onMounted(async () => {
  // MapLibre's worker (a file of its own, the size of the page's script) comes down while the mapset is looked up,
  // instead of once the map is made. Not for a guest without a mapset in the address, who may be on the way to the
  // login page.
  const route = parseRoute();
  if (route.mapset) prewarm();
  void loadSession().then((user) => { if (user) prewarm(); });
  // null: nothing to show (a user without any mapset); a guest without one is on the way to the login page
  ctl.value = (await MapController.create(mapEl.value!, ui, route)) ?? undefined;
});

// A user's building panel and account dialog are fetched once the first view has loaded (the map is idle), so the
// first click on a building or in the user menu does not wait for them.
watch(() => !!ctl.value && !!session.user, (user) => {
  if (user) ctl.value!.map.once('idle', () => { void loadBuildingPanel().catch(() => undefined); void import('@/components/AccountDialog.vue').catch(() => undefined); });
});
</script>

<template>
  <!-- The layer panel, with the search, comes first for the keyboard and a screen reader; the map and its own controls
       after it (all float over the map, so the order on the page does not move them) -->
  <LayerPanel v-if="ctl" :ui="ui" :ctl="ctl" />
  <div ref="mapEl" class="map" role="application" aria-label="Kaart van Nederland, per pand"></div>
  <HoverCard :tip="ui.tooltip" />
  <!-- A user gets the building panel. A guest gets nothing of a building's data (no panel, no hover card): the colours
       and the legend of a public map are what is public. A building a guest chooses is marked, with a card that says
       logging in shows the rest. -->
  <Transition name="bp">
    <BuildingPanel v-if="ui.info && session.user && !ui.ground.on && !(ui.ask.open && ui.ask.front === 'ask')" :pand="ui.info.id.slice(-16)" :info="ui.info" :orbiting="ui.orbiting" :model="ui.mapset?.model || undefined" :water="ui.sim.building" @close="ctl?.select(null)" @orbit="ctl?.toggleOrbit()" />
  </Transition>
  <component :is="GroundCard" v-if="GroundCard && ui.ground.on && ui.ground.facts" :ground="ui.ground" @close="ctl?.closeGround()" />
  <LoginCard v-if="ui.loginCard && !ui.ground.on && session.ready && !session.user" :key="ui.loginCard" :pand="ui.loginCard" @close="ctl?.closeLoginCard()" />
  <AwayNotice v-if="ui.away && ctl" :ui="ui" :ctl="ctl" />
  <!-- "Vraag de kaart": for a logged-in user, as the building panel is -->
  <AskPanel v-if="ctl && session.user && !ui.noMapsets" :ui="ui" :ctl="ctl" />
  <StatusPill v-if="!ui.noMapsets" :status="ui.status" />
  <ConsentModal v-if="ui.mapset?.consent" :key="ui.mapset.id" :mapset="ui.mapset" />
  <NoMapsets v-if="ui.noMapsets" />
  <Hint v-if="hintsLeft && ctl && !ui.noMapsets" :ui="ui" />
  <ShortcutHelp :open="help" @close="help = false" />
  <ToastHost />
</template>
