<script setup lang="ts">
// "Gebiedscijfers": the blocks of the Stand van het Land (fundermaps.com/stand-van-het-land.html), counted by the API for
// an area of the user's own organisation: its whole area, a municipality, district or neighbourhood in it, and with
// "Eigendom: Eigen bezit" only the buildings the organisation owns (never another organisation's: the choice is "Alle
// panden" or the organisation's own, as the map's "Filter op eigendom"). The country and the provinces are the public page
// itself (a link), for everyone. A guest gets the explanation and the ways in, and nothing is asked of the API.
// Under the hotspots "Opvolging": what the organisation does about them (AreaActions.vue).
// Opened from a building (`at`: its neighbourhood, district and municipality) it starts at the building's neighbourhood,
// for the first of the user's organisations whose map holds it; one that holds none of it gets the usual choice and a note.
// The figures are drawn as plain HTML bars and tables, the way the public page draws them.
import { computed, onMounted, reactive, ref } from 'vue';
import type { MapController } from '@/map/controller';
import { session, toLogin, onLoginHost } from '@/api/session';
import { ApiError } from '@/api/client';
import { CONTACT_EMAIL, LOGIN_HOST } from '@/config';
import { resolveId } from '@/search/search';
import { toast } from '@/ui/toast';
import AreaActions from './AreaActions.vue';
import type { AreaCodes } from '@/map/mapsets';
import { STAND_VAN_HET_LAND, areaStatistics, statsAreas, statsOrganizations, type Area, type AreaStatistics, type Family, type RiskClass, type StatsOrganization } from '@/api/statistics';

const props = defineProps<{ ctl: MapController; at?: AreaCodes | null }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();

// ---- words and numbers, as the public page writes them ----
const CLASSES: RiskClass[] = ['A', 'B', 'C', 'D', 'E'];
const CLASS_TEXT: Record<RiskClass, string> = { A: 'geen risico', B: 'laag risico', C: 'verhoogd risico', D: 'hoog risico', E: 'aanzienlijk hoog risico' };
const FAMILIES: Family[] = ['wood', 'concrete', 'shallow'];
const FAMILY_LABEL: Record<Family, string> = { wood: 'Houten paalfundering', concrete: 'Betonpaalfundering', shallow: 'Ondiepe fundering (op staal)', other: 'Overige funderingen' };
// the colours of the map's own statistics (panel/StatisticsDialog.vue): fills only, never behind text
const RISK_COLOR: Record<RiskClass, string> = { A: '#28cc8b', B: '#afecd4', C: '#ffcc69', D: '#ea5d17', E: '#ed1c24' };
const FAMILY_COLOR: Record<Family, string> = { wood: '#8c3a28', concrete: '#7f8fa4', shallow: '#ce0015', other: '#ffec33' };
const BANDS = ['<\u00a0€\u00a025.000', '€\u00a025.000 – 50.000', '€\u00a050.000 – 100.000', '€\u00a0100.000 – 200.000', '≥\u00a0€\u00a0200.000'];
const nf = new Intl.NumberFormat('nl-NL');
const pf = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num = (v: number) => nf.format(v);
const pct = (part: number, total: number) => (total ? `${pf.format((100 * part) / total)}%` : '–');
const euro = (v: number | null) => (v === null ? '–' : `€\u00a0${nf.format(v)}`);
/** a large sum in words: "€ 12,4 miljoen", "€ 1,2 miljard" */
function money(v: number | null): string {
  if (v === null) return '–';
  const short = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 });
  if (v >= 1e9) return `€\u00a0${short.format(v / 1e9)} miljard`;
  if (v >= 1e6) return `€\u00a0${short.format(v / 1e6)} miljoen`;
  return euro(v);
}
const decadeLabel = (d: number) => (d < 1850 ? '<\u00a01850' : `${d}–${d + 9}`);
const dateText = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }) : null);

// ---- who, where, which buildings ----
const orgs = ref<StatsOrganization[] | null>(null);
const orgId = ref('');
const org = computed(() => orgs.value?.find((o) => o.id === orgId.value) ?? null);
const lists = reactive<{ municipality: Area[]; district: Area[]; neighborhood: Area[] }>({ municipality: [], district: [], neighborhood: [] });
const sel = reactive({ municipality: '', district: '', neighborhood: '' });
/** "Eigendom": every building (false) or only the organisation's own (true), as the map's "Filter op eigendom" */
const portfolio = ref(false);
/** "Eigen bezit" chosen, but no building in our data carries the organisation's name: nothing to count, and that is said */
const noOwn = computed(() => portfolio.value && !!org.value && !org.value.portfolio);
/** the area asked: the most precise choice, else the organisation's whole area (only when its map has one) */
const area = computed(() => sel.neighborhood || sel.district || sel.municipality || (org.value?.fenced ? 'fence' : ''));
const stats = ref<AreaStatistics | null>(null);
const busy = ref(false);
const problem = ref('');
const KEY = 'fm-area-statistics';
/** opened from a building whose areas no map of the user's organisations holds */
const outside = ref(false);

function why(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return 'Uw organisatie heeft geen toegang tot deze cijfers.';
    if (e.status === 404) return 'Dit gebied valt buiten het gebied van de kaart van uw organisatie.';
    // the lists only offer what the API takes; the one refusal left is the whole area of a map that covers the country
    if (e.status === 400) return 'Kies een gemeente, wijk of buurt.';
  }
  return 'De cijfers konden niet worden geladen. Probeer het later opnieuw.';
}

let asked = 0;
async function load() {
  const o = org.value, a = area.value;
  const mine = ++asked;
  stats.value = null;
  problem.value = '';
  busy.value = false;
  if (!o) return;
  try { localStorage.setItem(KEY, JSON.stringify({ org: o.id, ...sel, portfolio: portfolio.value })); } catch { /* private mode */ }
  if (!a || noOwn.value) return;
  busy.value = true;
  try {
    const s = await areaStatistics(o.id, a, portfolio.value);
    if (mine === asked) stats.value = s;
  } catch (e) {
    if (mine === asked) problem.value = why(e);
  } finally {
    if (mine === asked) busy.value = false;
  }
}

async function children(level: 'municipality' | 'district' | 'neighborhood', parent: string | null) {
  lists[level] = [];
  if (!org.value) return;
  try { lists[level] = (await statsAreas(org.value.id, parent)).areas; }
  catch (e) { problem.value = why(e); }
}

/** the choice remembered in this browser */
interface Saved { org?: string; municipality?: string; district?: string; neighborhood?: string; portfolio?: boolean }

async function chooseOrg(id: string, saved?: Saved) {
  orgId.value = id;
  sel.municipality = sel.district = sel.neighborhood = '';
  lists.district = []; lists.neighborhood = [];
  // the ownership choice stays when another of the user's organisations is chosen: then it is that one's own buildings
  if (saved) portfolio.value = saved.portfolio === true;
  await children('municipality', null);
  // a choice from before, as far as it still holds
  if (saved?.municipality && lists.municipality.some((a) => a.code === saved.municipality)) {
    sel.municipality = saved.municipality;
    await children('district', sel.municipality);
    if (saved.district && lists.district.some((a) => a.code === saved.district)) {
      sel.district = saved.district;
      await children('neighborhood', sel.district);
      if (saved.neighborhood && lists.neighborhood.some((a) => a.code === saved.neighborhood)) sel.neighborhood = saved.neighborhood;
    }
  }
  await load();
}
/** a choice of the user's own: the note about the building no longer applies */
function pickOrg(id: string) { outside.value = false; void chooseOrg(id); }
async function chooseMunicipality(code: string) {
  outside.value = false;
  sel.municipality = code; sel.district = ''; sel.neighborhood = '';
  lists.district = []; lists.neighborhood = [];
  if (code) await children('district', code);
  await load();
}
async function chooseDistrict(code: string) {
  outside.value = false;
  sel.district = code; sel.neighborhood = '';
  lists.neighborhood = [];
  if (code) await children('neighborhood', code);
  await load();
}
async function chooseNeighborhood(code: string) { outside.value = false; sel.neighborhood = code; await load(); }
function choosePortfolio(on: boolean) { portfolio.value = on; void load(); }

/**
 * The first of these organisations whose map holds the municipality, or null. The one chosen before is asked first;
 * the lists are the API's own, so the fence rule is the API's.
 */
async function holderOf(candidates: StatsOrganization[], municipality: string): Promise<StatsOrganization | null> {
  for (const o of candidates) {
    const list = await statsAreas(o.id, null).catch(() => null);
    if (list?.areas.some((a) => a.code === municipality)) return o;
  }
  return null;
}

onMounted(async () => {
  dialog.value?.showModal();
  if (!session.user) return;
  try { orgs.value = await statsOrganizations(); }
  catch { orgs.value = []; problem.value = 'De cijfers konden niet worden geladen. Probeer het later opnieuw.'; }
  if (!orgs.value.length) return;
  let saved: Saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { saved = {}; }
  const first = orgs.value.find((o) => o.id === saved.org) ?? orgs.value[0]!;
  // from a building: its neighbourhood (as far as the map holds it), with the ownership chosen before
  const at = props.at;
  if (at?.municipality) {
    const holder = await holderOf([first, ...orgs.value.filter((o) => o !== first)], at.municipality);
    if (holder) {
      await chooseOrg(holder.id, { org: holder.id, municipality: at.municipality, district: at.district ?? '', neighborhood: at.neighborhood ?? '', portfolio: saved.portfolio === true });
      return;
    }
    outside.value = true;
  }
  await chooseOrg(first.id, first.id === saved.org ? saved : undefined);
});

// On a name that cannot hold the login (the cookie's site is another one) logging in happens on the login host.
function login() {
  if (onLoginHost()) toLogin();
  else location.assign(`${LOGIN_HOST}/login?redirect=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
}
const subscribe = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Gebiedscijfers in FunderMaps')}`;
/** an organisation whose buildings are not on its name in our data: ask for them to be linked */
const ownMail = computed(() => `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Eigen bezit in FunderMaps: ${org.value?.name ?? ''}`)}`);

/**
 * the hotspots (class D or E on droogstand or ontwateringsdiepte) on the map: the hotspot layer when the map has it, else
 * a filter. Of the same buildings the figures counted: with "Eigen bezit" the map's "Filter op eigendom" goes on for this
 * organisation, with "Alle panden" it goes off.
 */
function showHotspots() {
  const own = !!stats.value?.portfolio;
  props.ctl.setOwnerOnly(own, own ? org.value?.name : undefined);
  if (!props.ctl.showLayer('hotspot')) {
    props.ctl.setFilter([{ field: 'risk_drystand', op: 'in', value: ['D', 'E'] }, { field: 'risk_dewatering', op: 'in', value: ['D', 'E'] }], 'any');
  }
  dialog.value?.close();
}

/** the choice the figures on the screen are for: the follow-up actions are asked for the same buildings */
const choice = computed(() => stats.value && { org: stats.value.organization.id, area: stats.value.area.code ?? 'fence', portfolio: stats.value.portfolio });
/** a building of the follow-up lists on the map: the dialog closes, the map goes there and its panel opens */
async function openBuilding(pand: string) {
  dialog.value?.close();
  const place = await resolveId(`NL.IMBAG.PAND.${pand}`).catch(() => null);
  if (place) props.ctl.goTo(place);
  else toast('Dit pand kon niet worden gevonden');
}

// ---- the blocks, from the answer ----
const sum = <T extends { buildings: number }>(rows: T[], where: Partial<T> = {}) =>
  rows.filter((r) => Object.entries(where).every(([k, v]) => (r as Record<string, unknown>)[k] === v)).reduce((s, r) => s + r.buildings, 0);
const view = computed(() => {
  const s = stats.value;
  if (!s) return null;
  const total = s.coverage.buildings;
  const fam = (f: Family) => s.families.find((x) => x.family === f) ?? { family: f, buildings: 0, addresses: 0 };
  const none = { buildings: 0, de_buildings: 0, de_with_cost: 0, de_avg: null, de_total: null };
  const cost = (f: Family) => s.costs.families.find((x) => x.family === f) ?? { family: f, ...none };
  const riskTotal = sum(s.risk_table);
  const decades = [...new Set(s.decade_risk.map((r) => r.decade))].sort((a, b) => a - b);
  const famDecades = [...new Set(s.decade_family.map((r) => r.decade))].sort((a, b) => a - b);
  return {
    s, total,
    families: [...FAMILIES, 'other' as Family].map((f) => ({ f, ...fam(f) })).filter((x) => x.buildings > 0),
    wood: fam('wood'), shallow: fam('shallow'),
    risk: [...CLASSES].reverse().map((c) => { const r = s.risk_table.find((x) => x.class === c); return { c, buildings: r?.buildings ?? 0, addresses: r?.addresses ?? 0, share: riskTotal ? (r?.buildings ?? 0) / riskTotal : 0 }; }),
    riskTotal,
    familyRisk: [...FAMILIES, 'other' as Family].map((f) => {
      const t = sum(s.family_risk, { family: f });
      return { f, total: t, parts: CLASSES.map((c) => ({ c, n: sum(s.family_risk, { family: f, class: c }) })).filter((p) => p.n > 0) };
    }).filter((x) => x.total > 0),
    decades: decades.map((d) => {
      const t = sum(s.decade_risk, { decade: d });
      return { d, total: t, cells: [...CLASSES].reverse().map((c) => { const n = sum(s.decade_risk, { decade: d, class: c }); return { c, n, share: t ? n / t : 0 }; }) };
    }),
    columns: famDecades.map((d) => {
      const parts = (['shallow', 'concrete', 'wood'] as Family[]).map((f) => ({ f, n: sum(s.decade_family, { decade: d, family: f }) }));
      const t = parts.reduce((x, p) => x + p.n, 0);
      return { d, total: t, parts: parts.map((p) => ({ ...p, share: t ? p.n / t : 0 })) };
    }).filter((c) => c.total > 0),
    costs: (['wood', 'shallow'] as Family[]).map((f) => ({ f, ...cost(f), familyBuildings: fam(f).buildings })),
    bands: (['shallow', 'wood'] as Family[]).map((f) => {
      const rows = s.cost_bands.filter((r) => r.family === f);
      const t = rows.reduce((x, r) => x + r.buildings, 0);
      return { f, total: t, rows: BANDS.map((label, band) => { const n = rows.find((r) => r.band === band)?.buildings ?? 0; return { label, n, share: t ? n / t : 0 }; }) };
    }).filter((b) => b.total > 0),
  };
});
const heat = (share: number, c: RiskClass) => ({ background: `color-mix(in srgb, ${RISK_COLOR[c]} ${Math.round(Math.min(0.55, share) * 100)}%, transparent)` });
</script>

<template>
  <dialog ref="dialog" class="glass" aria-labelledby="as-title" @close="emit('close')">
    <header>
      <div>
        <h2 id="as-title">Gebiedscijfers</h2>
        <p class="sub">De cijfers van de Stand van het Land, voor uw eigen gebied</p>
      </div>
      <button class="icon" aria-label="Sluiten" @click="dialog?.close()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
    </header>
    <div class="content">
      <p class="national">Landelijk en per provincie staan de cijfers op de <a :href="STAND_VAN_HET_LAND" target="_blank" rel="noopener">Stand van het Land</a>, voor iedereen.</p>

      <!-- a guest: what there is, and the ways in; nothing is asked of the API -->
      <section v-if="!session.user" class="explain">
        <p>Per gemeente, wijk en buurt, en voor het eigen bezit van een woningcorporatie, zijn de cijfers er voor organisaties met een FunderMaps-abonnement: binnen het gebied van hun kaart, met de hotspots die om actie vragen.</p>
        <div class="actions">
          <button type="button" class="btn primary" @click="login">Inloggen</button>
          <a class="btn secondary" :href="subscribe">Abonnement aanvragen</a>
        </div>
      </section>

      <p v-else-if="orgs === null" class="muted" role="status">Laden…</p>
      <section v-else-if="!orgs.length" class="explain">
        <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
        <p v-else>Gebiedscijfers zijn er voor organisaties met een kaart in FunderMaps. Uw organisatie heeft die nog niet.</p>
        <div class="actions"><a class="btn secondary" :href="subscribe">Neem contact op</a></div>
      </section>

      <template v-else>
        <div class="controls">
          <div v-if="orgs.length > 1" class="field"><label for="as-org" class="cap">Organisatie</label>
            <select id="as-org" class="select" :value="orgId" @change="pickOrg(($event.target as HTMLSelectElement).value)">
              <option v-for="o in orgs" :key="o.id" :value="o.id">{{ o.name }}</option>
            </select>
          </div>
          <div class="field"><label for="as-municipality" class="cap">Gemeente</label>
            <select id="as-municipality" class="select" :value="sel.municipality" @change="chooseMunicipality(($event.target as HTMLSelectElement).value)">
              <option v-if="org?.fenced" value="">Het hele gebied van de kaart</option>
              <option v-else value="" disabled>Kies een gemeente</option>
              <option v-for="a in lists.municipality" :key="a.code" :value="a.code">{{ a.name }}{{ a.partial ? ' (deels)' : '' }}</option>
            </select>
          </div>
          <div v-if="sel.municipality" class="field"><label for="as-district" class="cap">Wijk</label>
            <select id="as-district" class="select" :value="sel.district" @change="chooseDistrict(($event.target as HTMLSelectElement).value)">
              <option value="">De hele gemeente</option>
              <option v-for="a in lists.district" :key="a.code" :value="a.code">{{ a.name }}{{ a.partial ? ' (deels)' : '' }}</option>
            </select>
          </div>
          <div v-if="sel.district" class="field"><label for="as-neighborhood" class="cap">Buurt</label>
            <select id="as-neighborhood" class="select" :value="sel.neighborhood" @change="chooseNeighborhood(($event.target as HTMLSelectElement).value)">
              <option value="">De hele wijk</option>
              <option v-for="a in lists.neighborhood" :key="a.code" :value="a.code">{{ a.name }}</option>
            </select>
          </div>
          <div class="field"><label for="as-ownership" class="cap">Eigendom</label>
            <select id="as-ownership" class="select" :value="portfolio ? 'own' : 'all'" @change="choosePortfolio(($event.target as HTMLSelectElement).value === 'own')">
              <option value="all">Alle panden</option>
              <option value="own">Eigen bezit</option>
            </select>
          </div>
        </div>

        <p v-if="outside" class="notice" role="status">Dit pand ligt buiten het gebied van de kaart van uw organisatie. Hieronder de cijfers van uw eigen gebied.</p>
        <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
        <section v-else-if="noOwn" class="explain">
          <p>Eigen bezit zijn de panden die in FunderMaps op naam van {{ org!.name }} staan. Op die naam staan nu geen panden.</p>
          <div class="actions"><a class="btn secondary" :href="ownMail">Neem contact op</a></div>
        </section>
        <p v-else-if="!area" class="muted">Kies een gemeente om de cijfers te zien.</p>
        <p v-else-if="busy && !view" class="muted" role="status">De cijfers worden geteld…</p>

        <div v-if="view" class="result" :class="{ busy }" aria-live="polite">
          <p class="meta">
            <strong>{{ view.s.area.name }}</strong><template v-if="view.s.portfolio"> · eigen bezit</template>
            <template v-if="view.s.model.version"> · model {{ view.s.model.version }}</template>
            <template v-if="view.s.model.refreshed_at"> · berekend op {{ dateText(view.s.model.refreshed_at) }}</template>
          </p>
          <p v-if="view.s.area.partial" class="notice">Alleen het deel van dit gebied dat de kaart van uw organisatie beslaat.</p>
          <p v-if="!view.total" class="muted">{{ view.s.portfolio ? 'Geen panden van het eigen bezit in dit gebied.' : 'Geen panden met een adres in deze keuze.' }}</p>

          <template v-else>
            <!-- 1. key figures -->
            <dl class="kpis">
              <div><dt>Panden met een adres</dt><dd>{{ num(view.total) }}</dd><dd class="note">{{ num(view.s.coverage.addresses) }} adressen</dd></div>
              <div><dt>Houten paalfundering</dt><dd>{{ num(view.wood.buildings) }}</dd><dd class="note">{{ pct(view.wood.buildings, view.total) }} van alle panden</dd></div>
              <div><dt>Ondiepe fundering</dt><dd>{{ num(view.shallow.buildings) }}</dd><dd class="note">{{ pct(view.shallow.buildings, view.total) }} van alle panden</dd></div>
              <div><dt>Herstelopgave klasse D en E</dt><dd>{{ view.s.costs.de_with_cost ? money(view.s.costs.de_total) : euro(0) }}</dd><dd class="note">{{ view.s.costs.de_with_cost ? num(view.s.costs.de_with_cost) : 'Geen' }} panden met een kostenindicatie</dd></div>
            </dl>

            <!-- the hotspots: the group the follow-up starts from -->
            <section class="hotspots" aria-labelledby="as-hot">
              <div>
                <h3 id="as-hot">Hotspots</h3>
                <p><strong>{{ num(view.s.hotspots.buildings) }}</strong> panden ({{ num(view.s.hotspots.addresses) }} adressen) met klasse D of E op droogstand of ontwateringsdiepte<template v-if="view.s.hotspots.buildings">: {{ num(view.s.hotspots.e) }} in E, {{ num(view.s.hotspots.d) }} in D</template>.</p>
              </div>
              <button v-if="view.s.hotspots.buildings" type="button" class="btn secondary" @click="showHotspots">Toon op de kaart</button>
            </section>

            <AreaActions v-if="choice" :key="`${choice.org} ${choice.area} ${choice.portfolio}`" :choice="choice" :organization="view.s.organization.name || org!.name" :hotspots="view.s.hotspots.buildings" @open="openBuilding" />

            <!-- 2. foundation types -->
            <section aria-labelledby="as-types">
              <h3 id="as-types">Funderingstypen</h3>
              <div class="share" role="img" :aria-label="view.families.map((x) => `${FAMILY_LABEL[x.f]} ${pct(x.buildings, view!.total)}`).join(', ')">
                <span v-for="x in view.families" :key="x.f" :style="{ width: `${(100 * x.buildings) / view.total}%`, background: FAMILY_COLOR[x.f] }" :title="`${FAMILY_LABEL[x.f]}: ${pct(x.buildings, view.total)}`"></span>
              </div>
              <div class="scroll">
                <table>
                  <thead><tr><th scope="col">Funderingsgroep</th><th scope="col">Panden</th><th scope="col">Adressen</th><th scope="col">Aandeel</th></tr></thead>
                  <tbody>
                    <tr v-for="x in view.families" :key="x.f"><th scope="row"><i class="sw" :style="{ background: FAMILY_COLOR[x.f] }"></i>{{ FAMILY_LABEL[x.f] }}</th><td>{{ num(x.buildings) }}</td><td>{{ num(x.addresses) }}</td><td>{{ pct(x.buildings, view.total) }}</td></tr>
                  </tbody>
                </table>
              </div>
            </section>

            <!-- 3. risk table -->
            <section aria-labelledby="as-risk">
              <h3 id="as-risk">Risicotabel</h3>
              <p class="lead">Panden op houten palen en ondiepe funderingen. De klasse van een pand is de zwaarste van zijn vier funderingsrisico's: droogstand, bacteriële aantasting, ontwateringsdiepte en overig.</p>
              <div class="scroll">
                <table>
                  <thead><tr><th scope="col">Klasse</th><th scope="col">Panden</th><th scope="col">Adressen</th><th scope="col">Aandeel panden</th></tr></thead>
                  <tbody>
                    <tr v-for="r in view.risk" :key="r.c">
                      <th scope="row"><i class="sw" :style="{ background: RISK_COLOR[r.c] }"></i>Klasse {{ r.c }} <span class="muted">{{ CLASS_TEXT[r.c] }}</span></th>
                      <td>{{ num(r.buildings) }}</td><td>{{ num(r.addresses) }}</td>
                      <td class="bar-cell"><span class="inline-bar"><i :style="{ width: `${100 * r.share}%`, background: RISK_COLOR[r.c] }"></i></span>{{ pct(r.buildings, view.riskTotal) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <!-- 4. risk per foundation type -->
            <section aria-labelledby="as-famrisk">
              <h3 id="as-famrisk">Risicoklassen per funderingstype</h3>
              <div v-for="x in view.familyRisk" :key="x.f" class="stack">
                <div class="stack-head"><strong>{{ FAMILY_LABEL[x.f] }}</strong><span class="muted">{{ num(x.total) }} panden</span></div>
                <div class="bar" role="img" :aria-label="x.parts.map((p) => `Klasse ${p.c} ${pct(p.n, x.total)}`).join(', ')">
                  <span v-for="p in x.parts" :key="p.c" :style="{ width: `${(100 * p.n) / x.total}%`, background: RISK_COLOR[p.c] }" :title="`Klasse ${p.c}: ${pct(p.n, x.total)} · ${num(p.n)} panden`"></span>
                </div>
                <p class="small muted">{{ CLASSES.map((c) => `${c} ${pct(x.parts.find((p) => p.c === c)?.n ?? 0, x.total)}`).join(' · ') }}</p>
              </div>
            </section>

            <!-- 5. risk per construction decade -->
            <section v-if="view.decades.length" aria-labelledby="as-decrisk">
              <h3 id="as-decrisk">Risicoklassen per bouwdecennium</h3>
              <p class="lead">Elke cel toont welk deel van de panden uit dat decennium in een klasse valt.</p>
              <div class="scroll">
                <table class="heat">
                  <thead><tr><th scope="col">Klasse</th><th v-for="d in view.decades" :key="d.d" scope="col">{{ decadeLabel(d.d) }}</th></tr></thead>
                  <tbody>
                    <tr v-for="(c, i) in [...CLASSES].reverse()" :key="c">
                      <th scope="row"><i class="sw" :style="{ background: RISK_COLOR[c] }"></i>{{ c }}</th>
                      <td v-for="d in view.decades" :key="d.d" :style="heat(d.cells[i]!.share, c)">{{ pct(d.cells[i]!.n, d.total) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <!-- 6. foundation types over time -->
            <section v-if="view.columns.length" aria-labelledby="as-decfam">
              <h3 id="as-decfam">Funderingstypen door de tijd</h3>
              <p class="lead">Aandeel per funderingsgroep, per bouwdecennium (houten palen, beton en ondiep samen 100%).</p>
              <div class="columns" role="img" :aria-label="`Funderingsgroepen per bouwdecennium, ${view.columns.length} decennia`">
                <div v-for="col in view.columns" :key="col.d" class="col" :title="`${decadeLabel(col.d)}: ${num(col.total)} panden`">
                  <div class="col-stack"><span v-for="p in col.parts" :key="p.f" :style="{ height: `${100 * p.share}%`, background: FAMILY_COLOR[p.f] }" :title="`${decadeLabel(col.d)} · ${FAMILY_LABEL[p.f]}: ${pct(p.n, col.total)}`"></span></div>
                  <span class="col-label">{{ decadeLabel(col.d) }}</span>
                </div>
              </div>
              <ul class="legend"><li v-for="f in FAMILIES" :key="f"><i class="sw" :style="{ background: FAMILY_COLOR[f] }"></i>{{ FAMILY_LABEL[f] }}</li></ul>
            </section>

            <!-- 7. repair costs -->
            <section aria-labelledby="as-costs">
              <h3 id="as-costs">Herstelkosten</h3>
              <p class="lead">Panden met klasse D of E op droogstand of ontwateringsdiepte. Het gemiddelde laat de duurste 10% per funderingsgroep weg; het totaal telt alle panden.</p>
              <div class="scroll">
                <table>
                  <thead><tr><th scope="col">Funderingsgroep</th><th scope="col">Panden D en E</th><th scope="col">Met indicatie</th><th scope="col">Gemiddeld per pand</th><th scope="col">Totaal</th></tr></thead>
                  <tbody>
                    <tr v-for="c in view.costs" :key="c.f">
                      <th scope="row">{{ FAMILY_LABEL[c.f] }}</th>
                      <td>{{ num(c.de_buildings) }} <span class="muted">({{ pct(c.de_buildings, c.buildings || c.familyBuildings) }})</span></td>
                      <td>{{ num(c.de_with_cost) }}</td>
                      <td>{{ c.de_buildings ? euro(c.de_avg) : euro(0) }}</td>
                      <td>{{ c.de_buildings ? money(c.de_total) : euro(0) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-for="b in view.bands" :key="b.f" class="bands">
                <h4>Bandbreedtes · {{ FAMILY_LABEL[b.f] }}</h4>
                <div v-for="r in b.rows" :key="r.label" class="band">
                  <span class="band-label">{{ r.label }}</span>
                  <span class="band-track"><i :style="{ width: `${100 * r.share}%`, background: FAMILY_COLOR[b.f] }"></i></span>
                  <span class="band-value">{{ pct(r.n, b.total) }}</span>
                </div>
              </div>
            </section>

            <!-- 8. research and meldingen: counts only -->
            <section aria-labelledby="as-research">
              <h3 id="as-research">{{ view.s.feedback ? 'Terugmeldingen en onderzoek' : 'Onderzoek en meldingen' }}</h3>
              <!-- the Stand van het Land's "Terugmeldingen", for these buildings: every source, and where the risk changed -->
              <dl v-if="view.s.feedback" class="kpis small-kpis">
                <div><dt>Terugmeldingen</dt><dd>{{ num(view.s.feedback.total) }}</dd><dd class="note">{{ num(view.s.feedback.incident_portal) }} via het meldportaal · {{ num(view.s.feedback.archive) }} uit archiefonderzoek · {{ num(view.s.feedback.melden) }} via melden.fundermaps.com</dd></div>
                <div><dt>Risico herberekend</dt><dd>{{ num(view.s.feedback.risk_recalculated) }}</dd><dd class="note">meldingen waarna het risico van het pand is aangepast en de melder bericht kreeg</dd></div>
                <div><dt>Verkennend Funderingsonderzoek</dt><dd>{{ num(view.s.research.vfo_reports) }}</dd><dd class="note">onderzoeken op {{ num(view.s.research.vfo_buildings) }} panden</dd></div>
              </dl>
              <dl v-else class="kpis small-kpis">
                <div><dt>Verkennend Funderingsonderzoek</dt><dd>{{ num(view.s.research.vfo_reports) }}</dd><dd class="note">onderzoeken op {{ num(view.s.research.vfo_buildings) }} panden</dd></div>
                <div><dt>Meldingen</dt><dd>{{ num(view.s.incidents) }}</dd><dd class="note">incidenten bij deze panden</dd></div>
              </dl>
            </section>
          </template>
          <p class="foot">Dezelfde rekenregels als de Stand van het Land: alle panden met een adres in de BAG, funderingstype en risicoklasse uit het FunderMaps-model.</p>
        </div>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
dialog { width: min(880px, calc(100vw - 24px)); max-height: calc(100vh - 48px); padding: 0; scrollbar-width: thin; }
header { position: sticky; top: 0; z-index: 1; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 16px 14px 24px; background: var(--solid); border-bottom: 1px solid var(--line); }
h2 { margin: 0; font-size: 18px; font-weight: 680; letter-spacing: -0.015em; }
.sub { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
.content { display: grid; gap: 16px; padding: 16px 24px 24px; }
/* no wider than the dialog: a wide table scrolls in its own box (on a phone it pushed the whole dialog off the side) */
.content, .result, section { grid-template-columns: minmax(0, 1fr); }
.national { margin: 0; font-size: 13px; color: var(--ink-2); }
a { color: var(--accent-text); }
.explain { display: grid; gap: 12px; }
.explain p { margin: 0; line-height: 1.5; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; padding: 12px; border-radius: var(--radius-m); background: var(--raise); }
.field { display: grid; gap: 4px; min-width: 180px; flex: 1 1 180px; }
.select {
  appearance: none; -webkit-appearance: none; width: 100%; min-height: 36px; padding: 0 32px 0 10px; border-radius: 10px; border: 1px solid var(--line-2);
  background: var(--solid) var(--chevron) no-repeat right 10px center / 14px; color: var(--ink); font-size: 13.5px; cursor: pointer;
}
.result { display: grid; gap: 20px; transition: opacity var(--fast) ease-out; }
.result.busy { opacity: 0.55; }
.meta { margin: 0; font-size: 13.5px; color: var(--ink-2); }
.meta strong { color: var(--ink); font-size: 15px; }
.notice { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--raise); font-size: 12.5px; color: var(--ink-2); }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; margin: 0; }
.kpis > div { display: grid; align-content: start; gap: 2px; padding: 12px; border-radius: var(--radius-m); background: var(--raise); }
.kpis dt { font-size: 12px; font-weight: 600; color: var(--ink-2); }
.kpis dd { margin: 0; font-size: 22px; font-weight: 680; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.kpis dd.note { font-size: 12px; font-weight: 400; letter-spacing: 0; color: var(--muted); }
.small-kpis dd:not(.note) { font-size: 18px; }
.hotspots { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; border-radius: var(--radius-m); background: var(--warn-soft); box-shadow: inset 4px 0 0 var(--warn); }
.hotspots p { margin: 2px 0 0; font-size: 13.5px; }
section { display: grid; gap: 8px; }
h3 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.005em; }
h4 { margin: 8px 0 4px; font-size: 13px; font-weight: 650; }
.lead { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--muted); }
.small { margin: 0; font-size: 12px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
th, td { padding: 6px 8px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
th:first-child { text-align: left; }
thead th { font-size: 11px; font-weight: 650; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted); }
tbody th { font-weight: 550; }
.sw { display: inline-block; width: 10px; height: 10px; margin-right: 8px; border-radius: 3px; vertical-align: -1px; }
.bar-cell { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.inline-bar { width: 80px; height: 6px; border-radius: 99px; background: var(--raise-2); overflow: hidden; }
.inline-bar i, .band-track i { display: block; height: 100%; border-radius: 99px; }
.share, .bar { display: flex; height: 14px; border-radius: 99px; overflow: hidden; background: var(--raise-2); }
.share span, .bar span { height: 100%; }
.stack { display: grid; gap: 4px; }
.stack-head { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
.scroll { overflow-x: auto; scrollbar-width: thin; }
.heat th, .heat td { text-align: center; padding: 5px 6px; font-size: 12px; }
.heat th:first-child { text-align: left; }
.columns { display: flex; align-items: flex-end; gap: 4px; height: 180px; padding-bottom: 22px; overflow-x: auto; scrollbar-width: thin; }
.col { position: relative; display: grid; grid-template-rows: 1fr; flex: 1 0 34px; height: 100%; }
.col-stack { display: flex; flex-direction: column-reverse; height: 100%; border-radius: 4px; overflow: hidden; background: var(--raise-2); }
.col-label { position: absolute; bottom: -20px; left: 50%; transform: translateX(-50%); font-size: 10.5px; color: var(--muted); white-space: nowrap; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; padding: 0; list-style: none; font-size: 12.5px; color: var(--ink-2); }
.bands { display: grid; gap: 4px; }
.band { display: grid; grid-template-columns: 150px 1fr 52px; align-items: center; gap: 8px; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.band-track { height: 8px; border-radius: 99px; background: var(--raise-2); overflow: hidden; }
.band-value { text-align: right; color: var(--ink-2); }
.foot { margin: 0; font-size: 12px; color: var(--muted); }
@media (max-width: 640px) {
  .content { padding: 12px 16px 16px; }
  header { padding: 12px 12px 10px 16px; }
  .band { grid-template-columns: 110px 1fr 48px; }
}
</style>
