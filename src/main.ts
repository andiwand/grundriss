import { type Tool } from "./editor/editor2d";
import { CSV_DE, CSV_EN, takeoffZip } from "./export/csv";
import { buildingReport } from "./export/report";
import { currentLanguage, errorText, locale, setLanguage, t, translatePage } from "./i18n";
import { fmt } from "./model/format";
import { buildingTakeoff } from "./model/takeoff";
import { isCompact, selectionChanged, setupCompact, toolChanged, topicChanged } from "./ui/compact";
import { renderContents } from "./ui/contents";
import { setupRemote } from "./ui/remote";
import { setupPresence } from "./ui/presence";
import { setupEdit3d } from "./ui/edit3d";
import {
  $,
  app,
  doc,
  editor,
  HINTS,
  type LayerName,
  shell,
  showStatus,
  status,
  type Topic,
  type View,
  view3d,
} from "./ui/context";
import { placeMenu } from "./ui/panel";
import {
  confirmDiscard,
  hasUnsavedChanges,
  load,
  newPlan,
  openExample,
  openFileData,
  openFile,
  projectId,
  projectName,
  renderHome,
  scheduleAutosave,
  showOpenError,
  startProjects,
  storageOk,
  storeProject,
  updateTitle,
  keepFileRevision,
  openVersions,
} from "./ui/projects";
import { renderVariantSwitch } from "./ui/renovation";
import { renderPanel } from "./ui/selection";
import { showShortcuts } from "./ui/shortcuts";
import { backgroundElement, replaceBackground, tracing, work } from "./ui/tracing";
import { drawInsulation, openServicesMenu } from "./ui/utilities";

import { fillIcons, icon } from "./icons";

import { buildingExports } from "./export/building";

import { modelSymbols, slug, storyExtras } from "./export/context";

import { buildingToDxf } from "./export/dxf";

import { buildingToPdf, type PlanOptions } from "./export/pdf";
import { checkbox } from "./ui/controls";
import { actionButton, dialog, footer, note } from "./ui/dialog";

import { planToSvg } from "./export/svg";

import { checkFileRevision } from "./io/file-revision";
import { EXPORT_TYPES, pickFile, readImage, saveBlob, savePlanFile } from "./io/files";

import { isPackageName, writePackage } from "./io/package";

import { renameProject } from "./io/projects";

import { addCellar, addStoryOnTop, findStory } from "./model/building";
import { roofGeometries } from "./model/roof";

import { newRevision, serializeBuilding, serializeBuildingYaml } from "./model/file";
import { isJsonName } from "./model/yaml";
import { APP_VERSION } from "./version";

import type { Building, Point, ServiceSystem } from "./model/types";

import { Catalog } from "./ui/catalog";

import { topView } from "./view3d/models";

import { buildModelAsync } from "./view3d/view3d";

import { MAP_SOURCES, type MapSourceId } from "./io/tiles";
import { fitBar, inOneRow, noScroll } from "./ui/fit";
import { writeGlb } from "./furniture/gltf";

translatePage();
fillIcons();

const languageButton = $("#language");
// The button shows the code of the other language, and its title names it in full.
languageButton.append(currentLanguage() === "de" ? "EN" : "DE");
languageButton.title = currentLanguage() === "de" ? "Switch to English" : "Auf Deutsch umschalten";
languageButton.addEventListener("click", () =>
  setLanguage(currentLanguage() === "de" ? "en" : "de"),
);

// ----- Topics -----

/** The split view is not available on a phone, and in the topics with a wide panel. */
function updateSplitButton(): void {
  $<HTMLButtonElement>('[data-view="split"]').disabled =
    isCompact() || document.body.classList.contains("wide");
}

const SERVICE_LAYERS = { water: false, heating: false, electric: false, comms: false };

/**
 * The layers that each topic shows when the user opens it. The background is not in the list,
 * because the user sets it for all topics. A change in the Layers menu stays with the topic.
 */
const topicLayers: Record<Topic, Partial<Record<LayerName, boolean>>> = {
  overview: { ...SERVICE_LAYERS, pv: false, insulation: false },
  structure: { ...SERVICE_LAYERS, pv: false, insulation: false },
  outdoor: { ...SERVICE_LAYERS, pv: false, insulation: false },
  utilities: {
    water: true,
    heating: true,
    electric: true,
    comms: true,
    pv: true,
    insulation: false,
  },
  interior: { ...SERVICE_LAYERS, pv: false, insulation: false },
  energy: { ...SERVICE_LAYERS, pv: true, insulation: true },
  renovation: { ...SERVICE_LAYERS, pv: true, insulation: true },
};

/** The topic of the tools that do not belong to all topics. */
const TOOL_TOPIC: Partial<Record<Tool, Topic>> = {
  calibrate: "structure",
  rectify: "structure",
  map: "energy",
  wall: "structure",
  door: "structure",
  window: "structure",
  stair: "structure",
  chimney: "structure",
  dimension: "structure",
  angle: "structure",
  area: "outdoor",
  fence: "outdoor",
  tree: "outdoor",
  fixture: "utilities",
  run: "utilities",
  furniture: "interior",
};

const HOME_HINT = t("Click a plan to open it, or start a new plan.");

const OVERVIEW_HINT = t("Click a part of the plan to open it in its topic.");

/** Shows the home page. The open plan closes; it is already in the browser. */
async function showHome(): Promise<void> {
  if (app.planOpen && !(await confirmDiscard())) return;
  app.planOpen = false;
  closeMenus();
  if (catalog.isOpen) catalog.close();
  editor.cancel();
  document.body.classList.add("no-plan");
  $("#brand").title = "";
  $("#home").hidden = false;
  $("#account").hidden = true;
  document.body.classList.remove("account-page");
  $("#area").hidden = true;
  $("#overview").hidden = true;
  document.title = "Grundriss";
  renderHome();
  showStatus(HOME_HINT);
}

/** Leaves the home page for the open plan, in the topic. */
function enterPlan(next: Topic): void {
  app.planOpen = true;
  document.body.classList.remove("no-plan");
  $("#brand").title = t(
    "Close the plan and show the projects. The plan is already saved in the browser.",
  );
  $("#home").hidden = true;
  $("#account").hidden = true;
  document.body.classList.remove("account-page");
  if (status.textContent === HOME_HINT) showStatus(HINTS[editor.tool]);
  updateTitle();
  setTopic(next);
}

/**
 * Opens the topic: its tools, its layers, and its panel. The overview shows the contents of the
 * plan in place of the views.
 */
function setTopic(next: Topic): void {
  app.topic = next;
  const overview = next === "overview";
  // The overview hides the plan, so a key must not change a selection that nobody sees.
  if (overview) editor.select(null);
  $("#overview").hidden = !overview;
  $("#area").hidden = overview;
  document.body.classList.toggle("overview", overview);
  // The energy has no split view: its wide panel takes the place of one view.
  const wide = next === "energy";
  document.body.classList.toggle("wide", wide);
  // The renovation has one column of variants: a panel of medium width is enough.
  document.body.classList.toggle("medium", next === "renovation");
  updateSplitButton();
  if (wide && currentView === "split") {
    viewBeforeWide = "split";
    setView("2d");
  } else if (!wide && viewBeforeWide) {
    setView(viewBeforeWide);
    viewBeforeWide = null;
  }
  if (overview) {
    renderContents();
    showStatus(OVERVIEW_HINT);
  } else if (status.textContent === OVERVIEW_HINT) showStatus(HINTS[editor.tool]);
  if (!overview && app.fitPending) {
    app.fitPending = false;
    // The views get their size in the next frame.
    requestAnimationFrame(() => {
      editor.fit();
      fit3d();
    });
  }
  for (const element of document.querySelectorAll<HTMLButtonElement>("[data-topic-tab]")) {
    element.classList.toggle("active", element.dataset.topicTab === next);
  }
  for (const element of document.querySelectorAll<HTMLElement>("#tools [data-topic]")) {
    element.hidden = element.dataset.topic !== next;
  }
  // The divider after the tools of all topics shows only if the topic has its own tools.
  $("#tools .divider:not([data-topic])").hidden = !document.querySelector(
    `#tools [data-topic="${next}"]`,
  );
  for (const input of document.querySelectorAll<HTMLInputElement>("[data-layer]")) {
    const value = topicLayers[next][input.dataset.layer as LayerName];
    if (value !== undefined) input.checked = value;
  }
  closeMenus();
  if (next !== "interior" && catalog.isOpen) catalog.close();
  const owner = TOOL_TOPIC[editor.tool];
  if (owner && owner !== next) setTool("select");
  applyLayers();
  topicChanged();
}

/** The tools that do not change the plan, so they also work in a plan to view. */
// The measure tool shows a distance and does not change the plan, so a plan to view has it too.
const VIEW_TOOLS = new Set<Tool>(["select", "pan", "measure"]);

function setTool(tool: Tool): void {
  if (doc.readOnly && !VIEW_TOOLS.has(tool)) return doc.onBlocked();
  // The scale and the straightening need a background, also from a shortcut.
  if ((tool === "calibrate" || tool === "rectify") && !doc.plan.background) {
    showStatus(t("Load a background first."));
    return;
  }
  // A tool of another topic, for example from a shortcut, opens its topic first.
  const owner = TOOL_TOPIC[tool];
  if (owner && owner !== app.topic) setTopic(owner);
  // A tool that draws on a story leaves the roof level.
  if (!VIEW_TOOLS.has(tool)) setRoofLevel(false);
  // A tool for an outdoor part shows the kind of the next object in the panel.
  if (tool === "area" || tool === "fence" || tool === "tree") editor.select(null);
  editor.tool = tool;
  app.calibration = null;
  startTool(tool);
}

/**
 * Marks a new tool, shows its hint, and opens the 2D view if the tool draws there. The message
 * of the 2D view comes after the hint, so that the user sees why the view changed.
 */
function startTool(tool: Tool): void {
  markTool(tool);
  showStatus(HINTS[tool]);
  if (tool !== "select" && tool !== "pan") showDrawingView();
  renderPanel();
}

/**
 * The tools that draw or place work in the 2D view. In the 3D view, such a tool opens the 2D view
 * next to it, or in place of it on a phone, so that the tool does not do nothing.
 */
function showDrawingView(): void {
  if (currentView !== "3d") return;
  setView(isCompact() ? "2d" : "split");
  showStatus(t("This tool draws in the 2D view."));
}

/** Marks the button of the tool in the palette. The furniture button shows the open catalog. */
function markTool(tool: Tool): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
    button.classList.toggle("active", button.dataset.tool === tool);
  }
  $("#furniture").classList.toggle("active", tool === "furniture" || catalog.isOpen);
  toolChanged(tool);
}

let currentView: View = "split";

/** The view before a topic with a wide panel, if it changed the view, so that it comes back. */
let viewBeforeWide: View | null = null;

function setView(view: View): void {
  // A phone shows one view at a time.
  if (view === "split" && isCompact()) view = "2d";
  currentView = view;
  $("#area").className = `view-${view}`;
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    button.classList.toggle("active", button.dataset.view === view);
  }
}

// ----- Assisted tracing -----

editor.onCorners = (corners) => {
  const background = doc.plan.background;
  if (!background) return;
  const pixels = corners.map((p) => ({
    x: (p.x - background.x) / background.scale,
    y: (p.y - background.y) / background.scale,
  })) as typeof corners;
  void work(t("Straightening the image…"), async (current, source) => {
    const { rectify } = await tracing();
    const image = await rectify(await backgroundElement(source), pixels);
    if (!current()) return;
    replaceBackground(image);
    editor.clearCalibration();
    editor.fit();
    setTool("calibrate");
    showStatus(t("The image is straight. Its size changed, so set the scale again."));
  });
};

// ----- Stories -----

let showAbove = false;

/**
 * The roof level: the view from above with the roofs of all stories (Editor2D.roofLevel). It is
 * an entry of the list of the stories, but not a story of the plan.
 */
function setRoofLevel(on: boolean, fit = true): void {
  if (editor.roofLevel === on) return;
  editor.roofLevel = on;
  document.body.classList.toggle("roof-level", on);
  // The roof level keeps a selected roof, and a story keeps nothing of the roof level.
  const roofs = editor.selection.filter((i) => i.kind === "roof" || i.kind === "roof-corner");
  editor.select(on ? roofs : null);
  if (on && !VIEW_TOOLS.has(editor.tool)) setTool("select");
  renderStories();
  renderPanel();
  update3d();
  if (on && fit) requestAnimationFrame(() => editor.fit());
}

/**
 * The short names of the stories in the rail: 0 is the lowest story above the ground, the stories
 * above it count up, and the cellars count down from −1.
 */
function storyNumbers(): Map<string, string> {
  const stories = doc.building.stories;
  const above = stories.filter((s) => s.elevation >= 0);
  const below = stories.filter((s) => s.elevation < 0).reverse();
  // A building with only cellars, for example a new plan with negative floors, counts from 0.
  const numbers = new Map<string, string>();
  if (above.length === 0) stories.forEach((s, i) => numbers.set(s.id, String(i)));
  else {
    above.forEach((s, i) => numbers.set(s.id, String(i)));
    below.forEach((s, i) => numbers.set(s.id, `−${i + 1}`));
  }
  return numbers;
}

/** The level of a story as a text: +2,75, ±0,00, or −1,70. */
function levelText(elevation: number): string {
  const sign = elevation > 0 ? "+" : elevation < 0 ? "−" : "±";
  return `${sign}${fmt(Math.abs(elevation), 2)}`;
}

/**
 * The stories in the rail, from the roof level at the top to the lowest cellar, and the button
 * to add a story. Each story shows its number in the rail, and its name and level on a phone.
 * The chip at the top left of each view names the active story.
 */
function renderStories(): void {
  const list = $("#stories");
  list.replaceChildren();
  const active = editor.roofLevel ? null : doc.activeStoryId;
  const numbers = storyNumbers();
  const entry = (name: string, short: string | null, level: string, title: string) => {
    const element = document.createElement("button");
    element.className = "story";
    element.title = title;
    // The rail of a desktop shows only the number, so the name and the level are in the label.
    element.setAttribute("aria-label", title);
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = name;
    const number = document.createElement("span");
    number.className = "number";
    if (short === null) number.innerHTML = icon("roof");
    else number.textContent = short;
    const small = document.createElement("small");
    small.textContent = level;
    element.append(number, label, small);
    list.append(element);
    return element;
  };
  // The roofs of all stories, above the highest story.
  const top = roofGeometries(doc.building).reduce(
    (m, { geometry }) => Math.max(m, geometry.top),
    0,
  );
  const roofs = entry(
    t("Roof"),
    null,
    top > 0 ? `+${fmt(top, 2)}` : "",
    t("The roofs of all stories, from above"),
  );
  roofs.classList.add("roof");
  roofs.classList.toggle("active", editor.roofLevel);
  roofs.addEventListener("click", () => setRoofLevel(true));
  const stories = [...doc.building.stories].reverse();
  for (const story of stories) {
    const element = entry(
      t(story.name),
      numbers.get(story.id) ?? "",
      levelText(story.elevation),
      t("{name}: floor at {elevation} m", {
        name: t(story.name),
        elevation: fmt(story.elevation, 2),
      }),
    );
    element.classList.toggle("active", story.id === active);
    element.addEventListener("click", () => {
      setRoofLevel(false);
      editor.select(null);
      doc.setActiveStory(story.id);
    });
    // A line marks the ground between the lowest story above ground and the cellars.
    const next = stories[stories.indexOf(story) + 1];
    if (story.elevation >= 0 && next && next.elevation < 0) {
      const ground = document.createElement("div");
      ground.className = "ground";
      list.append(ground);
    }
  }
  const add = document.createElement("button");
  add.className = "add";
  add.dataset.menu = "";
  add.title = t("Add story");
  add.innerHTML = icon("plus");
  const addText = document.createElement("span");
  addText.textContent = t("Add story");
  add.append(addText);
  add.addEventListener("click", () => toggleMenu(add, $("#story-menu")));
  list.append(add);
  // The chips of the views name the active story, or the roof level.
  const story = findStory(doc.building, doc.activeStoryId);
  const chip = editor.roofLevel
    ? t("Roof")
    : story
      ? `${t(story.name)} · ${levelText(story.elevation)}`
      : "";
  for (const element of document.querySelectorAll<HTMLElement>(".story-chip")) {
    element.textContent = chip;
    element.hidden = !chip;
  }
}

// The chip has no translation of the page, because it shows the name of a story.
$("#plan-3d .story-chip").title = t("3D · drag to orbit, scroll to zoom, double-click to fit");

function addStory(kind: "top" | "attic" | "cellar"): void {
  closeMenus();
  let id = "";
  doc.editBuilding((b) => {
    const story = kind === "cellar" ? addCellar(b) : addStoryOnTop(b, kind === "attic");
    // The model names the story in English; the plan keeps the name in the language of the app.
    story.name = t(story.name);
    id = story.id;
  });
  editor.select(null);
  doc.setActiveStory(id);
  showStatus(
    kind === "cellar"
      ? t("Added a cellar. The walls of the story above show as dashed lines.")
      : t("Added a story. The walls of the story below show as dashed lines."),
  );
}

// ----- The compass -----

function renderCompass(): void {
  const needle = document.querySelector<SVGGElement>("#compass .needle")!;
  needle.setAttribute("transform", `rotate(${doc.building.north})`);
}

/** A drag on the compass turns north. It snaps to 5°, or to 1° with Alt. */
function setupCompass(): void {
  const compass = $("#compass");
  const angle = (e: PointerEvent) => {
    const rect = compass.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI;
    const step = e.altKey ? 1 : 5;
    return (((Math.round(degrees / step) * step) % 360) + 360) % 360;
  };
  compass.addEventListener("pointerdown", (e) => {
    if (doc.readOnly) return;
    compass.setPointerCapture(e.pointerId);
    doc.begin();
    doc.updateBuilding((b) => (b.north = angle(e)));
  });
  compass.addEventListener("pointermove", (e) => {
    if (!compass.hasPointerCapture(e.pointerId)) return;
    doc.updateBuilding((b) => (b.north = angle(e)));
  });
  // Only a drag that started on the compass ends here, so that it does not commit the drag of
  // the editor.
  const end = (e: PointerEvent) => {
    if (compass.hasPointerCapture(e.pointerId)) doc.commit();
  };
  compass.addEventListener("pointerup", end);
  compass.addEventListener("pointercancel", end);
}

// ----- The 3D view -----

function update3d(): void {
  const { water, heating, electric, comms, pv } = editor.layers;
  view3d.update(doc.building, {
    activeStoryId: doc.activeStoryId,
    // The roof level shows the whole building with its roofs.
    showAbove: showAbove || editor.roofLevel,
    layers: { water, heating, electric, comms, pv },
  });
}

function fit3d(): void {
  // The views update in the next frame after a change, so the 3D view first takes the new
  // building. Else the fit uses the old content, for example after a new file opens.
  update3d();
  view3d.fit(doc.building);
}

// ----- The map -----

/** The credit of the map under the plan, and a hint if the map needs a location first. */
function updateMapCredit(): void {
  const credit = $<HTMLAnchorElement>("#map-credit");
  const source = editor.mapSource ? MAP_SOURCES[editor.mapSource] : null;
  const located = doc.building.location !== null;
  credit.hidden = !source || !located;
  if (source) {
    credit.textContent = source.credit;
    credit.href = source.creditUrl;
  }
  $("#map-note").classList.toggle("warning", !!source && !located);
}

/** The layers that the 2D editor and the 3D view show. */
function applyLayers(): void {
  for (const input of document.querySelectorAll<HTMLInputElement>("[data-layer]")) {
    const layer = input.dataset.layer as LayerName;
    editor.layers[layer] = input.checked;
    // The open topic keeps the choice of the user for the next time.
    if (layer in topicLayers[app.topic]) topicLayers[app.topic][layer] = input.checked;
  }
  editor.setOverlay("insulation", editor.layers.insulation ? drawInsulation : null);
  editor.render();
  update3d();
  renderPanel();
}

// ----- Furniture -----

const catalog = new Catalog($("#catalog"), {
  building: () => doc.building,
  captureTarget: () => doc.captureTarget(),
  addModel: (model) => {
    if (doc.building.models.some((m) => m.id === model.id)) return;
    doc.editBuilding((b) => b.models.push(structuredClone(model)));
  },
  place: (template) => {
    // The drawer covers a part of the plan, so it closes while the user places the piece.
    catalog.close();
    editor.startPlacing(template);
    startTool("furniture");
  },
  status: (text, error) => showStatus(text, error),
  toggled: () => markTool(editor.tool),
});

editor.onFinish = () => {
  markTool(editor.tool);
  showStatus(HINTS[editor.tool]);
};

editor.onPlace = (piece) => {
  // After one piece, the editor is back in the select tool, unless Shift kept the furniture tool.
  markTool(editor.tool);
  if (editor.tool === "select")
    showStatus(t("Placed {name}. R turns it, and a drag moves it.", { name: t(piece.name) }));
};

/**
 * The images of the models from above, for the 2D editor: the symbol of the package, or else the
 * model rendered once.
 */
const topViewsAsked = new Set<string>();

function loadTopViews(): void {
  for (const model of doc.building.models) {
    if (topViewsAsked.has(model.id)) continue;
    topViewsAsked.add(model.id);
    // The symbol of a furniture package shows in place of the model from above.
    if (model.symbol) {
      editor.setTopView(model.id, model.symbol);
      continue;
    }
    topView(model)
      .then((url) => editor.setTopView(model.id, url))
      .catch((error: unknown) => console.warn(`No top view of ${model.name}`, error));
  }
}

// ----- Files -----

/** A short name of this device for the revision of a file, for example "macOS". */
function deviceName(): string {
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return data?.platform || navigator.platform || "";
}

async function saveFile(saveAs: boolean): Promise<void> {
  try {
    doc.commit();
    const building = doc.building;
    const generation = doc.generation;
    const handle = saveAs ? null : app.fileHandle;
    // The file on the disk must still be the revision that this plan knows. Else another
    // person or device saved it in the meantime, and the app does not replace that save.
    if (handle) {
      const check = await checkFileRevision(handle, building.revision?.id ?? null);
      if (check.state === "changed") {
        const other = readableTime(check.modified);
        const asNew = confirm(
          t(
            "{name} changed on the disk since you opened it ({time}). OK saves your plan as a new file, and the other version stays. Cancel does not save.",
            { name: app.fileName, time: other },
          ),
        );
        if (asNew) return saveFile(true);
        return;
      }
    }
    const revision = newRevision(building.revision, deviceName());
    const written = { ...building, revision };
    const result = await savePlanFile(
      async (name) =>
        isPackageName(name)
          ? new Blob([writePackage(written, await exportsOf(written)) as BlobPart], {
              type: "application/zip",
            })
          : isJsonName(name)
            ? new Blob([serializeBuilding(written)], { type: "application/json" })
            : new Blob([serializeBuildingYaml(written)], { type: "application/yaml" }),
      handle,
      app.fileName,
    );
    if (!result || doc.generation !== generation) return;
    app.fileName = result.name;
    app.fileHandle = result.handle;
    // The plan knows the revision of its file now. It is no change of the plan, so it has no
    // entry in the history of the undo.
    building.revision = revision;
    doc.markSaved(building);
    void keepFileRevision(building);
    // The project in the browser takes the name of the file.
    if (projectId) void renameProject(projectId, projectName());
    showStatus(t("Saved {name}.", { name: app.fileName }));
  } catch (error) {
    showStatus(errorText(error), true);
  }
}

/** The time of a change in the language of the app, for a message. */
function readableTime(time: number): string {
  return new Date(time).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" });
}

// ----- Export -----

type ExportFormat = keyof typeof EXPORT_TYPES;

/** The file of one export format. SVG is for the active story, the others for all stories. */
async function exportFile(
  building: Building,
  format: ExportFormat,
  pdf: PlanOptions = {},
): Promise<Uint8Array | string> {
  const story = findStory(building, doc.activeStoryId) ?? building.stories[0];
  if (format === "svg") {
    return planToSvg(story, {
      ...storyExtras(building, story),
      symbols: modelSymbols(building),
      background: false,
      translate: t,
    });
  }
  if (format === "pdf") return buildingToPdf(building, { ...pdf, translate: t });
  if (format === "dxf") return buildingToDxf(building, t);
  // The model has the whole building, also the stories that the 3D view hides now.
  return writeGlb(await buildModelAsync(building), Infinity);
}

/** The exports that a package contains, so that other programs can use them at once. */
async function exportsOf(building: Building): Promise<Record<string, Uint8Array | string>> {
  return buildingExports(building, (await exportFile(building, "glb")) as Uint8Array, t);
}

const MIME: Record<ExportFormat, string> = {
  svg: "image/svg+xml",
  pdf: "application/pdf",
  dxf: "application/dxf",
  glb: "model/gltf-binary",
};

async function exportPlan(format: ExportFormat, pdf: PlanOptions = {}): Promise<void> {
  closeMenus();
  try {
    const data = await exportFile(doc.building, format, pdf);
    const base = exportBase();
    const name = format === "svg" ? `${base}-${slug(doc.plan.name)}` : base;
    const blob = new Blob([data as BlobPart], { type: MIME[format] });
    const result = await saveBlob(blob, `${name}.${format}`, [EXPORT_TYPES[format]]);
    if (result) showStatus(t("Exported {name}.", { name: result.name }));
  } catch (error) {
    showStatus(errorText(error), true);
  }
}

/** The key of the PDF options in the storage of the browser: a convenience, not a setting. */
const PDF_OPTIONS_KEY = "grundriss-pdf-options";

/** The options of the PDF: the lengths of the walls and the furniture. It remembers them. */
function pdfDialog(): void {
  closeMenus();
  let options: PlanOptions = { insideLengths: false, outsideLengths: false, furniture: true };
  try {
    const stored = JSON.parse(localStorage.getItem(PDF_OPTIONS_KEY) ?? "{}");
    // An older app stored one option for both lengths.
    if (typeof stored.wallLengths === "boolean") {
      stored.insideLengths = stored.outsideLengths = stored.wallLengths;
      delete stored.wallLengths;
    }
    options = { ...options, ...stored };
  } catch {
    // Without the storage, the defaults apply.
  }
  const { element, body } = dialog(t("Export a PDF"));
  for (const [key, label] of [
    ["insideLengths", t("Inside lengths: the walls of each room")],
    ["outsideLengths", t("Outside lengths: the facades")],
    ["furniture", t("Furniture")],
  ] as const) {
    body.append(checkbox(label, options[key] === true, (on) => (options[key] = on)).element);
  }
  note(body, t("The PDF has one page for each story, at a standard scale."));
  const save = actionButton(
    t("Export"),
    () => {
      element.close();
      try {
        localStorage.setItem(PDF_OPTIONS_KEY, JSON.stringify(options));
      } catch {
        // The options are only a convenience.
      }
      void exportPlan("pdf", options);
    },
    true,
  );
  footer(element, save);
}

/** The name of the open plan without its extension, for the names of the exports. */
const exportBase = () => app.fileName.replace(/\.[^.]+$/, "");

/** Saves the report as a PDF, or the quantities as CSV files in a ZIP file. */
async function exportReport(kind: "pdf" | "csv"): Promise<void> {
  closeMenus();
  try {
    if (kind === "pdf") {
      const bytes = buildingReport(doc.building, {
        title: t("Grundriss report"),
        name: exportBase(),
        date: new Date().toLocaleDateString(locale()),
        number: (value, digits = 1) => fmt(value, digits),
        t,
      });
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const file = t("{name} report.pdf", { name: exportBase() });
      const result = await saveBlob(blob, file, [EXPORT_TYPES.pdf]);
      if (result) showStatus(t("Exported {name}.", { name: result.name }));
    } else {
      // A German spreadsheet expects ";" between the cells and a decimal comma.
      const format = currentLanguage() === "de" ? CSV_DE : CSV_EN;
      const bytes = takeoffZip(buildingTakeoff(doc.building), format, (text) => t(text));
      const blob = new Blob([bytes as BlobPart], { type: "application/zip" });
      const file = t("{name} quantities.zip", { name: exportBase() });
      const result = await saveBlob(blob, file, [
        { description: t("ZIP archive"), accept: { "application/zip": [".zip"] } },
      ]);
      if (result) showStatus(t("Exported {name}.", { name: result.name }));
    }
  } catch (error) {
    showStatus(errorText(error), true);
  }
}

// ----- Menus -----

function closeMenus(): void {
  for (const menu of document.querySelectorAll<HTMLElement>(".menu")) menu.hidden = true;
}

/** Opens the menu under the button, or closes it if it is open. */
function toggleMenu(button: HTMLElement, menu: HTMLElement): void {
  const open = menu.hidden;
  closeMenus();
  menu.hidden = !open;
  if (open) placeMenu(menu, button);
}

document.addEventListener("pointerdown", (e) => {
  const target = e.target as HTMLElement;
  if (!target.closest(".menu, [data-menu]")) closeMenus();
});

async function loadBackground(): Promise<void> {
  const current = doc.captureTarget();
  const file = await pickFile("image/*");
  if (!file) return;
  try {
    const image = await readImage(file);
    if (!current()) return;
    // Start with a width of 10 m. "Set scale" corrects it.
    const scale = 10 / image.width;
    doc.edit((plan) => {
      plan.background = {
        image: image.dataUrl,
        width: image.width,
        height: image.height,
        x: 0,
        y: 0,
        scale,
        opacity: 0.5,
      };
    });
    editor.fit();
    setTool("calibrate");
    if (image.reduced) {
      showStatus(
        t(
          "The image is now {width} × {height} pixels, so that the plan stays fast. Click two points with a known distance.",
          { width: image.width, height: image.height },
        ),
      );
    }
  } catch {
    showStatus(t("The browser cannot read this image."), true);
  }
}

// ----- Wiring -----

/**
 * During a drag, the 3D view and the panel update at most once in this time, in milliseconds.
 * They are the slow parts of an update, and a slow computer cannot do them in each frame.
 */
const DRAG_INTERVAL = 120;

let frameRequested = false;

let slowPending = false;

let lastSlow = 0;

let slowTimer = 0;

/** The slow parts of an update: the 3D view and the panel. */
function updateSlow(): void {
  slowPending = false;
  lastSlow = performance.now();
  update3d();
  renderPanel();
}

/**
 * Runs the work after a change once in the next frame, also when the document changes more than
 * once in a frame. During a drag, the slow parts wait until DRAG_INTERVAL has passed since their
 * last run. After the drag, they run at once.
 */
function afterChange(): void {
  frameRequested = false;
  loadTopViews();
  updateTitle();
  renderVariantSwitch();
  renderStories();
  renderCompass();
  // The tree of the overview shows the plan of now, for example after an undo.
  if (app.topic === "overview" && app.planOpen) renderContents();
  window.clearTimeout(slowTimer);
  const wait = DRAG_INTERVAL - (performance.now() - lastSlow);
  if (!doc.inTransaction || wait <= 0) updateSlow();
  else {
    slowPending = true;
    slowTimer = window.setTimeout(() => slowPending && updateSlow(), wait);
  }
  // A change of the active story shows the whole new story.
  if (doc.activeStoryId !== app.shownStoryId) {
    app.shownStoryId = doc.activeStoryId;
    editor.select(null);
  }
}

// The modules of the panel reach the shell through these hooks.
Object.assign(shell, {
  setTool,
  setRoofLevel,
  setTopic,
  setView,
  view: () => currentView,
  startTool,
  closeMenus,
  loadBackground,
  setMapSource,
  updateMapCredit,
  fit3d,
  enterPlan,
  showHome,
  saveAsFile: () => saveFile(true),
  catalog,
  renderPanel,
});

/**
 * In a plan to view, the panel disables its fields and hides its buttons, except the controls
 * with `data-view`, which do not change the plan. A new panel starts with all controls on.
 */
function lockPanel(): void {
  if (!doc.readOnly) return;
  for (const control of $("#panel").querySelectorAll<HTMLElement>(
    "input, select, textarea, button",
  )) {
    if (control.dataset.view !== undefined) continue;
    if (control instanceof HTMLButtonElement) control.hidden = true;
    else (control as HTMLInputElement).disabled = true;
  }
}
// The modules of the panel also add controls later, for example after a calculation.
new MutationObserver(lockPanel).observe($("#panel"), { childList: true, subtree: true });

// A plan to view (`doc.readOnly`) shows only the tools to view: the body gets the class
// `read-only`, a drawing tool goes back to "select", and the panel disables its controls.
let readOnlyShown = false;
doc.subscribe(() => {
  if (doc.readOnly === readOnlyShown) return;
  readOnlyShown = doc.readOnly;
  document.body.classList.toggle("read-only", readOnlyShown);
  if (readOnlyShown) {
    editor.cancel();
    if (catalog.isOpen) catalog.close();
    if (!VIEW_TOOLS.has(editor.tool)) setTool("select");
  }
  renderPanel();
});

doc.subscribe(() => {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(afterChange);
});

setupCompass();

$("#show-above").addEventListener("click", () => {
  showAbove = !showAbove;
  $("#show-above").classList.toggle("active", showAbove);
  update3d();
});

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-add-story]")) {
  element.addEventListener("click", () =>
    addStory(element.dataset.addStory as "top" | "attic" | "cellar"),
  );
}

editor.onSelect = () => {
  // A roof of the roof level makes its story active, so that its corners snap to the walls of
  // that story.
  const roofItem = editor.roofLevel ? editor.selection[0] : undefined;
  if (roofItem && (roofItem.kind === "roof" || roofItem.kind === "roof-corner")) {
    const roof = doc.building.roofs.find((r) => r.id === roofItem.id.split(":")[0]);
    if (roof && roof.storyId !== doc.activeStoryId && findStory(doc.building, roof.storyId)) {
      app.shownStoryId = roof.storyId;
      doc.setActiveStory(roof.storyId);
    }
  }
  renderPanel();
  selectionChanged();
  view3d.setSelection(editor.selection);
};
setupEdit3d();

// The top bar and the palette get shorter in steps, so that the long German texts fit too.
const topbar = $(".topbar");
fitBar(topbar, ["views", "topics", "brand", "dividers"], () => inOneRow(topbar));
const palette = $("#tools");
fitBar(palette, ["icons", "tight"], () => noScroll(palette));

setupCompact({
  onCompact: () => {
    updateSplitButton();
    if (isCompact() && currentView === "split") setView("2d");
  },
  done: () => {
    if (editor.tool === "run") editor.finishRun();
    if (editor.tool === "area" || editor.tool === "fence") {
      // A finished area or fence is the selection now.
      if (editor.finishPath()) return setTool("select");
    }
    editor.cancel();
    setTool("select");
  },
});

// The "More" menu of a phone: the files, the layers, the export, and the help.
$("#more-button").addEventListener("click", () => toggleMenu($("#more-button"), $("#more-menu")));
const MORE: Record<string, () => void> = {
  new: newPlan,
  open: () => void openFile(),
  save: () => void saveFile(false),
  "save-as": () => void saveFile(true),
  layers: () => toggleMenu($("#more-button"), $("#layers-menu")),
  export: () => toggleMenu($("#more-button"), $("#export-menu")),
  help: showShortcuts,
};
for (const element of document.querySelectorAll<HTMLButtonElement>("[data-more]")) {
  element.addEventListener("click", () => {
    closeMenus();
    MORE[element.dataset.more!]();
  });
}

editor.onCalibrate = (a, b) => {
  app.calibration = { a, b };
  renderPanel();
};

// The menu of the file name: the files, the versions of the plan, and the version of the app.
$("#app-version").textContent = t("Grundriss {version}", { version: APP_VERSION });
$("#file-name").addEventListener("click", () => toggleMenu($("#file-name"), $("#file-menu")));
$("#file-name").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  // The key opens the menu only, and does not also finish a line of the plan.
  e.preventDefault();
  e.stopPropagation();
  toggleMenu($("#file-name"), $("#file-menu"));
  // From the keyboard, the focus goes into the menu, which is at the end of the page.
  if (!$("#file-menu").hidden) $<HTMLButtonElement>("#file-menu button").focus();
});
const FILE: Record<string, () => void> = {
  new: newPlan,
  open: () => void openFile(),
  save: () => void saveFile(false),
  "save-as": () => void saveFile(true),
  versions: openVersions,
};
for (const [id, action] of Object.entries(FILE)) {
  $(`#${id}`).addEventListener("click", () => {
    closeMenus();
    action();
  });
}

$("#undo").addEventListener("click", () => doc.undo());

$("#redo").addEventListener("click", () => doc.redo());

$("#background").addEventListener("click", () => void loadBackground());

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-system]")) {
  element.addEventListener("click", () =>
    openServicesMenu(element.dataset.system as ServiceSystem, element),
  );
}

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-topic-tab]")) {
  element.addEventListener("click", () => setTopic(element.dataset.topicTab as Topic));
}

$("#brand").addEventListener(
  "click",
  () => (app.planOpen || document.body.classList.contains("account-page")) && showHome(),
);

$("#layers-button").addEventListener("click", () =>
  toggleMenu($("#layers-button"), $("#layers-menu")),
);

for (const input of document.querySelectorAll<HTMLInputElement>("[data-layer]")) {
  input.addEventListener("change", applyLayers);
}

/** Shows the map of the source under the plan, or no map, and marks it in the Layers menu. */
function setMapSource(source: MapSourceId | null): void {
  editor.mapSource = source;
  for (const input of document.querySelectorAll<HTMLInputElement>("input[name=map]")) {
    input.checked = input.value === (source ?? "");
  }
  updateMapCredit();
  editor.render();
}

for (const input of document.querySelectorAll<HTMLInputElement>("input[name=map]")) {
  input.addEventListener("change", () => setMapSource((input.value || null) as MapSourceId | null));
}

editor.onRun = () => showStatus(t("Added the line. Draw the next line, or press Esc to stop."));

/** Opens or closes the catalog of the furniture. It places in the 2D view. */
function toggleCatalog(): void {
  if (!catalog.isOpen) {
    setTopic("interior");
    showDrawingView();
  }
  catalog.toggle();
}

$("#furniture").addEventListener("click", toggleCatalog);

$("#export").addEventListener("click", () => toggleMenu($("#export"), $("#export-menu")));

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-report]")) {
  element.addEventListener(
    "click",
    () => void exportReport(element.dataset.report as "pdf" | "csv"),
  );
}
for (const element of document.querySelectorAll<HTMLButtonElement>("[data-export]")) {
  element.addEventListener("click", () => {
    const format = element.dataset.export as ExportFormat;
    if (format === "pdf") pdfDialog();
    else void exportPlan(format);
  });
}

$("#empty-background").addEventListener("click", () => void loadBackground());

$("#empty-wall").addEventListener("click", () => setTool("wall"));

$("#empty-open").addEventListener("click", () => void openFile());

$("#empty-example").addEventListener("click", openExample);

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-fit]")) {
  element.addEventListener("click", () => {
    editor.fit();
    fit3d();
  });
}

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
  element.addEventListener("click", () => setTool(element.dataset.tool as Tool));
}

for (const element of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
  element.addEventListener("click", () => setView(element.dataset.view as "2d" | "split" | "3d"));
}

const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  p: "pan",
  w: "wall",
  d: "door",
  n: "window",
  m: "measure",
  l: "dimension",
  k: "angle",
  s: "stair",
  h: "chimney",
  c: "calibrate",
  a: "area",
  g: "fence",
  t: "tree",
};

const ARROWS: Record<string, Point> = {
  arrowleft: { x: -1, y: 0 },
  arrowright: { x: 1, y: 0 },
  arrowup: { x: 0, y: -1 },
  arrowdown: { x: 0, y: 1 },
};

/** The fields where the keys type text, so the shortcuts do nothing there. */
const TYPING =
  "input:not([type=checkbox], [type=radio], [type=range], [type=color]), select, textarea";

window.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement;
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  // Save and open work in a field too, so that the browser does not save the page.
  if (mod && (key === "s" || key === "o") && app.planOpen && target.matches(TYPING)) {
    e.preventDefault();
    if (key === "s") void saveFile(e.shiftKey);
    else void openFile();
    return;
  }
  // The keys do nothing in a field and behind a dialog, for example the help of the shortcuts.
  if (target.matches(TYPING) || document.querySelector("dialog[open]")) return;
  if (e.key === "?") {
    e.preventDefault();
    showShortcuts();
    return;
  }
  // Without an open plan, only Ctrl+O works: it opens a file.
  if (!app.planOpen) {
    if ((e.ctrlKey || e.metaKey) && key === "o") {
      e.preventDefault();
      void openFile();
    }
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    if (key === "z") e.shiftKey ? doc.redo() : doc.undo();
    else if (key === "y") doc.redo();
    else if (key === "s") void saveFile(e.shiftKey);
    else if (key === "o") void openFile();
    else if (key === "c") editor.copy();
    else if (key === "x") editor.cut();
    else if (key === "v") editor.paste();
    else if (key === "d") editor.duplicate();
    else if (key === "a") editor.selectAll();
    else return;
    e.preventDefault();
    return;
  }
  if (key === "enter" && (editor.tool === "area" || editor.tool === "fence")) {
    editor.finishPath();
    e.preventDefault();
    return;
  }
  if (key === "enter" && editor.tool === "run") {
    editor.finishRun();
  } else if (key === "e") {
    setTopic("utilities");
    openServicesMenu("electric", $<HTMLButtonElement>('[data-system="electric"]'));
  } else if (key === "i") {
    toggleCatalog();
  } else if (key === "r") {
    editor.rotate(e.shiftKey ? 15 : 90);
  } else if (key in ARROWS && editor.selection.length > 0) {
    // An arrow key moves the selection by 5 cm, or by 50 cm with Shift.
    const step = e.shiftKey ? 0.5 : 0.05;
    editor.nudge({ x: ARROWS[key].x * step, y: ARROWS[key].y * step });
  } else if (key in TOOL_KEYS) setTool(TOOL_KEYS[key]);
  else if (key === "escape") {
    closeMenus();
    if (editor.tool === "furniture" || editor.tool === "map") setTool("select");
    else if (catalog.isOpen) catalog.close();
    else if (editor.tool === "calibrate" && app.calibration) {
      // The editor drops the two points, so the panel drops the real length.
      app.calibration = null;
      renderPanel();
    }
    editor.cancel();
  } else if (key === "delete" || key === "backspace") editor.deleteSelection();
  else if (key === "f") {
    editor.fit();
    fit3d();
  } else return;
  e.preventDefault();
});

window.addEventListener("beforeunload", (e) => {
  // With the storage, the plan is in the browser: the last change saves now.
  if (storageOk) void storeProject();
  if (hasUnsavedChanges()) e.preventDefault();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void storeProject();
});

doc.subscribe(scheduleAutosave);

void startProjects();
void setupRemote();
setupPresence();

// ----- Installed app -----

/** The prompt of the browser to install the app, while the browser offers it. */
let installPrompt: (Event & { prompt(): Promise<void> }) | null = null;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event as typeof installPrompt;
  $("#install").hidden = false;
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  $("#install").hidden = true;
  showStatus(t("Installed Grundriss. It opens from your apps, also without the internet."));
});

$("#install").addEventListener("click", () => {
  void installPrompt?.prompt();
});

// The installed app opens the .grundriss, .yaml, and .json files that the user opens with it.
interface LaunchParams {
  files: FileSystemFileHandle[];
}

const launchQueue = (
  window as { launchQueue?: { setConsumer(f: (p: LaunchParams) => void): void } }
).launchQueue;

launchQueue?.setConsumer(async ({ files }) => {
  const handle = files[0];
  if (!handle) return;
  try {
    const file = await handle.getFile();
    await openFileData(new Uint8Array(await file.arrayBuffer()), file.name, handle);
  } catch (error) {
    showOpenError(handle.name, error);
  }
});

// The service worker keeps the app in the cache, so it starts without the internet. The dev
// server has no service worker, because it would keep old code.

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController)
      showStatus(t("A new version of Grundriss is ready. Reload the page to use it."));
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Without the service worker, the app works as a normal web page.
    });
  });
}

setTool("select");

setView("split");

load();

showHome();

// The dev server gives the document and the editor to the console, for tests by hand. The
// production build does not contain this code.

if (import.meta.env.DEV) {
  Object.assign(window, { grundriss: { doc, editor, view3d } });
}
