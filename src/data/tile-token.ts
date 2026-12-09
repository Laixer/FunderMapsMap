// The tile token of the open mapset. The API's mapset answers carry one (tile_token, tile_token_expires): with it the
// tile server answers the mapset's data tiles at <tileserver>/t/<token>/<source>/z/x/y, holding the areas the mapset
// covers. The map asks for a fresh one before it ends. Without one (an API that sends none) the plain address is used.
// A token can also name tile sources that are for some readers only (the candidate foundation-type model): the tile
// server gives such a source to a token that names it and to no other, so the map asks for it only then.
import { TILESERVER } from '@/config';

/** the sources that are asked with the token; the base map's style, sprites and fonts are not */
const SOURCES = 'building_cluster|buildings|facade_scan|foundation_candidate|incident|incident_district|incident_municipality|incident_neighborhood';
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

/** what a token says (its first part, which anybody can read); null when there is none or it cannot be read */
function claims(t: string | null): { fence?: unknown; src?: unknown } | null {
  if (!t) return null;
  try {
    const c = JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
    return c && typeof c === 'object' ? c : null;
  } catch {
    return null;
  }
}

/** what a token covers (its first part says so: '*' or area codes); '' when there is none or it cannot be read */
export function tokenScope(t: string | null): string {
  return String(claims(t)?.fence ?? '');
}

/** the tile sources for some readers only that a token names; none when it names none or cannot be read */
export function tokenSources(t: string | null): string[] {
  const src = claims(t)?.src;
  return typeof src === 'string' && /^[a-z][a-z0-9_]*(,[a-z][a-z0-9_]*)*$/.test(src) ? src.split(',') : [];
}

/** the sources for some readers only that the token in use names */
export function namedSources(): string[] {
  return tokenSources(token);
}
