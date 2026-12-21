<script setup lang="ts">
// The login pages, as the current map app has them: /login, /forgot-password, /reset-password and /account
// (passkeys, sign-out). Loaded only when one of them is asked for. A full page load brings the visitor back to the
// map, so nothing of a session is left in memory on the way in or out.
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  addPasskey, deletePasskey, getSession, listPasskeys, login, loginWithPasskey, passkeysSupported, requestPasswordReset,
  resetPassword, safeRedirect, signOut, ssoErrorMessage, ssoLookup, ssoStartUrl, AuthError, RESET_LINK_EXPIRED,
  SessionExpiredError, SSO_REQUIRED, type Passkey, type SessionUser, type SsoOption,
} from '@/api/auth';
import { CONTACT_EMAIL, PUBLIC_MAPS } from '@/config';

const props = defineProps<{ page: 'login' | 'forgot-password' | 'reset-password' | 'account' }>();
const query = new URLSearchParams(location.search);
// A login through the organisation that failed comes back here with ?sso_error=: the address and the page the visitor
// wanted are kept in this tab for that, while the organisation's login runs (at most 15 minutes).
const SSO_RETURN = 'fundermaps-login:sso';
const ssoError = props.page === 'login' ? query.get('sso_error') : null;
const ssoReturn = ((): { email?: string; redirect?: string | null } | null => {
  try {
    const raw = sessionStorage.getItem(SSO_RETURN);
    if (props.page === 'login') sessionStorage.removeItem(SSO_RETURN);
    const r = raw ? JSON.parse(raw) : null;
    return ssoError && r && Date.now() - Number(r.at) < 15 * 60_000 ? r : null;
  } catch {
    return null;
  }
})();
const redirect = query.get('redirect') ?? ssoReturn?.redirect ?? null;
const withRedirect = (path: string) => (redirect ? `${path}?redirect=${encodeURIComponent(redirect)}` : path);
/** where a login sends the visitor on: the page they wanted, or the map */
const destination = safeRedirect(redirect) ?? `${location.origin}/`;
const onward = () => location.assign(destination);

const email = ref('');
const password = ref('');
const repeat = ref('');
const error = ref<string | null>(null);
const done = ref(false);
const busy = ref(false);
const passkeyBusy = ref(false);
const canPasskey = passkeysSupported();
// the same request for access as on fundermaps.com/demo
const accessMail = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Toegang FunderMaps')}`;
const title = computed(() => ({ login: 'Inloggen', 'forgot-password': 'Wachtwoord vergeten', 'reset-password': 'Nieuw wachtwoord', account: 'Account' })[props.page]);

// ---- login ----
// A tab is sent on at most once a minute: when the map and this page disagree about the session they would otherwise
// send each other round. When storage does not work the form is shown.
const FORWARDED = 'fundermaps-login:forwarded';
function forwardOnce(): boolean {
  try {
    const at = Number(sessionStorage.getItem(FORWARDED) ?? 0);
    if (Date.now() - at < 60_000) return false;
    sessionStorage.setItem(FORWARDED, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}
const showForm = ref(props.page !== 'login' && props.page !== 'account');

async function onLogin() {
  if (busy.value) return;
  busy.value = true;
  try { await login(email.value.trim(), password.value); onward(); }
  catch (e) {
    error.value = (e as Error).message;
    // the API's answer is the same for an organisation that logs in through SSO only; the lookup (when it could not be
    // asked before) is what tells the page to offer that
    await lookup(true);
    busy.value = false;
  }
}

/** a passkey's refusal in the form's alert; "your organisation logs in through SSO" brings its button along where the API knows it */
async function refused(e: unknown) {
  if (!(e instanceof AuthError && e.code === 'SSO_REQUIRED')) { error.value = (e as Error).message; return; }
  await lookup(true);
  error.value = sso.value
    ? `Je organisatie logt in via SSO. Gebruik de knop ‘Inloggen via ${sso.value.label}’.`
    : 'Je organisatie logt in via SSO, met het e-mailadres van je werk. Lukt dat niet, neem dan contact op met FunderMaps.';
}

// ---- logging in through the organisation (SSO) ----
// The e-mail address comes first: once it is filled in (leaving the field, Enter, "Doorgaan") the API is asked whether
// its domain belongs to an organisation with its own login. The answer is the same for every address of a domain, so the
// page says nothing about whether an account exists. When the API cannot be asked, the form stays as it is.
const emailInput = ref<HTMLInputElement | null>(null);
const passwordInput = ref<HTMLInputElement | null>(null);
const ssoButton = ref<HTMLButtonElement | null>(null);
/** the answer for the domain in `answered`: the organisation's login, or null for none */
const sso = ref<SsoOption | null>(null);
const answered = ref<string | null>(null);
const looking = ref(false);
/** the visitor asked for the organisation's login with the link under the form */
const asked = ref(false);
const leaving = ref(false);
const domainOf = (address: string) => /^[^\s@]+@([^\s@]+\.[^\s@.]+)$/.exec(address.trim())?.[1].toLowerCase() ?? null;
const answers = new Map<string, SsoOption | null>();
/** domains the API could not be asked about: asked again only when the visitor asks (Enter, "Doorgaan", the link) */
const failed = new Set<string>();
let inflight: { domain: string; promise: Promise<void>; ctl: AbortController } | null = null;

/** asks the API about the address's domain (once per domain); a failure leaves the form as it was */
function lookup(again = false): Promise<void> {
  const domain = domainOf(email.value);
  if (!domain || domain === answered.value || (failed.has(domain) && !again)) return Promise.resolve();
  if (answers.has(domain)) { answer(domain, answers.get(domain)!); return Promise.resolve(); }
  if (inflight?.domain === domain) return inflight.promise;
  inflight?.ctl.abort();
  const ctl = new AbortController();
  looking.value = true;
  const promise = ssoLookup(email.value.trim(), destination, ctl.signal).then(
    (found) => { answers.set(domain, found); if (domainOf(email.value) === domain) answer(domain, found); },
    () => { if (!ctl.signal.aborted) { failed.add(domain); asked.value = false; } },
  ).finally(() => { if (inflight?.ctl === ctl) { inflight = null; looking.value = false; } });
  inflight = { domain, promise, ctl };
  return promise;
}

function answer(domain: string, found: SsoOption | null) {
  const before = document.activeElement;
  answered.value = domain;
  sso.value = found;
  // the field that had the focus is gone (only the organisation's login): on to its button
  void nextTick(() => { if (found && before && !before.isConnected) ssoButton.value?.focus(); });
}

// another domain typed in: the answer was for the old one
watch(email, (value) => {
  const domain = domainOf(value);
  if (answered.value && domain !== answered.value) { answered.value = null; sso.value = null; }
  if (inflight && inflight.domain !== domain) { inflight.ctl.abort(); inflight = null; looking.value = false; }
});

/** Enter in the e-mail field: ask first; then on to the organisation's button, the password, or the login itself */
async function onEmailEnter(e: KeyboardEvent) {
  const domain = domainOf(email.value);
  if (!domain || e.isComposing) return;
  e.preventDefault();
  const fresh = domain !== answered.value;
  await lookup(true);
  if (domainOf(email.value) !== domain) return;
  await nextTick();
  if (sso.value) {
    if (!fresh && sso.value.required) startSso();
    else ssoButton.value?.focus();
  } else if (asked.value && answered.value) {
    // the answer "none" shows under the field; the focus stays where the visitor is
  } else if (password.value) void onLogin();
  else passwordInput.value?.focus();
}

/** "Doorgaan" and the link under the form */
async function onAskSso() {
  asked.value = true;
  error.value = null;
  if (!domainOf(email.value)) { emailInput.value?.focus(); return; }
  await lookup(true);
  await nextTick();
  if (sso.value) ssoButton.value?.focus();
}

function startSso() {
  if (!sso.value || leaving.value) return;
  const to = ssoStartUrl(sso.value.start, destination, email.value.trim());
  if (!to) return;
  try { sessionStorage.setItem(SSO_RETURN, JSON.stringify({ email: email.value.trim(), redirect, at: Date.now() })); } catch { /* not kept: fine */ }
  error.value = null;
  leaving.value = true;
  location.assign(to);
}
// back from the organisation's page with the browser's back button: the page as it was, the button usable again
const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) leaving.value = false; };
onUnmounted(() => window.removeEventListener('pageshow', onPageShow));

const NO_SSO = 'Voor dit e-mailadres is geen inloggen via de organisatie ingesteld.';
/** what a screen reader hears when the answer comes */
const ssoStatus = computed(() => {
  if (sso.value) return sso.value.required ? `Je organisatie logt in via ${sso.value.label}.` : `Je kunt ook inloggen via ${sso.value.label}.`;
  return asked.value && answered.value ? NO_SSO : '';
});

/** a part on its way out is no longer there for the keyboard or a screen reader */
const leaveInert = (el: Element) => { (el as HTMLElement).inert = true; };

function onSubmit() {
  if (sso.value?.required) startSso();
  else void onLogin();
}

async function onPasskey(autoFill = false) {
  if (!autoFill) { if (passkeyBusy.value) return; passkeyBusy.value = true; }
  try { if (await loginWithPasskey({ autoFill })) onward(); }
  catch (e) { if (!autoFill || (e instanceof AuthError && e.code === 'SSO_REQUIRED')) await refused(e); }
  finally { if (!autoFill) passkeyBusy.value = false; }
}

// ---- forgot / reset ----
async function onForgot() {
  if (busy.value) return;
  busy.value = true;
  try { await requestPasswordReset(email.value.trim()); done.value = true; error.value = null; }
  catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}

const token = query.get('token');
async function onReset() {
  if (busy.value) return;
  if (password.value !== repeat.value) { error.value = 'Wachtwoorden komen niet overeen.'; return; }
  busy.value = true;
  try { await resetPassword(token!, password.value); done.value = true; error.value = null; }
  catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}

// ---- account ----
const user = ref<SessionUser | null>(null);
const passkeys = ref<Passkey[]>([]);
const passkeysLoaded = ref(false);
const passkeyError = ref<string | null>(null);
const signOutFailed = ref(false);

function toLoginIfExpired(e: unknown): boolean {
  if (!(e instanceof SessionExpiredError)) return false;
  location.assign('/login?expired=1&redirect=%2Faccount');
  return true;
}
async function refreshPasskeys() {
  try { passkeys.value = await listPasskeys(); passkeysLoaded.value = true; }
  catch (e) { passkeysLoaded.value = false; if (!toLoginIfExpired(e)) passkeyError.value = 'Passkeys ophalen mislukt.'; }
}
function defaultPasskeyName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'iPhone of iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Android/.test(ua)) return 'Android-toestel';
  if (/Windows/.test(ua)) return 'Windows-pc';
  return 'Dit apparaat';
}
async function onAddPasskey() {
  if (busy.value) return;
  const name = window.prompt('Naam voor deze passkey', defaultPasskeyName());
  if (name === null) return;
  busy.value = true;
  try { await addPasskey(name.trim() || defaultPasskeyName()); passkeyError.value = null; await refreshPasskeys(); }
  catch (e) {
    if (toLoginIfExpired(e)) return;
    const what = e instanceof Error ? `${e.name} ${e.message}` : '';
    // dismissing the browser's prompt is not an error
    passkeyError.value = /abort|cancel|not ?allowed/i.test(what) ? null : 'Passkey toevoegen mislukt.';
  } finally { busy.value = false; }
}
async function onDeletePasskey(pk: Passkey) {
  if (busy.value) return;
  if (!window.confirm(pk.name ? `Passkey "${pk.name}" verwijderen?` : 'Deze passkey verwijderen?')) return;
  busy.value = true;
  try { await deletePasskey(pk.id); passkeyError.value = null; await refreshPasskeys(); }
  catch (e) { if (!toLoginIfExpired(e)) passkeyError.value = 'Passkey verwijderen mislukt.'; }
  finally { busy.value = false; }
}
const formatDate = (d: Passkey['createdAt']) => (d ? new Date(d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
async function onSignOut() {
  if (busy.value) return;
  busy.value = true;
  const ok = await signOut();
  signOutFailed.value = !ok;
  if (ok) location.assign(`${location.origin}/`);
  else busy.value = false;
}

onMounted(async () => {
  document.title = `${title.value} — FunderMaps`;
  if (props.page === 'login') {
    window.addEventListener('pageshow', onPageShow);
    if (ssoError) {
      error.value = ssoErrorMessage(ssoError);
      // the message once: a reload or a bookmark does not bring it back
      history.replaceState(history.state, '', withRedirect('/login'));
      if (ssoReturn?.email) { email.value = ssoReturn.email; void lookup(); }
    } else if (query.get('expired') === '1') error.value = 'Je sessie is verlopen. Log opnieuw in.';
    else {
      // already logged in: straight on (at most 4 s of waiting for the answer)
      const s = await Promise.race([getSession(), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
      if (s && forwardOnce()) return onward();
    }
    showForm.value = true;
    // the passkey in the browser's autofill of the e-mail field, where the browser can do that
    if (canPasskey && (await window.PublicKeyCredential.isConditionalMediationAvailable?.().catch(() => false))) void onPasskey(true);
  } else if (props.page === 'account') {
    const s = await getSession();
    if (!s) return location.assign('/login?redirect=%2Faccount');
    user.value = s.user;
    if (canPasskey) await Promise.race([refreshPasskeys(), new Promise((r) => setTimeout(r, 3000))]);
    showForm.value = true;
  } else if (props.page === 'reset-password' && !token) error.value = RESET_LINK_EXPIRED;
});
</script>

<template>
  <main class="auth">
    <a class="brand" href="/" aria-label="FunderMaps, naar de kaart">
      <span class="mark" aria-hidden="true"><img src="/fundermaps-mark.svg" alt="" width="27" height="31" /></span>
      FunderMaps
    </a>
    <section class="card glass">
      <p v-if="!showForm" class="muted">Laden…</p>

      <form v-else-if="page === 'login'" @submit.prevent="onSubmit">
        <h1>Inloggen</h1>
        <p class="muted">Welkom terug bij FunderMaps.</p>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <label>E-mailadres
          <span class="field">
            <input ref="emailInput" class="input" v-model="email" type="email" autocomplete="username webauthn" required placeholder="naam@bedrijf.nl"
              @blur="lookup()" @keydown.enter="onEmailEnter">
            <span v-if="looking" class="spin" aria-hidden="true"></span>
          </span>
        </label>
        <p class="sr" role="status">{{ ssoStatus }}</p>
        <Transition name="unfold" @before-leave="leaveInert">
          <div v-if="sso" :key="answered ?? ''" class="unfold">
            <div class="sso">
              <p v-if="sso.required" class="muted">Je organisatie logt in via een eigen account.</p>
              <button ref="ssoButton" class="btn primary" type="button" :disabled="leaving" @click="startSso">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4" />
                </svg>
                {{ leaving ? 'Doorsturen…' : `Inloggen via ${sso.label}` }}
              </button>
              <p v-if="!sso.required" class="or"><span>of met je wachtwoord</span></p>
            </div>
          </div>
          <div v-else-if="asked" :key="answered ? 'none' : 'ask'" class="unfold">
            <p v-if="answered" class="note">{{ NO_SSO }}</p>
            <div v-else class="ask">
              <p class="muted">Vul je e-mailadres in om in te loggen via je organisatie.</p>
              <button class="btn primary" type="button" @click="onAskSso">{{ looking ? 'Bezig…' : 'Doorgaan' }}</button>
            </div>
          </div>
        </Transition>
        <template v-if="!sso?.required">
          <label>Wachtwoord<input ref="passwordInput" class="input" v-model="password" type="password" autocomplete="current-password" required placeholder="••••••••" @input="asked = false"></label>
          <button class="btn" :class="sso || (asked && !answered) ? 'secondary' : 'primary'" type="submit" :disabled="busy">{{ busy ? 'Bezig…' : 'Inloggen' }}</button>
          <button v-if="canPasskey" class="btn secondary" type="button" :disabled="passkeyBusy" @click="onPasskey()">{{ passkeyBusy ? 'Bezig…' : 'Inloggen met passkey' }}</button>
        </template>
        <div v-if="!sso?.required" class="links">
          <a class="link" :href="withRedirect('/forgot-password')">Wachtwoord vergeten?</a>
          <button v-if="!sso && !asked" class="link text" type="button" @click="onAskSso">Inloggen via je organisatie (SSO)</button>
        </div>
        <div class="help">
          <p>Nog geen account? Vraag toegang aan via je organisatie of mail <a :href="accessMail">{{ CONTACT_EMAIL }}</a>.</p>
          <p>Zonder account bekijk je de openbare kaart van <template v-for="(m, i) in PUBLIC_MAPS" :key="m.slug">{{ i === 0 ? '' : i === PUBLIC_MAPS.length - 1 ? ' of ' : ', ' }}<a :href="`/map/${m.slug}`">{{ m.name }}</a></template>.</p>
        </div>
      </form>

      <form v-else-if="page === 'forgot-password'" @submit.prevent="onForgot">
        <h1>Wachtwoord vergeten</h1>
        <p v-if="done" class="ok" role="status">Als er een account bestaat voor dit e-mailadres, is er een resetlink verstuurd. Controleer je inbox.</p>
        <template v-else>
          <p class="muted">Vul je e-mailadres in. Je krijgt een link om een nieuw wachtwoord in te stellen.</p>
          <p v-if="error" class="alert" role="alert">{{ error }}</p>
          <label>E-mailadres<input class="input" v-model="email" type="email" autocomplete="username" required placeholder="naam@bedrijf.nl"></label>
          <button class="btn primary" type="submit" :disabled="busy">{{ busy ? 'Bezig…' : 'Stuur resetlink' }}</button>
        </template>
        <a class="link" :href="withRedirect('/login')">Terug naar inloggen</a>
        <!-- fixed words, before and after the request: they never depend on the address that was filled in -->
        <div class="help">
          <p>Geen mail binnen een paar minuten? Kijk in de spamfolder. Is dit adres niet bij ons bekend, dan sturen we geen mail.</p>
          <p>Nog geen account? Vraag toegang aan via je organisatie of mail <a :href="accessMail">{{ CONTACT_EMAIL }}</a>.</p>
        </div>
      </form>

      <form v-else-if="page === 'reset-password'" @submit.prevent="onReset">
        <h1>Nieuw wachtwoord</h1>
        <template v-if="done">
          <p class="ok" role="status">Je wachtwoord is gewijzigd. Je kunt nu inloggen.</p>
          <a class="btn primary" href="/login">Naar inloggen</a>
        </template>
        <template v-else>
          <p v-if="error" class="alert" role="alert">{{ error }} <a v-if="error === RESET_LINK_EXPIRED" href="/forgot-password">Vraag een nieuwe aan</a><a v-else-if="error === SSO_REQUIRED" href="/login">Naar inloggen</a></p>
          <template v-if="token">
            <label>Nieuw wachtwoord<input class="input" v-model="password" type="password" autocomplete="new-password" required minlength="8"></label>
            <label>Herhaal wachtwoord<input class="input" v-model="repeat" type="password" autocomplete="new-password" required minlength="8"></label>
            <button class="btn primary" type="submit" :disabled="busy">{{ busy ? 'Bezig…' : 'Wachtwoord instellen' }}</button>
          </template>
        </template>
      </form>

      <div v-else class="account">
        <h1>Account</h1>
        <p class="muted">Je bent ingelogd bij FunderMaps als <strong>{{ user?.email }}</strong>.</p>
        <section v-if="canPasskey">
          <div class="head"><h2>Passkeys</h2><button class="text" type="button" :disabled="busy" @click="onAddPasskey">+ Passkey toevoegen</button></div>
          <p class="muted">Log in met je vingerafdruk, gezicht of apparaatcode in plaats van een wachtwoord.</p>
          <p v-if="passkeyError" class="alert" role="alert">{{ passkeyError }}</p>
          <ul v-if="passkeys.length">
            <li v-for="pk in passkeys" :key="pk.id">
              <span><b>{{ pk.name || 'Passkey' }}</b><small>{{ pk.deviceType === 'multiDevice' ? 'Gesynchroniseerd' : 'Alleen dit apparaat' }}<template v-if="pk.createdAt"> · toegevoegd {{ formatDate(pk.createdAt) }}</template></small></span>
              <button class="text" type="button" :disabled="busy" @click="onDeletePasskey(pk)">Verwijderen</button>
            </li>
          </ul>
          <p v-else-if="passkeysLoaded" class="muted">Nog geen passkeys.</p>
        </section>
        <p v-if="signOutFailed" class="alert" role="alert">Uitloggen is niet gelukt. Probeer het opnieuw.</p>
        <div class="actions">
          <a class="btn primary" href="/">Naar de kaart</a>
          <button class="btn secondary" type="button" :disabled="busy" @click="onSignOut">Uitloggen</button>
        </div>
      </div>
    </section>
  </main>
</template>

<style scoped>
/* The login pages in light mode: the FunderMaps green one shade darker than on the map (Yorick 2026-12-18), for the
   button (white on it 5.96:1) and the links (7.82:1). Dark mode keeps the map's green. */
:root:not([data-theme="dark"]) .auth { --accent: #09724D; --accent-text: #065E41; }
.auth { position: absolute; inset: 0; overflow: auto; display: grid; place-content: safe center; justify-items: center; gap: 20px; padding: 24px 16px; background: var(--page); }
.brand { display: flex; align-items: center; gap: 10px; font-size: 18px; font-weight: 680; letter-spacing: -0.015em; color: var(--ink); text-decoration: none; border-radius: 8px; }
.mark { width: 36px; height: 36px; display: grid; place-items: center; }
.mark img { width: 27px; height: 31px; display: block; }
.card { width: min(440px, calc(100vw - 32px)); padding: 32px; background: var(--solid); animation: pop var(--slow) var(--ease); }
form, .account { display: grid; gap: 16px; }
h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
h1 + .muted { margin-top: -10px; }
h2 { margin: 0; font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
p { margin: 0; }
.muted { font-size: 13.5px; line-height: 1.5; color: var(--ink-2); }
label { display: grid; gap: 6px; font-size: 13px; font-weight: 550; color: var(--ink-2); }
.input { min-height: 42px; }
.btn { min-height: 42px; }
.link { justify-self: center; font-size: 13.5px; font-weight: 550; color: var(--accent-text); text-decoration: none; }
.link:hover { text-decoration: underline; }
.text { font-size: 13.5px; }
.alert a { color: var(--accent-text); }
.links { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px 20px; }
.help { display: grid; gap: 6px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 13px; line-height: 1.5; color: var(--ink-2); }
.help a { color: var(--accent-text); }
.sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
/* the organisation's login, under the e-mail address once the API has answered */
.field { position: relative; display: block; }
.field .input { padding-right: 36px; }
.spin { position: absolute; top: 50%; right: 13px; width: 14px; height: 14px; margin-top: -7px; border: 2px solid var(--line-2); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite, appear var(--fast) ease-out 0.25s both; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes appear { from { opacity: 0; } }
.unfold { display: grid; grid-template-rows: 1fr; }
.unfold > * { min-height: 0; }
.unfold-enter-active, .unfold-leave-active { transition: grid-template-rows var(--slow) var(--ease), margin-top var(--slow) var(--ease), opacity var(--slow) ease-out; }
.unfold-enter-active > *, .unfold-leave-active > * { overflow: hidden; }
/* from nothing, the form's gap included: the fields under it move down, they do not jump */
.unfold-enter-from, .unfold-leave-to { grid-template-rows: 0fr; margin-top: -16px; opacity: 0; }
.sso, .ask { display: grid; gap: 16px; }
.ask { gap: 10px; }
.or { display: flex; align-items: center; gap: 12px; font-size: 12.5px; color: var(--muted); }
.or::before, .or::after { content: ""; flex: 1; height: 1px; background: var(--line-2); }
.note { padding: 10px 12px; border-left: 4px solid var(--line-2); border-radius: 10px; background: var(--raise); font-size: 13.5px; line-height: 1.5; color: var(--ink); }
@media (prefers-reduced-motion: reduce) { .unfold-enter-active, .unfold-leave-active { transition: none; } .spin { animation: appear var(--fast) ease-out 0.25s both; } }
.account section { display: grid; gap: 8px; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
ul { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 12px; }
li { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 10px 12px; font-size: 13.5px; }
li + li { border-top: 1px solid var(--line); }
li b { display: block; font-weight: 600; }
li small { color: var(--ink-2); font-size: 12.5px; }
.actions { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
@media (max-width: 480px) { .card { padding: 24px; } .actions { grid-template-columns: 1fr; } li { align-items: start; } }
</style>
