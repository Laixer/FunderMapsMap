<script setup lang="ts">
// "Eigen oordeel": an organisation's own assessment of this building, above the model's risk-indicatie
// (FunderMapsStudio #169). Only the organisation's own users get this block, and only for a building in its area
// (the API decides; `entries` is empty for everybody else). The model's letters below it never change.
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { LETTERS, REASON_MAX, REASON_MIN, type Letter, type OwnAssessment } from '@/api/assessment';
import { ApiError } from '@/api/client';
import { date, type Row } from './fields';
import { riskWords, warningFor } from './own-assessment';

const props = defineProps<{
  pand: string; analysis: Row | null; entries: OwnAssessment[];
  /** writes for this building and puts the answer in its data: also when this block is gone by then */
  write: (organizationId: string, risk: Letter | null, reason: string) => Promise<void>;
  /** this building's entries again, for when ours turn out to be out of date */
  refresh: () => Promise<void>;
}>();

// an organisation with nothing recorded and no right to write has nothing to show
const shown = computed(() => props.entries.filter((e) => e.current || e.mayWrite));
const form = reactive({ org: null as string | null, mode: 'write' as 'write' | 'withdraw', risk: null as Letter | null, reason: '', busy: false, error: null as string | null });
// said once under an organisation's block, after an answer that changed what is shown (somebody else was first)
const notice = reactive({ org: null as string | null, text: '' });
const root = ref<HTMLElement>();
// which save the form is waiting for: an answer that comes after the form moved on changes nothing in it
let run = 0;
// another building: an open form does not travel with it
watch(() => props.pand, () => { run++; form.org = null; form.busy = false; notice.org = null; });

// counted as the API and the database count: in characters, so a sign that takes two code units is one
const reasonOk = computed(() => { const n = [...form.reason.trim()].length; return n >= REASON_MIN && n <= REASON_MAX; });
const ready = computed(() => reasonOk.value && (form.mode === 'withdraw' || form.risk !== null));

function open(e: OwnAssessment, mode: 'write' | 'withdraw') {
  form.org = e.organization.id; form.mode = mode; form.error = null; notice.org = null;
  form.risk = mode === 'write' ? e.current?.risk ?? null : null;
  form.reason = mode === 'write' ? e.current?.reason ?? '' : '';
  // the letter that is chosen, else the first field: never a letter that is not the chosen one
  void nextTick(() => {
    const f = root.value?.querySelector('form');
    (f?.querySelector<HTMLElement>('input:checked') ?? f?.querySelector<HTMLElement>('input, textarea'))?.focus();
  });
}
function close(e: OwnAssessment) {
  form.org = null;
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-org="${e.organization.id}"] button`)?.focus());
}
async function save(e: OwnAssessment) {
  if (!ready.value || form.busy) return;
  const mine = ++run;
  form.busy = true; form.error = null;
  try {
    await props.write(e.organization.id, form.mode === 'withdraw' ? null : form.risk, form.reason.trim());
    if (mine === run) close(e);
  } catch (err) {
    if (mine !== run) return;
    const status = err instanceof ApiError ? err.status : 0;
    if (status === 409) {
      // nothing to withdraw: a colleague was first. Show what is there now and say so.
      await props.refresh().catch(() => undefined);
      if (mine !== run) return;
      notice.org = e.organization.id; notice.text = 'Dit oordeel was al ingetrokken.';
      close(e);
      return;
    }
    form.error = status === 403 ? 'U mag voor dit pand geen eigen oordeel vastleggen.'
      : status === 400 ? `Het oordeel is niet opgeslagen: kies een risico en geef een onderbouwing van ${REASON_MIN} tot ${REASON_MAX} tekens.`
      : 'Het opslaan is niet gelukt. Probeer het later opnieuw.';
  } finally {
    if (mine === run) form.busy = false;
  }
}
</script>

<template>
  <div v-if="shown.length" ref="root" class="own">
    <section v-for="(e, i) in shown" :key="e.organization.id" class="one" :data-org="e.organization.id" :aria-labelledby="`own-title-${i}`">
      <p :id="`own-title-${i}`" class="section">Eigen oordeel<template v-if="shown.length > 1"> · {{ e.organization.name }}</template></p>
      <p v-if="notice.org === e.organization.id && form.org !== e.organization.id" class="said" role="status">{{ notice.text }}</p>

      <!-- Escape closes the form, not the view under it: what was typed is not thrown away with the whole view -->
      <form v-if="form.org === e.organization.id" @submit.prevent="save(e)" @keydown.esc.prevent="form.busy || close(e)">
        <fieldset v-if="form.mode === 'write'">
          <legend>Risico volgens {{ e.organization.name }}</legend>
          <label v-for="l in LETTERS" :key="l" class="pick">
            <input v-model="form.risk" type="radio" :name="`own-risk-${i}`" :value="l" />
            <span class="letter" :class="`r-${l}`" aria-hidden="true">{{ l.toUpperCase() }}</span>
            <span><span class="sr">{{ l.toUpperCase() }}: </span>{{ riskWords(l) }}</span>
          </label>
        </fieldset>
        <label class="field" :for="`own-reason-${i}`">{{ form.mode === 'write' ? 'Onderbouwing' : 'Waarom trekt u het oordeel in?' }}</label>
        <textarea :id="`own-reason-${i}`" v-model="form.reason" rows="4" :maxlength="REASON_MAX" required :aria-describedby="`own-hint-${i}`"></textarea>
        <p :id="`own-hint-${i}`" class="hint">Minimaal {{ REASON_MIN }} tekens. Zichtbaar voor uw collega's bij {{ e.organization.name }}.</p>
        <!-- always there, so that a screen reader says the warning when a letter brings it up -->
        <p class="warn" :class="{ off: !(form.mode === 'write' && warningFor(form.risk, analysis)) }" aria-live="polite"><template v-if="form.mode === 'write' && warningFor(form.risk, analysis)"><b>Let op</b>{{ warningFor(form.risk, analysis) }}</template></p>
        <p v-if="form.error" class="alert" role="alert">{{ form.error }}</p>
        <div class="actions">
          <!-- busy: the button keeps the focus (a disabled one drops it, and Escape would then close the whole view) -->
          <button type="submit" class="primary" :disabled="!ready" :aria-disabled="form.busy || undefined">{{ form.busy ? 'Bezig…' : form.mode === 'write' ? 'Opslaan' : 'Oordeel intrekken' }}</button>
          <button type="button" class="secondary" :disabled="form.busy" @click="close(e)">Annuleren</button>
        </div>
      </form>

      <template v-else-if="e.current">
        <div class="letter-row">
          <span class="letter" :class="`r-${e.current.risk}`">{{ e.current.risk.toUpperCase() }}</span>
          <div><small>Oordeel van {{ e.organization.name }}</small><strong>{{ riskWords(e.current.risk) }}</strong></div>
        </div>
        <p class="reason">{{ e.current.reason }}</p>
        <p class="by">Vastgelegd<template v-if="e.current.by"> door {{ e.current.by }}</template> op {{ date(e.current.createdAt) }}. Alleen zichtbaar voor {{ e.organization.name }}.</p>
        <p v-if="warningFor(e.current.risk, analysis)" class="warn" role="note"><b>Let op</b>{{ warningFor(e.current.risk, analysis) }}</p>
        <div v-if="e.mayWrite" class="actions">
          <button class="text" @click="open(e, 'write')">Wijzigen</button>
          <button class="text" @click="open(e, 'withdraw')">Intrekken</button>
        </div>
      </template>

      <template v-else>
        <p class="intro">Weet {{ e.organization.name }} meer over dit pand dan het model? Leg het eigen oordeel vast. De risico-indicatie van FunderMaps hieronder blijft zoals ze is.</p>
        <button class="secondary start" @click="open(e, 'write')">Eigen oordeel vastleggen</button>
      </template>
    </section>
  </div>
</template>

<style scoped>
.own { display: grid; gap: 12px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
.one { display: grid; gap: 8px; }
p { margin: 0; }
.section { font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-top: 6px; }
.letter-row { display: flex; align-items: center; gap: 12px; }
.letter-row small { display: block; color: var(--muted); font-size: 11.5px; }
.letter-row strong { font-size: 14.5px; font-weight: 620; }
.letter { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; font-weight: 700; color: #1b1f24; flex: none; }
.r-a { background: #42BA6D; } .r-b { background: #A5D66B; } .r-c { background: #F5D451; } .r-d { background: #F39A3B; } .r-e { background: #E5484D; color: #fff; }
.reason { font-size: 13.5px; line-height: 1.5; color: var(--ink); white-space: pre-line; overflow-wrap: anywhere; }
.by, .hint, .intro { font-size: 12.5px; line-height: 1.45; color: var(--ink-2); }
.warn { padding: 9px 12px; border-radius: 10px; border-left: 4px solid #F39A3B; background: rgba(243, 154, 59, .12); font-size: 13px; line-height: 1.45; color: var(--ink); }
.warn b { display: block; font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; }
.warn.off { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); }
.said { font-size: 13px; font-weight: 600; color: var(--ink); }
.primary[aria-disabled="true"] { opacity: .6; cursor: default; }
.alert { padding: 9px 12px; border-radius: 10px; border-left: 4px solid #D64545; background: rgba(214, 69, 69, .1); font-size: 13px; }
.actions { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; }
.text { border: 0; background: none; padding: 0; font-size: 13px; font-weight: 600; color: var(--accent); cursor: pointer; }
.primary, .secondary { border-radius: 10px; padding: 9px 14px; font-size: 13.5px; font-weight: 600; cursor: pointer; }
.primary { border: 0; background: var(--accent); color: var(--accent-ink); }
.secondary { border: 1px solid var(--line); background: transparent; color: var(--ink); }
.secondary.start { justify-self: start; }
.primary:disabled, .secondary:disabled { opacity: .6; cursor: default; }
form { display: grid; gap: 8px; }
fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: 4px; min-width: 0; }
legend, .field { padding: 0; font-size: 13px; font-weight: 600; color: var(--ink); margin-bottom: 2px; }
.pick { display: flex; align-items: center; gap: 10px; padding: 5px 8px; border: 1px solid var(--line); border-radius: 10px; font-size: 13.5px; cursor: pointer; }
.pick:has(input:checked) { border-color: var(--accent); background: var(--raise); }
.pick input { margin: 0; accent-color: var(--accent); }
.pick .letter { width: 26px; height: 26px; border-radius: 8px; font-size: 13px; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 84px; border: 1px solid var(--line); border-radius: 10px; padding: 9px 11px; font: inherit; font-size: 13.5px; line-height: 1.45; color: var(--ink); background: transparent; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
