// The words of the follow-up actions (FunderMapsStudio #230), for the building panel and "Gebiedscijfers" alike.
import type { FollowUp, FollowUps, Kind, Status } from '@/api/actions';
import { ApiError } from '@/api/client';
import type { Row } from './fields';

export const KIND_LABEL: Record<Kind, string> = {
  vfo: 'Verkennend Funderingsonderzoek (VFO)',
  satellite_monitoring: 'Monitoring met satellietdata',
  repeat_vfo: 'Herhaling van het VFO',
  small_repair: 'Kleine herstelmaatregelen',
  full_repair: 'Volledig herstel',
  demolition_rebuild: 'Sloop en nieuwbouw',
  remaining_exploitation: 'Verkenning resterende exploitatieduur',
};
export const STATUS_LABEL: Record<Status, string> = { planned: 'Gepland', in_progress: 'In uitvoering', completed: 'Afgerond', cancelled: 'Geannuleerd' };
/** what the day of a status is */
export const DATE_LABEL: Record<Status, string> = { planned: 'Gepland op', in_progress: 'Gestart op', completed: 'Afgerond op', cancelled: 'Geannuleerd op' };

/** the status that usually comes after this one: what the form starts on */
export const NEXT: Record<Status, Status> = { planned: 'in_progress', in_progress: 'completed', completed: 'completed', cancelled: 'planned' };

/** today as a date field has it (YYYY-MM-DD, the visitor's own day) */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** "1 februari 2027" of a YYYY-MM-DD: a day, so no time zone may move it */
export const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
/** the day something was recorded, of a moment in time */
export const recorded = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

/** where an action stands, in a line: "Gepland op 1 februari 2027", or the bare status when no day was given */
export function standing(a: Pick<FollowUp, 'status' | 'events'>): string {
  const d = a.events[0]?.date;
  return d ? `${DATE_LABEL[a.status]} ${day(d)}` : STATUS_LABEL[a.status];
}

/** a building in class D or E: the worst of its four risks, as the analysis has them */
export function inClassDE(analysis: Row | null): boolean {
  return ['drystand_risk', 'dewatering_depth_risk', 'bio_infection_risk', 'unclassified_risk'].some((k) => analysis?.[k] === 'd' || analysis?.[k] === 'e');
}

/**
 * The organisations to show on this building: one that has actions there (the history stays, whatever the class is now),
 * and on a building in class D or E every one that may add one. An organisation with nothing there and no right to write
 * has nothing to show.
 */
export function shownOn(entries: FollowUps[], analysis: Row | null): FollowUps[] {
  const urgent = inClassDE(analysis);
  return entries.filter((e) => e.actions.length > 0 || (urgent && e.mayWrite));
}

/** why a write did not go through */
export function whyNot(e: unknown): string {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 403) return 'U mag voor dit pand geen acties vastleggen.';
  if (status === 404) return 'Deze actie is er niet meer. Laad de pagina opnieuw.';
  if (status === 400) return 'De actie is niet opgeslagen: controleer de datum en de toelichting.';
  return 'Het opslaan is niet gelukt. Probeer het later opnieuw.';
}
