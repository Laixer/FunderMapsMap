// The follow-up actions an organisation takes on a building, mostly a hotspot (FunderMapsStudio #230): what it will do,
// where that stands, and how it got there. The API answers for the user's own organisations only, for buildings inside
// their own map, and only with a login; `mayWrite` says whether this user may add an action and change its status. A
// status is never rewritten: a change is one more event. An action is named by its number on the building.
import { ApiError, api } from './client';

export const KINDS = ['vfo', 'satellite_monitoring', 'repeat_vfo', 'small_repair', 'full_repair', 'demolition_rebuild', 'remaining_exploitation'] as const;
export type Kind = (typeof KINDS)[number];
export const STATUSES = ['planned', 'in_progress', 'completed', 'cancelled'] as const;
export type Status = (typeof STATUSES)[number];
export const NOTE_MAX = 2000;

export interface ActionEvent { status: Status; date: string | null; note: string | null; createdAt: string; by: string | null }
export interface FollowUp {
  number: number; kind: Kind; status: Status; createdAt: string; by: string | null;
  /** every status it had, newest first */
  events: ActionEvent[];
}
/** an organisation of the user whose map holds the building, with its actions there (newest first) */
export interface FollowUps { organization: { id: string; name: string }; mayWrite: boolean; actions: FollowUp[] }
/** what the form gives: an action's first status, or its next one */
export interface NewStatus { status: Status; date: string | null; note: string | null }

export interface AreaBuilding { pand: string; address: string | null }
export type AreaAction = AreaBuilding & FollowUp;
export type OpenHotspot = AreaBuilding & { class: 'D' | 'E' };
export interface Counts { planned: number; inProgress: number; completed: number; cancelled: number; hotspotsWithAction: number }
/** which buildings: an area of the organisation's own map ('fence' = all of it), and with `portfolio` only its own */
export interface AreaChoice { org: string; area: string; portfolio: boolean }

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const among = <T extends string>(all: readonly T[], v: unknown): v is T => (all as readonly unknown[]).includes(v);
const list = <T>(v: unknown, f: (x: any) => T | null): T[] => (Array.isArray(v) ? v.map(f).filter((x): x is T => x !== null) : []);

/** one action as the API sent it; null for one this map does not know (it is never half shown) */
function followUp(x: any): FollowUp | null {
  if (!x || !Number.isInteger(x.number) || !among(KINDS, x.kind) || !among(STATUSES, x.status) || typeof x.created_at !== 'string') return null;
  return {
    number: x.number, kind: x.kind, status: x.status, createdAt: x.created_at, by: text(x.by),
    events: list(x.events, (e) => (e && among(STATUSES, e.status) && typeof e.created_at === 'string'
      ? { status: e.status, date: text(e.date), note: text(e.note), createdAt: e.created_at, by: text(e.by) } : null)),
  };
}
function entry(x: any): FollowUps | null {
  if (!x || typeof x.organization?.id !== 'string' || typeof x.organization.name !== 'string') return null;
  return { organization: { id: x.organization.id, name: x.organization.name }, mayWrite: x.may_write === true, actions: list(x.actions, followUp) };
}
function building(x: any): AreaBuilding | null {
  const pand = typeof x?.building_id === 'string' ? x.building_id.slice(-16) : '';
  if (!/^\d{16}$/.test(pand)) return null;
  const a = x.address;
  return { pand, address: a?.street && a?.city ? `${a.street} ${a.building_number ?? ''}`.trim() + `, ${a.city}` : null };
}

/** the actions on a building; [] for a user whose organisation's map does not hold it, and for an API without the route */
export async function loadFollowUps(pand: string, signal?: AbortSignal): Promise<FollowUps[]> {
  try {
    return list(await api<unknown>(`map/actions/building/NL.IMBAG.PAND.${pand}`, { signal, quiet401: true }), entry);
  } catch {
    return [];
  }
}

function answered(res: unknown): FollowUps {
  const e = entry(res);
  if (!e) throw new Error('actions: an answer that could not be read');
  return e;
}
/** a new action on the building; answers the organisation's actions there as they are now */
export async function addAction(pand: string, org: string, kind: Kind, first: NewStatus): Promise<FollowUps> {
  return answered(await api<unknown>(`map/actions/building/NL.IMBAG.PAND.${pand}`, { method: 'POST', body: { organization_id: org, kind, ...first } }));
}
/** the next status of an action; answers as above */
export async function addStatus(pand: string, org: string, number: number, next: NewStatus): Promise<FollowUps> {
  return answered(await api<unknown>(`map/actions/building/NL.IMBAG.PAND.${pand}/${number}/status`, { method: 'POST', body: { organization_id: org, ...next } }));
}

function query(a: AreaChoice, offset: number, status?: Status | ''): string {
  const q = new URLSearchParams({ org: a.org, area: a.area });
  if (a.portfolio) q.set('portfolio', '1');
  if (status) q.set('status', status);
  if (offset) q.set('offset', String(offset));
  return q.toString();
}

export interface AreaActions { mayWrite: boolean; counts: Counts; limit: number; actions: AreaAction[] }
/** a page of the organisation's actions in an area, the last changed first; null: an API without the route */
export async function areaActions(a: AreaChoice, status: Status | '', offset: number, signal?: AbortSignal): Promise<AreaActions | null> {
  try {
    const r = await api<any>(`map/actions?${query(a, offset, status)}`, { signal });
    const c = r?.counts;
    return {
      mayWrite: r?.may_write === true,
      counts: { planned: count(c?.planned), inProgress: count(c?.in_progress), completed: count(c?.completed), cancelled: count(c?.cancelled), hotspotsWithAction: count(c?.hotspots_with_action) },
      limit: count(r?.limit) || 25,
      actions: list(r?.actions, (x) => { const b = building(x), f = followUp(x); return b && f ? { ...b, ...f } : null; }),
    };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** a page of the hotspots in an area that have no action yet, class E first */
export async function openHotspots(a: AreaChoice, offset: number, signal?: AbortSignal): Promise<{ total: number | null; hotspots: OpenHotspot[] }> {
  const r = await api<any>(`map/actions/hotspots?${query(a, offset)}`, { signal });
  return {
    total: typeof r?.total === 'number' ? r.total : null,
    hotspots: list(r?.hotspots, (x) => { const b = building(x); return b && (x.class === 'D' || x.class === 'E') ? { ...b, class: x.class } : null; }),
  };
}
