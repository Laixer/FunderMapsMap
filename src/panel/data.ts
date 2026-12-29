// Everything the building panel shows, from the API's customer part with the login cookie. The five loads run
// together; the panel shows as soon as the place and the analysis are in. The analysis and statistics calls are the
// billed ones, exactly as in the current map app.
import { reactive } from 'vue';
import { loadAssessments, writeAssessment, type Letter, type OwnAssessment } from '@/api/assessment';
import { addAction, addStatus, loadFollowUps, type FollowUps, type Kind, type NewStatus } from '@/api/actions';
import { api, ApiError } from '@/api/client';
import { API, MELDEN } from '@/config';
import type { Row } from './fields';

export interface Place {
  building_id?: string; street?: string | null; building_number?: string | null; postal_code?: string | null; city?: string | null;
  neighborhood_name?: string | null; neighborhood_external_id?: string | null; district_name?: string | null; district_external_id?: string | null;
  municipality_name?: string | null; municipality_external_id?: string | null; state_name?: string | null; state_external_id?: string | null;
}
export interface Statistics {
  foundation_type_distribution?: { foundation_type: string; percentage: number }[];
  construction_year_distribution?: { year_from: number; count: number }[];
  foundation_risk_distribution?: { foundation_risk: string; percentage: number }[];
  total_incident_count?: { year: number; count: number }[]; municipality_incident_count?: { year: number; count: number }[];
  total_report_count?: { year: number; count: number }[]; municipality_report_count?: { year: number; count: number }[];
}
export interface Subsidence { velocity: number; mark_at: string }

export interface PanelData {
  pand: string;
  /** the place and the analysis are in (or one of them failed) */
  ready: boolean;
  failed: boolean;
  /** …because the building is not in the area of the user's organisation */
  outsideArea: boolean;
  place: Place | null;
  analysis: Row | null;
  /** undefined while loading, null when it failed */
  statistics: Statistics | null | undefined;
  subsidence: Subsidence[];
  /** false while the reports are loading */
  reportsReady: boolean;
  /** the reports could not be loaded: the empty lists then say nothing */
  reportsFailed: boolean;
  inquiries: Row[]; inquirySamples: Row[]; recoveries: Row[]; recoverySamples: Row[];
  /** the evidence of registered repairs, for the members of the organisation that owns the data; [] for everybody else */
  repairEvidence: RepairEvidence[];
  /** incidents (our own reports of damage) and meldingen (from the public form), newest first */
  incidents: Row[];
  /** the own assessments of the user's organisations for this building (FunderMapsStudio #169); [] for most users */
  assessments: OwnAssessment[];
  assessmentsReady: boolean;
  /** what the user's organisations do about this building (FunderMapsStudio #230); [] when their map does not hold it */
  followUps: FollowUps[];
}

/** `recovery_id` null: a repair of a part, or planned work, which is not among the building's recoveries */
export interface RepairEvidence { reference: string; recovery_id: number | null; method: string; extent: string; date: string | null; files: { id: number; name: string; kind: string }[] }

const isOutsideArea = (e: unknown) => e instanceof ApiError && e.status === 403 && (e.body as { code?: unknown } | null)?.code === 'outside_area';

/** id = the 16-digit pand number */
export function loadPanel(pand: string, signal: AbortSignal): PanelData {
  const id = `NL.IMBAG.PAND.${pand}`;
  const d = reactive<PanelData>({
    pand, ready: false, failed: false, outsideArea: false, place: null, analysis: null, statistics: undefined, subsidence: [], reportsReady: false, reportsFailed: false,
    inquiries: [], inquirySamples: [], recoveries: [], recoverySamples: [], repairEvidence: [], incidents: [], assessments: [], assessmentsReady: false, followUps: [],
  });
  const alive = () => !signal.aborted;
  const first = Promise.allSettled([
    api<Place>(`geocoder/building-info/${id}`, { signal }).then((p) => { d.place = p; }),
    api<Row>(`product/${id}/analysis`, { signal }).then((a) => { d.analysis = a; }, (e) => { d.outsideArea = isOutsideArea(e); throw e; }),
  ]).then((r) => { if (alive()) { d.failed = r.some((x) => x.status === 'rejected'); d.ready = true; } });
  void first;
  api<Statistics>(`product/${id}/statistics`, { signal }).then((s) => { d.statistics = s; }, () => { if (alive()) d.statistics = null; });
  api<Subsidence[]>(`product/${id}/subsidence/historic`, { signal }).then((s) => { d.subsidence = Array.isArray(s) ? s : []; }, () => undefined);
  // not a billed call, and [] for most users (and for an API that does not have it yet)
  void loadAssessments(pand, signal).then((list) => { if (alive()) { d.assessments = list; d.assessmentsReady = true; } });
  void loadFollowUps(pand, signal).then((list) => { if (alive()) d.followUps = list; });
  const byDate = (a: Row, b: Row) => String(b.create_date ?? '').localeCompare(String(a.create_date ?? ''));
  Promise.allSettled([
    api<{ incidents: Row[]; inquiries: Row[]; inquiry_samples: Row[]; recoveries: Row[]; recovery_samples: Row[]; repair_evidence?: RepairEvidence[] }>(`report/${id}`, { signal }),
    // meldingen from the public form; a failure here is "none", as in the current map app
    api<Row[]>(`incident/building/${id}?include=meldingen`, { signal }),
  ]).then(([report, meldingen]) => {
    if (!alive()) return;
    d.reportsFailed = report.status === 'rejected';
    if (report.status === 'fulfilled') {
      d.inquiries = report.value.inquiries ?? []; d.inquirySamples = report.value.inquiry_samples ?? [];
      d.recoveries = report.value.recoveries ?? []; d.recoverySamples = report.value.recovery_samples ?? [];
      d.repairEvidence = report.value.repair_evidence ?? [];
      d.incidents = (report.value.incidents ?? []).map((i) => ({ ...i, kind: 'incident' }));
    }
    if (meldingen.status === 'fulfilled' && Array.isArray(meldingen.value)) {
      d.incidents = [...d.incidents, ...meldingen.value.filter((m) => m.kind === 'melding' && m.topic)].sort(byDate);
    }
    d.reportsReady = true;
  });
  return d;
}

/** a short-lived link to the document of a rapportage or a recovery; null when there is none */
export async function documentLink(kind: 'inquiry' | 'recovery', id: unknown): Promise<string | null> {
  const res = await api<{ accessLink?: string }>(`${kind}/${id}/download`);
  return res?.accessLink || null;
}

/** a short-lived link to one piece of evidence of a registered repair */
export async function evidenceLink(file: number): Promise<string | null> {
  const res = await api<{ accessLink?: string }>(`recovery/evidence/${file}/download`);
  return res?.accessLink || null;
}

/** the PDF report of a building, made by the API (takes about ten seconds) */
/**
 * The melden form with this building filled in. `source=map` is the form's own tag for where a visit came from, so a
 * melding that started here can be told apart; it says nothing about who the visitor is.
 */
export const meldenLink = (pand: string) => `${MELDEN}/form/NL.IMBAG.PAND.${encodeURIComponent(pand)}?source=map`;

export async function pdfReport(pand: string): Promise<Blob> {
  const res = await fetch(`${API}/api/pdf/NL.IMBAG.PAND.${pand}`, { method: 'POST', credentials: 'include' });
  if (!res.ok) throw new Error(`pdf ${res.status}`);
  return res.blob();
}

/** "Straat 12" of an address id (public lookup); null when it cannot be found */
export async function addressLabel(addressId: unknown): Promise<string | null> {
  try {
    const a = await api<{ street?: string; building_number?: string }>(`geocoder/address/${addressId}`, { quiet401: true });
    return a?.street ? `${a.street} ${a.building_number ?? ''}`.trim() : null;
  } catch {
    return null;
  }
}

export function save(blob: Blob | string, filename: string) {
  const url = typeof blob === 'string' ? blob : URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  if (typeof blob === 'string') a.target = '_blank';
  document.body.append(a); a.click(); a.remove();
  if (typeof blob !== 'string') setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Write an organisation's own assessment of this building (risk null: withdraw it) and put the answer in the building's
 * own data. Tied to the data and not to the view: somebody who leaves the view while it is being saved still finds
 * the new assessment there, and a building opened meanwhile never gets another building's answer.
 */
export async function saveAssessment(d: PanelData, organizationId: string, risk: Letter | null, reason: string): Promise<void> {
  const entry = await writeAssessment(d.pand, organizationId, risk, reason);
  d.assessments = d.assessments.map((x) => (x.organization.id === entry.organization.id ? entry : x));
}

/** The building's own assessments again, for when ours turned out to be out of date. A failed load leaves them as they are. */
export async function reloadAssessments(d: PanelData): Promise<void> {
  const list = await loadAssessments(d.pand);
  if (list.length) d.assessments = list;
}

/** An organisation's new action on this building, and the next status of one: the answer goes into the building's own data, as above. */
export async function saveAction(d: PanelData, organizationId: string, kind: Kind, first: NewStatus): Promise<void> {
  putFollowUps(d, await addAction(d.pand, organizationId, kind, first));
}
export async function saveStatus(d: PanelData, organizationId: string, number: number, next: NewStatus): Promise<void> {
  putFollowUps(d, await addStatus(d.pand, organizationId, number, next));
}
function putFollowUps(d: PanelData, e: FollowUps) {
  d.followUps = d.followUps.map((x) => (x.organization.id === e.organization.id ? e : x));
}
