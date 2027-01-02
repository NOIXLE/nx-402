# nx-eye

Painting and paper-tear collage studio that runs entirely in the browser. Paint with layers and pressure-sensitive brushes, or lasso any part of a photo to get a torn-paper cutout, then arrange the cutouts on a canvas and export a transparent PNG.

- **Installable PWA**: desktop (Chrome/Edge), Android and iOS (Safari → Share → *Add to Home Screen*)
- **Works offline** after the first visit
- **Your work is saved automatically**: photos, cutouts, layers and settings stay on your device (IndexedDB) between visits. Nothing is uploaded anywhere.
- **No build step**: plain HTML, CSS and JavaScript modules

## Features

| Cut mode | Canvas mode |
| --- | --- |
| Open, drag-drop or **paste** (Ctrl+V) several photos | Drag cutouts from the history onto the board |
| Freehand lasso → torn-paper cutout | Move, **right-drag to rotate**, Ctrl-drag or corner handle to resize |
| Roughness, border, fibers, paper texture | Multi-select (Shift, marquee), lock, opacity, reorder and rename layers |
| Re-roll a cutout's tear | **Groups**, duplicate, copy / cut / paste of layers and whole groups |
|  | Locked reference images / sketches |
|  | **One shadow for the whole collage**, plus a faint shade between cutouts |
| Auto-copy cutouts to the clipboard | **Canvas size**: presets (4:3, 16:9, square, 4:5, 9:16 story, A4, US Letter) or any custom size from 100 to 8000 px |
|  | Export a transparent PNG (share sheet on mobile) |

**Undo / redo:** `Ctrl+Z` undoes, `Ctrl+Y` (or `Ctrl+Shift+Z`) redoes. On macOS use `Cmd`. The undo and redo buttons are in the bottom dock, and their tooltip names the step. Everything that changes your work can be undone: opening and closing photos, cutouts, re-rolls, deleting cutouts, adding, moving, resizing, rotating, reordering, grouping, copying, renaming, locking and deleting layers, opacity, background and canvas size. A whole drag counts as one step. Up to 100 steps are kept per session; reloading the page starts a fresh history.

**Shortcuts:** `L` lasso, `H` / hold `Space` pan, `Ctrl+Z` / `Ctrl+Y` undo / redo, `Ctrl+0` fit view, `+`/`-` zoom, `Del` delete layers, `Ctrl+D` or `Alt`-drag duplicate, `Ctrl+C` / `X` / `V` copy / cut / paste, `Ctrl+G` / `Ctrl+Shift+G` group / ungroup, `Ctrl+A` select all, `Esc` cancel. Two-finger pinch zooms on touch screens.

**Groups:** clicking any piece of a group on the canvas grabs the whole group; double-click picks a single piece. In the layers panel, drag layers into or out of a group, and double-click a name to rename it.

**Shadows:** cutouts are treated as glued together into one sheet, and only that sheet casts a shadow on the canvas, so stacking more pieces never makes it darker. Shadow size is relative to the canvas size.

Resizing the canvas keeps your composition centered.

When installed on desktop you can also right-click an image in your file manager → *Open with → nx-eye*.

## Run locally

The app uses ES modules and a service worker, so it has to be served over `http://localhost`. Opening `index.html` directly (`file://`) won't work.

```bash
# any static server works, for example:
python -m http.server 8080
# or
npm start            # runs `npx serve` on port 8080
```

Then open <http://localhost:8080>.

## Deploy to GitHub Pages

1. Create an empty repository on GitHub (no README, so there's nothing to merge), then push:
   ```bash
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The **Deploy to GitHub Pages** workflow runs on every push to `main` (it's also under the *Actions* tab). When it finishes, the site is live at `https://<you>.github.io/<repo>/`.

All paths are relative, so the app works under any repository name or a custom domain.

## How caching works

There are two separate caches.

**1. The app itself (service worker, `sw.js`)**

- On deploy, the workflow stamps `sw.js` with a unique `BUILD_ID` (commit SHA + run number).
- Installed users get the app from the cache, so it starts instantly and works offline. Every file in a version is cached together, so a user never ends up with a mix of old and new files.
- After a new deploy the app downloads the new version in the background, then shows **"New version available · Update"**. Clicking it saves the session, switches versions and reloads. Old caches are deleted.
- Google Fonts (Google Sans and the icon font) are cached too, so icons still render offline.
- Without the stamp (when served locally, or published with *Deploy from a branch* instead of the workflow) the service worker uses **network-first**: you always get the latest files when online, and the cached copy when offline. That's why local edits show up on a normal reload.

**2. Your work (IndexedDB + localStorage)**

- Each image (photo, cutout, reference) is stored **once** as a binary Blob with a stable id. History items and layers point to those ids, so one cutout used in five layers is stored once.
- The session description (layer positions, history, which photo is open) is a small JSON record. Saves happen automatically, debounced, never out of order, and immediately when the tab is hidden or closed.
- Images nobody uses any more are removed from storage automatically. Images that only the undo history still needs are kept until the next reload.
- The app asks the browser for persistent storage, so the browser won't evict it on its own.
- **Clear cache** (in the history panel) deletes everything after a confirmation.
- Sessions saved by the old single-file version are migrated automatically on first load.
- Data saved under the former name (NX-402) is copied over on first load; the old copy is left untouched.

> GitHub Pages serves all your repos from the same origin (`<you>.github.io`). Every cache and storage key here is prefixed with `nx-eye`, so it won't collide with your other projects.

## Project structure

```
index.html              App markup
manifest.webmanifest    PWA manifest (name, icons, file handlers)
sw.js                   Service worker (offline cache + updates)
css/
  theme.css             Design tokens (dark/light), reset
  layout.css            Page layout, responsive rules
  components.css        Buttons, sliders, layers, history, toasts
js/
  main.js               Entry point: wiring + startup
  theme-boot.js         Applies the saved theme before first paint
  dom.js / state.js     Element references, safe DOM helper, app state
  ui.js                 Toasts, sliders, settings, button states
  storage.js            IndexedDB + localStorage (low level)
  assets.js             In-memory image registry (object URLs)
  session.js            Autosave / restore / migration
  undo.js               Undo / redo history (snapshots)
  viewport.js           Canvas sizing, zoom, fit, render scheduling
  tear-engine.js        Procedural torn-paper generator (pure)
  tear-mode.js          Cut mode: photos, lasso render, cutouts
  board.js              Canvas mode: rendering, selection actions, canvas size, export
  layers.js             Layer model: order, groups, copies (no DOM)
  layers-panel.js       Layers panel: list, groups, drag to reorder, rename
  paper-compositor.js   Glues cutouts into one sheet and draws its shadow (no app state)
  history.js            Cutout history panel
  input.js              Pointer, touch/pinch, keyboard, drag & drop, paste
  modes.js              Mode/tool/theme/sidebar switching
  sample.js             Procedural sample photo
  pwa.js                SW registration, update prompt, install button
icons/                  App icons (SVG + PNG, maskable, Apple touch)
tools/
  verify-precache.mjs   Checks sw.js lists every app file (also runs in CI)
.github/workflows/
  deploy.yml            Builds & deploys to GitHub Pages
```

## Maintenance notes

- **Adding a file** (new JS module, CSS or icon): add it to `PRECACHE` in `sw.js`, otherwise it won't be available offline. `npm run verify` checks this, and the deploy fails if the list is out of date.
- **Adding an icon** (Material Symbols): the font is loaded as a subset containing only the icons the app uses. Add the new icon's name to `icon_names=` in the font `<link>` in `index.html`, keeping the list in **alphabetical order**.
- **Changing the logo**: replace `icons/icon.svg` and the PNGs in `icons/`, keeping the same file names and sizes.
- `CACHE_VERSION` in `sw.js` only needs a bump if you deploy without the workflow and want to force a cache refresh.

## Paint (in progress)

`art.html` is the main window. Paintings open in tabs, and the collage board opens as another tab; "Send to Paint" turns its cutouts into layers. It has pressure and tilt brushes, scatter, folders, masks, layer effects, adjustment layers, selections, transform and mesh warp, crop and straighten, retouching (clone, heal, dodge, burn, sponge), text, shapes, gradients, filters, a history list, a reference window and a scratch pad, a second view you can paint in, symmetry, several rulers, text along a curve, timelapse videos, about 57 textures, 40 brush tips and 109 scatter shapes (plus your own images), 8 and 16-bit PSD files, CMYK copies and editable shortcuts (F1). Ctrl + K finds any command. A new canvas has one white layer; where nothing is painted you see transparency squares, light or dark, or a plain color: the swatches under the navigator switch between them. Paintings stay linked to their file (Chrome and Edge): Ctrl + S saves over it, a dot on the tab shows unsaved changes, and closing offers to save them. A PNG, JPEG or WebP is saved back in its own format while it is one plain layer; after that it asks for a PSD. Other browsers download a copy instead. Save as (Ctrl + Shift + S) writes PSD, PNG, JPEG or WebP; a picture that can't hold the layers is saved as a flattened copy. Resizing the canvas, pasting and adding images never cut layers: what doesn't fit stays outside the canvas, also in PSD files. The crop tool does cut. In the layer list, Ctrl + click adds or takes away a layer and Shift + click picks a range; moving, transforming, opacity, folders, merging and deleting then apply to all of them. The plan and what is missing are in `docs/ARTE.md` (Spanish).

```
npm test                             # painting engine, compared with reference pixels
node tools/test-art-browser.mjs      # the page itself, in headless Chrome or Chromium (Windows, Linux, macOS)
                                     # add "<folder> <part>" to run one part: basics, tools, panel, retouch, photo,
                                     # extras, ui, layers or speed. Parts can run at the same time, except speed
```

On Linux, many desktops use Alt + drag to move windows, so pick colors with the right mouse button and change the brush size with `[` and `]`.
