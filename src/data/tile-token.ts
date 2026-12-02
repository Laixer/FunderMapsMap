// The tile token of the open mapset. The API's mapset answers carry one (tile_token, tile_token_expires): with it the
// tile server answers the mapset's data tiles at <tileserver>/t/<token>/<source>/z/x/y, holding the areas the mapset
// covers. The map asks for a fresh one before it ends. Without one (an API that sends none) the plain address is used.
import { TILESERVER } from '@/config';

/** the sources that are asked with the token; the base map's style, sprites and fonts are not */
const SOURCES = 'building_cluster|buildings|facade_scan|incident|incident_district|incident_municipality|incident_neighborhood';
const escaped = TILESERVER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DATA_TILE = new RegExp(`^(${escaped})/((?:${SOURCES})/\\d+/\\d+/\\d+)$`);

let token: string | null = null;

export function setTileToken(t: string | null) {
  token = t;
}

/** where the data tiles of a source are asked: `${tileBase()}/<source>/z/x/y` */
export function tileBase(): string {
  return token ? `${TILESERVER}/t/${token}` : TILESERVER;
}

/** a data tile's plain address with the current token in it; any other address as it is */
export function withTileToken(url: string): string {
  if (!token) return url;
  const m = DATA_TILE.exec(url.split('?')[0]);
  return m ? `${m[1]}/t/${token}/${m[2]}` : url;
}

/** what a token covers (its first part says so: '*' or area codes); '' when there is none or it cannot be read */
export function tokenScope(t: string | null): string {
  if (!t) return '';
  try {
    return String(JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).fence ?? '');
  } catch {
    return '';
  }
}
