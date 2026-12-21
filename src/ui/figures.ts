// Whether "Gebiedscijfers" is open, and for which place: the layer panel opens it on the choice made before, the
// building panel on the building's own neighbourhood (its district and municipality one choice away).
import { reactive } from 'vue';
import type { AreaCodes } from '@/map/mapsets';

export const figures = reactive<{ open: boolean; at: AreaCodes | null }>({ open: false, at: null });

/** open "Gebiedscijfers"; `at`: the areas of a building, to start there */
export function openFigures(at: AreaCodes | null = null) {
  figures.at = at;
  figures.open = true;
}

export function closeFigures() {
  figures.open = false;
  figures.at = null;
}
