// The registered energy label of a building (FunderMapsStudio #265), worded by the API: names with values, sentences
// and the source. The API answers null when it does not offer this, and the panel then shows nothing at all. Not a
// billed call. The letter is never drawn as a coloured tile: A to E on a colour is the foundation risk here.
import { api } from './client';

export interface EnergyLabel { rows: [string, string][]; notes: string[]; source: string }

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** null for no answer, a failed one, and anything that is not one (never half shown, never without its source) */
export async function loadEnergyLabel(pand: string, signal?: AbortSignal): Promise<EnergyLabel | null> {
  try {
    const e = await api<Partial<EnergyLabel> | null>(`product/NL.IMBAG.PAND.${pand}/energy-label`, { signal, quiet401: true });
    if (!e || !isText(e.source) || !Array.isArray(e.rows) || !e.rows.length || !Array.isArray(e.notes)) return null;
    if (!e.rows.every((r) => Array.isArray(r) && r.length === 2 && r.every(isText)) || !e.notes.every(isText)) return null;
    return { rows: e.rows, notes: e.notes, source: e.source };
  } catch {
    return null;
  }
}
