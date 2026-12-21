<script setup lang="ts">
// "Opvolging": what the user's organisation does about this building (FunderMapsStudio #230), newest action first, each
// with the statuses it had. Only the organisation's own users get this, and only for a building on its own map (the API
// decides). A member who may write adds an action and changes its status; a status is one more line, never rewritten.
import { nextTick, reactive, ref, watch } from 'vue';
import type { FollowUp, FollowUps, Kind, NewStatus } from '@/api/actions';
import ActionForm from '@/components/ActionForm.vue';
import ActionStatus from '@/components/ActionStatus.vue';
import { DATE_LABEL, KIND_LABEL, STATUS_LABEL, day, recorded } from './actions';

const props = defineProps<{
  pand: string; entries: FollowUps[];
  /** writes for this building and puts the answer in its data: also when this view is gone by then */
  add: (organizationId: string, kind: Kind, first: NewStatus) => Promise<void>;
  change: (organizationId: string, number: number, next: NewStatus) => Promise<void>;
}>();

const root = ref<HTMLElement>();
/** the form that is open: of an organisation, for one of its actions (number) or for a new one (null) */
const open = reactive({ org: null as string | null, number: null as number | null });
const said = ref('');
// another building: an open form does not travel with it
watch(() => props.pand, () => { open.org = null; said.value = ''; });

function start(e: FollowUps, a: FollowUp | null) { open.org = e.organization.id; open.number = a?.number ?? null; said.value = ''; }
/** close the form; the focus goes back to the button it came from */
function close(e: FollowUps, number: number | null) {
  open.org = null;
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-org="${e.organization.id}"] [data-for="${number ?? 'new'}"]`)?.focus());
}
const saver = (e: FollowUps, a: FollowUp | null) => async (s: NewStatus, kind: Kind | null) => {
  const pand = props.pand;
  if (a) await props.change(e.organization.id, a.number, s);
  else await props.add(e.organization.id, kind!, s);
  if (pand !== props.pand) return;
  said.value = a ? `Status opgeslagen: ${STATUS_LABEL[s.status].toLowerCase()}.` : 'Actie vastgelegd.';
  close(e, a?.number ?? null);
};
</script>

<template>
  <div ref="root" class="follow">
    <p class="said" role="status">{{ said }}</p>
    <section v-for="(e, i) in entries" :key="e.organization.id" :data-org="e.organization.id" :aria-labelledby="entries.length > 1 ? `follow-org-${i}` : undefined" :aria-label="entries.length > 1 ? undefined : 'Acties'">
      <p v-if="entries.length > 1" :id="`follow-org-${i}`" class="section">{{ e.organization.name }}</p>
      <ActionForm v-if="open.org === e.organization.id && open.number === null" :organization="e.organization.name" about="dit pand" :save="saver(e, null)" @close="close(e, null)" />
      <template v-else>
        <p v-if="!e.actions.length" class="intro">Dit pand valt in klasse D of E. Leg vast wat {{ e.organization.name }} ermee doet, bijvoorbeeld eerst een Verkennend Funderingsonderzoek en daarna monitoring of herstel.</p>
        <button v-if="e.mayWrite" class="btn secondary start" data-for="new" @click="start(e, null)">Actie vastleggen</button>
      </template>

      <ol v-if="e.actions.length" class="list">
        <li v-for="a in e.actions" :key="a.number">
          <div class="head"><h4>{{ KIND_LABEL[a.kind] }}</h4><ActionStatus :status="a.status" /></div>
          <ol class="history" aria-label="Verloop">
            <li v-for="(x, n) in a.events" :key="n">
              <strong>{{ x.date ? `${DATE_LABEL[x.status]} ${day(x.date)}` : STATUS_LABEL[x.status] }}</strong>
              <span v-if="x.note" class="note">{{ x.note }}</span>
              <span class="by">Vastgelegd<template v-if="x.by"> door {{ x.by }}</template> op {{ recorded(x.createdAt) }}</span>
            </li>
          </ol>
          <ActionForm v-if="open.org === e.organization.id && open.number === a.number" :action="a" :organization="e.organization.name" :about="KIND_LABEL[a.kind]" :save="saver(e, a)" @close="close(e, a.number)" />
          <button v-else-if="e.mayWrite" class="text" :data-for="a.number" :aria-label="`Status wijzigen: ${KIND_LABEL[a.kind]}`" @click="start(e, a)">Status wijzigen</button>
        </li>
      </ol>
      <p class="foot">Alleen zichtbaar voor de gebruikers van {{ e.organization.name }}.</p>
    </section>
  </div>
</template>

<style scoped>
.follow, section { display: grid; gap: 12px; }
section + section { border-top: 1px solid var(--line); padding-top: 12px; }
p, h4 { margin: 0; }
.said { font-size: 13px; font-weight: 600; }
.said:empty { position: absolute; }
.section { font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.intro { font-size: 13.5px; line-height: 1.5; color: var(--ink-2); }
.btn { min-height: 36px; padding: 0 14px; font-size: 13.5px; }
.btn.start { justify-self: start; }
ol { list-style: none; margin: 0; padding: 0; }
.list { display: grid; gap: 8px; }
.list > li { display: grid; gap: 10px; padding: 12px; border-radius: var(--radius-m); background: var(--raise); }
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
h4 { font-size: 14px; font-weight: 650; line-height: 1.35; overflow-wrap: anywhere; }
/* the statuses it had, on a line down: the newest one filled */
.history li { position: relative; display: grid; gap: 1px; padding: 0 0 10px 18px; font-size: 13px; line-height: 1.45; }
.history li:last-child { padding-bottom: 0; }
.history li::before { content: ""; position: absolute; left: 0; top: 5px; width: 8px; height: 8px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--control); }
.history li:first-child::before { box-shadow: none; background: var(--accent); }
.history li:not(:last-child)::after { content: ""; position: absolute; left: 3.5px; top: 16px; bottom: -3px; width: 1px; background: var(--line-2); }
.history strong { font-weight: 600; }
.note { white-space: pre-line; overflow-wrap: anywhere; }
.by, .foot { font-size: 12px; color: var(--ink-2); }
.text { justify-self: start; min-height: 24px; }
@media (pointer: coarse) { .text, .btn { min-height: 44px; } }
</style>
