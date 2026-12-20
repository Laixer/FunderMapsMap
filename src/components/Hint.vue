<script setup lang="ts">
// The first-time hints of ui/hints.ts: the first one not seen yet whose element is on screen, beside it with a small
// arrow (on a phone a strip along the bottom). Not while the map is still loading, and never over a dialog, the building
// panel or the open chat. Its text is read out politely (role="status"); it never takes the focus. The page loads this
// after the map, and only while a hint is left.
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { UiState } from '@/map/controller';
import { session } from '@/api/session';
import { HINTS, hintSeen, retireHint, type HintDef } from '@/ui/hints';

const props = defineProps<{ ui: UiState }>();
/** a moment after the map first stands still before the first hint; and between two hints */
const SETTLE = 1500;
const GAP = 4000;

const hint = shallowRef<HintDef | null>(null);
const box = ref<HTMLElement>();
type Place = { side: 'above' | 'below' | 'right' | 'phone'; arrow: number; style: Record<string, string> };
const place = shallowRef<Place>({ side: 'below', arrow: 0, style: {} });
const phoneQuery = matchMedia('(max-width: 640px)');
const phone = ref(phoneQuery.matches);
/** when the map first stood still (0: not yet); no new hint before `calm` */
let loaded = 0;
let calm = 0;

/** the hint's element on screen: the first marked one in sight (the other may be its twin for a phone) */
function anchorOf(id: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-hint="${id}"]`)) if (inSight(el)) return el;
  return null;
}

/** an element with a size whose middle is in the window and not scrolled or folded out of a panel it is in */
function inSight(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0) || getComputedStyle(el).visibility === 'hidden') return false;
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const c = p.getBoundingClientRect();
    if (x < c.left || x > c.right || y < c.top || y > c.bottom) return false;
  }
  return true;
}

/** too early, or something else has the room */
function blocked(): boolean {
  const ui = props.ui;
  const now = Date.now();
  if (!loaded && !ui.status.busy) loaded = now;
  return !loaded || now < loaded + SETTLE || now < calm || ui.ask.open || (!!ui.info && !!session.user)
    || !!document.querySelector('dialog[open], [aria-modal="true"]');
}

function update() {
  const next = blocked() ? null : HINTS.find((h) => !hintSeen(h.id) && anchorOf(h.id)) ?? null;
  if (next !== hint.value) {
    // one that stepped aside (a panel opened) comes back after a moment, not in the middle of a movement
    if (hint.value && !next) calm = Math.max(calm, Date.now() + 600);
    hint.value = next;
  }
  if (next) void nextTick(position);
  else if (HINTS.every((h) => hintSeen(h.id))) stop();
}

function position() {
  const h = hint.value;
  const el = h && anchorOf(h.id);
  if (!h || !el || !box.value) return;
  const r = el.getBoundingClientRect();
  let next: Place;
  if (phone.value) {
    // a strip along the bottom; over the element when that is at the bottom itself
    next = { side: 'phone', arrow: 0, style: { bottom: `calc(${r.top > innerHeight / 2 ? Math.round(innerHeight - r.top + 8) : 8}px + env(safe-area-inset-bottom))` } };
  } else if (h.side === 'right' && fitsRight(el, box.value.offsetWidth)) {
    // beside the panel the element is in, over the map, the arrow level with the element
    const outer = (el.closest('.glass') ?? el).getBoundingClientRect();
    const hh = box.value.offsetHeight;
    const cy = r.top + r.height / 2;
    const top = Math.round(Math.min(Math.max(cy - hh / 2, 12), innerHeight - hh - 12));
    next = { side: 'right', arrow: Math.round(Math.min(Math.max(cy - top, 16), hh - 16)), style: { left: `${Math.round(outer.right + 12)}px`, top: `${top}px` } };
  } else {
    const w = box.value.offsetWidth;
    const cx = r.left + r.width / 2;
    let left = cx - w / 2;
    // past the window's edge: in line with the element's own edge on that side
    if (left + w > innerWidth - 12) left = r.right - w;
    if (left < 12) left = r.left;
    left = Math.round(Math.min(Math.max(left, 12), innerWidth - w - 12));
    const arrow = Math.round(Math.min(Math.max(cx - left, 20), w - 20));
    // a hint for the right side without the room there (a narrow window) stands below its element
    const side = h.side === 'above' ? 'above' : 'below';
    next = { side, arrow, style: side === 'below' ? { left: `${left}px`, top: `${Math.round(r.bottom + 12)}px` } : { left: `${left}px`, bottom: `${Math.round(innerHeight - r.top + 12)}px` } };
  }
  if (JSON.stringify(next) !== JSON.stringify(place.value)) place.value = next;
}

/** room for the hint to the right of the panel its element is in */
const fitsRight = (el: HTMLElement, w: number) => (el.closest('.glass') ?? el).getBoundingClientRect().right + 12 + w <= innerWidth - 12;

function retire(h: HintDef) {
  retireHint(h.id);
  if (hint.value === h) { hint.value = null; calm = Date.now() + GAP; }
}

/** "Begrepen", × or Esc */
function dismiss() {
  const h = hint.value;
  if (!h) return;
  // the focus was on the hint: on to what it explains, not lost to the page
  const had = !!box.value?.contains(document.activeElement);
  const el = anchorOf(h.id);
  retire(h);
  if (had && el) (el.matches('button, a, [tabindex]') ? el : el.querySelector<HTMLElement>('[aria-selected="true"], [aria-checked="true"], button, a, [tabindex]'))?.focus();
}

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || !hint.value) return;
  // Esc in a field (the search) is the field's own
  const t = e.target as HTMLElement | null;
  if (t && !box.value?.contains(t) && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  e.preventDefault();
  dismiss();
}
/** a click on what a hint explains: found it */
function onClick(e: MouseEvent) {
  const t = e.target instanceof Element ? e.target : null;
  for (const h of HINTS) if (t?.closest(`[data-hint="${h.id}"]`) && !hintSeen(h.id)) retire(h);
}
const onPhone = () => { phone.value = phoneQuery.matches; update(); };

// used another way (its key, a mode chosen): done
watch(() => HINTS.map((h) => !!h.used?.(props.ui)), (used) => used.forEach((u, i) => { if (u && !hintSeen(HINTS[i].id)) retire(HINTS[i]); }), { immediate: true });
// at once when what decides it changes (the map settling, the building panel, the chat, the view) and when a panel
// scrolls (the element in it moves); a timer for the rest (a dialog closing, an element moving)
watch(() => [props.ui.status.busy, props.ui.ask.open, props.ui.info, session.user, props.ui.flat], update, { flush: 'post' });
let timer = 0;
let frame = 0;
const onScroll = () => { if (hint.value && !frame) frame = requestAnimationFrame(() => { frame = 0; update(); }); };
function stop() { window.clearInterval(timer); timer = 0; }
onMounted(() => {
  timer = window.setInterval(update, 500);
  addEventListener('resize', update);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  document.addEventListener('keydown', onKey);
  document.addEventListener('click', onClick, true);
  phoneQuery.addEventListener('change', onPhone);
  update();
});
onBeforeUnmount(() => {
  stop();
  cancelAnimationFrame(frame);
  removeEventListener('resize', update);
  document.removeEventListener('scroll', onScroll, { capture: true });
  document.removeEventListener('keydown', onKey);
  document.removeEventListener('click', onClick, true);
  phoneQuery.removeEventListener('change', onPhone);
});
</script>

<template>
  <div role="status">
    <Transition name="hint">
      <div v-if="hint" ref="box" :key="hint.id" class="hint-card glass" :class="place.side" :data-for="hint.id" :style="place.style">
        <span v-if="place.side !== 'phone'" class="arrow" aria-hidden="true" :style="place.side === 'right' ? { top: `${place.arrow}px` } : { left: `${place.arrow}px` }"></span>
        <p class="cap"><span class="new">Nieuw</span>{{ hint.title }}</p>
        <p class="line">{{ (phone && hint.phone) || hint.text }}</p>
        <button type="button" class="ok" @click="dismiss">Begrepen</button>
        <button type="button" class="icon close" aria-label="Tip sluiten" title="Sluiten (Esc)" @click="dismiss">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.hint-card {
  position: fixed; z-index: 8; width: max-content; max-width: 316px; padding: 8px 8px 12px 14px;
  display: grid; grid-template-columns: 1fr auto; grid-template-areas: "cap close" "line line" "ok ok"; align-items: center; column-gap: 8px;
  background: var(--surface-strong); border-color: var(--accent-line); border-radius: var(--radius-m); box-shadow: var(--shadow);
}
/* the arrow: a turned square with the panel's own fill, its two outer sides edged */
.arrow { position: absolute; width: 12px; height: 12px; margin-left: -6px; background: var(--surface-strong); border: 1px solid var(--accent-line); transform: rotate(45deg); }
.below .arrow { top: -7px; border-right: 0; border-bottom: 0; border-top-left-radius: 3px; }
.above .arrow { bottom: -7px; border-left: 0; border-top: 0; border-bottom-right-radius: 3px; }
.right .arrow { left: -7px; margin: -6px 0 0; border-top: 0; border-right: 0; border-bottom-left-radius: 3px; }
.cap { grid-area: cap; display: flex; align-items: center; gap: 7px; color: var(--accent-text); }
.new { padding: 1px 6px; border-radius: 99px; background: var(--accent); color: var(--accent-ink); font-size: 10px; letter-spacing: 0.05em; }
.close { grid-area: close; width: 28px; height: 28px; border-radius: 8px; }
.close svg { width: 15px; height: 15px; }
.line { grid-area: line; margin: 2px 6px 0 0; font-size: 13.5px; line-height: 1.45; color: var(--ink); text-wrap: pretty; }
.ok {
  grid-area: ok; justify-self: start; min-height: 30px; margin-top: 10px; padding: 0 14px; border: 0; border-radius: 8px;
  background: var(--accent); color: var(--accent-ink); font-size: 13px; font-weight: 600; cursor: pointer; transition: filter var(--fast) ease-out;
}
.ok:hover { filter: brightness(1.08); }

/* a phone: a compact strip along the bottom, "Begrepen" up beside the title */
.hint-card.phone {
  left: 8px; right: 8px; width: auto; max-width: none; padding: 8px 8px 10px 12px;
  grid-template-columns: 1fr auto auto; grid-template-areas: "cap ok close" "line line line";
}
.phone .ok { margin: 0; min-height: 32px; }
.phone .close { width: 32px; height: 32px; }

.hint-enter-active { transition: opacity var(--slow) ease-out, transform var(--slow) var(--ease); }
.hint-leave-active { transition: opacity var(--fast) ease-in; }
.hint-enter-from, .hint-leave-to { opacity: 0; }
.below.hint-enter-from { transform: translateY(-6px); }
.above.hint-enter-from, .phone.hint-enter-from { transform: translateY(6px); }
.right.hint-enter-from { transform: translateX(-6px); }
@media (prefers-reduced-motion: reduce) { .hint-enter-active, .hint-leave-active { transition: none; } }
</style>
