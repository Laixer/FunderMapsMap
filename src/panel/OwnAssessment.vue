<script setup lang="ts">
// "Eigen oordeel": an organisation's own assessment of this building, above the model's risk-indicatie
// (FunderMapsStudio #169). Only the organisation's own users get this block, and only for a building in its area
// (the API decides; `entries` is empty for everybody else). The model's letters below it never change.
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { LETTERS, REASON_MAX, REASON_MIN, writeAssessment, type Letter, type OwnAssessment } from '@/api/assessment';
import { ApiError } from '@/api/client';
import { date, type Row } from './fields';
import { riskWords, warningFor } from './own-assessment';

const props = defineProps<{ pand: string; analysis: Row | null; entries: OwnAssessment[] }>();
const emit = defineEmits<{ changed: [entry: OwnAssessment] }>();

// an organisation with nothing recorded and no right to write has nothing to show
const shown = computed(() => props.entries.filter((e) => e.current || e.mayWrite));
const form = reactive({ org: null as string | null, mode: 'write' as 'write' | 'withdraw', risk: null as Letter | null, reason: '', busy: false, error: null as string | null });
const root = ref<HTMLElement>();
// another building: an open form does not travel with it
watch(() => props.pand, () => { form.org = null; });

const reasonOk = computed(() => { const n = form.reason.trim().length; return n >= REASON_MIN && n <= REASON_MAX; });
const ready = computed(() => reasonOk.value && (form.mode === 'withdraw' || form.risk !== null));

function open(e: OwnAssessment, mode: 'write' | 'withdraw') {
  form.org = e.organization.id; form.mode = mode; form.error = null; form.busy = false;
  form.risk = mode === 'write' ? e.current?.risk ?? null : null;
  form.reason = mode === 'write' ? e.current?.reason ?? '' : '';
  void nextTick(() => root.value?.querySelector<HTMLElement>('form input:checked, form input, form textarea')?.focus());
}
function close(e: OwnAssessment) {
  form.org = null;
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-org="${e.organization.id}"] button`)?.focus());
}
async function save(e: OwnAssessment) {
  if (!ready.value || form.busy) return;
  form.busy = true; form.error = null;
  try {
    emit('changed', await writeAssessment(props.pand, e.organization.id, form.mode === 'withdraw' ? null : form.risk, form.reason.trim()));
    close(e);
  } catch (err) {
    form.error = err instanceof ApiError && err.status === 403
      ? 'U mag voor dit pand geen eigen oordeel vastleggen.'
      : 'Het opslaan is niet gelukt. Probeer het later opnieuw.';
  } finally {
    form.busy = false;
  }
}
</script>

<template>
  <div v-if="shown.length" ref="root" class="own">
    <section v-for="(e, i) in shown" :key="e.organization.id" class="one" :data-org="e.organization.id" :aria-labelledby="`own-title-${i}`">
      <p :id="`own-title-${i}`" class="section">Eigen oordeel<template v-if="shown.length > 1"> · {{ e.organization.name }}</template></p>

      <!-- Escape closes the form, not the view under it: what was typed is not thrown away with the whole view -->
      <form v-if="form.org === e.organization.id" @submit.prevent="save(e)" @keydown.esc.prevent="close(e)">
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
        <p v-if="form.mode === 'write' && warningFor(form.risk, analysis)" class="warn" role="note"><b>Let op</b>{{ warningFor(form.risk, analysis) }}</p>
        <p v-if="form.error" class="alert" role="alert">{{ form.error }}</p>
        <div class="actions">
          <button type="submit" class="primary" :disabled="!ready || form.busy">{{ form.busy ? 'Bezig…' : form.mode === 'write' ? 'Opslaan' : 'Oordeel intrekken' }}</button>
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
