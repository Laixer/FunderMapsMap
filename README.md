# FunderMaps map (5.0)

The customer map of FunderMaps in 3D: every building of the Netherlands as its 3D model, coloured by its
foundation type, repair, subsidence and foundation risk. It grew out of the 3D prototype of October 2026 and is the
public map since 13 November 2026, when it replaced the earlier map app (FunderMapsWebFront, no longer deployed). Where
this text says "the earlier map app", that is the one meant.

## Run

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm build      # type check + production build into dist/
```

## Checks before a merge

A merge to `main` deploys the public map, so CI runs the map in a browser first (`e2e/`, job `e2e`): the app built
against a stand-in for the API and the tile server (`e2e/stub.mjs`: one made-up public mapset, a made-up user, made-up
buildings as vector tiles from `e2e/mvt.mjs`; the page may not reach any other host), then

- `guest.mjs`: a visitor without a login: public mapsets only, the disclaimer, the mapset's own layers and legend,
  buildings drawn, no card per building, back to the public map looked at last;
- `login.mjs`: a wrong password, logging in on to the page asked for, the user's menu and mapsets, logging out;
- `sso.mjs`: logging in through the organisation (SSO): the e-mail address first, the organisation's button beside
  the password or instead of it, the link under the form, every `sso_error`, a lookup that fails or is slow, a phone,
  axe light and dark;
- `panel.mjs`: a building link: nothing per building for a guest (and no call that needs a login), the panel with
  address, tab title and the facts in words for a user, and one sentence for a building outside the organisation's area;
- `summary.mjs`: "In het kort" in the building panel: its sentences for every kind of answer, that they never
  contradict what stands beside them (all combinations), then its place, no
  jump while the reports load, reports that fail, a computer and a phone, light and dark;
- `hand.mjs`: a letter or value FunderMaps set by hand: the panel says so with the date, in every view that shows it and in
  "In het kort", the reason only when the API sends one, and an analysis without it reads as before; axe light and dark;
- `ground.mjs`: "Ondergrond" in the building panel: who gets it (the host's switch), its words for every kind of building
  and of region, no second billed call, the drawing without 3D, and the block of ground in the 3D view and back;
- `report.mjs`: the summary of a research report in the panel's research view, with its pages and its AI mark; nothing
  without an approved one.
- `stats.mjs`: the building panel's statistics, drawn by our own code (`src/panel/StatChart.vue`, no chart library):
  the axis and pie arithmetic, then the six charts with made-up numbers, their tooltips, the legend switches, dark;
- `legend.mjs`: legend rows as switches: one off takes its buildings' colour away, "Alles tonen" brings it back;
- `layers.mjs`: "Kaartlagen" and the legend as one block: a layer that is on shows its classes under its own name (the
  parts of a combined layer under theirs), no layer name twice, the count and the filter once at its head, the closing
  rows under the classes, classes without buildings folded into one line, "Tijdlijn", "Wat als" and "Gebiedscijfers"
  after it, a computer and a phone;
- `settings.mjs`: "Weergave" as one row that folds: by mouse and keyboard, remembered, the note of a changed switch,
  the opened part in view without a jump, the help on a first visit, a computer and a phone, a guest and a user;
- `bundles.mjs`: "Kaartbundel" as one choice with every mapset, and under it the subjects of the open mapset's own
  layers as tabs that stay inside it (none for a mapset of one subject, none of it for a guest), a computer and a phone;
- `sim.mjs`: "Wat als" is not in a public mapset: not in the panel, not from a link, not from the chat, no hint, and
  a simulation that is on ends when a public mapset opens; in the user's own mapset it is there. "Hoosbui": the water and
  the classes against examples worked out by hand, the choice of rain, its link, the chat, and the words that keep its
  classes apart from the foundation risk;
- `axe.mjs`: axe-core (WCAG 2.x A and AA) over the main states, light and dark; a broken rule fails the check unless
  it is on the short `KNOWN` list at the top of the file (each with the reason it is still open);
- `token.mjs`: the tile token after a sleep, with a fake clock: a fresh one on waking, one renewal for refused tiles,
  no stream of renewals from a server that refuses every token;
- `area.mjs`: "Gebiedscijfers": a guest asks the API nothing and gets the way in; a user gets the figures of the
  organisation's area, a district, the own buildings, the terugmeldingen per source, and the hotspots as the filter on
  the map; from a building's panel the figures of its neighbourhood, and the own area with a note for one outside;
- `actions.mjs`: the follow-up actions on hotspots ("Opvolging"): the history on a building, a new action and a new status
  by mouse and keyboard, the lists in Gebiedscijfers, a user who may only read, a refused write, an API without the
  routes, and a guest, who sees nothing of it and causes no call.

Locally: `pnpm e2e` (or `bash e2e/run.sh guest`), ports 4981 and 4997; Playwright's own headless Chromium
(`pnpm exec playwright-core install chromium-headless-shell` once), or the installed Chrome with `E2E_CHANNEL=chrome`.
Never point these checks at the live tile server: it limits every caller.

## How it works

- **MapLibre** draws the basemap (`tiles.fundermaps.com/style/fundermaps-basemap`, restyled light or dark), labels and
  controls. A MapLibre custom layer runs **three.js** to draw the buildings (`src/engine/scene.ts`): sun and sky light,
  crease lines, sun shadows, selection, hover.
- **Shapes:** Cesium 3D Tiles 1.1 of PDOK 3D Basisvoorziening (Kadaster; LoD 2.2 made with roofer, the same software
  as 3D BAG; every building carries its BAG `identificatie`). The browser walks the tileset for the area in view
  (`src/engine/bag3d-tileset.ts`: region and box volumes, transforms down the tree) and converts the tiles in Web Workers
  (`src/engine/tiles.ts`). 3D BAG works as well (other base URL). When the 3D source cannot be reached the map falls
  back to **flat mode**: our own building tiles as blocks with the same colours.
- **FunderMaps data:** our own vector tiles (Martin) at zoom 14: `buildings` (every field per building), `facade_scan`
  and `incident`. A worker decodes only the properties and merges them per building (`src/data/`); they are joined to
  the 3D features on the 16-digit BAG pand number. Incidents per buurt, wijk and gemeente and the building blocks are
  drawn on the ground with the earlier map app's own layer specs (`src/config/area-layers.json`).
- **Colours** are the earlier map app's own layer rules and the database legends (`src/engine/rules.json`,
  `legends.json`, frozen by `tools/freeze-rules.py`), evaluated per building by our own
  `src/engine/expression.ts`, in our own colours (`src/engine/palette.ts`). An open mapset brings its own legends at runtime; the layer "Uitvoerder" keeps
  the rows of `legends.json` (`OWN_ROWS` in `src/engine/themes.ts`).
- **Several layers at once:** a layer's name shows that layer by itself; the box beside it shows it together with
  the others that are on (`stackThemes` in `src/engine/themes.ts`). Where a building is in more than one of them, the
  layer highest in the list colours it, and each layer keeps its own legend. A layer that is a part of one that is on
  (the combined foundation layer brings its own) shows as on already. Layers drawn on the ground are not stacked. The
  choice is remembered per mapset.
- **Layers and legend, one block:** under "Kaartlagen" a layer that is on opens and shows its classes (colour, count,
  a switch each) under its own name; the classes of the combined foundation layer stand under its parts' names, so no
  name is in the panel twice (`LegendSectionView.layer` in `src/map/controller.ts`). The count of the buildings around
  the view, "Telgebied tonen op de kaart" and the filter are at the head of the block, "Niet in deze laag" and "Buiten
  het filter" close the classes, and two or more classes without a building fold into one line. "Tijdlijn", "Wat
  als" and "Gebiedscijfers" come after the block.
- **Ownership (layer `owner`, "Eigendom"):** hundreds of owners do not fit a legend, so this layer's rule and legend
  are made from the buildings loaded around the view (`updateOwners` in `src/engine/themes.ts`): the 12 owners with
  the most buildings get a colour and a legend row each, every other owner shares the row "Overig corporatiebezit", a
  building without an owner is not in the layer, and neither is one whose owner the data only calls "Particulier". An owner keeps its colour while the map moves. The layer shows when
  a mapset's layer set contains the layer id `owner`.
- **Candidate foundation type (layer `foundation-candidate`):** a layer for some readers only. Its tiles are a
  source of their own (`foundation_candidate`), which the tile server gives only to a tile token that names it. The
  map reads that from the mapset's token (`tokenSources` in `src/data/tile-token.ts`): only then is the source asked
  for, merged per building as `candidate_type` and `candidate_grade`, and the layer listed. A colour per type and its
  pale shade where the model's grade is "zwak"; the legend has a row for each. Rule and legend are written out in
  `src/engine/themes.ts`, not frozen. The source has no tile list, so the 2D map names its tiles itself.
- **A mapset that shows another model:** the buildings of another model than the one in use are a source for some
  readers only with the vector layer and fields of `buildings` (today `buildings_2027_1`). A mapset whose tile token
  names it shows that model: every buildings tile of that mapset, in 2D and in 3D, is asked at that source
  (`withTileToken` and `buildingsSource` in `src/data/tile-token.ts`), so every layer, legend and count follows without
  a rule of its own. The layer panel says which model the map shows; the building panel reads the API and keeps
  showing the model in use, and says so.
- **Mapsets and links:** `/map/<mapset>` opens a public mapset from the API (`/api/mapset/<id or slug>`): its layer
  set, note, disclaimer, centre and fence. `/map/<mapset>/building/<pand id>(/<panel>)` opens a building on it; the
  earlier map app's old forms (`/kaart/…`, `…/gebouw/…`) and `?lat=…&lng=…` work too. The camera is in the hash
  (`src/map/route.ts`).
- **Mapset and subjects:** a user with more than one mapset chooses it under "Kaartbundel", one choice with all of
  them; another mapset opens in place. Under it, the tabs are the subjects of the open mapset's own layers (Fundering,
  Risico, VFO, Pand, Rapportage, Incidenten: `GROUPS` and `subjectOf` in `src/engine/themes.ts`, each layer under the
  subject of the shared mapset it belongs to). A subject without layers in the mapset has no tab, a mapset of one
  subject has no tabs, and a tab only changes the layer list: the mapset, its fence and the address stay. Layers are
  shown together within one subject.
- **Who sees what:** every view is a mapset's view, as on the earlier map; without a mapset there is no data on the
  map. A guest gets public mapsets only: the one in the address, else the public one looked at last, else the login
  page. A user gets the mapset in the address, else the one looked at last, else their first; an unknown or foreign
  one falls back to their own, with a note; without any mapset they are told so (`components/NoMapsets.vue`). A
  guest gets nothing per building, as on the map before this one: no card, no hover card, and a click opens nothing;
  the colours and the legend are what is public. A building the search or a link points at is only marked. Nothing of
  our data on a building is on the page or in its state. The view with every layer of the country
  exists only for work on the layers (`pnpm dev`, or a build with `VITE_ALL_LAYERS=1`).
- **Login:** the session is the API's cookie (Better Auth), nothing of it is kept here. `src/api/session.ts` asks
  `/api/user/me` once; without a session the visitor is a guest. The login pages are the earlier map app's:
  `/login`, `/forgot-password`, `/reset-password`, `/account` (sign-out), plus the profile and password
  dialogs behind the user menu (`src/pages/AuthPages.vue`, `src/api/auth.ts`). The cookie belongs to the login host's
  site, so on any other host name the map stays a guest's map and the login pages forward to `VITE_LOGIN_HOST`.
  Logging in through the user's organisation (SSO, OpenID Connect): once the e-mail address is filled in, the login
  page asks `/api/auth/sso/lookup` about its domain; an organisation with its own login gets a button "Inloggen via
  …" (or only that button, when the organisation logs in that way only), which goes to the API's start address and
  comes back to the page that was asked for; what went wrong comes back as `?sso_error=` and shows in Dutch.
- **Contact person for meldingen:** under "Uw contactpersoon" the user menu names the member of the user's own
  organisation that meldingen are meant for, when Beheer has set one (`intake_contact` in `/api/user/me`,
  `intakeContactsOf` in `src/api/contacts.ts`). Only the organisation's own users see that person.
- **Contact:** the user menu ends with "Uw contactpersoon": the account holder of the user's organisation (set per
  organisation in the Studio's Beheer, sent with `/api/user/me`), with a mail and a phone link; without one, the general
  address (`VITE_CONTACT_EMAIL`). The map has no "organisation you are working in": someone in several organisations
  with different account holders sees each, with the organisation it is for (`src/api/contacts.ts`).
- **"In het kort", the summary in the building panel** (under the key facts, `src/panel/summary.ts`): three to four fixed sentences in plain Dutch:
  build year and foundation type, what that rests on, the highest risk-indicatie and its source, and the reports and
  herstel in this map. No AI and nothing re-derived: it words what the API sent. "Waarschijnlijk" (afgeleid) and
  "vermoedelijk" (indicatief) follow the recorded reliability by the table at the top of the file. It never says that a
  building has not been researched, only what this user finds in this map, and never denies what the panel shows. Checked by `e2e/summary.mjs`.
- **From a risk to its source:** under "Waarom deze risico-indicatie?" a letter that was read from the building's own
  report gets a button to that report, and one that rests on herstel a button to the herstel (`behind` in
  `src/panel/explanation.ts`). The API names the report; the panel only links to a record it shows anyway.
- **Building panel** (`src/panel/`): for a logged-in user, everything the earlier map app shows for a building, from
  the API's customer part: key facts, Pand, Locatie, Fundering, Funderingsrisico, Onderzoek and Herstel (with their
  samples and documents), Incidenten, the statistics of the neighbourhood (six charts, drawn as SVG by our own
  `StatChart.vue`) and the PDF report. The view is in the address (`…/building/<pand>/<panel>`). Labels and enum texts came from the
  earlier map app and live in `src/panel/labels.json` (edit them there); enum values are matched by name. The research
  types carry their current names, here and in the frozen legend (`RENAMED_ROWS` in `tools/freeze-rules.py`). A guest
  gets no panel and no card (see "Who sees what"). The analysis and statistics calls are the billed
  ones, as today. Under each risk the Funderingsrisico view says "Waarom deze risico-indicatie?": what the letter rests
  on, as the model recorded it and the analysis sends it (`explanation`), worded in `src/panel/explanation.ts`.
  The main view ends with "Informatie doorgeven": the melden form in a new tab, with this building filled
  in and the form's tag for a visit from the map (`meldenLink` in `src/panel/data.ts`, `VITE_MELDEN_URL`).
- **A user's own mapsets:** with a login the organisation's mapsets come from `/api/mapset`; a picker in the panel
  switches between them, and an address without a mapset opens the one looked at last. "Filter op eigendom" keeps only
  the buildings whose owner in our tiles is the user's organisation.
- **Gebiedscijfers:** the blocks of the Stand van het Land (fundermaps.com/stand-van-het-land.html: key figures,
  foundation types, the risk table, risk per foundation type and per decade, foundation types over time, repair costs,
  Verkennend Funderingsonderzoek and the terugmeldingen as counts: the meldportaal, archiefonderzoek and
  melden.fundermaps.com, and how many led to a recalculated risk) for an area of the user's own organisation (`src/components/AreaStatistics.vue`,
  `src/api/statistics.ts`). The API counts them (`/api/map/statistics`, a logged-in session only) with the same rules
  as that page, only for the organisations of the user that have a map and only inside the area that map covers: its
  whole area, a municipality, district or neighbourhood in it, and with "Alleen eigen bezit" only the buildings whose
  owner is the organisation (the rule of "Filter op eigendom"). The model version and the day of the last calculation
  stand with the figures. "Toon op de kaart" puts the hotspots (class D or E on droogstand or ontwateringsdiepte) on the
  map: the hotspot layer when the map has one, else a filter. The country and the provinces are the public page itself,
  for everyone; a guest gets that link and the way in, and nothing is asked of the API. The choice is remembered in the
  browser. The building panel opens the same dialog on the building's own neighbourhood ("Gebiedscijfers" under "In de
  buurt", `src/ui/figures.ts`), for the first of the user's organisations whose map holds it; for a building outside
  every such map it opens on the own area and says so.
- **Follow-up actions on hotspots** (FunderMapsStudio #230), "Opvolging": what an organisation does about a building in
  class D or E: one of seven kinds (a Verkennend Funderingsonderzoek, monitoring, a repeat, small or full repair,
  demolition, the remaining exploitation) with a status (planned, in progress, completed, cancelled), a day and a note.
  In the building panel (`src/panel/BuildingActions.vue`, `…/building/<pand>/actions`) with the history of each action,
  and in Gebiedscijfers (`src/components/AreaActions.vue`) as two lists for the area on the screen: the actions there,
  and the hotspots that have none yet. One form for both (`src/components/ActionForm.vue`), the calls in
  `src/api/actions.ts` (`/api/map/actions…`, a logged-in session only). Users see the actions of their own organisation
  only, on buildings inside its own map; a member who may write rapportages adds an action and changes its status, and a
  status is one more line in the history, never a change to one. A building that is not in class D or E shows the part only
  when it has actions. A guest, and an API without the routes: nothing.
- **An organisation's own assessment** (FunderMapsStudio #169): a municipality can know more about a building than the
  model. In the Funderingsrisico view, users of an organisation whose area holds the building get "Eigen oordeel":
  the organisation's own letter (A to E) and its reason, who wrote it and when; a member who may write rapportages
  can record, change or withdraw it (`src/panel/OwnAssessment.vue`, `/api/assessment/<pand>`). Only that
  organisation sees it. The model's letters under it stay as they are, and so does the map's colour: the tiles are
  everybody's. Where the letter is more favourable than research, a QuickScan or herstel of the building itself, the
  block says so (`src/panel/own-assessment.ts`); an estimate is not held against local knowledge. Everybody else,
  and an API without the route, gets no block.
- **Where you were:** the last position is remembered as the earlier map app does it (`src/map/position.ts`): with the
  account for a user (`/api/user/metadata`, the same keys), in the browser for a guest. A building or a position in
  the address wins.
- **3D or 2D:** the "3D-panden" switch chooses between the 3D models and a plain 2D map: our own building tiles as
  flat shapes, seen from straight above. The choice is remembered. Without a choice a phone and a device without a GPU
  start in 2D, everything else in 3D; `?view=3d|flat` tries the other once. When the 3D source cannot be reached the
  buildings stand up as blocks from the same tiles, so the map still reads as the 3D one. The 3D engine (three.js, the
  scene, the tile workers and the tileset walk, behind `src/engine/engine3d.ts`) is a part of the build of its own,
  fetched the first time the 3D view is shown: a 2D map downloads none of it.
- **"Weergave" folds:** the display switches at the foot of the panel are one row until opened; open or folded is
  remembered in the browser (`fm-settings`). Folded, the row names a switch that stands otherwise than the device starts
  with ("Filter op eigendom aan", "3D-panden uit"; with more than one, "· nog 2"). How to use the map (click, turn) is
  under the row on a first visit, and in the part that folds after that.
- **Trees (a prototype):** in the 3D view, from zoom 15, every tree the BGT has registered stands on the map: the
  BGT's standing trees from our tile server (source `trees`, one tile per map cell of ~600 m, `src/data/trees.ts`;
  the tile server keeps a copy of the BGT's trees from PDOK, refreshed monthly) drawn as one low-poly tree
  per point with instancing (`BuildingLayer.setTrees`), lit like the buildings and casting shadows. The BGT says where a
  tree stands, not how tall it is: the height drawn (6 to 15 m) is made up from the position, the same on every visit.
  A "Bomen" switch turns them off. Nothing is done with them yet beyond showing them.
- **"Wat als"** (the simulation: `src/map/sim.ts`, `src/engine/sim.ts`, `src/components/SimCard.vue`) is in the 3D view of
  every mapset but a public one, for a logged-in user too (`simHere` in `src/map/controller.ts`): there is no panel for
  it there, a link's `sim=` is dropped, the chat does not switch it on, and opening a public mapset ends one that is on.
- **"Hoosbui"** (`src/map/flood.ts`): five rain events with their return period, or the slider's own water level. Events
  and classes come from the approach *Risico ondiepe funderingen* (KBF, KCAF and RVO, July 2025) and its method report,
  the sewer's 20 mm an hour from the Klimaateffectatlas. The net rain (the event minus the sewer) fills the
  neighbourhood from its lowest ground, without run-off; the level against the building's own ground gives the class
  (Nihil to Onvermijdelijk, A to E). What is assumed: the neighbourhood is every building within 120 m (not the CBS
  neighbourhood, which is seldom loaded as a whole, so a class would change with the view); each building stands for an
  equal share of the surface, as the 3D data gives the ground at buildings only; the lowest ground is the fifth
  percentile, so one wrong height does not drink all the water; the threshold is 5 cm above the ground. An event without
  net rain leaves the level at the lowest ground: no building gets water, the lowest ones are class C. Every building is
  coloured, also one on piles: water over the threshold reaches them all. It is an indication to compare
  neighbourhoods, not a prediction for a building, and not the foundation risk: the panel, the hover card and the
  building panel say so. A link: `sim=flood:t100` (the return period in years) or `sim=flood:30` (centimetres).
- **Look:** dark unless the visitor chose light. Shadows, the surroundings and the 2026 colours are simply on. The page
  itself never scrolls (it is clipped): panels and the login pages scroll inside themselves.
- **Phone:** below 640 px the layer panel folds (and folds again when a building opens), the building's panel is a
  sheet from the bottom, lists stack, touch targets are 40 px.
- **Keyboard:** the building panel takes the focus when it opens, each view moves it to its heading, Escape goes back
  a view and then closes the panel; dialogs are native `<dialog>`s.
- **Search:** a BAG number (pand, address or verblijfsobject, with or without `NL.IMBAG.…`) opens
  that building; anything else is an address search: PDOK Locatieserver for the whole country; the API's public building lookup gives the address of a
  selected building.

No private data lives in this repository or the bundle.

## "Ondergrond": the ground under a building

A view of the building panel, for logged-in users only: the layers of soil under the building, from where down there is
firm sand, the groundwater and the piles. In the 3D view the ground itself comes up out of the map with the houses that
stand on it, cut along the front of the building; the houses around it go down meanwhile.

- **The soil** is TNO's GeoTOP (open data, CC0), a national model in blocks of 100 x 100 x 0.5 m: some 30,000 small files,
  78 MB in all, beside this app on its host under `/ground/` and never in this repo or its build (FunderMapsWorker
  `ops/ground/` makes them, checks them and puts them there; the format is at `parseTile`, `src/ground/tiles.ts`).
- **Who sees it** is in `/ground/switch.json` there: `{"for": "off" | "staff" | "users", "release": "v…"}`. No file, or one that
  makes no sense, is off. It hides a view, it protects nothing: the soil is public, and what is said of the building
  comes from the API's own answers to this user.
- **How sure**: the model says nothing certain about one building. Per region the files say in which range real soundings
  found firm sand around the model's; the words follow that (`src/ground/facts.ts`): a depth with its range, only a range, or
  that it cannot be said. Where the model has no data yet the view says so.
- **The piles** are drawn as recorded only when a report this user may see gives their depth. Otherwise open and fading,
  with "Zo zou het kunnen zijn"; not at all when the foundation is unknown, repaired, or not on piles.
- **Nothing is asked twice**: it uses the answers the panel already has (the analysis is a billed call), also when a 2D map
  borrows the 3D view for the block.
- **Not on every device**: without a GPU, with very little memory or with "save data" the panel's drawing of the layers is all
  there is, with a button to try. A device that turns out too slow while the block rises is remembered for a month
  (`src/ground/device.ts`).
- **Colours**: the soil is in greys and browns with hardly any colour, so nothing in it reads as a risk class; the piles
  have the colours of the foundation types.

## Settings (build time)

| Variable | Default |
|---|---|
| `VITE_TILESERVER_URL` | `https://tiles.fundermaps.com` |
| `VITE_BASEMAP_STYLE` | `<tileserver>/style/fundermaps-basemap` |
| `VITE_API_URL` | `https://api.fundermaps.com` |
| `VITE_LOGIN_HOST` | `https://maps.fundermaps.com` |
| `VITE_CONTACT_EMAIL` | `info@fundermaps.com` |
| `VITE_ALL_LAYERS` | unset; `1` shows every layer without a mapset (never for production) |
| `VITE_GROUND` | `/ground`, beside the map on its own host |
| `VITE_PDOK_LOCATIONSERVICE` | `https://api.pdok.nl/bzk/locatieserver/search/v3_1` |
| `VITE_3D_URL` | `https://api.pdok.nl/kadaster/3d-basisvoorziening/ogc/v1/collections/gebouwen/` |
| `VITE_3D_ROOT` | `3dtiles?f=json` (3D BAG: `tileset.json`) |
| `VITE_3D_ATTRIBUTION` | the 3D Basisvoorziening credit line |

## Attribution

3D building models: [3D Basisvoorziening](https://www.pdok.nl/introductie/-/article/3d-basisvoorziening) by Kadaster via PDOK,
CC BY 4.0. (Alternative source: [3DBAG](https://3dbag.nl), TU Delft 3D geoinformation and 3DGI, CC BY 4.0.)
