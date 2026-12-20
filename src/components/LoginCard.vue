<script setup lang="ts">
// A guest chose a building (a click, the search or a link): what we know of it is for a logged-in user. A small card
// where the building panel would be says so, with the way to log in that comes back to this building. Closing it keeps
// the building marked.
import { onLoginHost, toLogin } from '@/api/session';
import { LOGIN_HOST } from '@/config';

defineProps<{ pand: string }>();
const emit = defineEmits<{ close: [] }>();

// the address names the chosen building by now (the map writes it on the choice): logging in comes back to it
function login() {
  const back = location.pathname + location.search + location.hash;
  if (onLoginHost()) toLogin(back);
  else location.assign(`${LOGIN_HOST}/login?redirect=${encodeURIComponent(back)}`);
}
</script>

<template>
  <aside class="login-card glass" aria-labelledby="login-card-title" :data-pand="pand" @keydown.esc.stop="emit('close')">
    <div class="words">
      <strong id="login-card-title">Log in voor de gegevens van dit pand</strong>
      <p>Funderingstype, herstel, risico's en onderzoeken per pand zijn er voor wie met een account inlogt.</p>
    </div>
    <button type="button" class="btn primary" @click="login">Inloggen</button>
    <button type="button" class="icon close" aria-label="Sluiten" title="Sluiten" @click="emit('close')">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
    </button>
  </aside>
</template>

<style scoped>
/* where the building panel opens: on the right, left of the map's own controls; a strip over the bottom on a phone */
.login-card {
  position: absolute; z-index: 3; top: 16px; right: 64px; width: 320px; padding: 14px 12px 16px 16px;
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: start; animation: in var(--slow) var(--ease);
}
@keyframes in { from { opacity: 0; transform: translateY(-4px); } }
.words { display: grid; gap: 4px; padding-top: 4px; }
.words strong { font-size: 14px; font-weight: 650; line-height: 1.35; }
.words p { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--ink-2); }
.close { grid-column: 2; grid-row: 1; margin: -4px -2px 0 0; }
.btn { grid-column: 1 / 3; justify-self: start; }
@media (pointer: coarse) { .btn { min-height: 44px; } }
@media (max-width: 640px) {
  .login-card { top: auto; left: 8px; right: 8px; bottom: 8px; width: auto; z-index: 5; background: var(--solid); }
}
</style>
