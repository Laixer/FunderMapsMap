// An organisation's own assessment of a building, next to the model's risk-indicatie (FunderMapsStudio #169): its own
// letter and its reason. The API answers one entry per organisation of the user whose area holds the building, and
// nothing for everybody else; it is not a billed call and it never carries a value of the model.
import { api } from './client';

export const LETTERS = ['a', 'b', 'c', 'd', 'e'] as const;
export type Letter = (typeof LETTERS)[number];
export const REASON_MIN = 10;
export const REASON_MAX = 2000;

export interface Assessment { risk: Letter; reason: string; createdAt: string; by: string | null }
export interface OwnAssessment {
  organization: { id: string; name: string };
  /** this user may write (or withdraw) the organisation's assessment */
  mayWrite: boolean;
  current: Assessment | null;
}

const isLetter = (v: unknown): v is Letter => (LETTERS as readonly unknown[]).includes(v);

/** one entry as the API sent it; null for anything that is not one (an entry is never half shown) */
function entry(x: unknown): OwnAssessment | null {
  const e = x as { organization?: { id?: unknown; name?: unknown }; may_write?: unknown; current?: { risk?: unknown; reason?: unknown; created_at?: unknown; by?: unknown } | null } | null;
  if (!e || typeof e.organization?.id !== 'string' || typeof e.organization.name !== 'string') return null;
  const c = e.current;
  const current = c && isLetter(c.risk) && typeof c.reason === 'string' && typeof c.created_at === 'string'
    ? { risk: c.risk, reason: c.reason, createdAt: c.created_at, by: typeof c.by === 'string' && c.by ? c.by : null }
    : null;
  return { organization: { id: e.organization.id, name: e.organization.name }, mayWrite: e.may_write === true, current };
}

/** [] for most users, and for an API that does not have this yet: the panel is then as it was */
export async function loadAssessments(pand: string, signal?: AbortSignal): Promise<OwnAssessment[]> {
  try {
    const list = await api<unknown>(`assessment/NL.IMBAG.PAND.${pand}`, { signal, quiet401: true });
    return Array.isArray(list) ? list.map(entry).filter((e): e is OwnAssessment => e !== null) : [];
  } catch {
    return [];
  }
}

/** write the organisation's assessment (risk null: withdraw it); answers the entry as it is now */
export async function writeAssessment(pand: string, organizationId: string, risk: Letter | null, reason: string): Promise<OwnAssessment> {
  const res = await api<unknown>(`assessment/NL.IMBAG.PAND.${pand}`, { method: 'POST', body: { organization_id: organizationId, risk, reason } });
  const e = entry(res);
  if (!e) throw new Error('assessment: an answer that could not be read');
  return e;
}
