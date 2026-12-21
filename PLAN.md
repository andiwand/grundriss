# Plan

## Done

- Manual tracing on a scan, its scale, walls, doors, windows, and the file (0.1.0).
- Editing: multiple selection, copy and paste, door hinges, dimensions, and angle snapping.
- Angles: an angle dimension (`Dimension.center`), the angle between two selected walls, and
  curved walls as circular arcs (`Wall.bulge`, `src/model/wallcurve.ts`).
- Export: SVG, PDF, DXF, glTF, and the `.grundriss` package.
- Assisted tracing with OpenCV.js, and a recognition model (U-Net, synthetic plans) in ONNX
  Runtime Web.
- Furniture: generic pieces, the Kenney kit, Poly Haven, and own glTF models.
- The whole building: stories, cellars, attics, stairs, chimneys, and north.
- Roofs on any outline with a setting for each side: gable, half hip, hip, shed, flat, dormers,
  roof windows, and the WoFlV living area under the roof.
- Utilities: water, heating, electricity, and communication, with devices, pipes, and cables.
- Energy: the envelope, the heat loss, the location, the climate of Open-Meteo, the heating per
  year (EN ISO 13790), the hot water, heated and unheated stories, and an hourly balance of
  electricity with PV and a battery.
- PV on the roof faces, and on racks on flat roofs.
- Renovation: variants with measures, an estimate of the cost, the subsidy, and the payback.
- Energy, second step: thermal bridges, ventilation with heat recovery, roof windows as windows,
  net and gross areas, a heat pump with a calculated performance, the heat pump readiness of each
  room, a summer check, and the shade on the PV.
- Renovation, second step: prices for Austria and Germany, interest and price changes in the
  payback, and an estimate of the German subsidy (BEG).
- Doors and windows with a way to open and one or two leaves, collision checks, editing in the
  3D view, and variants with their own floor plan.
- The website: a scroll story at the root of GitHub Pages, in English and in German, with the use
  cases. The app is at `/app/`.
- Topics, the Projects page with autosave in IndexedDB, and the app as an installable PWA.
- Data safety: a limit of the undo, smaller background images, a trash, a backup of all
  projects, warnings about the storage, and a lock against two tabs.
- A PDF report, the quantities as CSV, notes and photos on objects, circuits of electricity, and
  the help of the shortcuts.
- A layout for phones and tablets, with touch input, and a German interface.
- Browser tests with Playwright, and `src/main.ts` in modules of `src/ui/`.
- Revisions: a header in each file with its parent, the history in the browser, the
  "Versions" list, and the check of the file on the disk before a save.
- A self-hosted server: tokens in the path (root, users, plan links), revisions with the parent
  check (409), the edit lease, live updates (server-sent events), server settings and users, and
  share links with rights and end dates. Links that ended go away by themselves.
- Connected plans in the app: copy and move between the browser and a server, a copy of each
  plan for offline viewing, and the public app connects with `#connect=`.
- Images once: the server and the history of the browser store each large image once, by its
  hash (`src/model/blobs.ts`).
- The Docker image on `ghcr.io` for amd64 and arm64, `compose.yaml` with Caddy, releases from
  tags, and a browser test against a real server (`e2e/sharing.e2e.ts`).
- One look for all controls: `src/ui/controls.ts`, the tokens `--control-*`, object lists as
  rows, and a footer for the main action of a dialog (0.4.0).
- Live editing: all people with the right to edit change a plan of a server at the same time.
  The changes are patches by object id that the server applies in order (no CRDT); the undo is
  per person. The others show with their cursor, selection, and story, and a person can follow
  another one, also in "View only".
- Accounts on the server, without email: a setup link for the admin in the log, invite links and
  password links for one use, passwords as scrypt hashes, and a session in an httpOnly cookie. A
  share link (`/s/<token>`) adds a grant for its plan to the session, so one API serves accounts
  and links. A space and a number of plans for each account. The app of a server talks only to
  its own server; the app on GitHub Pages is only local. The data of the server is in
  `data.yaml`.

- The outdoor area: terraces, balconies and roof terraces with railings, paths, driveways,
  lawns, pools, the plot, neighbor buildings, fences, hedges, garden walls, and trees, in 2D, 3D,
  and the exports. Terraces and balconies count a quarter for the WoFlV living area. Trees,
  neighbors, and fences shade the PV; a tree that loses its leaves only in summer.

- A library of furniture packages (GLB models with plan symbols) for all plans: in the browser
  without a server, and on a server for all accounts (the admin) or for one account.

- Edits without the network: a person who can edit a plan of the server edits its copy in the
  browser, which keeps the changes; when the server answers again, they go as a patch on its
  newest revision. A failed send tries again by itself.

## Next

- **The rest of the outdoor area.** The areas help to choose a mowing robot, with its zones;
  the floor area and no-go zones do the same for a vacuum robot. A site plan for a building
  permit: the distances of the house to the boundary of the plot, and the heights of the
  ground. A slope of the ground, and steps between the levels of the garden.
- **The house as a library.** First a module that only builds the 3D scene from a building,
  without the editor: `buildGroup()` in `src/view3d/view3d.ts` today, mixed with the editing.
  Then a web component, `<grundriss-view src="house.grundriss">`, with a small API: lights on
  and off (each fixture has an id), the sun from a date and the location of the plan (the sun
  position is in `src/model/climate.ts`), the weather (clouds, rain, snow), markers (cameras,
  sensors, a robot), and events for a click on a room or a device. A 2D mode for weak wall
  tablets. Then a card for Home Assistant on top of it: its settings map fixtures to entities,
  so the file stays free of Home Assistant; a click switches a light or opens a camera stream.

## Later

- **A public service.** We run the same server for all users, in the EU, with the business model
  below. A floor plan of a home is personal data (GDPR), so a user must be able to delete a plan,
  and the service needs a privacy policy.
- **Merge of the fields of one object.** Offline changes merge by object and by field, and the
  later change of a field wins. A CRDT (Yjs or Automerge) only if that is not enough, for
  example for the text of a note that two people change at the same time.
- **API tokens.** For clients that are not the app, for example a script, a backup, or the card
  for Home Assistant: an account makes a token with its own rights and an end date. The client
  sends it as `Authorization: Bearer …` to the same `/api/`, and the server takes the rights as
  for a session.
- **Open sign-up.** Everybody can make an account, with an email to confirm it and to reset the
  password. The mail goes through SMTP (nodemailer), for example the mail server of stefl.at at
  easyname. Against spam: a rate limit for each IP address, a proof of work that we host
  ourselves (for example ALTCHA, no cookies and no Google), and the space limit of each account.
  A person can delete the account with all its plans (GDPR). The website of the server then shows
  "Sign up" next to "Log in".

## Business model

The app stays free and open source, with all features that work without a server. Money comes
only from the server: the hosting of plans and the collaboration.

- **A price for each shared plan.** One payment, for example for one renovation project with an
  architect and the craftsmen. This fits private users, who have one house and a project of
  some months. The plan stays online for a set time, or until the owner deletes it.
- **A subscription.** For energy consultants, architects, and planners with many plans and a
  team. A price for each seat and month.

Before we build the payment, GitHub Sponsors can show with no work if people pay at all.

**Enterprise** (self-hosting with a contract for support) is not a goal now. The possible
customers are energy consultancies, offices of architects, housing cooperatives, and public
bodies. Their sales take a long time, and a contract for support needs a reliability that one
person cannot give. The server stays easy to self-host, so we can decide this again when an
organization asks.

### Payment

A merchant of record sells to the customer in its own name. It handles the VAT of each
country, the invoices, the refunds, and the chargebacks. We get one payout and one invoice from
it. Examples: Paddle, Lemon Squeezy, and Polar.sh (made for open source). The fee is about 4 to
5 % and a small fixed amount for each sale; check the current prices.

The alternative is Stripe. Its fee is lower, but then we are the seller: we register for the
one-stop shop (OSS) of the EU VAT and send a VAT return each quarter. This is worth it only when
the revenue is large enough.

In both cases we need a registered business (in Austria a trade license), terms of service, a
privacy policy, and an Impressum. A tax adviser must check the setup once.

### License

Today the only author is the owner of the project, so the license can still change freely.
After the first outside contribution, a change needs the consent of each contributor. The
options:

- **MPL-2.0 for all, as today.** Simple, and friendly to contributors. But another company can
  run our server as a paid service and keep its changes private, if it puts the changes in new
  files.
- **AGPL-3.0 for the server, MPL-2.0 for the app.** A hosted service of the server must publish
  its changes. A commercial license for companies that do not accept the AGPL (a dual license)
  needs a contributor license agreement (CLA) for each outside contribution.
- **AGPL-3.0 for all.** The strongest protection, and still open source. But it can stop
  companies that want to use parts of the app in their own products.

Recommendation: the second option. Decide before the code of the server is public, or before
the first outside contribution.

## Native apps

The app already runs on phones, tablets, and desktops as a PWA. A native app adds a place in
the app stores, the file system of the device, and a better feeling of a "real" app.

Recommendation: keep one TypeScript code base, and put it in a native shell:

- **Desktop**: Tauri (the web view of the system, about 10 MB) or Electron (larger, but the same
  browser on each system).
- **iOS and Android**: Capacitor, with plugins for the files, the camera, and sharing.

All three use the existing code without change, so there is no duplicated code.

A rewrite in C++ (or Rust) is not a good way to remove duplication, because:

- No duplication exists today. One code base serves the browser, the PWA, and the shells above.
- A rewrite would replace Three.js, OpenCV.js, ONNX Runtime Web, the SVG editor, and the PDF and
  DXF export. That is all of the code, and the users get no new feature from it.
- A native interface needs a toolkit for each platform, or Qt. Qt in the browser (WASM) is large
  and slow to load, so the web app, which is the way most people find the app, would become
  worse.
- The server in TypeScript shares the model code with the app. A C++ app would need the file
  format two times, or a C++ server.

C++ or Rust compiled to WASM makes sense later for one slow part only, if a profile shows the
need (see the decisions). Then the same WASM module runs in the browser and in each shell.

- **Sync with git.** For people without a server, or who do not want a public or paid one: a
  plan is a folder in a git repository, and each save is a commit, so git keeps the revisions.
  The folder has the content of a package unzipped (`plan.yaml`, `backgrounds/`, `models/`),
  because a ZIP file has no useful diff; YAML gives readable diffs. A pull merges with the
  patches by object id (`src/model/patch.ts`), not with the text merge of git, and a conflict
  of one field shows in the app. The options:
  - The installed app writes the folder to the disk (File System Access API), and the user runs
    git or a git client. No new code for git, but only in Chromium, and the user needs git.
  - The app talks git itself with isomorphic-git, to any host (GitHub, Codeberg, Gitea, a home
    server). A browser needs a CORS proxy for most hosts, and the token of the host stays in the
    browser.
  - The API of one host (GitHub or Gitea) with a token: no proxy, but only for that host.

  Large images make the repository grow with each change of the image, so the images keep a
  name by their hash, as on the server.

## Ideas

- Sections and elevations: a cut along a line, and a view of each facade, with the heights.
- Automatic dimension chains, a title block in the PDF, and DXF layers by a standard.
- Existing and new state: walls to demolish and new walls, in red and yellow.
- IFC export for other building and energy programs.
- The heat loss to EN 12831 room by room: rooms of other temperatures, and the ground to
  EN ISO 13370.
- Better recognition: real scans and walls drawn as two thin lines in the training data.
- Photos of the notes in the PDF report.
- A sun and shadow study: a slider for the time of day and the date, with the shadows on the
  terrace and the PV.
- The horizon of the terrain: mountains hide the low sun, so the PV yield in winter and the
  sunrise in a valley differ from a flat horizon. `horizon_profile()` of
  [almucantar](https://github.com/andiwand/almucantar) (C++ in WASM, MPL-2.0) calculates it from
  elevation tiles. Load the module only for this, after `@almucantar/core` is on npm. The sun
  position itself stays `sunPosition()` in `src/model/climate.ts`, which is exact enough.
- Neighbor buildings from OpenStreetMap, with their heights if OSM has them, from the location
  of the plan.
- Measured data in the energy model: the heating use or the room temperatures from Home
  Assistant, compared with the model, to correct the estimate of the heat loss.
- The view of cameras and the reach of motion sensors as cones on the plan, to plan their places.
- An import of a room scan from an iPhone with LiDAR (Apple RoomPlan: walls, doors, windows).
- IKEA furniture as a source of the catalog, after the generic pieces. IKEA has no open data:
  it has no public API, and the GLB models of its product pages are under its terms of use,
  which allow only personal use in some countries. The open
  [IKEA 3D Assembly Dataset](https://github.com/IKEA/IKEA3DAssemblyDataset) has only 5 products,
  under CC BY-NC-SA 4.0 for research. The options:
  - Nothing new: the user downloads a model for personal use and adds it with the glTF import.
  - Generic pieces with the common IKEA sizes (for example a wardrobe of 100 × 58 × 236 cm),
    without the product names, because they are trademarks. Sizes are facts, so this needs no
    license. This is the recommended option.
  - A license from Inter IKEA Systems for the real models.

## Known limits

The first versions of the milestones have these limits. Each one is a candidate for a later
step.

- **Roofs**: where two neighboring sides have different overhangs, a small step
  stays at their corner. In 3D, a dormer does not cut a hole in the main roof face. A flat roof
  ignores dormers and roof windows.
- **Attic and energy**: the clear height ignores the thickness of the roof. Where two roofs
  overlap on the plan, the overlap counts two times. The heat loss ignores the heat flow between
  rooms of different temperatures, and the ground has a flat factor. A slab counts to the ground or to an unheated story only under the label point of the
  room, so a room that sticks out past the story below loses nothing through that part.
- **Half hip**: dormers and roof windows go only on eave sides, not on the hip face of a half
  hip.
- **Electricity and renovation**: the household uses one usual day for all days, with more in
  winter. The performance of the heat pump is a part of the Carnot performance, not the data of
  a product. The battery has no losses at rest. The prices of the renovation are rough values for
  Austria and Germany, 2025, and the subsidy is only for Germany and without the bonuses for the
  income and the iSFP. A variant does not keep the own layers of single walls.
- **Summer**: each room is one node, so the peaks are lower than in a real room. The model has no
  heat flow between rooms and no shade of the eaves.
- **Shade**: the shade of the PV counts the roofs, the dormers, the chimneys, the trees, the
  neighbor buildings, and the fences, but not the walls of the house or the rows of other
  fields. A crown is a prism of eight sides, and a tree without leaves does not shade. The loss
  is linear in the lit area.
- **Languages**: the names of the Kenney models stay English. A plan stores the names of new
  stories and roofs in the language of the code (English), and the app translates them when it
  shows them. Some error messages with values stay English.
- **Collisions**: the check works on one story at a time and in the plan, with heights only for
  furniture against the leaves. It does not check furniture under a roof, devices, or lines. The
  app prevents only the overlap of openings on one wall; furniture can still go into a wall.
- **3D editing**: a drag moves objects; it does not turn them or change their size. A wall can be
  selected in 3D, but it moves only in 2D.
- **Variants**: a variant with its own floor plan keeps a full copy of its stories, with the notes
  and photos, so the file grows. All variants share the background images. The estimate of a
  floor plan does not know which walls carry a load; it only warns.
- **Furniture**: the app does not check furniture under a roof. A tall piece under the slope
  goes through the roof without a warning. A compound name without spaces ("gothicbed") can go
  to the wrong group of the catalog.
- **Curved walls**: a curved wall is a circular arc; other curves (an ellipse, a spline) are not
  possible. The joins use the direction of the arc at the vertex, so a thick wall at a sharp
  bend can have a small step. A curved wall has no lengths of its sides and no automatic
  dimension lines, is not part of a line of walls (merge, align), and the energy model gives
  it one direction, the one of the middle of its arc. A door or a window in it is straight
  between its ends, and its sill and head are flat. The 3D drag of an opening and the floor
  plan of a variant use the line between the ends.
- **Recognition**: the model learned only from synthetic plans. It does not find walls that are
  drawn as two thin lines.
- **Climate**: the typical year is the mean of each hour of 10 years, so it has no cloudy or
  clear days, only mean days. The annual sums are right, but the transposition of mean hours can
  differ a little from real hours. The data comes from a reanalysis (ERA5) on a grid of about
  10 to 25 km, not from a station. The PV yield ignores snow and the spectrum. The design
  temperature (the coldest mean of 48 hours in 10 years) is not the value of a national annex to
  EN 12831.

## Decisions

- **TypeScript in the browser, no server.** A plan has a few hundred objects, so JavaScript is
  fast enough. The image processing uses libraries that are already WASM. Own WASM code comes
  only if a profile shows a need.
- **SVG for 2D.** It gives hit testing, crisp lines at each zoom, and a simple SVG export.
- **Three.js for 3D.** A wall is a set of boxes around its openings, so no CSG is necessary.
- **Snapshot undo.** The history keeps copies of the plan, not commands. That is simple and
  always correct for plans of this size.
- **The background image is in the file** as a data URL, so that a file contains everything.
- **YAML for the data of the server.** The accounts, the share links, and the plans are in one file,
  `data.yaml`, because a server has few users and plans, and a person can read and fix the file.
  The revisions stay JSON, because they are plan files.
