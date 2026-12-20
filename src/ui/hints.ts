// First-time hints: one short line beside a new feature, shown once per browser and one at a time (components/Hint.vue
// shows them). A hint points at the element marked data-hint="<id>" (the first one on screen: a computer's button or a
// phone's twin) and is gone for good after "Begrepen", × or Esc, a click on that element, or once `used` holds.
// A new hint: one line below, and data-hint="<id>" on what it explains.
import type { UiState } from '@/map/controller';

export interface HintDef {
  id: string;
  /** the feature's name, over the sentence */
  title: string;
  /** one short sentence */
  text: string;
  /** on a phone, when it has to say where to look (the hint is a strip along the bottom there) */
  phone?: string;
  /**
   * where the hint stands beside the element on a computer; 'right': right of the panel the element is in, over the map
   * (below the element when the window has no room there)
   */
  side: 'above' | 'below' | 'right';
  /** the feature was used another way than a click on its element (a key, a link): the hint is done */
  used?: (ui: UiState) => boolean;
}

/** in the order they are offered */
export const HINTS: HintDef[] = [
  { id: 'ask', title: 'Vraag de kaart', side: 'below', text: 'Typ in gewone taal wat je wilt zien of tellen; de kaart filtert en telt zelf.', phone: 'Tik rechtsboven op het tekstballonnetje en typ in gewone taal wat je wilt zien.', used: (ui) => ui.ask.open },
  { id: 'sim', title: 'Wat als', side: 'right', text: 'Kies hier en zie wat zakkend grondwater, bodemdaling of een hoosbui met de panden doet.', phone: 'Kies in het paneel onder “Wat als” en zie wat zakkend grondwater, bodemdaling of een hoosbui met de panden doet.', used: (ui) => ui.sim.mode !== 'off' },
];

const KEY = 'fm-hint-';
/** for this visit too, when the browser keeps nothing (private mode) */
const retired = new Set<string>();

export function hintSeen(id: string): boolean {
  if (retired.has(id)) return true;
  try { return localStorage.getItem(KEY + id) !== null; } catch { return false; }
}

export function retireHint(id: string) {
  retired.add(id);
  try { localStorage.setItem(KEY + id, new Date().toISOString().slice(0, 10)); } catch { /* private mode */ }
}
