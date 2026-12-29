<script setup lang="ts">
// The building panel of a logged-in user: everything the current map app shows for a building. A main view with the
// key facts and the ways on, and one view per subject (Pand, Locatie, Fundering, Funderingsrisico, Onderzoek, Herstel,
// Ondergrond, Incidenten, and Opvolging: what the user's organisation does about it); the subject is in the address
// (/map/<mapset>/building/<pand>/<panel>).
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { copyText } from '@/ui/toast';
import { vModal } from '@/ui/modal';
import type { UiState } from '@/map/controller';
import { parseRoute, writeRoute } from '@/map/route';
import { addressLabel, documentLink, evidenceLink, loadPanel, meldenLink, pdfReport, save, type PanelData, type RepairEvidence } from './data';
import { whyLabel } from './basis';
import { explanationOf } from './explanation';
import { NO_DATA, RECOVERY_SAMPLE_FIELDS, SAMPLE_GROUPS, enumLabel, raw, rows, show, type Row } from './fields';
import OwnAssessment from './OwnAssessment.vue';
import BuildingActions from './BuildingActions.vue';
import ReportSummary from './ReportSummary.vue';
import { shownOn } from './actions';
import type { Kind, NewStatus } from '@/api/actions';
import { reloadAssessments, saveAction, saveAssessment, saveStatus } from './data';
import { placeholderOf, summaryOf } from './summary';
import { WATER_CLASSES } from '@/map/flood';
import { factsOf, groundBuilding, type GroundBuilding } from '@/ground/facts';
import GroundLayers from './GroundLayers.vue';
import StatisticsDialog from './StatisticsDialog.vue';
import { openFigures } from '@/ui/figures';
import { contactsOf } from '@/api/contacts';
import { session } from '@/api/session';
import { CONTACT_EMAIL } from '@/config';

/** `model`: the model the map shows when that is another one than the one in use (which this panel always shows) */
const props = defineProps<{ pand: string; info: NonNullable<UiState['info']>; orbiting?: boolean; model?: string; /** "Hoosbui" is on: this building's class and water */ water?: UiState['sim']['building']; ground?: UiState['ground'] }>();
const emit = defineEmits<{ close: []; orbit: []; /** "Ondergrond" is open, with what is known of the building; null: not any more */ ground: [building: GroundBuilding | null, wanted?: boolean] }>();
// the address of this page as it stands (the building and where the map looks), for "Link kopiëren"
const pageUrl = () => location.href;

const VIEWS = ['building', 'location', 'foundation', 'ground', 'foundation-risk', 'inquiry', 'recovery', 'incidents', 'actions'] as const;
type View = 'main' | (typeof VIEWS)[number];
const asView = (p: string | null): View => ((VIEWS as readonly string[]).includes(p ?? '') ? (p as View) : 'main');
const view = ref<View>(asView(parseRoute().panel));
const data = ref<PanelData>();
const page = reactive({ inquiry: 0, recovery: 0, incidents: 0 });
const statistics = ref(false);
const sample = ref<null | { kind: 'inquirySample' | 'recoverySample'; row: Row; title: string }>(null);
const sampleDialog = ref<HTMLDialogElement>();
const note = ref<string | null>(null);
const busy = reactive({ pdf: false, document: false });
const failure = ref<string | null>(null);
const addresses = reactive<Record<string, string>>({});
// a view the user went to comes in with a short fade; what a building opens with is simply there
const moved = ref(false);
let abort: AbortController | null = null;

watch(() => props.pand, (pand, old) => {
  abort?.abort();
  abort = new AbortController();
  data.value = loadPanel(pand, abort.signal);
  page.inquiry = page.recovery = page.incidents = 0;
  failure.value = null;
  moved.value = false;
  // another building opens on its main view; the first one on what the address asked for
  if (old !== undefined) view.value = 'main';
}, { immediate: true });
onBeforeUnmount(() => abort?.abort());

// keyboard: the panel takes the focus when it opens (a screen reader then reads the address), each view moves it to
// its heading, and Escape goes back a view or closes the panel (not while a dialog is open: that closes itself)
const root = ref<HTMLElement>();
const heading = ref<HTMLElement>();
onMounted(() => heading.value?.focus({ preventScroll: true }));
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (view.value !== 'main') go('main'); else emit('close');
}
onMounted(() => document.addEventListener('keydown', onKey));
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));

function go(v: View) {
  view.value = v;
  moved.value = true;
  failure.value = null;
  writeRoute({ ...parseRoute(), panel: v === 'main' ? null : v }, false);
  void nextTick(() => (root.value?.querySelector<HTMLElement>('.body h3, .body .way') ?? heading.value)?.focus({ preventScroll: true }));
}
// a report view with nothing to show (an old link) falls back to the main view once the reports are in
watch(() => [data.value?.reportsReady, view.value], () => {
  const d = data.value;
  if (!d?.reportsReady) return;
  if ((view.value === 'inquiry' && !d.inquiries.length) || (view.value === 'recovery' && !d.recoveries.length && !d.repairEvidence.length) || (view.value === 'incidents' && !d.incidents.length)) go('main');
});

// "Ondergrond": the layers under the building, here and as a block in the 3D view (map/controller.ts showGround). It is
// told what this panel knows, and again when the reports are in; nothing is asked twice, as the analysis is a billed call.
const underneath = computed(() => (data.value?.ready && !data.value.failed ? groundBuilding(data.value.analysis, data.value.inquiries, data.value.inquirySamples) : null));
const ground = computed(() => (props.ground?.state === 'ready' && props.ground.column && underneath.value ? factsOf(props.ground.column, underneath.value, props.ground.margin) : null));
const groundRows = computed(() => [
  { field: 'sand', label: 'Stevig zand', value: ground.value?.sandText ?? NO_DATA, empty: ground.value?.sand == null },
  ...rows('analysis', a.value, ['groundWaterLevel', 'foundationType', 'foundationTypeReliability']),
  ...(ground.value && (ground.value.foot !== null || ground.value.piles === 'maybe') ? [{ field: 'foot', label: 'Paalpunt', value: ground.value.footText, empty: ground.value.foot === null }] : []),
]);
watch(() => [view.value === 'ground' && props.ground?.who === 'yes', underneath.value] as const, ([open, b], was) => {
  if (open && b) emit('ground', b);
  else if (!open && was?.[0]) emit('ground', null);
  // a link to it, for who may not see it
  if (view.value === 'ground' && props.ground?.who === 'no') go('main');
}, { immediate: true });
watch(() => props.ground?.who, (who) => { if (view.value === 'ground' && who === 'no') go('main'); });
onBeforeUnmount(() => { if (view.value === 'ground') emit('ground', null); });

const place = computed(() => data.value?.place ?? null);
const areaMail = computed(() => `mailto:${(session.user && contactsOf(session.user)[0]?.email) || CONTACT_EMAIL}?subject=${encodeURIComponent('Het gebied van onze organisatie in FunderMaps')}`);
const a = computed(() => data.value?.analysis ?? null);
const title = computed(() => (place.value?.street ? `${place.value.street} ${place.value.building_number ?? ''}`.trim() : props.info.title));
const postal = computed(() => {
  const p = place.value;
  if (!p?.postal_code) return props.info.sub;
  return `${p.postal_code.slice(0, 4)} ${p.postal_code.slice(4)} ${p.city ?? ''}`.trim();
});
watch(title, (t) => { document.title = `${t} — FunderMaps`; }, { immediate: true });
onBeforeUnmount(() => { document.title = 'FunderMaps'; });

// "Gebiedscijfers" for the building's own neighbourhood (FunderMapsMap #41): the Stand van het Land's figures there, its
// district and municipality one choice away; only for the user's organisations whose map holds it (the dialog says so)
const area = computed(() => {
  const p = place.value;
  return p?.municipality_external_id
    ? { codes: { municipality: p.municipality_external_id, district: p.district_external_id, neighborhood: p.neighborhood_external_id }, name: p.neighborhood_name ?? p.district_name ?? p.municipality_name ?? '' }
    : null;
});
const named = (name?: string | null, code?: string | null) => (name ? `${name}${code ? ` (${code})` : ''}` : NO_DATA);
const locationRows = computed(() => {
  const p = place.value;
  const full = p?.street ? `${p.street} ${p.building_number ?? ''}, ${postal.value}`.trim() : NO_DATA;
  return [
    ['Adres', full], ['Buurt', named(p?.neighborhood_name, p?.neighborhood_external_id)], ['Wijk', named(p?.district_name, p?.district_external_id)],
    ['Gemeente', named(p?.municipality_name, p?.municipality_external_id)], ['Provincie', named(p?.state_name, p?.state_external_id)],
  ] as [string, string][];
});
const facts = computed(() => rows('analysis', a.value, ['foundationType', 'foundationTypeReliability', 'velocity', 'recoveryType', 'constructionYear', 'surfaceArea'], { foundationType: 'Type fundering', constructionYear: 'Bouwjaar' }).filter((r) => !r.empty));
// "In het kort", the short summary: shown once the reports and the own assessments are in, so its words never change while
// somebody reads them; until then its place is kept
const words = computed(() => {
  const d = data.value;
  if (!d?.ready || d.failed) return null;
  const { tile, layer } = props.info;
  return d.reportsReady && d.assessmentsReady ? { ready: true, text: summaryOf({ ...d, tile, layer }).join(' ') } : { ready: false, text: placeholderOf(d.analysis, tile, layer) };
});
const buildingRows = computed(() => [
  { field: 'externalId', label: 'BAG Pand ID', value: props.pand, empty: false },
  ...rows('analysis', a.value, ['constructionYear', 'surfaceArea', 'height', 'groundWaterLevel', 'groundLevel', 'soil']),
]);
const foundationRows = computed(() => rows('analysis', a.value, ['foundationTypeReliability', 'restorationCosts', 'velocity', 'recoveryType']));
const RISKS = [
  { title: 'Droogstand', risk: 'drystandRisk', more: ['drystand', 'drystandReliability'] },
  { title: 'Ontwateringsdiepte', risk: 'dewateringDepthRisk', more: ['dewateringDepth', 'dewateringDepthReliability'] },
  { title: 'Bacteriële aantasting', risk: 'bioInfectionRisk', more: ['bioInfectionReliability'] },
  { title: 'Op basis van onderzoek', risk: 'unclassifiedRisk', more: [] },
];
// why each letter is what it is: the model's own record, worded (FunderMapsStudio #87)
const explanation = computed(() => explanationOf(a.value));
// "Waarom dit label?": which risk decides, on which data, and the least reliable of it (FunderMapsStudio #432)
const label = computed(() => whyLabel(a.value));
// from a letter to the record it rests on (FunderMapsStudio #168): only a record this panel shows anyway, so the
// button never promises a page that is not there
function behindOf(b: import('./explanation').Behind | undefined): { label: string; what: string; open: () => void } | null {
  const d = data.value;
  if (!b || !d?.reportsReady) return null;
  if (b.kind === 'recovery') return d.recoveries.length ? { label: 'Bekijk het funderingsherstel', what: '', open: () => go('recovery') } : null;
  const index = d.inquiries.findIndex((i) => Number(i.id) === b.id);
  if (index < 0) return null;
  const what = rows('inquiry', d.inquiries[index], ['type', 'documentDate']).filter((r) => !r.empty).map((r) => r.value).join(', ');
  return { label: 'Bekijk dit onderzoek', what, open: () => { page.inquiry = index; go('inquiry'); } };
}
const riskGroups = computed(() => RISKS.map((g) => {
  const letter = raw(a.value, g.risk);
  const key = g.risk as keyof NonNullable<typeof explanation.value>['why'];
  return { title: g.title, letter: typeof letter === 'string' ? letter : null, risk: rows('analysis', a.value, [g.risk])[0], more: rows('analysis', a.value, g.more),
    why: explanation.value?.why[key] ?? null, behind: behindOf(explanation.value?.behind[key]), inputs: label.value?.inputs[key] ?? null };
}));

// an organisation's own assessment of the building, beside the model's letters (FunderMapsStudio #169): what the block
// writes goes to the data of the building it was written for (saveAssessment), whatever the panel shows by then
const own = computed(() => {
  const d = data.value;
  return d && { write: (org: string, risk: Parameters<typeof saveAssessment>[2], reason: string) => saveAssessment(d, org, risk, reason), refresh: () => reloadAssessments(d) };
});
const ownLetters = computed(() => (data.value?.assessments ?? []).flatMap((e) => (e.current ? [e.current.risk.toUpperCase()] : [])).join(', '));

// what the user's organisations do about the building (FunderMapsStudio #230); as above, a write goes to the data of
// the building it was for
const followUps = computed(() => shownOn(data.value?.followUps ?? [], a.value));
const followUpCount = computed(() => followUps.value.reduce((n, e) => n + e.actions.length, 0));
const follow = computed(() => {
  const d = data.value;
  return d && { add: (org: string, kind: Kind, first: NewStatus) => saveAction(d, org, kind, first), change: (org: string, number: number, next: NewStatus) => saveStatus(d, org, number, next) };
});

// ---- onderzoek / herstel / incidenten ----
const inquiry = computed(() => data.value?.inquiries[page.inquiry] ?? null);
const recovery = computed(() => data.value?.recoveries[page.recovery] ?? null);
const incident = computed(() => data.value?.incidents[page.incidents] ?? null);
const inquiryRows = computed(() => rows('inquiry', inquiry.value, ['documentName', 'id', 'type', 'documentDate', 'contractorName', 'ownerName', 'dataOwnerName', 'auditStatus', 'standardF3o', 'inspection', 'jointMeasurement', 'floorMeasurement'], { dataOwnerName: 'Data-eigenaar' }));
const recoveryRows = computed(() => rows('recovery', recovery.value, ['documentName', 'id', 'type', 'contractorName', 'ownerName', 'auditStatus']));
const samplesOf = (list: Row[] | undefined, key: string, id: unknown) => (list ?? []).filter((s) => s[key] === id);
const inquirySamples = computed(() => samplesOf(data.value?.inquirySamples, 'inquiry_id', inquiry.value?.id));
const recoverySamples = computed(() => samplesOf(data.value?.recoverySamples, 'recovery_id', recovery.value?.id));
/** the evidence of the recovery on the screen, and that of repairs which are not among the recoveries */
const evidence = computed(() => data.value?.repairEvidence.filter((r) => recovery.value && r.recovery_id === recovery.value.id) ?? []);
const otherRepairs = computed(() => data.value?.repairEvidence.filter((r) => !data.value?.recoveries.some((x) => x.id === r.recovery_id)) ?? []);
const repairCount = computed(() => (data.value?.recoveries.length ?? 0) + otherRepairs.value.length);
const repairLine = (r: RepairEvidence) => [r.method, r.extent, r.date && new Date(`${r.date}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(', ');
const addressOf = (s: Row) => String(s.address_id ?? s.address ?? '');
// the address of each sample, for the buttons of a rapportage with several
watch(inquirySamples, (list) => {
  if (list.length < 2) return;
  for (const s of list) {
    const id = addressOf(s);
    if (id && !(id in addresses)) { addresses[id] = ''; void addressLabel(id).then((l) => { if (l) addresses[id] = l; }); }
  }
}, { immediate: true });
const sampleButtons = computed(() => inquirySamples.value
  .map((s, i) => ({ s, label: addresses[addressOf(s)] || `Meting ${i + 1}` }))
  .sort((x, y) => x.label.localeCompare(y.label, 'nl', { numeric: true })));
const incidentRows = computed(() => {
  const i = incident.value;
  if (!i) return [];
  if (i.kind === 'melding') return rows('incident', i, ['topic']);
  const hidden = { name: 'Afgeschermd', phoneNumber: 'Afgeschermd', email: 'Afgeschermd' } as Record<string, string>;
  return [
    ...rows('incident', i, ['id']),
    { field: 'building', label: 'BAG Pand ID', value: props.pand, empty: false },
    { field: 'clientName', label: 'Meldingsloket', value: 'FunderMaps', empty: false },
    ...rows('incident', i, ['createDate', 'foundationType', 'chainedBuilding', 'owner', 'foundationRecovery', 'neighborRecovery', 'foundationDamageCause', 'note']),
    ...rows('incident', i, ['name', 'phoneNumber', 'email']).map((r) => (r.empty ? { ...r, value: hidden[r.field], empty: false } : r)),
    ...rows('incident', i, ['foundationDamageCharacteristics', 'environmentDamageCharacteristics', 'auditStatus', 'internalNote']),
    { ...rows('incident', i, ['incidentQuestionType'])[0], label: 'Vraagtype' },
  ];
});

function openSample(kind: 'inquirySample' | 'recoverySample', row: Row, label = '') {
  sample.value = { kind, row, title: kind === 'inquirySample' ? `Onderzoeksinformatie${label ? `: ${label}` : ''}` : `Herstelinformatie${label ? `: ${label}` : ''}` };
  requestAnimationFrame(() => sampleDialog.value?.showModal());
}
const sampleGroups = computed(() => {
  const s = sample.value;
  if (!s) return [];
  if (s.kind === 'recoverySample') {
    // the sample row holds numbers for its recovery and its contractor: the recovery's number as it is, the
    // contractor by the name on the recovery
    const parent = data.value?.recoveries.find((r) => r.id === (s.row.recovery_id ?? s.row.recovery));
    const contractor = parent?.attribution_contractor_name ? String(parent.attribution_contractor_name) : null;
    return [{ title: '', rows: rows('recoverySample', s.row, RECOVERY_SAMPLE_FIELDS, { recovery: 'Herstelnummer' }).map((r) =>
      r.field === 'recovery' ? { ...r, value: String(s.row.recovery_id ?? s.row.recovery ?? NO_DATA), empty: false }
      : r.field === 'contractor' ? { ...r, value: contractor ?? NO_DATA, empty: !contractor } : r) }];
  }
  return SAMPLE_GROUPS.map((g) => ({ title: g.title, rows: rows('inquirySample', s.row, g.fields) })).filter((g) => g.rows.some((r) => !r.empty));
});

async function download(kind: 'inquiry' | 'recovery', row: Row) {
  if (busy.document) return;
  busy.document = true; failure.value = null;
  try {
    const link = await documentLink(kind, row.id);
    if (!link) throw new Error('no link');
    const ext = /\.[a-z0-9]{1,5}$/i.exec(String(row.document_file ?? ''))?.[0] ?? '';
    save(link, `${String(row.document_name ?? `document-${row.id}`)}${ext}`);
  } catch { failure.value = 'Het downloaden van het document is niet gelukt. Probeer het later opnieuw.'; }
  finally { busy.document = false; }
}
async function downloadEvidence(f: { id: number; name: string }) {
  if (busy.document) return;
  busy.document = true; failure.value = null;
  try {
    const link = await evidenceLink(f.id);
    if (!link) throw new Error('no link');
    save(link, f.name);
  } catch { failure.value = 'Het downloaden van het bewijs is niet gelukt. Probeer het later opnieuw.'; }
  finally { busy.document = false; }
}
async function pdf() {
  if (busy.pdf) return;
  busy.pdf = true; failure.value = null;
  try { save(await pdfReport(props.pand), `NL.IMBAG.PAND.${props.pand}.pdf`); }
  catch { failure.value = 'Het maken van de PDF is niet gelukt. Probeer het later opnieuw.'; }
  finally { busy.pdf = false; }
}
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
// the badge of the building's class carries a wash of the class's own colour, as the building does on the map
const tint = computed(() => {
  const hex = /^#([0-9a-f]{6})$/i.exec(props.info.swatch);
  if (!hex || props.info.valueNone) return undefined;
  const c = parseInt(hex[1], 16);
  return { background: `rgba(${c >> 16}, ${(c >> 8) & 255}, ${c & 255}, 0.14)` };
});

// the small drawings beside the ways on: one stroke each, in a 24 px box
const ICON = {
  building: 'M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M3 21h18M8 8h2M8 12h2M8 16h2M17 13h.01M17 17h.01',
  location: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  foundation: 'M4 11l8-6 8 6M6 10v5h12v-5M8 15v5M12 15v5M16 15v5',
  ground: 'M3 8l9-4.5L21 8l-9 4.5L3 8zM3 12l9 4.5L21 12M3 16l9 4.5L21 16',
  risk: 'M12 4l9 15.5H3L12 4zM12 10v4M12 17h.01',
  statistics: 'M5 20V10M12 20V4M19 20v-7',
  figures: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  inquiry: 'M11 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v3M14 3v5h5M16.5 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18.3 18.8L20.5 21',
  recovery: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 12.5l2.5 2.5 4.5-5',
  incidents: 'M5 21V4M5 4h12l-2.5 4 2.5 4H5',
  actions: 'M9 5h11M9 12h11M9 19h11M3.5 5l1 1 2-2M3.5 12l1 1 2-2M3.5 19l1 1 2-2',
  report: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  back: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  orbit: 'M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5',
  link: 'M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.5 4.43M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.33-1.33',
} as const;
</script>

<template>
  <aside ref="root" class="bp glass" :class="{ low: view === 'ground' && (props.ground?.up || props.ground?.rising) }" aria-label="Pandinformatie">
    <header>
      <!-- one row: where the building is, and its buttons; the address below has the panel's full width -->
      <div class="head-bar">
        <p class="eyebrow" :title="info.eyebrow">{{ info.eyebrow }}</p>
        <div class="head-actions">
        <button class="icon" aria-label="Rondkijken" :aria-pressed="!!orbiting" :title="orbiting ? 'Stoppen met rondkijken' : 'Rondkijken om dit pand'" @click="$emit('orbit')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.orbit" /></svg>
        </button>
        <button class="icon" aria-label="Link naar dit pand kopiëren" title="Link kopiëren" @click="copyText(pageUrl(), 'Link naar dit pand gekopieerd')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.link" /></svg>
        </button>
        <button class="icon" aria-label="Sluiten" @click="$emit('close')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path :d="ICON.close" /></svg>
        </button>
        </div>
      </div>
      <h2 ref="heading" tabindex="-1">{{ title }}</h2>
      <p class="sub">{{ postal }}</p>
      <p class="pand" title="BAG Pand ID">{{ pand }}</p>
    </header>
    <p v-if="model" class="model-note" role="note">Dit paneel toont het huidige model. De kaart toont model {{ model }}.</p>
    <!-- the building's colour on the map is the simulation's now, not a letter of this panel -->
    <p v-if="water" class="model-note" role="note">Wat als, Hoosbui: kans op waterschade <strong>{{ WATER_CLASSES[water.class].name.toLowerCase() }}</strong> ({{ water.water }}). Een indicatie; staat los van het funderingsrisico.</p>

    <div v-if="!data?.ready" class="body" aria-busy="true">
      <div class="skeleton tall"></div>
      <div class="skeletons"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
      <div class="skeleton list"></div>
    </div>
    <div v-else-if="data.outsideArea" class="body">
      <h3>Buiten het gebied van uw organisatie</h3>
      <p class="muted">Dit pand ligt buiten het gebied van de kaart van uw organisatie. Wilt u hier ook gegevens zien? <a :href="areaMail">Neem contact op</a>.</p>
    </div>
    <div v-else-if="data.failed" class="body">
      <h3>Geen data beschikbaar</h3>
      <p class="muted">De informatie over dit pand kon niet geladen worden. Selecteer een ander pand op de kaart.</p>
    </div>

    <div v-else :key="view" class="body" :class="{ view: moved }">
      <button v-if="view !== 'main'" class="back" @click="go('main')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.back" /></svg>Terug naar pandinformatie
      </button>
      <p v-if="failure" class="alert" role="alert">{{ failure }}</p>

      <!-- main: the building's class in the layer that is on, the key facts, the summary in words, and the ways on -->
      <template v-if="view === 'main'">
        <div class="hero" :class="{ none: info.valueNone }" :style="tint"><span class="sw" :style="{ background: info.swatch }"></span><div><small>{{ info.valueTitle }}</small><strong>{{ info.valueLabel }}</strong></div></div>
        <dl v-if="facts.length" class="tiles"><div v-for="r in facts" :key="r.field" class="tile"><dt>{{ r.label }}</dt><dd>{{ r.value }}</dd></div></dl>
        <template v-if="words?.text">
          <p class="section">In het kort</p>
          <p v-if="words?.text" class="words" :class="{ wait: !words.ready }" :aria-hidden="!words.ready || undefined"><span>{{ words.text }}</span></p>
        </template>
        <button v-if="label" class="text whylink" @click="go('foundation-risk')">Waarom dit label?</button>
        <nav aria-label="Over het pand">
          <p class="section">Over het pand</p>
          <div class="ways">
            <button class="way" @click="go('building')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.building" /></svg>Pand</button>
            <button class="way" @click="go('location')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.location" /></svg>Locatie</button>
            <button class="way" @click="go('foundation')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.foundation" /></svg>Fundering</button>
            <button v-if="props.ground?.who === 'yes'" class="way" @click="go('ground')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.ground" /></svg>Ondergrond<small v-if="props.ground.trial">proef</small></button>
            <button class="way" @click="go('foundation-risk')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.risk" /></svg>Funderingsrisico<small v-if="ownLetters" class="some">eigen oordeel: {{ ownLetters }}</small></button>
            <button v-if="followUps.length" class="way" @click="go('actions')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.actions" /></svg>Opvolging<small :class="{ some: followUpCount }">{{ followUpCount ? count(followUpCount, 'actie', 'acties') : 'geen acties' }}</small></button>
          </div>
          <p class="section">In de buurt</p>
          <div class="ways">
            <button class="way" :disabled="!data.statistics" @click="statistics = true"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.statistics" /></svg>Bekijk statistieken<small v-if="data.statistics === null">niet beschikbaar</small></button>
            <button v-if="area" class="way" aria-haspopup="dialog" @click="openFigures(area.codes)"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.figures" /></svg>Gebiedscijfers<small>{{ area.name }}</small></button>
          </div>
          <p class="section">Rapportages</p>
          <div class="ways">
            <button class="way" :disabled="!data.inquiries.length" @click="go('inquiry')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.inquiry" /></svg>Bekijk onderzoeksinformatie<small :class="{ some: data.inquiries.length }">{{ data.reportsReady ? (data.inquiries.length ? count(data.inquiries.length, 'onderzoek', 'onderzoeken') : 'geen') : 'laden…' }}</small></button>
            <button class="way" :disabled="!repairCount" @click="go('recovery')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.recovery" /></svg>Bekijk herstelinformatie<small :class="{ some: repairCount }">{{ data.reportsReady ? (repairCount ? count(repairCount, 'herstel', 'herstellen') : 'geen') : 'laden…' }}</small></button>
            <button class="way" :disabled="!data.incidents.length" @click="go('incidents')"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.incidents" /></svg>Bekijk incidenten<small :class="{ some: data.incidents.length }">{{ data.reportsReady ? (data.incidents.length ? count(data.incidents.length, 'melding', 'meldingen') : 'geen') : 'laden…' }}</small></button>
          </div>
          <p class="section">Weet u meer over dit pand?</p>
          <div class="ways">
            <a class="way" :href="meldenLink(pand)" target="_blank" rel="noopener" data-melden-link><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICON.report" /></svg>Informatie doorgeven</a>
          </div>
        </nav>
      </template>

      <template v-else-if="view === 'building'">
        <h3 tabindex="-1">Pandinformatie</h3>
        <dl class="wide"><template v-for="r in buildingRows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
      </template>

      <template v-else-if="view === 'location'">
        <h3 tabindex="-1">Locatie-informatie</h3>
        <dl class="wide"><template v-for="[k, v] in locationRows" :key="k"><dt>{{ k }}</dt><dd :class="{ none: v === NO_DATA }">{{ v }}</dd></template></dl>
        <a class="out" :href="`https://bagviewer.kadaster.nl/lvbag/bag-viewer/?objectId=${pand}`" target="_blank" rel="noopener">BAG Viewer</a>
      </template>

      <template v-else-if="view === 'foundation'">
        <h3 tabindex="-1">Fundering</h3>
        <div class="hero plain"><div><small>Type fundering</small><strong>{{ show('analysis', 'foundationType', raw(a, 'foundationType')) }}</strong></div></div>
        <dl class="wide"><template v-for="r in foundationRows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
      </template>

      <template v-else-if="view === 'ground'">
        <h3 tabindex="-1">Ondergrond</h3>
        <template v-if="ground">
          <p class="words lead">{{ ground.headline }}</p>
          <GroundLayers :layers="ground.layers" />
          <button v-if="props.ground && !props.ground.up" class="text" :disabled="props.ground.rising" @click="emit('ground', underneath, true)">{{ props.ground.rising ? 'De grond komt omhoog…' : 'Toon in 3D op de kaart' }}</button>
          <dl class="wide"><template v-for="r in groundRows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
          <p class="why"><b>De palen</b> {{ ground.pilesText }}</p>
          <p class="why"><b>Hoe zeker is dit?</b> {{ ground.sure }}</p>
          <p class="stamp">Bron: {{ props.ground?.source }}</p>
        </template>
        <template v-else-if="props.ground?.state === 'none'">
          <p class="words lead">Voor deze plek heeft het landelijke ondergrondmodel nog geen gegevens.</p>
          <p class="muted">Het model is nog niet klaar voor heel Nederland. Overijssel, Drenthe, de Veluwe en het zuiden van Limburg ontbreken nog.</p>
        </template>
        <p v-else-if="props.ground?.state === 'failed'" class="muted">De ondergrond kon niet geladen worden. Probeer het later opnieuw.</p>
        <div v-else class="skeletons one" aria-busy="true"><div class="skeleton"></div><div class="skeleton list"></div></div>
      </template>

      <template v-else-if="view === 'foundation-risk'">
        <h3 tabindex="-1">Funderingsrisico</h3>
        <p v-if="explanation?.gate" class="gate">{{ explanation.gate }}</p>
        <section v-if="label" class="label" aria-label="Waarom dit label?">
          <p class="section">Waarom dit label?</p>
          <div class="letter-row"><span class="letter" :class="`r-${label.letter}`">{{ label.letter.toUpperCase() }}</span><p class="words">{{ label.sentences[0] }}</p></div>
          <p v-for="s in label.sentences.slice(1)" :key="s" class="weak">{{ s }}</p>
          <p v-if="label.other" class="why"><b>Wat verandert deze letter?</b> {{ label.other }}</p>
          <p v-if="label.model" class="stamp">{{ label.model }}</p>
        </section>
        <OwnAssessment v-if="own && data.assessments.length" :pand="pand" :analysis="a" :entries="data.assessments" :write="own.write" :refresh="own.refresh" />
        <section v-for="g in riskGroups" :key="g.title" class="risk">
          <p class="section">{{ g.title }}</p>
          <div class="letter-row"><span class="letter" :class="g.letter ? `r-${g.letter}` : 'r-none'">{{ g.letter ? g.letter.toUpperCase() : '–' }}</span><div><small>{{ g.risk.label }}</small><strong :class="{ none: g.risk.empty }">{{ g.risk.value }}</strong></div></div>
          <dl v-if="g.more.length" class="wide"><template v-for="r in g.more" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
          <p v-if="g.why" class="why"><b>Waarom deze risico-indicatie?</b> {{ g.why }}</p>
          <p v-if="g.behind" class="behind"><button class="text" @click="g.behind.open()">{{ g.behind.label }}</button><span v-if="g.behind.what">{{ g.behind.what }}</span></p>
          <details v-if="g.inputs" class="inputs">
            <summary>Waar rust dit op?</summary>
            <ul>
              <li v-for="i in g.inputs" :key="i.key">
                <span class="what">{{ i.label }}</span><strong v-if="i.value">{{ i.value }}</strong>
                <small>{{ i.from }}<span v-if="i.reliability" class="tag">{{ i.reliability }}</span><span v-if="i.weakest" class="tag weakest">Zwakste gegeven</span></small>
              </li>
            </ul>
          </details>
        </section>
      </template>

      <template v-else-if="view === 'actions'">
        <h3 tabindex="-1">Opvolging</h3>
        <BuildingActions v-if="follow && followUps.length" :pand="pand" :entries="followUps" :add="follow.add" :change="follow.change" />
        <p v-else class="muted">Voor dit pand zijn er geen acties.</p>
      </template>

      <template v-else-if="view === 'inquiry' && inquiry">
        <h3 tabindex="-1">Onderzoeksinformatie</h3>
        <div v-if="data.inquiries.length > 1" class="pager">
          <button class="icon" aria-label="Vorige" :disabled="page.inquiry === 0" @click="page.inquiry--"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.back" /></svg></button><span>{{ page.inquiry + 1 }} van {{ data.inquiries.length }}</span>
          <button class="icon" aria-label="Volgende" :disabled="page.inquiry >= data.inquiries.length - 1" @click="page.inquiry++"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.next" /></svg></button>
        </div>
        <h4>{{ inquiry.document_name }}</h4>
        <ReportSummary :summary="inquiry.summary" />
        <dl class="wide"><template v-for="r in inquiryRows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
        <template v-if="inquiry.note"><p class="section">Opmerking</p><p class="note">{{ inquiry.note }}</p><button class="text" @click="note = String(inquiry.note)">Lees de hele opmerking</button></template>
        <template v-if="inquiry.document_file"><p class="section">Onderzoeksbestand</p><button class="btn secondary start" :disabled="busy.document" @click="download('inquiry', inquiry)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="ICON.download" /></svg>{{ busy.document ? 'Bezig…' : 'Download document' }}</button></template>
        <template v-if="inquirySamples.length === 1"><div class="ways"><button class="way" @click="openSample('inquirySample', inquirySamples[0])">Bekijk onderzoeksinformatie</button></div></template>
        <template v-else-if="inquirySamples.length > 1">
          <p class="section">Onderzoeksinformatie per adres</p>
          <div class="ways"><button v-for="b in sampleButtons" :key="String(b.s.id)" class="way" @click="openSample('inquirySample', b.s, b.label)">{{ b.label }}</button></div>
        </template>
      </template>

      <template v-else-if="view === 'recovery' && (recovery || otherRepairs.length)">
        <h3 tabindex="-1">Herstelinformatie</h3>
        <template v-if="recovery">
        <div v-if="data.recoveries.length > 1" class="pager">
          <button class="icon" aria-label="Vorige" :disabled="page.recovery === 0" @click="page.recovery--"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.back" /></svg></button><span>{{ page.recovery + 1 }} van {{ data.recoveries.length }}</span>
          <button class="icon" aria-label="Volgende" :disabled="page.recovery >= data.recoveries.length - 1" @click="page.recovery++"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.next" /></svg></button>
        </div>
        <h4>{{ recovery.document_name }}</h4>
        <dl class="wide"><template v-for="r in recoveryRows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
        <template v-if="recovery.note"><p class="section">Opmerking</p><p class="note">{{ recovery.note }}</p><button class="text" @click="note = String(recovery.note)">Lees de hele opmerking</button></template>
        <template v-if="recovery.document_file"><p class="section">Herstelbestand</p><button class="btn secondary start" :disabled="busy.document" @click="download('recovery', recovery)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="ICON.download" /></svg>{{ busy.document ? 'Bezig…' : 'Download document' }}</button></template>
        <template v-for="r in evidence" :key="r.reference">
          <p class="section">Bewijs</p>
          <div class="ways"><button v-for="f in r.files" :key="f.id" class="way" :disabled="busy.document" @click="downloadEvidence(f)">{{ f.name }}<small>{{ f.kind }}</small></button></div>
          <p class="own-only">Alleen uw organisatie en FunderMaps kunnen het bewijs openen.</p>
        </template>
        <template v-if="recoverySamples.length === 1"><div class="ways"><button class="way" @click="openSample('recoverySample', recoverySamples[0])">Bekijk herstelinformatie</button></div></template>
        <template v-else-if="recoverySamples.length > 1">
          <p class="section">Herstelinformatie per onderdeel</p>
          <div class="ways"><button v-for="(s, i) in recoverySamples" :key="String(s.id)" class="way" @click="openSample('recoverySample', s, `Herstel ${i + 1}`)">Herstel {{ i + 1 }}: {{ s.type ? enumLabel('RecoveryType', s.type) : 'onbekend' }}</button></div>
        </template>
        </template>
        <template v-for="r in otherRepairs" :key="r.reference">
          <p class="section">{{ r.reference }}</p>
          <p>{{ repairLine(r) }}. Staat in het herstelregister en telt niet mee als hersteld pand.</p>
          <div class="ways"><button v-for="f in r.files" :key="f.id" class="way" :disabled="busy.document" @click="downloadEvidence(f)">{{ f.name }}<small>{{ f.kind }}</small></button></div>
          <p class="own-only">Alleen uw organisatie en FunderMaps kunnen het bewijs openen.</p>
        </template>
      </template>

      <template v-else-if="view === 'incidents' && incident">
        <h3 tabindex="-1">Incidentrapportage</h3>
        <div v-if="data.incidents.length > 1" class="pager">
          <button class="icon" aria-label="Vorige" :disabled="page.incidents === 0" @click="page.incidents--"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.back" /></svg></button><span>{{ page.incidents + 1 }} van {{ data.incidents.length }}</span>
          <button class="icon" aria-label="Volgende" :disabled="page.incidents >= data.incidents.length - 1" @click="page.incidents++"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="ICON.next" /></svg></button>
        </div>
        <h4>{{ incident.kind === 'melding' ? 'Melding' : incident.id }}</h4>
        <p v-if="incident.kind === 'melding'" class="section">Meldingsinformatie</p>
        <dl class="wide"><template v-for="r in incidentRows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
      </template>
    </div>

    <!-- the report of the whole building: the one thing to do with it, always in reach under the panel -->
    <footer v-if="data?.ready && !data.failed">
      <button class="btn primary" :disabled="busy.pdf" @click="pdf"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="ICON.download" /></svg>{{ busy.pdf ? 'PDF wordt aangemaakt...' : 'PDF downloaden' }}</button>
    </footer>

    <dialog ref="sampleDialog" class="glass sheet" @close="sample = null">
      <template v-if="sample">
        <header><h3>{{ sample.title }}</h3><button class="icon" aria-label="Sluiten" @click="sampleDialog?.close()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path :d="ICON.close" /></svg></button></header>
        <section v-for="g in sampleGroups" :key="g.title">
          <p v-if="g.title" class="section">{{ g.title }}</p>
          <dl class="wide"><template v-for="r in g.rows" :key="r.field"><dt>{{ r.label }}</dt><dd :class="{ none: r.empty }">{{ r.value }}</dd></template></dl>
        </section>
      </template>
    </dialog>
    <dialog v-if="note" v-modal class="backdrop" aria-label="Opmerking" @click.self="note = null" @cancel.prevent="note = null">
      <section class="glass notebox"><p>{{ note }}</p><button class="btn secondary" @click="note = null">Sluiten</button></section>
    </dialog>
    <StatisticsDialog v-if="statistics && data?.statistics" :statistics="data.statistics" :subsidence="data.subsidence" @close="statistics = false" />
  </aside>
</template>

<style scoped>
.muted a { color: var(--accent-text); }
/* The building's card. 16 px to its edge, 16 px between its parts; beside MapLibre's buttons, above the scale. */
.bp { position: absolute; z-index: 3; top: 16px; right: 64px; width: 384px; max-height: calc(100% - 72px); display: flex; flex-direction: column; overflow: hidden; }
/* in from the side and out again (pages/MapView.vue) */
.bp-enter-active { transition: opacity var(--slow) ease-out, transform var(--slow) var(--ease); }
.bp-leave-active { transition: opacity var(--fast) ease-in, transform var(--fast) ease-in; }
.bp-enter-from, .bp-leave-to { opacity: 0; transform: translateX(16px); }
.bp > header { padding: 10px 10px 14px 16px; border-bottom: 1px solid var(--line); }
.head-bar { display: flex; align-items: center; gap: 8px; min-height: 32px; margin-bottom: 4px; }
.head-bar .eyebrow { flex: 1; min-width: 0; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bp > header > h2, .bp > header > p { padding-right: 6px; }
.head-actions { display: flex; gap: 2px; flex: none; }
.head-actions .icon[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent-text, var(--accent)); }
.eyebrow { margin: 0 0 4px; font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); min-height: 1em; }
h2 { margin: 0; font-size: 20px; font-weight: 680; letter-spacing: -0.02em; line-height: 1.2; overflow-wrap: anywhere; }
.sub { margin: 4px 0 0; color: var(--ink-2); font-size: 13.5px; }
.model-note { margin: 12px 16px 0; padding: 8px 12px; border-radius: 10px; background: var(--raise); font-size: 12.5px; color: var(--ink-2); }
.pand { margin: 6px 0 0; font: 400 11.5px var(--mono); letter-spacing: .02em; color: var(--muted); }
/* rows as tall as what is in them: a part that clips itself (a list, a clamped note) is not squeezed when the body scrolls */
.body { overflow: auto; padding: 16px; display: grid; gap: 12px; grid-auto-rows: max-content; align-content: start; scrollbar-width: thin; }
/* a view the user went to comes in, quietly. Never from nothing: on a slow frame the view is there to read */
.view { animation: view var(--slow) var(--ease); }
@keyframes view { from { opacity: 0.5; transform: translateY(6px); } }
h3 { margin: 0; font-size: 17px; font-weight: 680; letter-spacing: -0.015em; }
h2:focus, h3:focus { outline: none; }
h4 { margin: 0; font-size: 14px; font-weight: 650; overflow-wrap: anywhere; }
p { margin: 0; }
.muted { color: var(--ink-2); font-size: 13.5px; }
.section { font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-top: 8px; }
/* ---- the summary: plain text on the panel itself, no box ---- */
.words { margin: -4px 0 0; font-size: 14px; line-height: 1.5; color: var(--ink); overflow-wrap: break-word; text-wrap: pretty; }
/* its place while the reports load: a bar per line, the words themselves are not there to read */
.words.wait { animation: pulse 1.2s ease-in-out infinite; user-select: none; }
.words.wait span { color: transparent; border-radius: 6px; background: linear-gradient(var(--raise), var(--raise)) center / 100% 70% no-repeat; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
/* ---- the building's class in the layer that is on ---- */
.hero { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 14px; background: var(--raise); }
.hero .sw { width: 40px; height: 40px; border-radius: 12px; flex: none; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .14), 0 2px 8px -2px rgba(0, 0, 0, .3); }
/* on the wash of a class's colour the small line is a shade darker than the usual grey: it has to read on any colour */
.hero small { display: block; color: var(--ink-2); font-size: 12px; }
.letter-row small { display: block; color: var(--muted); font-size: 12px; }
.hero strong { display: block; font-size: 16px; font-weight: 680; letter-spacing: -0.01em; line-height: 1.3; overflow-wrap: anywhere; }
.letter-row strong { font-size: 14.5px; font-weight: 650; }
.hero.plain { padding: 12px 14px; }
/* not in this layer: said, but quietly; the colour is an outline only */
.hero.none { background: transparent; box-shadow: inset 0 0 0 1px var(--line-2); }
.hero.none .sw { background: var(--raise-2) !important; box-shadow: inset 0 0 0 1.5px var(--control); }
.hero.none strong { color: var(--ink-2); font-weight: 600; }
/* ---- the key facts: tiles, two to a row ---- */
dl { margin: 0; }
.tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.tile { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 10px 12px; border-radius: 12px; background: var(--raise); }
.tile:last-child:nth-child(odd) { grid-column: 1 / -1; }
.tile dt { font-size: 12px; line-height: 1.3; color: var(--muted); }
.tile dd { margin: auto 0 0; font-size: 14.5px; font-weight: 650; line-height: 1.3; letter-spacing: -0.005em; color: var(--ink); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
/* ---- a record: one line per fact ---- */
dl.wide { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); font-size: 13px; line-height: 1.4; }
dl.wide dt, dl.wide dd { padding: 8px 0; border-top: 1px solid var(--line); }
dl.wide dt { padding-right: 12px; color: var(--muted); }
dl.wide dd { margin: 0; color: var(--ink); font-weight: 500; overflow-wrap: anywhere; }
dl.wide dt:first-of-type, dl.wide dd:first-of-type { border-top: 0; padding-top: 2px; }
.none { color: var(--muted); font-weight: 400; }
dl.wide dd.none { color: var(--muted); font-weight: 400; }
/* ---- the ways on: lists of rows ---- */
nav { display: grid; gap: 8px; }
nav .section:first-child { margin-top: 4px; }
.ways { display: grid; border-radius: 12px; background: var(--raise); overflow: hidden; }
.way {
  display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 8px 12px; text-align: left; border: 0; background: transparent;
  font-size: 14px; font-weight: 500; line-height: 1.3; color: var(--ink); cursor: pointer; transition: background var(--fast) ease-out;
}
.way + .way { border-top: 1px solid var(--line); }
.way:focus-visible { outline-offset: -2px; border-radius: 12px; }
.way .ic { flex: none; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; color: var(--muted); transition: color var(--fast) ease-out; }
/* the arrow at the end: onwards in the panel, or out to another page */
.way::after { content: ""; flex: none; width: 16px; height: 16px; margin-left: auto; background: var(--chevron) center / contain no-repeat; transform: rotate(-90deg); transition: translate var(--fast) ease-out; }
.way small { margin-left: auto; padding: 2px 9px; border-radius: 99px; background: var(--raise-2); color: var(--ink-2); font-size: 12px; font-weight: 550; white-space: nowrap; font-variant-numeric: tabular-nums; }
.own-only { font-size: 13px; color: var(--muted); }
.way small.some { background: var(--accent-soft); color: var(--accent-text); }
.way:has(small)::after { margin-left: 0; }
.way:hover:enabled, a.way:hover { background: var(--raise); }
.way:hover:enabled .ic, a.way:hover .ic { color: var(--ink); }
.way:hover:enabled::after, a.way:hover::after { translate: 2px 0; }
a.way { text-decoration: none; box-sizing: border-box; }
a.way::after { transform: rotate(-135deg); }
.way:disabled { cursor: default; color: var(--muted); }
.way:disabled::after { visibility: hidden; }
.back { display: inline-flex; align-items: center; gap: 4px; min-height: 28px; margin: -4px 0 0 -8px; padding: 0 10px 0 4px; border: 0; border-radius: 8px; background: none; font-size: 13px; font-weight: 600; color: var(--accent-text); cursor: pointer; justify-self: start; transition: background var(--fast) ease-out; }
.back:hover { background: var(--accent-soft); }
.back svg { width: 16px; height: 16px; }
/* ---- the risks ---- */
.risk { display: grid; gap: 8px; padding-bottom: 8px; }
.risk + .risk { border-top: 1px solid var(--line); padding-top: 4px; }
.letter-row { display: flex; align-items: center; gap: 12px; }
/* the letter is large text (19 px bold): the white E on its red then meets WCAG AA */
.letter { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; font-size: 19px; font-weight: 700; line-height: 1; color: #1b1f24; flex: none; }
.r-a { background: #42BA6D; } .r-b { background: #A5D66B; } .r-c { background: #F5D451; } .r-d { background: #F39A3B; } .r-e { background: #E5484D; color: #fff; }
.r-none { background: var(--raise-2); color: var(--ink-2); }
.pager { display: flex; align-items: center; justify-content: space-between; padding: 2px; border-radius: 12px; background: var(--raise); font-size: 13px; font-weight: 550; color: var(--ink-2); font-variant-numeric: tabular-nums; }
.why { margin: 4px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-2); }
.behind { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 12.5px; color: var(--muted); }
.why b { display: block; font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.whylink { margin-top: -4px; min-height: 28px; }
.label { display: grid; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
.label .section { margin-top: 0; }
.label .words { margin: 0; }
.weak { padding: 10px 12px; border-radius: 12px; background: var(--warn-soft); font-size: 13.5px; line-height: 1.5; }
.stamp { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
/* what a letter was calculated from: closed until asked for */
.inputs summary { display: flex; align-items: center; min-height: 36px; font-size: 13px; font-weight: 600; color: var(--accent-text); cursor: pointer; list-style: none; }
.inputs summary::-webkit-details-marker { display: none; }
.inputs summary::after { content: ""; width: 16px; height: 16px; margin-left: 4px; background: var(--chevron) center / contain no-repeat; transition: rotate var(--fast) ease-out; }
.inputs[open] summary::after { rotate: 180deg; }
.inputs ul { margin: 0; padding: 0; list-style: none; }
.inputs li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, auto); gap: 2px 12px; padding: 8px 0; border-top: 1px solid var(--line); font-size: 13px; line-height: 1.4; }
.inputs .what { color: var(--ink-2); }
.inputs strong { font-weight: 600; text-align: right; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.inputs small { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: 12px; color: var(--muted); }
.tag { padding: 1px 8px; border-radius: 99px; background: var(--raise-2); color: var(--ink-2); font-weight: 550; white-space: nowrap; }
.tag.weakest { background: var(--warn-soft); color: var(--ink); }
@media (pointer: coarse) { .inputs summary, .whylink { min-height: 44px; } }
.gate { margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--raise); font-size: 13px; line-height: 1.5; color: var(--ink-2); }
.note { font-size: 13px; line-height: 1.5; color: var(--ink-2); display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-line; }
.words.lead { margin: 0; }
.skeletons.one { grid-template-columns: 1fr; }
.text { justify-self: start; }
.btn.start { justify-self: start; }
.out { font-size: 13.5px; font-weight: 600; color: var(--accent-text); text-decoration: none; justify-self: start; }
.out:hover { text-decoration: underline; }
.out::after { content: " ↗" / ""; }
footer { padding: 12px 16px 16px; border-top: 1px solid var(--line); display: grid; }
footer .btn { min-height: 44px; }
.skeleton { height: 60px; border-radius: 12px; background: var(--raise); animation: pulse 1.2s ease-in-out infinite; }
.skeleton.tall { height: 64px; border-radius: 14px; }
.skeleton.list { height: 132px; }
.skeletons { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
@keyframes pulse { 50% { opacity: .5; } }
.sheet { width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - 48px); padding: 20px 24px 24px; }
.sheet header { display: flex; align-items: start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.sheet section { display: grid; gap: 8px; margin-bottom: 16px; }
.notebox { width: min(520px, 100%); max-height: 70vh; overflow: auto; padding: 20px 24px; display: grid; gap: 16px; }
.notebox p { font-size: 14px; line-height: 1.55; white-space: pre-line; }
.notebox .btn { justify-self: end; }
@media (max-width: 640px) {
  /* a sheet from the bottom of the screen, with a grip */
  .bp { left: 0; right: 0; top: auto; bottom: 0; width: auto; max-height: 68%; z-index: 5; border-radius: 20px 20px 0 0; border-bottom: 0; background: var(--solid); }
  .bp-enter-from, .bp-leave-to { transform: translateY(24px); }
  .bp > header { position: relative; padding-top: 20px; }
  .bp > header::before { content: ""; position: absolute; top: 8px; left: 50%; width: 36px; height: 4px; margin-left: -18px; border-radius: 99px; background: var(--line-2); }
  /* "Ondergrond": the sheet stays low, so the block of ground stands above it */
  .bp.low { max-height: 46%; }
  .low .sub, .low .pand { display: none; }
  .bp.low > header { padding-bottom: 8px; }
  .low footer { display: none; }
  .way { min-height: 48px; }
  .back { min-height: 36px; }
  dl.wide { grid-template-columns: 1fr; }
  dl.wide dt { padding: 8px 0 0; }
  dl.wide dd, dl.wide dd:first-of-type { padding: 2px 0 8px; border-top: 0; }
}
</style>
