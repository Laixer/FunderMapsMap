<script setup lang="ts">
// Address search for the whole country (PDOK suggestions near the view; choosing one flies there and selects the pand).
// A hit outside the open map's area is marked so, under the others: the map shows no data there. Chosen anyway, the
// map offers the way back.
import { ref } from 'vue';
import type { MapController } from '@/map/controller';
import { bagId, resolve, resolveId, suggest, type Suggestion } from '@/search/search';

const props = defineProps<{ ctl: MapController }>();
const emit = defineEmits<{ picked: [] }>();
const query = ref('');
const hits = ref<Suggestion[]>([]);
const active = ref(-1);
const open = ref(false);
const searching = ref(false);
const notFound = ref(false);
// what fits the field: the whole line beside the layers, a short one on a phone
const placeholder = matchMedia('(max-width: 640px)').matches ? 'Zoek een adres of postcode' : 'Zoek een adres, postcode, plaats of BAG-nummer';
let timer = 0;
let abort: AbortController | null = null;
/** the choices so far: a slow lookup of an earlier one no longer moves the map */
let choices = 0;

/** what is being asked no longer matters: its answer must not open the list again */
function drop() {
  clearTimeout(timer);
  abort?.abort();
}

function onInput() {
  drop();
  const q = query.value.trim();
  if (q.length < 2) { hits.value = []; open.value = false; return; }
  timer = window.setTimeout(async () => {
    const { signal } = (abort = new AbortController());
    searching.value = true;
    try {
      // a BAG number: the building itself, not an address search
      const id = bagId(q);
      if (id) {
        const found = await resolveId(id, signal);
        if (signal.aborted) return;
        hits.value = found ? mark([{ id: `bag:${id}`, label: found.label, sub: 'Pand', area: found.area }]) : [];
        notFound.value = !found;
        active.value = found ? 0 : -1;
        open.value = true;
        return;
      }
      notFound.value = false;
      hits.value = mark(await suggest(q, props.ctl.centre, signal));
      active.value = hits.value.length ? 0 : -1;
      open.value = true;
    } catch { /* aborted by the next keystroke */ } finally { if (!signal.aborted) searching.value = false; }
  }, 160);
}

/** the hits outside the open map's area marked, and after the ones inside it (each group in PDOK's order) */
function mark(list: Suggestion[]): Suggestion[] {
  const all = list.map((h) => ({ ...h, outside: !!h.area && props.ctl.outsideArea(h.area) }));
  return [...all.filter((h) => !h.outside), ...all.filter((h) => h.outside)];
}

async function choose(h: Suggestion) {
  drop();
  const mine = ++choices;
  query.value = h.label;
  open.value = false;
  (document.activeElement as HTMLElement | null)?.blur();
  emit('picked');
  const target = h.id.startsWith('bag:') ? await resolveId(h.id.slice(4)) : await resolve(h.id);
  if (target && mine === choices) props.ctl.goTo(target, { away: h.outside });
}

function onKey(e: KeyboardEvent) {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.value.length) {
    e.preventDefault();
    active.value = (active.value + (e.key === 'ArrowDown' ? 1 : hits.value.length - 1)) % hits.value.length;
    open.value = true;
  } else if (e.key === 'Enter' && hits.value[active.value]) {
    e.preventDefault();
    choose(hits.value[active.value]);
  } else if (e.key === 'Escape') {
    query.value = '';
    onInput();
  }
}
const onBlur = () => window.setTimeout(() => { open.value = false; }, 120);
const onFocus = () => { if (hits.value.length) open.value = true; };
</script>

<template>
  <div class="search" role="search">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
    <input v-model="query" type="search" :placeholder="placeholder" autocomplete="off" spellcheck="false"
      role="combobox" :aria-expanded="open" aria-controls="search-results" aria-autocomplete="list" aria-label="Zoek een adres"
      :aria-activedescendant="open && active >= 0 ? `hit-${active}` : ''"
      @input="onInput" @keydown="onKey" @blur="onBlur" @focus="onFocus">
    <ul v-if="open" id="search-results" class="results glass" role="listbox">
      <li v-for="(h, i) in hits" :id="`hit-${i}`" :key="h.id" role="option" :class="{ away: h.outside }" :aria-selected="i === active" @mousedown.prevent="choose(h)">
        <b>{{ h.label }} <small v-if="h.outside">Buiten deze kaart</small></b><span>{{ h.sub }}</span>
      </li>
      <li v-if="!hits.length" class="empty" role="option" aria-disabled="true">{{ searching ? 'Zoeken…' : notFound ? 'Dit nummer kennen we niet' : 'Niets gevonden' }}</li>
    </ul>
  </div>
</template>

<style scoped>
/* the first thing to do on the map: a field a size larger than the rest, filled, with the accent when in use */
.search { position: relative; margin: 0 16px 12px; }
.search svg { position: absolute; left: 12px; top: 50%; width: 18px; height: 18px; transform: translateY(-50%); color: var(--muted); pointer-events: none; transition: color var(--fast) ease-out; }
.search:focus-within svg { color: var(--accent-text); }
.search input {
  width: 100%; height: 44px; font-size: 14px; color: var(--ink); padding: 0 8px 0 38px; border-radius: 12px; border: 1px solid var(--line-2);
  background: var(--raise); outline: none; text-overflow: ellipsis; transition: border-color var(--fast) ease-out, box-shadow var(--fast) ease-out, background var(--fast) ease-out;
}
/* a size smaller than what is typed: the whole line fits the field, also in a wide system font */
.search input::placeholder { color: var(--muted); opacity: 1; font-size: 12.5px; }
/* the browser's own button to clear the field keeps its room while there is nothing to clear: given back to the line */
.search input:placeholder-shown::-webkit-search-cancel-button { display: none; }
.search input:hover { border-color: var(--control); }
.search input:focus { border-color: var(--accent); background: transparent; box-shadow: 0 0 0 3px var(--accent-soft); }
.results { position: absolute; z-index: 6; left: 0; right: 0; top: calc(100% + 8px); margin: 0; padding: 4px; list-style: none; border-radius: 12px; max-height: 320px; overflow: auto; background: var(--solid); box-shadow: var(--shadow); animation: drop var(--fast) ease-out; }
@keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
.results li { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 8px 10px; border-radius: 8px; cursor: pointer; transition: background var(--fast) ease-out; }
.results li:hover { background: var(--raise); }
.results li[aria-selected="true"] { background: var(--accent-soft); }
.results li b { font-size: 13.5px; font-weight: 500; }
.results li span { color: var(--muted); font-size: 12px; white-space: nowrap; }
.results .empty { color: var(--muted); cursor: default; }
/* outside the open map's area: quieter, with a line that says so */
.results li.away b { color: var(--muted); }
.results li.away small { display: block; font-size: 12px; font-weight: 500; }
/* a finger's height per hit */
@media (pointer: coarse) { .results li { min-height: 44px; align-items: center; } }
.results .empty:hover { background: transparent; }
/* on a phone: 16 px, or the browser zooms in on the field */
@media (max-width: 640px) {
  .search { margin: 0 12px 10px; }
  .search input { font-size: 16px; }
  .search input::placeholder { font-size: 15px; }
}
</style>
