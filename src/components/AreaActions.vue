<script setup lang="ts">
// "Opvolging" in Gebiedscijfers (FunderMapsStudio #230): what the organisation does about the hotspots of the area that
// is chosen. Two lists: its actions there, the one changed last first, and the hotspots that have none yet. A member who
// may write adds an action and changes a status here as well as in the building panel; an address opens the building on
// the map. The parent makes this anew for another area, so everything here is about one choice.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { STATUSES, addAction, addStatus, areaActions, openHotspots, type AreaAction, type AreaBuilding, type AreaChoice, type Counts, type FollowUps, type Kind, type NewStatus, type OpenHotspot, type Status } from '@/api/actions';
import ActionForm from './ActionForm.vue';
import ActionStatus from './ActionStatus.vue';
import { KIND_LABEL, STATUS_LABEL, recorded, standing } from '@/panel/actions';

const props = defineProps<{
  choice: AreaChoice; organization: string;
  /** how many hotspots the figures count for the same choice */
  hotspots: number;
}>();
const emit = defineEmits<{ open: [pand: string] }>();

const nf = new Intl.NumberFormat('nl-NL');
const num = (v: number) => nf.format(v);
const root = ref<HTMLElement>();
const abort = new AbortController();
onBeforeUnmount(() => abort.abort());

/** 'none': an API without these routes; the section is then not there, as in an area without hotspots and actions */
const state = ref<'loading' | 'ready' | 'none' | 'failed'>('loading');
const mayWrite = ref(false);
const counts = ref<Counts>({ planned: 0, inProgress: 0, completed: 0, cancelled: 0, hotspotsWithAction: 0 });
const tab = ref<'actions' | 'hotspots'>('actions');
const status = ref<Status | ''>('');
const actions = ref<AreaAction[]>([]);
const open = reactive({ list: [] as OpenHotspot[], loaded: false });
const more = reactive({ actions: false, hotspots: false });
const busy = ref(false);
const problem = ref('');
const said = ref('');
/** the row whose form is open, and whether it is for a new action or for the next status */
const form = ref<{ row: string; kind: 'new' | 'status' } | null>(null);

const total = computed(() => counts.value.planned + counts.value.inProgress + counts.value.completed + counts.value.cancelled);
const left = computed(() => Math.max(0, props.hotspots - counts.value.hotspotsWithAction));
const perStatus = computed<Record<Status, number>>(() => ({ planned: counts.value.planned, in_progress: counts.value.inProgress, completed: counts.value.completed, cancelled: counts.value.cancelled }));
const summary = computed(() => {
  const parts = STATUSES.filter((s) => perStatus.value[s]).map((s) => `${num(perStatus.value[s])} ${STATUS_LABEL[s].toLowerCase()}`);
  // the class of a building moves: actions can be left in an area that has no hotspot any more
  if (!props.hotspots) return `Geen hotspots in deze keuze, wel acties: ${parts.join(', ')}.`;
  return `${num(counts.value.hotspotsWithAction)} van de ${num(props.hotspots)} hotspots ${counts.value.hotspotsWithAction === 1 ? 'heeft' : 'hebben'} een actie${parts.length ? ` (alle acties hier: ${parts.join(', ')})` : ''}.`;
});
const key = (a: AreaAction) => `${a.pand}-${a.number}`;
const name = (b: AreaBuilding) => b.address ?? `Pand ${b.pand}`;

/** the newest question for the actions: an answer to an earlier one (another status chosen meanwhile) is dropped */
let asked = 0;
async function loadActions(add = false) {
  const mine = ++asked;
  busy.value = true; problem.value = '';
  try {
    const r = await areaActions(props.choice, status.value, add ? actions.value.length : 0, abort.signal);
    if (mine !== asked) return;
    if (!r) { state.value = 'none'; return; }
    counts.value = r.counts; mayWrite.value = r.mayWrite;
    // a colleague's change moves rows between two pages: one row stays one row
    const have = new Set(add ? actions.value.map(key) : []);
    actions.value = [...(add ? actions.value : []), ...r.actions.filter((a) => !have.has(key(a)))];
    more.actions = r.actions.length === r.limit;
    state.value = 'ready';
  } catch {
    if (abort.signal.aborted || mine !== asked) return;
    if (state.value === 'loading') state.value = 'failed';
    else problem.value = 'De lijst kon niet worden geladen. Probeer het later opnieuw.';
  } finally { if (mine === asked) busy.value = false; }
}
async function loadHotspots() {
  busy.value = true; problem.value = '';
  try {
    const r = await openHotspots(props.choice, open.list.length, abort.signal);
    const have = new Set(open.list.map((h) => h.pand));
    open.list = [...open.list, ...r.hotspots.filter((h) => !have.has(h.pand))];
    more.hotspots = r.total !== null && open.list.length < r.total && r.hotspots.length > 0;
    open.loaded = true;
  } catch {
    if (!abort.signal.aborted) problem.value = 'De lijst kon niet worden geladen. Probeer het later opnieuw.';
  } finally { busy.value = false; }
}
/** the counts again after a write; the lists stay as they are on the screen */
async function recount() {
  try { const r = await areaActions(props.choice, '', 0, abort.signal); if (r) counts.value = r.counts; } catch { /* the next load has them */ }
}
onMounted(() => loadActions());

function show(t: 'actions' | 'hotspots') {
  if (tab.value === t) return;
  tab.value = t; form.value = null; said.value = ''; problem.value = '';
  // read again each time: an action elsewhere changes both lists
  if (t === 'hotspots') { open.list = []; open.loaded = false; void loadHotspots(); } else void loadActions();
}
function choose(s: string) { status.value = s as Status | ''; form.value = null; void loadActions(); }

/** open a row's form, or close it with the same button */
function start(row: string, kind: 'new' | 'status') { form.value = isOpen(row, kind) ? null : { row, kind }; said.value = ''; }
const isOpen = (row: string, kind: 'new' | 'status') => form.value?.row === row && form.value.kind === kind;
const focus = (selector: string) => void nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus());
/** close the form; the focus goes back to the button it came from */
function close() {
  const f = form.value;
  form.value = null;
  if (f) focus(`[data-for="${f.kind}-${f.row}"]`);
}

/** the newest action of the answer: the one just added */
const newest = (e: FollowUps, b: AreaBuilding): AreaAction | null => (e.actions[0] ? { pand: b.pand, address: b.address, ...e.actions[0] } : null);
const saveStatus = (a: AreaAction) => async (s: NewStatus) => {
  const e = await addStatus(a.pand, props.choice.org, a.number, s);
  const now = e.actions.find((x) => x.number === a.number);
  if (now) actions.value = actions.value.map((x) => (key(x) === key(a) ? { ...x, ...now } : x));
  said.value = `${name(a)}: status opgeslagen, ${STATUS_LABEL[s.status].toLowerCase()}.`;
  close();
  void recount();
};
const saveNext = (a: AreaAction) => async (s: NewStatus, kind: Kind | null) => {
  const added = newest(await addAction(a.pand, props.choice.org, kind!, s), a);
  if (added && (!status.value || status.value === added.status)) actions.value = [added, ...actions.value];
  said.value = `${name(a)}: actie vastgelegd.`;
  close();
  void recount();
};
const saveHotspot = (h: OpenHotspot) => async (s: NewStatus, kind: Kind | null) => {
  await addAction(h.pand, props.choice.org, kind!, s);
  const at = open.list.findIndex((x) => x.pand === h.pand);
  open.list = open.list.filter((x) => x.pand !== h.pand);
  said.value = `${name(h)}: actie vastgelegd. Het pand staat nu bij Acties.`;
  form.value = null;
  // its row is gone: on to the next hotspot, else the tab
  const next = open.list[Math.min(at, open.list.length - 1)];
  focus(next ? `[data-for="new-${next.pand}"]` : '[data-tab="hotspots"]');
  void recount();
};
</script>

<template>
  <!-- the figures around it are a live region; this part speaks for itself (its own status lines) -->
  <section v-if="state !== 'none' && (hotspots || total)" ref="root" class="follow" aria-labelledby="as-follow" aria-live="off">
    <h3 id="as-follow">Opvolging</h3>
    <p v-if="state === 'loading'" class="muted" role="status">Laden…</p>
    <p v-else-if="state === 'failed'" class="alert" role="alert">De acties konden niet worden geladen. Probeer het later opnieuw.</p>
    <template v-else>
      <p class="lead">{{ summary }} Alleen zichtbaar voor de gebruikers van {{ organization }}.</p>
      <div class="bar">
        <div class="tabs" role="group" aria-label="Welke lijst">
          <button type="button" data-tab="actions" :aria-pressed="tab === 'actions'" @click="show('actions')">Acties ({{ num(total) }})</button>
          <button type="button" data-tab="hotspots" :aria-pressed="tab === 'hotspots'" @click="show('hotspots')">Hotspots zonder actie ({{ num(left) }})</button>
        </div>
        <select v-if="tab === 'actions' && total" class="select" aria-label="Acties met status" :value="status" @change="choose(($event.target as HTMLSelectElement).value)">
          <option value="">Elke status</option>
          <option v-for="s in STATUSES" :key="s" :value="s">{{ STATUS_LABEL[s] }} ({{ num(perStatus[s]) }})</option>
        </select>
      </div>
      <p class="said" role="status">{{ said }}</p>
      <p v-if="problem" class="alert" role="alert">{{ problem }}</p>

      <template v-if="tab === 'actions'">
        <p v-if="!actions.length && !busy && !problem" class="muted">{{ status ? 'Geen acties met deze status.' : 'Er zijn nog geen acties vastgelegd in dit gebied.' }}</p>
        <ul v-if="actions.length" class="rows" aria-label="Acties">
          <li v-for="a in actions" :key="key(a)">
            <div class="row">
              <div class="what">
                <button type="button" class="text place" title="Openen op de kaart" @click="emit('open', a.pand)">{{ name(a) }}</button>
                <span class="kind">{{ KIND_LABEL[a.kind] }}</span>
                <span class="when">{{ standing(a) }}. Vastgelegd<template v-if="a.events[0]?.by"> door {{ a.events[0].by }}</template> op {{ recorded(a.events[0]?.createdAt ?? a.createdAt) }}</span>
              </div>
              <ActionStatus :status="a.status" />
              <div v-if="mayWrite" class="do">
                <button type="button" class="text" :data-for="`status-${key(a)}`" :aria-expanded="isOpen(key(a), 'status')" :aria-label="`Status wijzigen: ${name(a)}, ${KIND_LABEL[a.kind]}`" @click="start(key(a), 'status')">Status wijzigen</button>
                <button type="button" class="text" :data-for="`new-${key(a)}`" :aria-expanded="isOpen(key(a), 'new')" :aria-label="`Nog een actie: ${name(a)}`" @click="start(key(a), 'new')">Nog een actie</button>
              </div>
            </div>
            <ActionForm v-if="isOpen(key(a), 'status')" :action="a" :organization="organization" :about="`${name(a)}, ${KIND_LABEL[a.kind]}`" :save="saveStatus(a)" @close="close" />
            <ActionForm v-else-if="isOpen(key(a), 'new')" :organization="organization" :about="name(a)" :save="saveNext(a)" @close="close" />
          </li>
        </ul>
        <button v-if="more.actions" type="button" class="btn secondary start" :aria-disabled="busy || undefined" @click="busy || loadActions(true)">Meer acties tonen</button>
      </template>

      <template v-else>
        <p v-if="busy && !open.loaded" class="muted" role="status">Laden…</p>
        <p v-else-if="open.loaded && !open.list.length" class="muted">Elke hotspot in dit gebied heeft een actie.</p>
        <ul v-if="open.list.length" class="rows" aria-label="Hotspots zonder actie">
          <li v-for="h in open.list" :key="h.pand">
            <div class="row">
              <div class="what"><button type="button" class="text place" title="Openen op de kaart" @click="emit('open', h.pand)">{{ name(h) }}</button></div>
              <span class="class"><i class="sw" :class="h.class" aria-hidden="true"></i>Klasse {{ h.class }}</span>
              <div v-if="mayWrite" class="do"><button type="button" class="text" :data-for="`new-${h.pand}`" :aria-expanded="isOpen(h.pand, 'new')" :aria-label="`Actie vastleggen: ${name(h)}`" @click="start(h.pand, 'new')">Actie vastleggen</button></div>
            </div>
            <ActionForm v-if="isOpen(h.pand, 'new')" :organization="organization" :about="name(h)" :save="saveHotspot(h)" @close="close" />
          </li>
        </ul>
        <button v-if="more.hotspots" type="button" class="btn secondary start" :aria-disabled="busy || undefined" @click="busy || loadHotspots()">Meer hotspots tonen</button>
      </template>
    </template>
  </section>
</template>

<style scoped>
.follow { display: grid; gap: 10px; }
h3 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.005em; }
p { margin: 0; }
.lead { font-size: 12.5px; line-height: 1.5; color: var(--muted); }
.said { font-size: 13px; font-weight: 600; }
.said:empty { position: absolute; }
.bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
/* two lists, one shown: a pair of buttons in one shape */
.tabs { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 3px; border-radius: 12px; background: var(--raise-2); }
.tabs button { min-height: 32px; padding: 0 12px; border: 0; border-radius: 9px; background: transparent; font-size: 13px; font-weight: 600; color: var(--ink-2); cursor: pointer; transition: background var(--fast) ease-out; }
.tabs button[aria-pressed="true"] { background: var(--solid); color: var(--ink); box-shadow: var(--shadow-s); }
.select {
  appearance: none; -webkit-appearance: none; min-height: 36px; padding: 0 32px 0 10px; border-radius: 10px; border: 1px solid var(--line-2);
  background: var(--solid) var(--chevron) no-repeat right 10px center / 14px; color: var(--ink); font-size: 13.5px; cursor: pointer;
}
.rows { list-style: none; margin: 0; padding: 0; }
.rows li { display: grid; gap: 8px; padding: 10px 0; border-top: 1px solid var(--line); }
.rows li:last-child { border-bottom: 1px solid var(--line); }
.row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 4px 16px; }
.what { display: grid; gap: 1px; justify-items: start; min-width: 0; }
.place { font-size: 13.5px; text-align: left; overflow-wrap: anywhere; min-height: 24px; }
.kind { font-size: 13.5px; overflow-wrap: anywhere; }
.when { font-size: 12px; line-height: 1.45; color: var(--ink-2); }
.do { display: grid; gap: 4px; justify-items: start; min-width: 104px; }
.do .text { min-height: 24px; }
.class { font-size: 13px; font-weight: 550; white-space: nowrap; }
.sw { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border-radius: 3px; vertical-align: -1px; }
.sw.D { background: #F39A3B; } .sw.E { background: #E5484D; }
.btn { min-height: 36px; font-size: 13.5px; }
.btn.start { justify-self: start; }
@media (max-width: 640px) {
  .row { grid-template-columns: minmax(0, 1fr) auto; }
  .do { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 20px; }
}
@media (pointer: coarse) { .tabs button, .select, .btn, .place, .do .text { min-height: 44px; } }
</style>
