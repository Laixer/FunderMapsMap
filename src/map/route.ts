// The map's addresses, the same as the current map app's (WebFront router/index.ts) so old links keep working:
//   /map/:mapset                              a mapset (id or slug)
//   /map/:mapset/building/:id(/:panel)        a building on it (id: NL.IMBAG.PAND.… or the 16 digits)
//   /kaart/:mapset(…), …/gebouw/…             old forms, rewritten to the above
//   ?lat=…&lng=…                              where to look (the map's own #zoom/lat/lng/bearing/pitch wins)
//   ?layer=…&f=…&match=…&sim=…                the layers, the filter and "Wat als" (map/link.ts)
// The camera position lives in the hash (MapLibre), which every change here keeps.
export interface Route {
  mapset: string | null;
  /** the 16-digit pand number, or another BAG number the geocoder resolves (an address, a verblijfsobject) */
  building: string | null;
  /** a panel of the building card; kept in the address, the card has no panels yet */
  panel: string | null;
  lat: number | null;
  lng: number | null;
}

/**
 * The 16-digit pand number of NL.IMBAG.PAND.0599100000761761, 0599100000761761 or 599100000761761; null otherwise.
 * Bare digits count only when they are a pand's: the digits 5 and 6 of a BAG number say what it is (10 a pand, 20 an
 * address). The current map put an address's number in its links after an address search; that one stays as it is and
 * the geocoder finds its building.
 */
export function pandNumber(id: string): string | null {
  const m = /^(NL\.IMBAG\.PAND\.)?(\d{15,16})$/i.exec(id.trim());
  if (!m) return null;
  const digits = m[2].padStart(16, '0');
  return m[1] || digits.slice(4, 6) === '10' ? digits : null;
}

export function parseRoute(loc: { pathname: string; search: string } = location): Route {
  const parts = loc.pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const q = new URLSearchParams(loc.search);
  const num = (k: string) => { const v = Number.parseFloat(q.get(k) ?? ''); return Number.isFinite(v) ? v : null; };
  const route: Route = { mapset: null, building: null, panel: null, lat: num('lat'), lng: num('lng') };
  if ((parts[0] === 'map' || parts[0] === 'kaart') && parts[1]) {
    route.mapset = parts[1];
    if ((parts[2] === 'building' || parts[2] === 'gebouw') && parts[3]) {
      route.building = pandNumber(parts[3]) ?? parts[3];
      route.panel = parts[4] ?? null;
    }
  }
  return route;
}

export function routePath(r: Pick<Route, 'mapset' | 'building' | 'panel'>): string {
  if (!r.mapset) return '/';
  const base = `/map/${encodeURIComponent(r.mapset)}`;
  if (!r.building) return base;
  const id = pandNumber(r.building) ? `NL.IMBAG.PAND.${pandNumber(r.building)}` : encodeURIComponent(r.building);
  return `${base}/building/${id}${r.panel ? `/${encodeURIComponent(r.panel)}` : ''}`;
}

/**
 * A query string as URLSearchParams writes it, with ":", "," and ";" left as they are (they need no escaping in a
 * query, and a link's filter reads better with them: map/link.ts). A value's own ones stay escaped (as %253A, …).
 */
export function readable(search: string): string {
  return search.replace(/%3A/gi, ':').replace(/%2C/gi, ',').replace(/%3B/gi, ';');
}

/** the address with this route, keeping the hash (camera) and dropping ?lat&lng once the hash holds the camera */
function href(r: Route): string {
  const q = new URLSearchParams(location.search);
  if (location.hash.length > 1) { q.delete('lat'); q.delete('lng'); }
  const search = readable(q.toString());
  return `${routePath(r)}${search ? `?${search}` : ''}${location.hash}`;
}

/** write the route: a new history entry when the building changes (Back closes it), otherwise in place */
export function writeRoute(r: Route, push: boolean) {
  const next = href(r);
  if (next === `${location.pathname}${location.search}${location.hash}`) return;
  if (push) history.pushState(history.state, '', next);
  else history.replaceState(history.state, '', next);
}
