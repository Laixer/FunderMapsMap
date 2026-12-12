// One short message at the foot of the screen ("Link gekopieerd"), gone by itself. A screen reader hears it (the host
// is a polite live region); a new message replaces the one on screen.
import { reactive } from 'vue';

export const toastState = reactive<{ text: string; id: number }>({ text: '', id: 0 });
let timer = 0;

export function toast(text: string, ms = 2600) {
  toastState.text = text;
  toastState.id++;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => { toastState.text = ''; }, ms);
}

/** copy a text and say so; false when the browser refuses (no secure context, no permission) */
export async function copyText(text: string, said: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast(said);
    return true;
  } catch {
    toast('Kopiëren lukt niet in deze browser');
    return false;
  }
}
