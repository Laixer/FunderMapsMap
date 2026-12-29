// Addresses the map talks to. Each can be set at build time (VITE_*); the defaults are production.
const env = import.meta.env;

export const TILESERVER = (env.VITE_TILESERVER_URL ?? 'https://tiles.fundermaps.com').replace(/\/$/, '');
export const BASEMAP = env.VITE_BASEMAP_STYLE ?? `${TILESERVER}/style/fundermaps-basemap`;
export const API = (env.VITE_API_URL ?? 'https://api.fundermaps.com').replace(/\/$/, '');
export const PDOK = (env.VITE_PDOK_LOCATIONSERVICE ?? 'https://api.pdok.nl/bzk/locatieserver/search/v3_1').replace(/\/$/, '');
/**
 * The 3D building models (Cesium 3D Tiles 1.1, walked by the browser: engine/bag3d-tileset.ts). Default: PDOK 3D
 * Basisvoorziening (Kadaster). 3D BAG works too: VITE_3D_URL=https://data.3dbag.nl/v20250903/cesium3dtiles/lod22/,
 * VITE_3D_ROOT=tileset.json, and its own attribution. A mirror of ours is one more base URL.
 */
export const BUILDINGS_3D = {
  base: env.VITE_3D_URL ?? 'https://api.pdok.nl/kadaster/3d-basisvoorziening/ogc/v1/collections/gebouwen/',
  root: env.VITE_3D_ROOT ?? '3dtiles?f=json',
  attribution: env.VITE_3D_ATTRIBUTION ??
    '3D-panden <a href="https://www.pdok.nl/introductie/-/article/3d-basisvoorziening" target="_blank" rel="noopener">3D Basisvoorziening</a> (Kadaster), CC BY 4.0',
};
/**
 * The map's address where logging in works: the login cookie belongs to this site (fundermaps.com), so on any other
 * name the login pages forward to the same page here.
 */
export const LOGIN_HOST = (env.VITE_LOGIN_HOST ?? 'https://maps.fundermaps.com').replace(/\/$/, '');
/**
 * Every layer for the whole country, without a mapset: for work on the layers themselves (`pnpm dev`, or a build with
 * VITE_ALL_LAYERS=1). Never in a production build: there every view is a mapset's view.
 */
export const ALL_LAYERS = env.DEV || env.VITE_ALL_LAYERS === '1';
/** the form where anybody hands in what they know about a building's foundation */
export const MELDEN = (env.VITE_MELDEN_URL ?? 'https://melden.fundermaps.com').replace(/\/$/, '');
/** where a user's questions go when their organisation has no account holder */
export const CONTACT_EMAIL = env.VITE_CONTACT_EMAIL ?? 'info@fundermaps.com';
/** the maps anybody can look at without an account, one per municipality: the login page links to them */
export const PUBLIC_MAPS = [
  { slug: 'dordrecht-publiek', name: 'Dordrecht' },
  { slug: 'oudewater-publiek', name: 'Oudewater' },
  { slug: 'schiedam-publiek', name: 'Schiedam' },
  { slug: 'woerden-publiek', name: 'Woerden' },
];
/**
 * The files with the ground under the buildings (src/ground/tiles.ts), beside the map on its own host. Who sees
 * "Ondergrond" is in its switch.json: no files, or a switch that is off, and the panel is as it was.
 */
export const GROUND = env.VITE_GROUND ?? '/ground';
export const COMMIT = env.VITE_GIT_COMMIT_HASH ?? 'dev';
