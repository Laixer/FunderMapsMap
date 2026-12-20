<script setup lang="ts">
// "Vraag de kaart": the chat for a logged-in user. A question in Dutch becomes map actions (map/ask.ts); the map runs them
// and writes every number itself. On a computer it is a tall panel on the right (Yorick 2026-12-18: "on the right side and
// larger"), where the building panel also opens: the one opened last is shown, and closing the building panel brings the
// chat back. On a phone it is a sheet from the bottom, opened from a button under the map's own controls.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { IControl } from 'maplibre-gl';
import type { MapController, UiState } from '@/map/controller';
import { EXAMPLES, ask } from '@/map/ask';
import { session } from '@/api/session';
import FilterChips from './FilterChips.vue';

const props = defineProps<{ ui: UiState; ctl: MapController }>();
const state = computed(() => props.ui.ask);
const question = ref('');
const inputEl = ref<HTMLTextAreaElement>();
const logEl = ref<HTMLElement>();
const pillEl = ref<HTMLButtonElement>();
const controlEl = ref<HTMLButtonElement>();
const phoneQuery = matchMedia('(max-width: 640px)');
const phone = ref(phoneQuery.matches);
const onPhoneChange = () => { phone.value = phoneQuery.matches; };

// on a phone the button sits under the map's own controls, as one of them
const slot = ref<HTMLElement | null>(null);
let control: IControl | null = null;
onMounted(() => {
  phoneQuery.addEventListener('change', onPhoneChange);
  const el = document.createElement('div');
  el.className = 'maplibregl-ctrl maplibregl-ctrl-group ask-ctrl';
  control = { onAdd: () => el, onRemove: () => el.remove() };
  props.ctl.map.addControl(control, 'top-right');
  slot.value = el;
});
onBeforeUnmount(() => {
  phoneQuery.removeEventListener('change', onPhoneChange);
  if (control) props.ctl.map.removeControl(control);
});

// the right side holds the chat or the building panel: a building chosen on the map (or by the chat) comes to the front,
// opening the chat brings it back to the front
const panelOpen = computed(() => !!props.ui.info && !!session.user);
const visible = computed(() => props.ui.ask.open && (props.ui.ask.front === 'ask' || !panelOpen.value));
// a building the chat chose (while it is busy with its actions) keeps the chat in front: its answer offers the panel
watch(() => props.ui.info?.id, (id) => { if (id && !props.ui.ask.busy) props.ui.ask.front = 'panel'; });

const open = () => { props.ui.ask.open = true; props.ui.ask.front = 'ask'; };
function close() {
  props.ui.ask.open = false;
  void nextTick(() => (phone.value ? controlEl.value : pillEl.value)?.focus());
}
watch(visible, (v) => { if (v) void nextTick(() => { inputEl.value?.focus(); toEnd(); }); });

async function send(text = question.value) {
  const q = text.trim();
  if (!q || state.value.busy) return;
  question.value = '';
  fit();
  await ask(props.ctl, props.ui, q);
  // a question that got no answer comes back into the field, to try again
  if (state.value.error && !question.value) { question.value = q; void nextTick(fit); }
}

function onEnter(e: KeyboardEvent) {
  if (e.shiftKey || e.isComposing) return;
  e.preventDefault();
  void send();
}

/** the field grows with the question, up to four lines */
function fit() {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 104)}px`;
}

/** the newest message in sight */
function toEnd() {
  const el = logEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}
// an answer can take up to half a minute: after a while the line says it is still on its way
const slow = ref(false);
let slowTimer = 0;
watch(() => state.value.busy, (busy) => {
  window.clearTimeout(slowTimer);
  slow.value = false;
  if (busy) slowTimer = window.setTimeout(() => { slow.value = true; }, 8000);
});
onBeforeUnmount(() => window.clearTimeout(slowTimer));
watch(() => [state.value.messages.length, state.value.busy, state.value.error], () => void nextTick(toEnd));
// more above: the top of the conversation fades while there is something to scroll back to
const above = ref(false);
const onScroll = () => { above.value = (logEl.value?.scrollTop ?? 0) > 4; };
const SPARK = 'M12 7.8l1.05 2.95 2.95 1.05-2.95 1.05L12 15.8l-1.05-2.95L8 11.8l2.95-1.05z';
const BUBBLE = 'M20.5 11.8a8.3 8.3 0 0 1-12.1 7.4L3.5 20.5l1.3-4.6a8.3 8.3 0 1 1 15.7-4.1z';
</script>

<template>
  <!-- on a phone: a button under the map's controls -->
  <Teleport v-if="slot" :to="slot">
    <button ref="controlEl" type="button" class="ask-ctrl-btn" data-hint="ask" aria-label="Vraag de kaart" title="Vraag de kaart" :aria-expanded="visible" aria-controls="ask-card" @click="visible ? close() : open()">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="BUBBLE" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /><path :d="SPARK" fill="currentColor" /></svg>
    </button>
  </Teleport>

  <button v-if="!visible && !panelOpen" ref="pillEl" type="button" class="pill glass" data-hint="ask" :aria-expanded="false" aria-controls="ask-card" aria-keyshortcuts="V" @click="open">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="BUBBLE" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /><path :d="SPARK" fill="currentColor" /></svg>
    <span>Vraag de kaart</span>
    <kbd aria-hidden="true">V</kbd>
  </button>

  <Transition name="ask">
    <section v-if="visible" id="ask-card" class="card glass" aria-labelledby="ask-title" @keydown.esc.stop.prevent="close">
      <header>
        <span class="mark" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path :d="BUBBLE" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /><path :d="SPARK" fill="currentColor" /></svg>
        </span>
        <div class="titles">
          <h2 id="ask-title">Vraag de kaart</h2>
          <p>Filtert, kiest lagen en telt de panden in beeld</p>
        </div>
        <button type="button" class="icon" aria-label="Sluiten" title="Sluiten (Esc)" @click="close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>

      <div ref="logEl" class="log" :class="{ above }" role="log" aria-label="Gesprek met de kaart" :aria-busy="state.busy" @scroll.passive="onScroll">
        <div v-if="!state.messages.length" class="intro">
          <p>Vraag in gewone taal wat je op de kaart wilt zien. De kaart zet het filter, kiest de laag en telt zelf.</p>
          <ul class="examples" aria-label="Voorbeeldvragen">
            <li v-for="e in EXAMPLES" :key="e"><button type="button" :disabled="state.busy" @click="send(e)">{{ e }}</button></li>
          </ul>
        </div>
        <template v-for="m in state.messages" :key="m.id">
          <p v-if="m.role === 'user'" class="msg user" :class="{ failed: m.failed }"><span class="sr">Jij: </span>{{ m.text }}</p>
          <div v-else class="msg bot" :class="{ back: m.askBack }">
            <span class="sr">De kaart: </span>
            <p v-if="m.text" class="reply">{{ m.text }}</p>
            <p v-for="(a, i) in m.answers" :key="i" class="answer"><strong v-if="a.strong">{{ a.strong }}</strong>{{ a.rest }}</p>
            <div v-if="m.breakdown" class="breakdown">
              <span class="cap">{{ m.breakdown.title }}</span>
              <div v-for="r in m.breakdown.rows" :key="r.name" class="brow">
                <span class="name">{{ r.name }}</span><span class="count">{{ r.count }}</span>
                <span class="bar"><i :style="{ width: Math.max(2, r.share * 100) + '%' }"></i></span>
              </div>
            </div>
            <button v-if="m.building && panelOpen" type="button" class="to-panel" @click="ui.ask.front = 'panel'">Open het pandpaneel</button>
            <ul v-if="m.done?.length" class="done">
              <li v-for="(d, i) in m.done" :key="i">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                <span>{{ d }}</span>
              </li>
            </ul>
          </div>
        </template>
        <p v-if="state.busy" class="msg bot busy" role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>{{ slow ? 'Nog even denken, dit duurt wat langer…' : 'Even denken…' }}</p>
        <p v-if="state.error" class="alert" role="alert">{{ state.error }}</p>
      </div>

      <div v-if="ui.filter.chips.length" class="chips-row"><FilterChips :ui="ui" :ctl="ctl" /></div>

      <form class="ask" @submit.prevent="send()">
        <label for="ask-input" class="sr">Vraag aan de kaart</label>
        <textarea id="ask-input" ref="inputEl" v-model="question" rows="1" maxlength="500" placeholder="Vraag iets over de kaart…" autocomplete="off"
          enterkeyhint="send" @input="fit" @keydown.enter="onEnter"></textarea>
        <button type="submit" class="send" :disabled="!question.trim() || state.busy" aria-label="Vraag versturen" title="Versturen (Enter)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
      </form>
      <p class="fine">Je vraag gaat naar een taalmodel, zonder gegevens van panden. Elk getal komt van de kaart zelf.</p>
    </section>
  </Transition>
</template>

<style scoped>
/* on the right, where the building panel also opens, left of the map's own controls (as the building panel) */
.pill {
  position: absolute; z-index: 3; top: 16px; right: 64px; display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 8px 0 12px;
  border-radius: 12px; box-shadow: var(--shadow-s); color: var(--ink); font-size: 13.5px; font-weight: 600; cursor: pointer;
  transition: background var(--fast) ease-out, box-shadow var(--fast) ease-out;
}
.pill:hover { background: var(--surface-strong); box-shadow: var(--shadow); }
.pill svg { width: 19px; height: 19px; color: var(--accent-text); flex: none; }
kbd { min-width: 22px; padding: 1px 6px; font: 600 11.5px/1.5 var(--font); text-align: center; color: var(--muted); background: var(--raise); border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 6px; }

.card {
  position: absolute; z-index: 4; top: 16px; right: 64px; bottom: 44px; width: min(460px, calc(100% - 496px)); min-width: 340px;
  display: flex; flex-direction: column; overflow: hidden; background: var(--surface-strong);
}
header { display: flex; align-items: center; gap: 10px; padding: 12px 10px 10px 14px; border-bottom: 1px solid var(--line); }
.mark { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 10px; background: var(--accent-soft); color: var(--accent-text); flex: none; }
.mark svg { width: 19px; height: 19px; }
.titles { flex: 1; min-width: 0; }
h2 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.01em; line-height: 1.25; }
.titles p { margin: 1px 0 0; font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.log { flex: 1; min-height: 0; overflow: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; scrollbar-width: thin; }
.log.above { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 28px); mask-image: linear-gradient(to bottom, transparent, #000 28px); }
.intro p { margin: 0 0 12px; font-size: 14px; line-height: 1.5; color: var(--ink-2); }
.examples { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 6px; }
.examples button {
  min-height: 30px; padding: 0 12px; border: 1px solid var(--line-2); border-radius: 99px; background: transparent; color: var(--ink-2);
  font-size: 12.5px; font-weight: 550; cursor: pointer; transition: background var(--fast) ease-out, color var(--fast) ease-out, border-color var(--fast) ease-out;
}
.examples button:hover:not(:disabled) { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
.examples button:disabled { opacity: 0.55; cursor: default; }

.msg { margin: 0; font-size: 14px; line-height: 1.5; overflow-wrap: anywhere; }
.msg.user { align-self: flex-end; max-width: 85%; padding: 7px 12px; border-radius: 14px 14px 4px 14px; background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-line); color: var(--ink); }
.msg.user.failed { opacity: 0.65; }
.msg.bot { align-self: flex-start; max-width: 94%; padding: 9px 12px; border-radius: 14px 14px 14px 4px; background: var(--raise); display: grid; gap: 6px; }
.msg.bot.back { box-shadow: inset 3px 0 0 var(--accent); }
.msg.bot p { margin: 0; }
.answer { font-size: 14px; }
.answer strong { font-size: 18px; font-weight: 700; letter-spacing: -0.01em; color: var(--accent-text); font-variant-numeric: tabular-nums; }
.breakdown { display: grid; gap: 2px; margin-top: 2px; }
.breakdown .cap { margin-bottom: 2px; }
.brow { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 10px; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.brow .count { color: var(--ink-2); text-align: right; }
.brow .bar { grid-column: 1 / 3; height: 4px; border-radius: 99px; background: var(--raise-2); margin: 2px 0 4px; overflow: hidden; }
.brow .bar i { display: block; height: 100%; border-radius: 99px; background: var(--accent); }
.done { margin: 0; padding: 0; list-style: none; display: grid; gap: 2px; font-size: 12.5px; color: var(--ink-2); }
.done li { display: flex; align-items: flex-start; gap: 6px; }
.done svg { width: 14px; height: 14px; margin-top: 2px; flex: none; color: var(--accent-text); }
.to-panel {
  justify-self: start; min-height: 30px; padding: 0 12px; border: 1px solid var(--accent-line); border-radius: 99px; background: var(--accent-soft);
  color: var(--accent-text); font-size: 12.5px; font-weight: 600; cursor: pointer; transition: filter var(--fast) ease-out;
}
.to-panel:hover { filter: brightness(1.05); }
.busy { display: flex !important; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; }
.dots { display: inline-flex; gap: 3px; }
.dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); animation: blink 1.1s infinite ease-in-out both; }
.dots i:nth-child(2) { animation-delay: 0.15s; }
.dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes blink { 0%, 80%, 100% { opacity: 0.25; transform: scale(0.8); } 40% { opacity: 1; transform: none; } }
.alert { font-size: 13px; }

.chips-row { padding: 10px 14px; border-top: 1px solid var(--line); }
.ask { display: flex; align-items: flex-end; gap: 8px; padding: 10px 10px 4px 14px; border-top: 1px solid var(--line); }
textarea {
  flex: 1; min-width: 0; resize: none; max-height: 104px; padding: 8px 12px; border: 1px solid var(--line-2); border-radius: 12px; background: transparent;
  color: var(--ink); font-size: 14.5px; line-height: 1.4; transition: border-color var(--fast) ease-out, box-shadow var(--fast) ease-out; scrollbar-width: thin;
}
textarea::placeholder { color: var(--muted); }
textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.send {
  width: 38px; height: 38px; flex: none; display: grid; place-items: center; border: 0; border-radius: 12px; background: var(--accent); color: var(--accent-ink);
  cursor: pointer; transition: filter var(--fast) ease-out, opacity var(--fast) ease-out;
}
.send svg { width: 18px; height: 18px; }
.send:hover:not(:disabled) { filter: brightness(1.08); }
.send:disabled { opacity: 0.4; cursor: default; }
/* under a finger: 44 px to hit */
@media (pointer: coarse) {
  .send { width: 44px; height: 44px; }
  .examples button, .to-panel { min-height: 44px; }
}
.fine { margin: 0; padding: 2px 14px 10px; font-size: 11.5px; line-height: 1.4; color: var(--muted); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.ask-enter-active { transition: opacity var(--slow) ease-out, transform var(--slow) var(--ease); }
.ask-leave-active { transition: opacity var(--fast) ease-in, transform var(--fast) ease-in; }
.ask-enter-from, .ask-leave-to { opacity: 0; transform: translateX(16px); }

/* the buttons under the map's controls are for a phone */
.ask-ctrl-btn { display: grid; place-items: center; padding: 0; border: 0; background: transparent; color: var(--accent-text); cursor: pointer; }
.ask-ctrl-btn svg { width: 20px; height: 20px; }
.ask-ctrl-btn[aria-expanded="true"] { background: var(--accent-soft); }

@media (max-width: 640px) {
  .pill { display: none; }
  .card {
    position: fixed; z-index: 6; top: auto; left: 0; right: 0; bottom: 0; width: auto; min-width: 0; max-height: 72%;
    border-radius: 20px 20px 0 0; border-bottom: 0; background: var(--solid);
  }
  .log { min-height: 120px; }
  .ask-enter-from, .ask-leave-to { transform: translateY(24px); }
  textarea { font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) { .dots i { animation: none; opacity: 0.7; } }
</style>

<style>
/* the map's control that holds the phone's button (made by MapLibre's control stack, outside this component) */
.ask-ctrl { display: none; }
@media (max-width: 640px) { .ask-ctrl { display: block; } }
</style>
