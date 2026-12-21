<script setup lang="ts">
// The form of a follow-up action (FunderMapsStudio #230): a new one (which action, and where it stands), or the next
// status of one that is there. Used in the building panel and in "Gebiedscijfers"; the parent does the saving and shows
// what came of it. The focus comes in on the first field; Escape closes the form only, not what is around it.
import { computed, onMounted, reactive, ref, useId, watch } from 'vue';
import { KINDS, NOTE_MAX, STATUSES, type FollowUp, type Kind, type NewStatus, type Status } from '@/api/actions';
import { DATE_LABEL, KIND_LABEL, NEXT, STATUS_LABEL, today, whyNot } from '@/panel/actions';

const props = defineProps<{
  /** the action that gets its next status; none: a new action */
  action?: FollowUp;
  /** whose action it is, for the line that says who sees it */
  organization: string;
  /** what the form is about, for a screen reader: the address, or the action */
  about: string;
  save: (status: NewStatus, kind: Kind | null) => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();

const id = useId();
const root = ref<HTMLFormElement>();
const start: Status = props.action ? NEXT[props.action.status] : 'planned';
// a day of its own for what has started or is done (usually today); a plan has none until somebody gives one
const usual = (s: Status) => (s === 'in_progress' || s === 'completed' ? today() : '');
const form = reactive({ kind: '' as Kind | '', status: start, date: usual(start), note: '', busy: false, error: '' });
const touched = ref(false);
watch(() => form.status, (s) => { if (!touched.value) form.date = usual(s); });

const choices = computed(() => (props.action ? STATUSES : STATUSES.filter((s) => s !== 'cancelled')));
/** what has started or is done has no day that is still to come */
const lastDay = computed(() => (form.status === 'in_progress' || form.status === 'completed' ? today() : '2099-12-31'));
const ready = computed(() => !!props.action || !!form.kind);

onMounted(() => {
  // the whole form in view, not only its first field
  root.value?.scrollIntoView({ block: 'nearest' });
  root.value?.querySelector<HTMLElement>('select')?.focus({ preventScroll: true });
});

async function submit() {
  if (!ready.value || form.busy) return;
  form.busy = true; form.error = '';
  try {
    await props.save({ status: form.status, date: form.date || null, note: form.note.trim() || null }, form.kind || null);
  } catch (e) {
    form.error = whyNot(e);
  } finally {
    form.busy = false;
  }
}
</script>

<template>
  <form ref="root" :aria-label="action ? `Status wijzigen: ${about}` : `Actie vastleggen: ${about}`" @submit.prevent="submit" @keydown.esc.prevent.stop="form.busy || emit('close')">
    <div v-if="!action" class="field">
      <label :for="`${id}-kind`">Actie</label>
      <select :id="`${id}-kind`" v-model="form.kind" class="select" required>
        <option value="" disabled>Kies een actie</option>
        <option v-for="k in KINDS" :key="k" :value="k">{{ KIND_LABEL[k] }}</option>
      </select>
    </div>
    <div class="pair">
      <div class="field">
        <label :for="`${id}-status`">{{ action ? 'Nieuwe status' : 'Status' }}</label>
        <select :id="`${id}-status`" v-model="form.status" class="select">
          <option v-for="s in choices" :key="s" :value="s">{{ STATUS_LABEL[s] }}</option>
        </select>
      </div>
      <div class="field">
        <label :for="`${id}-date`">{{ DATE_LABEL[form.status] }}</label>
        <input :id="`${id}-date`" v-model="form.date" class="input" type="date" min="1950-01-01" :max="lastDay" @input="touched = true" />
      </div>
    </div>
    <div class="field">
      <label :for="`${id}-note`">Toelichting <span class="muted">(mag leeg blijven)</span></label>
      <textarea :id="`${id}-note`" v-model="form.note" class="input" rows="3" :maxlength="NOTE_MAX" :aria-describedby="`${id}-who`"></textarea>
    </div>
    <p :id="`${id}-who`" class="hint">Zichtbaar voor de gebruikers van {{ organization }}, met uw naam en de datum van vandaag.</p>
    <p v-if="form.error" class="alert" role="alert">{{ form.error }}</p>
    <div class="actions">
      <!-- busy: the button keeps the focus (a disabled one drops it, and Escape would then close what is around the form) -->
      <button type="submit" class="btn primary" :disabled="!ready" :aria-disabled="form.busy || undefined">{{ form.busy ? 'Bezig…' : 'Opslaan' }}</button>
      <button type="button" class="btn secondary" :disabled="form.busy" @click="emit('close')">Annuleren</button>
    </div>
  </form>
</template>

<style scoped>
form { display: grid; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: var(--radius-m); background: var(--solid); }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
.field { display: grid; gap: 4px; min-width: 0; align-content: start; }
label { font-size: 13px; font-weight: 600; color: var(--ink); }
label .muted { font-weight: 400; }
.select {
  appearance: none; -webkit-appearance: none; width: 100%; min-width: 0; min-height: 40px; padding: 0 32px 0 12px; border-radius: 10px; border: 1px solid var(--line-2);
  background: var(--solid) var(--chevron) no-repeat right 10px center / 14px; color: var(--ink); font-size: 14px; text-overflow: ellipsis; cursor: pointer;
}
.input { min-height: 40px; padding: 7px 12px; }
textarea.input { resize: vertical; min-height: 72px; line-height: 1.45; }
.hint { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-2); }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
@media (pointer: coarse) { .select, .input, .btn { min-height: 44px; } }
</style>
