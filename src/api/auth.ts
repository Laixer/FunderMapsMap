// The login itself: the API's Better Auth endpoints (/api/auth/*), as the current map app calls them. Every message a
// visitor sees is one of our own Dutch texts, never what the server sent (that is English, or an edge's HTML page).
import { API } from '@/config';

export const RESET_LINK_EXPIRED = 'Deze resetlink is ongeldig of verlopen. Vraag een nieuwe aan.';
export const NO_CONNECTION = 'Geen verbinding met FunderMaps. Probeer het opnieuw.';
/** a user of an organisation that logs in through its own account only, who tried a reset */
export const SSO_REQUIRED = 'Je organisatie logt in via SSO. Log in via je organisatie op de inlogpagina.';
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'Onjuist e-mailadres of wachtwoord.',
  INVALID_EMAIL: 'Vul een geldig e-mailadres in.',
  INVALID_TOKEN: RESET_LINK_EXPIRED,
  INVALID_PASSWORD: 'Het huidige wachtwoord klopt niet.',
  PASSWORD_TOO_SHORT: 'Het wachtwoord is te kort. Gebruik minimaal 8 tekens.',
  PASSWORD_TOO_LONG: 'Het wachtwoord is te lang.',
  SSO_REQUIRED,
};

export function failureMessage(status: number, code: unknown): string {
  return (typeof code === 'string' && MESSAGES[code])
    || (status === 429 && 'Te veel pogingen. Wacht even en probeer het opnieuw.')
    || 'Er ging iets mis. Probeer het later opnieuw.';
}

/** POST (or GET) /api/auth<path>. Throws an Error whose message can be shown as it is. */
async function call<T = unknown>(path: string, body?: Record<string, unknown>, method: 'GET' | 'POST' = 'POST', signal?: AbortSignal): Promise<T> {
  let res: Response;
  let text: string;
  try {
    // A POST always carries a JSON body, an empty one where there is nothing to say (sign-out): the API refuses a POST
    // without one (415), and the visitor would stay logged in.
    const post = method === 'POST';
    res = await fetch(`${API}/api/auth${path}`, {
      method, credentials: 'include', signal,
      headers: post ? { 'Content-Type': 'application/json' } : undefined,
      body: post ? JSON.stringify(body ?? {}) : undefined,
    });
    text = await res.text();
  } catch {
    throw new Error(NO_CONNECTION);
  }
  let payload: unknown = null;
  if (text) { try { payload = JSON.parse(text); } catch { payload = text; } }
  if (!res.ok) throw new Error(failureMessage(res.status, (payload as { code?: unknown } | null)?.code));
  return payload as T;
}

export interface SessionUser { id: string; email: string; name?: string | null }

export const login = (email: string, password: string) => call('/sign-in/email', { email, password }).then(() => undefined);

/** the session of this browser, or null for a guest (the API answers 200 either way); `signal` bounds the wait */
export async function getSession(signal?: AbortSignal): Promise<{ user: SessionUser } | null> {
  try {
    const res = await call<{ user?: SessionUser } | null>('/get-session', undefined, 'GET', signal);
    return res?.user ? { user: res.user } : null;
  } catch {
    return null;
  }
}

/** ends the session at the API, which clears the cookie; false when that did not work (still logged in) */
export async function signOut(): Promise<boolean> {
  try { await call('/sign-out'); return true; } catch { return false; }
}

/** `redirectTo` must be an origin the API trusts; the mail's link comes back here with ?token= */
export const requestPasswordReset = (email: string) =>
  call('/request-password-reset', { email, redirectTo: `${location.origin}/reset-password` }).then(() => undefined);

export const resetPassword = (token: string, newPassword: string) => call('/reset-password', { token, newPassword }).then(() => undefined);

export const changePassword = (currentPassword: string, newPassword: string) =>
  call('/change-password', { currentPassword, newPassword }).then(() => undefined);

// ---- logging in through the user's organisation (single sign-on, OpenID Connect): /api/auth/sso/* ----
/** how the organisation of an e-mail address logs in; the API answers by the address's domain alone */
export interface SsoOption { label: string; required: boolean; start: string }

/**
 * The organisation's own login for this address, or null where there is none. `callbackURL` is where a login through it
 * comes back to; the API refuses one it does not trust, and then the page offers no organisation login. Throws when the
 * API cannot be asked (no connection, too many questions).
 */
export async function ssoLookup(email: string, callbackURL: string, signal?: AbortSignal): Promise<SsoOption | null> {
  const r = await call<{ sso?: unknown; label?: unknown; required?: unknown; start?: unknown } | null>('/sso/lookup', { email, callbackURL }, 'POST', signal);
  if (r?.sso !== true || typeof r.label !== 'string' || !r.label.trim() || typeof r.start !== 'string') return null;
  return { label: r.label.trim(), required: r.required === true, start: r.start };
}

/**
 * Where the browser goes to log in through the organisation (a page load, never a fetch): the lookup's start address as
 * it is, `callbackURL` added only where it is missing, and the address for the organisation's login page to fill in.
 * Null unless it is the API's own.
 */
export function ssoStartUrl(start: string, callbackURL: string, email: string): string | null {
  try {
    const url = new URL(start, `${API}/`);
    if (url.origin !== new URL(API).origin) return null;
    if (!url.searchParams.has('callbackURL')) url.searchParams.set('callbackURL', callbackURL);
    if (email) url.searchParams.set('loginHint', email);
    return url.toString();
  } catch {
    return null;
  }
}

/** what comes back in ?sso_error=, in Dutch (the API's list); an unknown code is read as server_error */
const SSO_ERRORS: Record<string, string> = {
  not_available: 'Inloggen via je organisatie is niet (meer) beschikbaar. Log in met je wachtwoord of neem contact op met FunderMaps.',
  invalid_request: 'Er ging iets mis bij het starten van het inloggen. Probeer het opnieuw.',
  expired: 'Het inloggen is verlopen. Probeer het opnieuw.',
  cancelled: 'Je hebt het inloggen afgebroken.',
  provider_error: 'Je organisatie weigerde het inloggen. Probeer het opnieuw of neem contact op met je eigen IT-afdeling.',
  provider_unavailable: 'De inlogdienst van je organisatie is nu niet bereikbaar. Probeer het later opnieuw.',
  token_invalid: 'Het inloggen kon niet worden gecontroleerd. Probeer het opnieuw.',
  wrong_tenant: 'Dit account hoort niet bij de organisatie die SSO heeft ingesteld. Log in met het account van je werk.',
  email_missing: 'Je organisatie gaf geen e-mailadres door. Neem contact op met je eigen IT-afdeling.',
  email_unverified: 'Je e-mailadres is niet bevestigd bij je organisatie. Neem contact op met je eigen IT-afdeling.',
  email_domain: 'Dit e-mailadres hoort niet bij je organisatie. Log in met het account van je werk.',
  account_conflict: 'Er bestaat al een FunderMaps-account met dit e-mailadres dat niet via je organisatie kan inloggen. Neem contact op met FunderMaps.',
  not_a_member: 'Je account hoort niet (meer) bij deze organisatie. Neem contact op met FunderMaps.',
  account_blocked: 'Dit account is geblokkeerd. Neem contact op met FunderMaps.',
  server_error: 'Er ging iets mis bij het inloggen via je organisatie. Probeer het later opnieuw.',
};
export const ssoErrorMessage = (code: string) => SSO_ERRORS[code] ?? SSO_ERRORS.server_error;

/**
 * Where a login may send the visitor on: this map, or another FunderMaps app. The login page must not be usable as an
 * open redirector.
 */
export function safeRedirect(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, location.origin);
    const own = url.origin === location.origin;
    const fundermaps = url.protocol === 'https:' && /(^|\.)fundermaps\.com$/.test(url.hostname);
    return own || fundermaps ? url.toString() : null;
  } catch {
    return null;
  }
}
