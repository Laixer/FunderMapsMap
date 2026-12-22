<script setup lang="ts">
// The keys the map listens to, on one small card ("?" opens it, Esc closes it).
import { vModal } from '@/ui/modal';

defineProps<{ open: boolean }>();
defineEmits<{ close: [] }>();

const KEYS: { keys: string[]; does: string }[] = [
  { keys: ['/'], does: 'Zoeken op adres, postcode of BAG-nummer' },
  { keys: ['Esc'], does: 'Pand of venster sluiten' },
  { keys: ['←', '↑', '→', '↓'], does: 'De kaart verschuiven' },
  { keys: ['+', '−'], does: 'In- en uitzoomen' },
  { keys: ['Shift', '←/→'], does: 'De kaart draaien' },
  { keys: ['Shift', '↑/↓'], does: 'De kaart kantelen' },
  { keys: ['R'], does: 'Rondkijken om het gekozen pand' },
  { keys: ['L'], does: 'Link naar dit beeld kopiëren' },
  { keys: ['V'], does: 'Vraag de kaart (ingelogd)' },
  { keys: ['?'], does: 'Deze lijst tonen' },
];
</script>

<template>
  <Transition name="fade">
    <dialog v-if="open" v-modal class="backdrop" aria-labelledby="shortcut-title" @click.self="$emit('close')" @cancel.prevent="$emit('close')">
      <section class="card glass">
        <header>
          <h2 id="shortcut-title">Sneltoetsen</h2>
          <button class="close" aria-label="Sluiten" @click="$emit('close')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <dl>
          <template v-for="k in KEYS" :key="k.does">
            <dt><kbd v-for="key in k.keys" :key="key">{{ key }}</kbd></dt>
            <dd>{{ k.does }}</dd>
          </template>
        </dl>
      </section>
    </dialog>
  </Transition>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 25; display: grid; place-items: center; background: rgba(8, 10, 14, 0.35); }
.card { width: min(420px, calc(100vw - 32px)); padding: 18px 20px 20px; background: var(--surface-strong); }
header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
h2 { margin: 0; font-size: 16px; font-weight: 650; }
.close { width: 30px; height: 30px; display: grid; place-items: center; border: 0; border-radius: 9px; background: none; color: var(--ink-2); cursor: pointer; }
.close:hover { background: var(--raise); color: var(--ink); }
.close svg { width: 16px; height: 16px; }
dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 9px 14px; align-items: center; font-size: 13.5px; }
dt { display: flex; gap: 4px; justify-content: flex-end; }
dd { margin: 0; color: var(--ink-2); }
kbd { min-width: 24px; padding: 2px 7px; font: 600 12px/1.5 var(--font); text-align: center; color: var(--ink); background: var(--raise); border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 7px; }
.fade-enter-active, .fade-leave-active { transition: opacity .16s ease-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .fade-enter-active, .fade-leave-active { transition: none; } }
</style>
