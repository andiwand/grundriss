import { planPreview } from "../export/preview";
import { errorText, locale, t } from "../i18n";
import { APP_VERSION } from "../version";
import { icon, type IconName } from "../icons";
import { makeBackup, readBackup } from "../io/backup";
import { openPlanFile, pickFile, saveBlob } from "../io/files";
import { readBuildingFile } from "../io/package";
import {
  allProjects,
  deleteProject,
  emptyOldTrash,
  keepProjects,
  listDeleted,
  listProjects,
  loadProject,
  newProjectId,
  addRevision,
  listRevisions,
  projectsAvailable,
  projectsKept,
  purgeProject,
  renameProject,
  restoreProject,
  saveProject,
  storageBlocked,
  storageUse,
  TRASH_DAYS,
  type ProjectInfo,
} from "../io/projects";
import { emptyBuilding } from "../model/building";
import { makeHouse } from "../model/example";
import { parseBuilding, serializeBuilding } from "../model/file";
import type { Building } from "../model/types";
import type { Account, ServerClient } from "../io/server";
import { $, app, doc, editor, shell, showStatus } from "./context";
import { resetLocation } from "./energy";
import { button, iconButton, textInput } from "./controls";
import { dialog, footer, note } from "./dialog";
import { setSuggestions } from "./tracing";
import { localSource, showVersions } from "./versions";

/** The message of an error in the language of the app. A static message of the model or of the
 * I/O modules has a translation, because the English message is the key. */

export function updateTitle(): void {
  if (!app.planOpen) return;
  document.title = `${doc.dirty ? "• " : ""}${app.fileName} – Grundriss`;
  $("#file-title").textContent = app.fileName;
  $("#file-name").classList.toggle("dirty", doc.dirty);
  $<HTMLButtonElement>("#undo").disabled = !doc.canUndo;
  $<HTMLButtonElement>("#redo").disabled = !doc.canRedo;
}

/**
 * The hooks of the plans on a server (remote.ts). That module sets them, so that this module
 * does not import it.
 */
export const remoteHooks = {
  /** True if the open plan is on a server. */
  active: (): boolean => false,
  /** Saves the open plan to its server. */
  save: async (): Promise<void> => {},
  /** True if the server misses changes of the open plan. */
  unsaved: (): boolean => false,
  /** Ends the connection of the open plan, before another plan opens. */
  end: (): void => {},
  /** Adds the servers and their plans to the home page. */
  home: (_list: HTMLElement): void => {},
  /** Opens the versions of the open plan of a server. */
  versions: (): void => {},
  /** True if a server can take plans of this browser. */
  canUpload: (): boolean => false,
  /** Opens the dialog that copies or moves a project of this browser to a server. */
  toServer: (_project: { id: string; name: string } | null): void => {},
  /**
   * The name of the server of the app, or null for the app without a server. With a server, all
   * plans are on it: a new plan, a file, and the example go there.
   */
  serverName: (): string | null => null,
  /**
   * Makes a plan on the server of the app, and opens it. It gives false if no server answers,
   * and then the caller makes the plan in the browser.
   */
  create: async (_building: Building, _name: string): Promise<boolean> => false,
  /**
   * The server of the app and the account of this browser, for the library of the furniture, or
   * null for the app without a server. The library is then in the browser.
   */
  libraryServer: (): { client: ServerClient; account: Account | null } | null => null,
};

/** The autosave keeps a revision in the history at most this often, in ms. */
const AUTO_REVISION = 5 * 60_000;
/** The time of the last revision of each project in this tab. */
const lastRevision = new Map<string, number>();

/**
 * Keeps a revision of the project in its history, if the last one is older than AUTO_REVISION.
 * The first check of a project in this tab reads the time from the history.
 */
async function autoRevision(id: string, data: string): Promise<void> {
  if (!lastRevision.has(id)) {
    lastRevision.set(id, (await listRevisions(id))[0]?.time ?? 0);
  }
  if (Date.now() - lastRevision.get(id)! < AUTO_REVISION) return;
  lastRevision.set(id, (await addRevision(id, data, "auto")).time);
}

/** Keeps the plan that the app saved to a file in the history of its project. */
export async function keepFileRevision(building: Building): Promise<void> {
  if (!projectId || !storageOk) return;
  const id = projectId;
  try {
    lastRevision.set(id, (await addRevision(id, serializeBuilding(building), "file")).time);
  } catch {
    // The history is a help; the save of the file worked.
  }
}

/** Saves a building as a new project in this browser, for example a copy of a plan of a server. */
export async function addProject(building: Building, name: string): Promise<string> {
  const id = newProjectId();
  const now = Date.now();
  await saveProject({
    id,
    name,
    created: now,
    updated: now,
    preview: planPreview(building),
    data: serializeBuilding(building),
  });
  return id;
}

/** Reads a project of this browser as a building. */
export async function projectBuilding(id: string): Promise<Building> {
  const project = await loadProject(id);
  if (!project) throw new Error("The project is not in the browser any more.");
  return parseBuilding(project.data);
}

/** Moves a project of this browser to the trash, for example after its move to a server. */
export async function trashProjectById(id: string): Promise<void> {
  await deleteProject(id);
  if (id === projectId) {
    projectId = null;
    storedBuilding = doc.building;
  }
}

/** True if the browser can store projects. Until the check ends, the app assumes it cannot. */
export let storageOk = false;

/** The project of the open plan in the browser, or null before its first save. */
export let projectId: string | null = null;

let projectCreated = 0;

/** The building of the last save to the browser. A save happens only for a new building. */
let storedBuilding: Building | null = null;
const pendingSaves = new Map<Building, Promise<void>>();
let locking: Promise<void> = Promise.resolve();

let autosaveTimer = 0;

/** True if the last save to the browser failed. The app then shows the error only one time. */
let saveFailed = false;
/** True after the warning about the full storage, so that it shows only one time. */
let storageWarned = false;
/** The part of the storage that gives a warning. */
const STORAGE_WARNING = 0.8;

/** The function that gives back the lock of the open project, or null. */
let releaseLock: (() => void) | null = null;
/**
 * True if another tab has the open project. This tab then does not save it to the browser, so
 * that the two tabs do not write over each other.
 */
let readOnly = false;
/** The number of the last lock request. An older request gives its lock back at once. */
let lockToken = 0;

/**
 * Takes the lock of the project in the browser (Web Locks). If another tab has the lock, this
 * tab does not save the project. The lock stays until the tab opens another project or closes.
 */
async function lockProject(id: string | null): Promise<void> {
  releaseLock?.();
  releaseLock = null;
  readOnly = false;
  const token = ++lockToken;
  if (!id || typeof navigator === "undefined" || !navigator.locks) return;
  try {
    await new Promise<void>((resolve, reject) => {
      void navigator.locks
        .request(`grundriss-project-${id}`, { ifAvailable: true }, (lock) => {
          resolve();
          // The answer of an older request changes nothing, and it gives its lock back at once.
          if (token !== lockToken) return;
          if (!lock) {
            readOnly = true;
            return;
          }
          return new Promise<void>((release) => (releaseLock = release));
        })
        .catch(reject);
    });
  } catch (error) {
    if (token !== lockToken) return;
    readOnly = true;
    showStatus(errorText(error), true);
    return;
  }
  if (readOnly && id === projectId) {
    showStatus(
      t(
        "This plan is open in another tab, so this tab does not save it in the browser. Close the other tab, or save a copy to a file.",
      ),
      true,
    );
  }
}

/** Shows a warning one time if the storage of the site is almost full. */
async function checkStorage(): Promise<void> {
  if (storageWarned) return;
  const use = await storageShare();
  if (use === null || use < STORAGE_WARNING) return;
  storageWarned = true;
  showStatus(
    t(
      "The storage of the browser is {percent} % full. Back up the projects on the Projects page, and delete old ones.",
      { percent: Math.round(use * 100) },
    ),
    true,
  );
}

/** The time from a change to the save, in milliseconds. */
const AUTOSAVE_DELAY = 800;

/** The extension of a plan file. */
const PLAN_EXTENSION = /\.(grundriss|json|ya?ml)$/i;

export const projectName = () => app.fileName.replace(PLAN_EXTENSION, "") || "Plan";

/** Saves the open plan to the browser soon, if it changed since the last save. */
export function scheduleAutosave(): void {
  // A plan of a server saves to the server, after the same short wait.
  if (remoteHooks.active()) {
    if (doc.inTransaction) return;
    window.clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => void remoteHooks.save(), AUTOSAVE_DELAY);
    return;
  }
  if (!storageOk || doc.inTransaction || doc.building === storedBuilding) return;
  window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => void storeProject(), AUTOSAVE_DELAY);
}

/**
 * Saves the open plan to the browser now. The function reads the plan before its first await, so
 * a load of another plan right after it does not change what it saves.
 */
export async function storeProject(): Promise<void> {
  window.clearTimeout(autosaveTimer);
  if (remoteHooks.active()) return remoteHooks.save();
  const building = doc.building;
  if (doc.inTransaction) return;
  const pending = pendingSaves.get(building);
  if (pending) return pending;
  if (!storageOk || readOnly || building === storedBuilding) return;
  if (!projectId) {
    projectId = newProjectId();
    projectCreated = Date.now();
    void keepProjects();
    locking = lockProject(projectId);
  }
  const id = projectId;
  const generation = doc.generation;
  // Capture the name and the contents before waiting for the lock or the storage.
  const save = (async () => {
    const project = {
      id,
      name: projectName(),
      created: projectCreated,
      updated: Date.now(),
      preview: planPreview(building),
      data: serializeBuilding(building),
    };
    await locking;
    if (generation !== doc.generation || id !== projectId || readOnly) return;
    await saveProject(project);
    // The history of the project: a revision now and then. Its failure does not stop the save.
    void autoRevision(id, project.data).catch(() => undefined);
    if (generation === doc.generation && id === projectId) {
      storedBuilding = building;
      saveFailed = false;
      void checkStorage();
    }
  })()
    .catch((error: unknown) => {
      // The next change tries again. The error shows only one time, not after each change.
      if (generation !== doc.generation || id !== projectId) return;
      if (!saveFailed) {
        showStatus(
          t(
            "The browser did not save the project: {error}. Save it to a file, and back up the projects on the Projects page.",
            { error: errorText(error) },
          ),
          true,
        );
      }
      saveFailed = true;
    })
    .finally(() => {
      pendingSaves.delete(building);
      if (!app.planOpen) renderHome();
    });
  pendingSaves.set(building, save);
  return save;
}

/** True if closing the page can lose changes that are neither in a file nor in the browser. */
export function hasUnsavedChanges(): boolean {
  if (remoteHooks.active()) return remoteHooks.unsaved();
  return doc.dirty && (!storageOk || readOnly || doc.building !== storedBuilding);
}

/**
 * True if the open plan can go away. With the storage, the plan is in the browser, so the app
 * saves it and asks nothing. Without the storage, the user confirms the loss of the changes.
 */
export async function confirmDiscard(): Promise<boolean> {
  const generation = doc.generation;
  await storeProject();
  if (generation !== doc.generation) return false;
  return !hasUnsavedChanges() || confirm(t("The plan has unsaved changes. Discard them?"));
}

/**
 * Opens the versions of the open plan: the revisions on its server, or the history of its project
 * in this browser.
 */
export function openVersions(): void {
  if (remoteHooks.active()) return remoteHooks.versions();
  if (!projectId) {
    showStatus(t("The plan has no versions yet. It saves to this browser after its first change."));
    return;
  }
  void showVersions(localSource(projectId, projectName()));
}

/**
 * Opens a plan. `project` is the project of the plan in the browser. Without it, the plan is new:
 * a plan from a file goes to the browser at once, and a new or an example plan after its first
 * change.
 */
export function load(
  building: Building = emptyBuilding(),
  name = "plan.grundriss",
  handle: FileSystemFileHandle | null = null,
  project: { id: string; created: number } | "from-file" | "remote" | null = null,
) {
  // A plan of a server keeps its connection only while it is open.
  if (project !== "remote") remoteHooks.end();
  setSuggestions(null);
  // The search of a place and a download of the climate belong to the old plan.
  resetLocation();
  // The points of a calibration belong to the old background.
  app.calibration = null;
  editor.clearCalibration();
  doc.replace(building);
  app.fileName = name;
  app.fileHandle = handle;
  const local = project && typeof project === "object" ? project : null;
  projectId = local ? local.id : null;
  projectCreated = local ? local.created : 0;
  storedBuilding = project === "from-file" ? null : doc.building;
  saveFailed = false;
  locking = lockProject(projectId);
  // A new plan starts on a story, without the points of a drawing of the old plan.
  shell.setRoofLevel(false, false);
  editor.tool = editor.tool;
  editor.select(null);
  if (!app.planOpen || app.topic === "overview") app.fitPending = true;
  else {
    editor.fit();
    shell.fit3d();
  }
  updateTitle();
  if (project === "from-file") void storeProject();
}

/**
 * Opens a plan from a file. The picker opens first, in the click of the user: Safari shows a
 * picker only during the click, and the save of the old plan waits for the storage. The old plan
 * goes away only after the user chose a file.
 */
export async function openFile(): Promise<void> {
  let name: string | null = null;
  try {
    const file = await openPlanFile();
    if (!file) return;
    name = file.name;
    await openFileData(file.bytes, file.name, file.handle);
  } catch (error) {
    showOpenError(name, error);
  }
}

/**
 * Says in a dialog that a file did not open, and why. The status line alone is easy to miss, and
 * the app stays on the page where the user was.
 */
export function showOpenError(name: string | null, error: unknown): void {
  const { element, body } = dialog(t("The file did not open"));
  if (name) note(body, t("{name} did not open.", { name }), "dialog-note strong");
  note(body, errorText(error));
  footer(element);
  showStatus(errorText(error), true);
}

/**
 * Opens the bytes of a plan file. With a server, the plan goes to the server as a new plan, and
 * the file stays as it is.
 */
export async function openFileData(
  bytes: Uint8Array,
  name: string,
  handle: FileSystemFileHandle | null,
): Promise<void> {
  const building = readBuildingFile(bytes);
  const plan = name.replace(PLAN_EXTENSION, "");
  if (remoteHooks.serverName() !== null && (await remoteHooks.create(building, plan))) return;
  if (!(await confirmDiscard())) return;
  load(building, name, handle, "from-file");
  showStatus(t("Opened {name}.", { name }));
  shell.enterPlan("structure");
}

async function openProject(id: string): Promise<void> {
  if (id === projectId) return shell.enterPlan("structure");
  if (!(await confirmDiscard())) return;
  try {
    const project = await loadProject(id);
    if (!project) throw new Error("The project is not in the browser any more.");
    load(parseBuilding(project.data), `${project.name}.grundriss`, null, project);
    showStatus(t("Opened {name}.", { name: project.name }));
    shell.enterPlan("structure");
  } catch (error) {
    showStatus(errorText(error), true);
    renderHome();
  }
}

/**
 * The names that the model gives a new plan, in the language of the app: the stories, the rooms,
 * and the roofs. The plan keeps the names as text, so they stay in this language.
 */
export function localize(building: Building): Building {
  for (const story of building.stories) {
    story.name = t(story.name);
    for (const room of story.rooms) {
      // A room name has its own key, because a word like "Living" has other meanings too.
      const key = `room ${room.name}`;
      if (room.name && t(key) !== key) room.name = t(key);
    }
  }
  for (const roof of building.roofs) roof.name = t(roof.name);
  return building;
}

export async function newPlan(): Promise<void> {
  if (
    remoteHooks.serverName() !== null &&
    (await remoteHooks.create(localize(emptyBuilding()), t("New plan")))
  )
    return;
  if (!(await confirmDiscard())) return;
  load(localize(emptyBuilding()));
  shell.enterPlan("structure");
}

export async function openExample(): Promise<void> {
  if (
    remoteHooks.serverName() !== null &&
    (await remoteHooks.create(localize(makeHouse()), t("Example house")))
  )
    return;
  if (!(await confirmDiscard())) return;
  load(localize(makeHouse()), `${t("Example house")}.grundriss`);
  showStatus(t("Opened the example house. A change saves it as a project in the browser."));
  shell.enterPlan("structure");
}

const relativeTime = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });

/** "5 minutes ago", "yesterday", or "3 weeks ago". */
export function ago(time: number): string {
  const seconds = (time - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relativeTime.format(Math.round(seconds / size), unit);
  }
  return t("just now");
}

let homeRequest = 0;

/** The home page: the tiles to start a plan, the plans in the browser, and the examples. */
export function renderHome(): void {
  const note = $("#projects-note");
  const server = remoteHooks.serverName();
  if (server !== null) {
    // The plans are on the server. The plans of this browser only show as a way to move them.
    note.classList.remove("warning");
    note.textContent = t(
      "Draw a house or trace a scan, see it in 3D, and check its energy and a renovation. Your plans are on {server} and save themselves after each change.",
      { server },
    );
    const request = ++homeRequest;
    fillProjects([], true);
    if (storageOk) {
      void listProjects().then(
        (projects) => request === homeRequest && localPlansLink(projects),
        () => undefined,
      );
    }
    return;
  }
  if (!storageOk && storageBlocked()) {
    note.textContent = t(
      "Another tab with an older version of Grundriss blocks the storage. Close it, and load this page again.",
    );
    note.classList.add("warning");
    fillProjects(null);
    return;
  }
  if (!storageOk) {
    note.textContent = t(
      "This browser does not store projects, for example in a private window. Save the plan to a file to keep it.",
    );
    note.classList.add("warning");
    fillProjects(null);
    return;
  }
  note.classList.remove("warning");
  note.textContent = t(
    "Draw a house or trace a scan, see it in 3D, and check its energy and a renovation. Your plans stay in this browser and save themselves after each change.",
  );
  // A newer call wins, so that a slow list does not replace a newer one.
  const request = ++homeRequest;
  void listProjects().then(
    (projects) => request === homeRequest && fillProjects(projects),
    (error) => {
      if (request !== homeRequest) return;
      note.textContent = t("The browser cannot read the projects: {error}", {
        error: errorText(error),
      });
      note.classList.add("warning");
    },
  );
}

/**
 * A warning about the storage, or "": the browser can delete the projects (Safari after 7 days
 * without a visit, unless the app is installed), or the storage is almost full.
 */
async function storageNote(): Promise<string[]> {
  const lines: string[] = [];
  const installed = window.matchMedia?.("(display-mode: standalone)").matches;
  if (!installed && !(await projectsKept())) {
    lines.push(t("The browser can delete these plans after a long time without a visit."));
    lines.push(t("Install the app, or back up the plans."));
  }
  const use = await storageShare();
  if (use !== null && use >= STORAGE_WARNING) {
    lines.push(t("The storage is {percent} % full.", { percent: Math.round(use * 100) }));
  }
  return lines;
}

/** Saves all projects of the browser as one ZIP file. */
async function backUpProjects(): Promise<void> {
  try {
    const projects = await allProjects();
    if (projects.length === 0) return showStatus(t("There are no projects to back up."));
    const date = new Date().toISOString().slice(0, 10);
    const bytes = makeBackup(projects);
    const saved = await saveBlob(
      new Blob([bytes as BlobPart], { type: "application/zip" }),
      t("Grundriss backup {date}.zip", { date }),
      [{ description: t("ZIP archive"), accept: { "application/zip": [".zip"] } }],
    );
    if (saved) showStatus(t("Backed up {count} projects.", { count: projects.length }));
  } catch (error) {
    showStatus(errorText(error), true);
  }
}

/**
 * Reads a backup into the browser. A project that is already in the browser stays, unless the
 * backup has a newer version of it.
 */
async function restoreProjects(): Promise<void> {
  const file = await pickFile(".zip,application/zip");
  if (!file) return;
  try {
    const projects = readBackup(new Uint8Array(await file.arrayBuffer()));
    // The projects in the trash count too, so that a backup does not replace a newer one there.
    const known = new Map(
      [...(await listProjects()), ...(await listDeleted())].map((p) => [p.id, p]),
    );
    let count = 0;
    for (const project of projects) {
      const old = known.get(project.id);
      // The open project stays, so that its next save does not replace the restored plan.
      if ((old && old.updated >= project.updated) || project.id === projectId) continue;
      // A damaged plan does not go into the browser.
      try {
        parseBuilding(project.data);
      } catch {
        continue;
      }
      await saveProject(project);
      count++;
    }
    showStatus(
      count === projects.length
        ? t("Restored {count} projects.", { count })
        : t(
            "Restored {count} of {total} projects. The others are newer in the browser, open now, or damaged.",
            {
              count,
              total: projects.length,
            },
          ),
    );
    renderHome();
  } catch (error) {
    showStatus(errorText(error), true);
  }
}

/** A tile of the home page that starts an action: an icon, a title, and a line of detail. */
function actionTile(iconName: IconName, title: string, detail: string, run: () => void) {
  const tile = document.createElement("button");
  tile.className = "project project-start";
  const picture = document.createElement("span");
  picture.className = "project-picture";
  picture.innerHTML = icon(iconName);
  const text = document.createElement("span");
  text.className = "project-text";
  const name = document.createElement("strong");
  name.textContent = title;
  const small = document.createElement("small");
  small.textContent = detail;
  text.append(name, small);
  tile.append(picture, text);
  tile.addEventListener("click", run);
  return tile;
}

/** The part of the storage of the site that is in use, from 0 to 1, or null. */
async function storageShare(): Promise<number | null> {
  const use = await storageUse();
  return use ? use.usage / use.quota : null;
}

/**
 * Fills the home page in one column: the tiles to start (a new plan, a file, the example house),
 * the plans in the browser, and the links to the backup and the trash. Without the storage
 * (`projects` is null), only the tiles to start show.
 */
function fillProjects(projects: ProjectInfo[] | null, onServer = false): void {
  const list = $("#project-list");
  list.replaceChildren();
  const start = document.createElement("div");
  start.className = "project-grid start-row";
  // On a server, only an account that can make plans starts one.
  if (!onServer || remoteHooks.canUpload()) list.append(start);
  start.append(
    actionTile("plus", t("New plan"), t("Draw the walls, or trace a scan or a photo."), newPlan),
    actionTile(
      "open",
      t("Open a file"),
      t("A .grundriss, .yaml, or .json file."),
      () => void openFile(),
    ),
    actionTile(
      "roof",
      t("Example house"),
      t("A house with two stories, a roof, PV, and utilities. A change saves a copy."),
      openExample,
    ),
  );
  if (onServer) return remoteHooks.home(list);
  if (!projects) return;

  const mine = document.createElement("section");
  mine.className = "project-section";
  const heading = document.createElement("h3");
  heading.textContent = t("In this browser");
  mine.append(heading);
  // The warning about the storage goes under the title of the plans, one line for each point.
  void storageNote().then((lines) => {
    if (lines.length === 0 || !mine.isConnected) return;
    const warning = document.createElement("p");
    warning.className = "project-warning";
    lines.forEach((line, i) => {
      if (i > 0) warning.append(document.createElement("br"));
      warning.append(line);
    });
    heading.after(warning);
  });
  if (projects.length === 0) {
    const empty = document.createElement("p");
    empty.className = "project-empty";
    empty.textContent = t(
      "No plans yet. A plan that you start or open shows here, and each change saves it.",
    );
    mine.append(empty);
  } else {
    const grid = document.createElement("div");
    grid.className = "project-grid";
    grid.append(...projects.map(projectCard));
    mine.append(grid);
  }
  list.append(mine);

  // The backup and the trash are less frequent, so they are links at the end.
  // The version of the app is at the right end, and the links (also the later trash) before it.
  const links = document.createElement("nav");
  links.className = "home-links";
  const version = document.createElement("span");
  version.className = "app-version";
  version.textContent = t("Grundriss {version}", { version: APP_VERSION });
  links.append(version);
  const link = (iconName: IconName, text: string, run: () => void) => {
    const element = document.createElement("button");
    element.className = "link";
    element.innerHTML = icon(iconName);
    element.append(text);
    element.addEventListener("click", run);
    version.before(element);
    return element;
  };
  link("save", t("Back up all projects"), () => void backUpProjects());
  link("upload", t("Restore a backup"), () => void restoreProjects());
  list.append(links);
  void listDeleted().then((deleted) => {
    if (deleted.length === 0 || !links.isConnected) return;
    const trash = document.createElement("section");
    trash.className = "trash-row";
    trash.hidden = true;
    for (const project of deleted) trash.append(trashItem(project));
    link("trash", t("Trash · {count}", { count: deleted.length }), () => {
      trash.hidden = !trash.hidden;
    });
    links.after(trash);
  });
}

/**
 * On a server, the plans that are only in this browser, for example from before the server: a
 * link at the end of the home page opens their list, and each one moves to the server.
 */
function localPlansLink(projects: ProjectInfo[]): void {
  const server = remoteHooks.serverName();
  const list = $("#project-list");
  if (projects.length === 0 || server === null || !remoteHooks.canUpload()) return;
  const links = document.createElement("nav");
  links.className = "home-links";
  const open = button(
    t("Plans only in this browser: {count}. Move them to {server}…", {
      count: projects.length,
      server,
    }),
    () => {
      const { element, body } = dialog(t("Plans in this browser"));
      note(
        body,
        t("These plans are not on {server}. Move each one to the server to keep it there.", {
          server,
        }),
      );
      for (const project of projects) {
        const row = button(
          project.name,
          () => {
            element.close();
            remoteHooks.toServer({ id: project.id, name: project.name });
          },
          { icon: "cloud", title: t("Changed {time}", { time: ago(project.updated) }) },
        );
        body.append(row);
      }
    },
    { icon: "upload" },
  );
  // Like the other links at the end of the home page.
  open.className = "link";
  links.append(open);
  list.append(links);
}

/** The tile of a project in the browser: its picture, its name, its time, and its tools. */
function projectCard(project: ProjectInfo): HTMLElement {
  const card = document.createElement("article");
  card.className = "project";
  const open = document.createElement("button");
  open.className = "project-open";
  open.title = t("Open {name}", { name: project.name });
  const picture = document.createElement("div");
  picture.className = "project-picture";
  if (project.preview) {
    const image = document.createElement("img");
    image.alt = "";
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(project.preview)}`;
    picture.append(image);
  } else {
    picture.innerHTML = icon("view2d");
  }
  const text = document.createElement("span");
  text.className = "project-text";
  const name = document.createElement("strong");
  name.textContent = project.name;
  const time = document.createElement("small");
  time.textContent = t("Changed {time}", { time: ago(project.updated) });
  text.append(name, time);
  open.append(picture, text);
  open.addEventListener("click", () => void openProject(project.id));
  const tools = document.createElement("div");
  tools.className = "project-tools";
  const tool = (iconName: IconName, title: string, action: () => void, danger = false) =>
    tools.append(
      iconButton(iconName, title, action, { danger, label: `${title}: ${project.name}` }),
    );
  tool("rename", t("Rename"), () => renameInPlace(card, project));
  tool("history", t("Versions"), () => void showVersions(localSource(project.id, project.name)));
  if (remoteHooks.canUpload()) {
    tool("cloud", t("Copy or move to a server"), () =>
      remoteHooks.toServer({ id: project.id, name: project.name }),
    );
  }
  tool("copy", t("Duplicate"), () => void duplicateProject(project.id).catch(failed));
  tool("trash", t("Delete"), () => void trashProject(project).catch(failed), true);
  card.append(open, tools);
  return card;
}

/** Moves the project to the trash. The open plan stays, and its next change saves it again. */
/** Shows the error of an action on a project of the home page. */
const failed = (error: unknown) => showStatus(errorText(error), true);

async function trashProject(project: ProjectInfo): Promise<void> {
  await deleteProject(project.id);
  if (project.id === projectId) {
    projectId = null;
    storedBuilding = doc.building;
    locking = lockProject(null);
  }
  showStatus(
    t("Moved {name} to the trash. It stays there for {days} days.", {
      name: project.name,
      days: TRASH_DAYS,
    }),
  );
  renderHome();
}

/** A project in the trash, with the buttons to restore it and to delete it for good. */
function trashItem(project: ProjectInfo): HTMLElement {
  const item = document.createElement("div");
  item.className = "trash-item";
  const name = document.createElement("span");
  name.textContent = project.name;
  const restore = document.createElement("button");
  restore.textContent = t("Restore");
  restore.addEventListener("click", () => restoreProject(project.id).then(renderHome, failed));
  const remove = document.createElement("button");
  remove.className = "danger";
  remove.textContent = t("Delete for good");
  remove.addEventListener("click", () => {
    if (!confirm(t('Delete "{name}" for good? This cannot be undone.', { name: project.name }))) {
      return;
    }
    void purgeProject(project.id).then(renderHome, failed);
  });
  item.append(name, restore, remove);
  return item;
}

/** Puts a text field in place of the name of the project. Enter or a blur keeps the new name. */
function renameInPlace(card: HTMLElement, project: ProjectInfo): void {
  const name = card.querySelector("strong")!;
  const input = textInput(project.name, { label: t("Name of the project") });
  input.classList.add("project-name");
  let done = false;
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    if (!keep || !value || value === project.name) return renderHome();
    if (project.id === projectId) {
      const extension = PLAN_EXTENSION.exec(app.fileName)?.[0] ?? ".grundriss";
      app.fileName = `${value}${extension}`;
      updateTitle();
    }
    void renameProject(project.id, value).then(renderHome, failed);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") finish(true);
    if (event.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
  // The click on the card opens the project, so the field stops it.
  input.addEventListener("click", (event) => event.stopPropagation());
  name.replaceWith(input);
  input.focus();
  input.select();
}

async function duplicateProject(id: string): Promise<void> {
  const project = await loadProject(id);
  if (!project) return;
  const now = Date.now();
  await saveProject({
    ...project,
    id: newProjectId(),
    name: t("{name} (copy)", { name: project.name }),
    created: now,
    updated: now,
  });
  renderHome();
}

/** Checks the store of the projects, and shows the projects if no plan is open. */
export async function startProjects(): Promise<void> {
  storageOk = await projectsAvailable();
  if (storageOk) await emptyOldTrash().catch(() => undefined);
  if (!app.planOpen) renderHome();
}
