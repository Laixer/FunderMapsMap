// What the map holds for "Ondergrond" in the building panel. Apart from the words (facts.ts), so the map's first script
// does not carry those.
import type { Column, Margin } from './tiles';

/** what the map holds for the panel ("Ondergrond", a trial) */
export interface GroundUi {
  /** may this user see it: not known yet, no, or yes; `trial`: only our own staff */
  who: 'wait' | 'no' | 'yes';
  trial: boolean;
  state: 'off' | 'loading' | 'ready' | 'none' | 'failed';
  column: Column | null;
  margin: Margin | null;
  source: string;
  /** the block stands in the 3D view; or it is on its way there */
  up: boolean;
  rising: boolean;
}
export const initialGround = (): GroundUi => ({ who: 'wait', trial: false, state: 'off', column: null, margin: null, source: '', up: false, rising: false });
