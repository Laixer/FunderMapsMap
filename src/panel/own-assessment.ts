// When an organisation's own assessment (FunderMapsStudio #169) is more favourable than what FunderMaps holds of the
// building itself, the panel says so: research, a QuickScan or herstel of this very building is evidence, and the
// organisation should know it is going against it. An estimate (the bouwblok, the model, the build year) is not:
// local knowledge is exactly what it lacks. The letters and their sources come with the analysis the panel already
// has (`explanation`); nothing is asked again and nothing is re-derived.
import { LETTERS, type Letter } from '@/api/assessment';
import { enumLabel, type Row } from './fields';

/** what counts as our own record of the building, strongest first, and how the warning names it */
const OWN_RECORD: [string, string][] = [
  ['override', 'een met de hand vastgesteld risico voor dit pand'],
  ['research', 'onderzoek aan dit pand'],
  ['herstel', 'funderingsherstel aan dit pand'],
  ['quickscan', 'een Verkennend Funderingsonderzoek van dit pand'],
];
const rank = (l: unknown) => (LETTERS as readonly unknown[]).indexOf(l);

/** the worst letter that rests on a record of the building itself, and which record; null when there is none */
export function ownRecord(analysis: Row | null): { letter: Letter; what: string } | null {
  const e = analysis?.explanation as { risks?: { risk?: unknown; source?: unknown }[] } | null | undefined;
  if (!e || !Array.isArray(e.risks)) return null;
  let found: { letter: Letter; what: string; strength: number } | null = null;
  for (const r of e.risks) {
    const strength = OWN_RECORD.findIndex(([source]) => source === r.source);
    if (strength < 0 || rank(r.risk) < 0) continue;
    if (!found || rank(r.risk) > rank(found.letter) || (rank(r.risk) === rank(found.letter) && strength < found.strength)) {
      found = { letter: r.risk as Letter, what: OWN_RECORD[strength]![1], strength };
    }
  }
  return found && { letter: found.letter, what: found.what };
}

/** the warning for this letter, or null: only when the letter is more favourable than our own record of the building */
export function warningFor(letter: Letter | null, analysis: Row | null): string | null {
  const record = ownRecord(analysis);
  if (!letter || !record || rank(letter) >= rank(record.letter)) return null;
  return `FunderMaps heeft ${record.what} dat uitkomt op ${enumLabel('FoundationRisk', record.letter)}. Dit oordeel is gunstiger: het werkelijke risico kan hoger zijn dan dit oordeel aangeeft.`;
}

/** "A (Geen risico)" → the words alone, for beside the letter */
export const riskWords = (letter: Letter) => enumLabel('FoundationRisk', letter).replace(/^[A-E] \((.*)\)$/, '$1');
