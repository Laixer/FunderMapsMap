// "Vraag de kaart": a question in Dutch goes to the API (POST /api/map/ask), which has a language model turn it into map
// actions. Only the question and the state of the map go there, never a building's data. The map runs the actions in
// order with its own controls (search, layers, filter, "Wat als", the view) and writes every number itself: a count is
// counted here, over the buildings loaded around the view, as the legend counts them.
import { api, ApiError } from '@/api/client';
import { bagId, resolve, resolveId, suggest } from '@/search/search';
import { FIELDS, type Condition, type Field } from '@/map/filter';
import { LAST_YEAR, NOW_YEAR, type SimMode } from '@/map/sim';
import { rainIn, rainOf } from '@/map/flood';
import { simLabel } from '@/map/link';
import type { MapController, UiState } from '@/map/controller';

export interface AskAction { name: string; args: Record<string, unknown> }

export interface AskMessage {
  id: number;
  role: 'user' | 'assistant';
  /** the question, or the assistant's own words (its reply, or a question back) */
  text: string;
  /** assistant: the answers the map wrote (counts), the number in front set apart */
  answers?: { strong: string; rest: string }[];
  /** assistant: a count split by a field */
  breakdown?: { title: string; rows: { name: string; count: string; share: number }[] };
  /** assistant: what the map did, a line each ("Filter: Houten paal", "Naar Voorbeeldstraat 12") */
  done?: string[];
  /** assistant: a question back (the question was not clear) */
  askBack?: boolean;
  /** assistant: the actions that came with the answer, and the map's result in one line, for the history */
  actions?: AskAction[];
  result?: string;
  /** user: no answer came (an error): left out of the history */
  failed?: boolean;
  /** assistant: the chat chose a building; the chat stays in front, its answer offers the building panel */
  building?: boolean;
}

interface AskResponse { reply: string | null; actions: unknown[]; dropped?: number }

/** questions to start with, on the empty card */
export const EXAMPLES = ['Laat alleen houten palen zien', 'Hoeveel panden zijn van vóór 1930?', 'Toon risico droogstand D of slechter'];

const nf = new Intl.NumberFormat('nl-NL');
let nextId = 1;

/** what went wrong, in Dutch; never the API's own text */
function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return 'Even geduld: je hebt het maximum aantal vragen per uur bereikt.';
    if (e.status === 503) return 'De kaartassistent is nu niet beschikbaar.';
    if (e.status === 400) return 'Die vraag kon de kaart niet lezen. Maak hem korter of stel hem anders.';
    if (e.status === 401) return 'Je bent niet meer ingelogd.';
    return 'Er ging iets mis bij de kaartassistent. Probeer het zo nog eens.';
  }
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'De kaartassistent antwoordt niet. Probeer het zo nog eens.';
  return 'Geen verbinding met de kaartassistent. Probeer het zo nog eens.';
}

/** an action as the API sends it: { name, args } */
function actionOf(a: unknown): AskAction | null {
  if (!a || typeof a !== 'object') return null;
  const { name, args } = a as { name?: unknown; args?: unknown };
  if (typeof name !== 'string') return null;
  return { name, args: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {} };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** the last six turns, as the map remembers them: questions, and per answer what the map did */
function history(messages: AskMessage[]): { role: 'user' | 'assistant'; text: string; actions?: AskAction[]; result?: string }[] {
  return messages.filter((m) => !m.failed).slice(-6).map((m) => (m.role === 'user'
    ? { role: 'user' as const, text: clip(m.text, 500) }
    : { role: 'assistant' as const, text: clip(m.text, 500), ...(m.actions?.length ? { actions: m.actions } : {}), ...(m.result ? { result: clip(m.result, 400) } : {}) }));
}

/** the state of the map the model may know: names and settings, no buildings */
function context(ctl: MapController, ui: UiState, messages: AskMessage[]) {
  return {
    mapset: ui.mapset?.name ?? null,
    layers: ctl.layerChoices,
    layer: ui.themeId || null,
    filter: ui.filter.conditions.length ? ui.filter.conditions : null,
    sim: ui.sim.mode,
    view: { zoom: Math.round(ctl.zoom * 10) / 10, is3d: !ui.flat },
    history: history(messages),
  };
}

/** a count in a Dutch sentence, the number in front set apart: "312 van 4.210 panden in beeld voldoen: …" */
function countSentence(c: ReturnType<MapController['count']>): { strong: string; rest: string } {
  if (!c.loaded) return { strong: '', rest: 'Er zijn nog geen panden in beeld geladen. Zoom in tot op buurtniveau en vraag het opnieuw.' };
  const what = c.labels.join(' · ');
  if (!what) return { strong: nf.format(c.total), rest: ` panden in beeld.` };
  if (c.matched === 0) return { strong: 'Geen', rest: ` van de ${nf.format(c.total)} panden in beeld voldoet: ${what}` };
  return { strong: nf.format(c.matched), rest: ` van ${nf.format(c.total)} panden in beeld ${c.matched === 1 ? 'voldoet' : 'voldoen'}: ${what}` };
}

/** an address, postcode, place or BAG number, found the way the search box finds it */
async function place(query: string, near: { lon: number; lat: number }, select: boolean) {
  const id = bagId(query);
  if (id) {
    const t = await resolveId(id);
    return t ? { target: { ...t, buildingId: select ? t.buildingId : undefined }, label: t.label } : null;
  }
  const hits = await suggest(query, near);
  if (!hits.length) return null;
  const t = await resolve(hits[0].id);
  return t ? { target: { ...t, buildingId: select ? t.buildingId : undefined }, label: hits[0].label } : null;
}

const SIM_NAME: Record<SimMode, string> = { off: 'uit', under: 'Grondwater', sink: 'Bodemdaling', flood: 'Hoosbui' };
const SIM_RANGE = { under: { key: 'water', min: -100, max: 50, step: 5 }, sink: { key: 'year', min: NOW_YEAR, max: LAST_YEAR, step: 1 }, flood: { key: 'flood', min: 0, max: 80, step: 5 } } as const;
const VIEW_DONE: Record<string, string> = { zoom_in: 'Ingezoomd', zoom_out: 'Uitgezoomd', '3d': '3D-weergave', '2d': '2D-weergave', look_around: 'Rondkijken' };

/** ask the map: the question goes to the API, the answer's actions are run, and the answer is added to the conversation */
export async function ask(ctl: MapController, ui: UiState, question: string): Promise<void> {
  const q = question.trim().slice(0, 500);
  const state = ui.ask;
  if (!q || state.busy) return;
  const body = { question: q, context: context(ctl, ui, state.messages) };
  state.messages.push({ id: nextId++, role: 'user', text: q });
  const asked = state.messages[state.messages.length - 1];
  state.busy = true;
  state.error = '';
  let res: AskResponse;
  try {
    res = await api<AskResponse>('map/ask', { method: 'POST', body, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    asked.failed = true;
    state.error = errorText(e);
    state.busy = false;
    return;
  }
  const actions = (Array.isArray(res?.actions) ? res.actions : []).map(actionOf).filter((a): a is AskAction => a !== null);
  const reply = typeof res?.reply === 'string' ? res.reply.trim() : '';
  const answer: AskMessage = { id: nextId++, role: 'assistant', text: reply, answers: [], done: [], actions };
  try {
    await run(ctl, ui, actions, answer, q);
  } catch (e) {
    console.error(e);
    answer.done!.push('Niet alles kon op de kaart worden uitgevoerd.');
  }
  if (!answer.text && !answer.answers!.length && !answer.done!.length && !answer.breakdown) {
    answer.text = (res?.dropped ?? 0) > 0 ? 'Dat kan de kaart (nog) niet laten zien.'
      : 'Daar heb ik geen antwoord op. Vraag iets over wat de kaart laat zien, zoals een funderingstype, bouwjaar of risico.';
  }
  const split = answer.breakdown ? `${answer.breakdown.title}: ${answer.breakdown.rows.map((r) => `${r.name} ${r.count}`).join(', ')}` : '';
  answer.result = [...answer.answers!.map((a) => `${a.strong}${a.rest}`), split, ...answer.done!].filter(Boolean).join(' · ');
  state.messages.push(answer);
  state.busy = false;
}

/** the actions, one after the other; what each did goes into the answer */
async function run(ctl: MapController, ui: UiState, actions: AskAction[], answer: AskMessage, question: string) {
  const done = answer.done!;
  for (const { name, args } of actions) {
    switch (name) {
      case 'go_to': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) break;
        const found = await place(query, ctl.centre, args.select === true).catch(() => null);
        if (!found) { done.push(`Niet gevonden: ${clip(query, 80)}`); break; }
        ctl.goTo(found.target);
        if (found.target.buildingId) answer.building = true;
        done.push(`Naar ${found.label}`);
        await ctl.settled();
        break;
      }
      case 'set_layer': {
        const shown = typeof args.layer_id === 'string' ? ctl.showLayer(args.layer_id) : null;
        done.push(shown ? `Kaartlaag: ${shown}` : 'Die kaartlaag is er niet in deze kaartbundel.');
        break;
      }
      case 'set_filter': {
        const kept = ctl.setFilter((Array.isArray(args.conditions) ? args.conditions : []) as Condition[], args.match === 'any' ? 'any' : 'all');
        if (!kept.length) { ctl.clearFilter(); done.push('Dit filter kon de kaart niet toepassen.'); break; }
        await ctl.settled();
        const c = ctl.count();
        // how many pass, written by the map; the chips say the rest
        if (c.loaded) { answer.answers!.push(countSentence(c)); done.push('Filter op de kaart gezet'); }
        else done.push(`Filter: ${ui.filter.chips.join(ui.filter.match === 'any' ? ' of ' : ' · ')}`);
        break;
      }
      case 'clear_filter':
        ctl.clearFilter();
        done.push('Filter gewist');
        break;
      case 'count': {
        await ctl.settled();
        const by = typeof args.group_by === 'string' && Object.hasOwn(FIELDS, args.group_by) ? (args.group_by as Field) : undefined;
        const c = ctl.count((Array.isArray(args.conditions) ? args.conditions : []) as Condition[], by);
        answer.answers!.push(countSentence(c));
        if (by && c.loaded && c.matched) {
          answer.breakdown = {
            title: `Per ${FIELDS[by].name}`,
            rows: c.groups.map((g) => ({ name: g.name.charAt(0).toUpperCase() + g.name.slice(1), count: nf.format(g.count), share: g.count / c.matched })),
          };
        }
        break;
      }
      case 'set_sim': {
        const mode = (['off', 'under', 'sink', 'flood'] as const).find((m) => m === args.mode);
        if (!mode) break;
        if (mode !== 'off' && !ui.simHere) {
          done.push('“Wat als” is er niet in een openbare kaartbundel.');
          // the reply announced only this: it would say the opposite of the line under it
          if (actions.every((a) => a.name === 'set_sim')) answer.text = '';
          break;
        }
        if (mode !== 'off' && ui.flat) { done.push('“Wat als” werkt in de 3D-weergave: zet 3D-panden aan.'); break; }
        if (mode !== 'off' && !(await ctl.ready3d())) { done.push('“Wat als” kon niet starten: de 3D-weergave is er nog niet.'); break; }
        // a rain event the question names ("eens per 100 jaar") is chosen as it is: the answer knows centimetres only
        const event = mode === 'flood' ? rainIn(question) : null;
        if (event) {
          ctl.setRain(event);
          if (actions.every((a) => a.name === 'set_sim')) answer.text = '';
        }
        ctl.setSim(mode);
        let detail = mode === 'flood' && rainOf(ui.sim.rain) ? `, ${simLabel('flood', ui.sim).replace('Hoosbui, ', '')}` : '';
        if (mode !== 'off' && !event && typeof args.value === 'number' && Number.isFinite(args.value)) {
          const r = SIM_RANGE[mode];
          const v = Math.min(r.max, Math.max(r.min, Math.round(args.value / r.step) * r.step));
          ctl.setSimValue(r.key, v);
          detail = mode === 'sink' ? `, ${v}` : mode === 'under' ? `, ${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} cm` : `, ${v} cm water`;
        }
        done.push(mode === 'off' ? '“Wat als” uit' : `Wat als: ${SIM_NAME[mode]}${detail}`);
        break;
      }
      case 'view': {
        const a = String(args.action ?? '');
        if (a === 'zoom_in' || a === 'zoom_out') ctl.zoomBy(a === 'zoom_in' ? 1 : -1);
        else if (a === '3d' || a === '2d') { ctl.setView(a === '2d'); if (a === '3d') await ctl.ready3d(); }
        else if (a === 'look_around') { if (!ui.orbiting) ctl.toggleOrbit(); }
        else break;
        done.push(VIEW_DONE[a]);
        break;
      }
      case 'ask_back':
        if (typeof args.question === 'string' && args.question.trim()) {
          answer.text = [answer.text, args.question.trim()].filter(Boolean).join(' ');
          answer.askBack = true;
        }
        break;
    }
  }
}
