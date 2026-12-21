// The furniture catalog: a drawer over the 2D editor with five sources. The generic pieces of
// the app, the bundled Kenney kit, Poly Haven (loaded from the internet on demand), the models of
// the plan with the import of a file, and the library: packages of furniture for all plans, on the
// server or in the browser (src/io/library.ts). A click on a card gives a template piece to the
// caller, and the caller starts the furniture tool with it.

import { importModelFile } from "../furniture/import";
import { loadGltf, measure } from "../furniture/gltf";
import { readFurniturePackage, type DraftItem } from "../furniture/library";
import { glbDataUrl, guessUnitFactor, roundSize } from "../furniture/names";
import { browserLibrary, serverLibrary, type Library, type LibraryPack } from "../io/library";
import type { NewLibraryItem } from "../io/server";
import { newId } from "../model/plan";
import { sceneTopView } from "../view3d/models";
import { remoteHooks } from "./projects";
import { kenneyModel, loadKenneyCatalog, type KenneyItem } from "../furniture/kenney";
import { downloadModel, listFurniture, type PolyHavenItem } from "../furniture/polyhaven";
import { errorText, t } from "../i18n";
import { icon } from "../icons";
import { pickFile } from "../io/files";
import {
  CATEGORY_NAMES,
  GENERIC_TYPES,
  furnitureSymbol,
  newFurniture,
  type Category,
} from "../model/furniture";
import type { Building, Furniture, Model } from "../model/types";
import { button, checkbox, iconButton, textInput } from "./controls";
import { TextError } from "../model/errors";

type Tab = "generic" | "kenney" | "polyhaven" | "plan" | "library";

const TABS: [Tab, string][] = [
  ["generic", "Generic"],
  ["library", "Library"],
  ["kenney", "Kenney"],
  ["polyhaven", "Poly Haven"],
  ["plan", "Imported"],
];

/**
 * The library of the server of the app, or of this browser without a server. The app of a server
 * that does not answer has no library, so that no furniture goes into the browser by mistake.
 */
function currentLibrary(): Library {
  const server = remoteHooks.libraryServer();
  if (server) return serverLibrary(server.client, server.account);
  if (remoteHooks.serverName() !== null)
    throw new Error("The server does not answer. Check the network.");
  return browserLibrary();
}

interface CatalogHost {
  building(): Building;
  captureTarget(): () => boolean;
  /** Adds a model to the building, if the building does not have it. */
  addModel(model: Model): void;
  /** Starts the furniture tool with the piece. */
  place(template: Furniture, model?: Model): void;
  status(text: string, error?: boolean): void;
  /** Tells the host that the catalog opened or closed. */
  toggled(): void;
}

export class Catalog {
  private tab: Tab = "generic";
  private query = "";
  private kenney: KenneyItem[] | null = null;
  private polyHaven: PolyHavenItem[] | null = null;
  private library: { source: Library; packs: LibraryPack[] } | null = null;
  /** True if the next package goes to all accounts (only the admin). */
  private shared = false;
  private error: string | null = null;
  private busy = new Set<string>();
  /** The tabs with a list that loads now. */
  private loading = new Set<Tab>();

  constructor(
    private readonly element: HTMLElement,
    private readonly host: CatalogHost,
  ) {}

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.element.hidden = false;
    this.host.toggled();
    this.render();
    this.element.querySelector<HTMLInputElement>(".search input")?.focus();
  }

  close(): void {
    this.element.hidden = true;
    this.host.toggled();
  }

  render(): void {
    if (!this.isOpen) return;
    const root = this.element;
    root.replaceChildren();

    const header = document.createElement("header");
    header.append(t("Furniture"));
    const close = document.createElement("button");
    close.className = "icon-button";
    close.title = t("Close (Esc)");
    close.innerHTML = icon("close");
    close.addEventListener("click", () => this.close());
    header.append(close);

    const tabs = document.createElement("div");
    tabs.className = "tabs";
    for (const [tab, name] of TABS) {
      const button = document.createElement("button");
      button.textContent = t(name);
      button.classList.toggle("active", tab === this.tab);
      button.addEventListener("click", () => {
        this.tab = tab;
        this.error = null;
        // The library loads again each time, because another tab or person can change it.
        if (tab === "library") this.library = null;
        this.render();
      });
      tabs.append(button);
    }

    const search = document.createElement("label");
    search.className = "search";
    const input = textInput(this.query, { type: "search", placeholder: t("Search") });
    input.addEventListener("input", () => {
      this.query = input.value;
      this.renderBody(body);
    });
    search.append(input);

    const body = document.createElement("div");
    body.className = "body";
    root.append(header, tabs, search, body);
    this.renderBody(body);
  }

  private renderBody(body: HTMLElement): void {
    body.replaceChildren();
    if (this.tab === "generic") this.renderGeneric(body);
    if (this.tab === "kenney") this.renderKenney(body);
    if (this.tab === "polyhaven") this.renderPolyHaven(body);
    if (this.tab === "plan") this.renderPlan(body);
    if (this.tab === "library") this.renderLibrary(body);
    if (this.error) note(body, this.error, true);
  }

  private matches(...texts: string[]): boolean {
    const query = this.query.trim().toLowerCase();
    return !query || texts.some((text) => text.toLowerCase().includes(query));
  }

  // ----- The tabs -----

  private renderGeneric(body: HTMLElement): void {
    // The search finds a piece by its name in the language of the app, and in English.
    const shown = GENERIC_TYPES.filter((type) =>
      this.matches(
        t(type.name),
        type.name,
        t(CATEGORY_NAMES[type.category]),
        CATEGORY_NAMES[type.category],
      ),
    );
    bySection(body, shown, (cards, type) => {
      const template = newFurniture({ kind: "generic", type: type.type }, { x: 0, y: 0 });
      card(
        cards,
        t(type.name),
        `${size(type.width)} × ${size(type.depth)}`,
        symbolPicture(template),
        () => this.host.place(template),
      );
    });
  }

  /**
   * Loads the list of a tab once. After an error, the list loads again only when the user opens
   * the tab again, so that a failed request does not repeat without end.
   */
  private loadList<T>(
    tab: Tab,
    body: HTMLElement,
    text: string,
    load: () => Promise<T>,
    done: (items: T) => void,
  ): void {
    if (!this.error) note(body, text);
    if (this.loading.has(tab) || this.error) return;
    this.loading.add(tab);
    load()
      .then((items) => {
        this.loading.delete(tab);
        done(items);
        this.render();
      })
      .catch((error: unknown) => {
        this.loading.delete(tab);
        this.fail(error);
      });
  }

  private renderKenney(body: HTMLElement): void {
    if (!this.kenney) {
      this.loadList(
        "kenney",
        body,
        t("Loading the Kenney kit…"),
        loadKenneyCatalog,
        (items) => (this.kenney = items),
      );
      return;
    }
    const shown = this.kenney.filter((item) =>
      this.matches(item.name, t(CATEGORY_NAMES[item.category]), CATEGORY_NAMES[item.category]),
    );
    bySection(body, shown, (cards, item) => {
      card(
        cards,
        item.name,
        `${size(item.size.x)} × ${size(item.size.y)}`,
        item.thumbnail ? image(`./models/kenney/${item.thumbnail}`) : symbolPicture(null),
        () => {
          // The plan uses one model for each file of the kit, so the pieces share it.
          const existing = this.host
            .building()
            .models.find((m) => m.origin === "kenney" && m.ref === item.file);
          const model = existing ?? kenneyModel(item);
          this.host.addModel(model);
          const piece = newFurniture({ kind: "model", modelId: model.id }, { x: 0, y: 0 }, model);
          piece.elevation = hangingHeight(item.name, model.size.z);
          this.host.place(piece, model);
        },
      );
    });
    note(body, t("Kenney Furniture Kit, CC0 1.0 (kenney.nl)."));
  }

  private renderPolyHaven(body: HTMLElement): void {
    if (!this.polyHaven) {
      this.loadList(
        "polyhaven",
        body,
        t("Loading the furniture of Poly Haven… The app asks polyhaven.com for the list."),
        listFurniture,
        (items) => (this.polyHaven = items),
      );
      return;
    }
    const shown = this.polyHaven.filter((item) =>
      this.matches(
        item.name,
        t(CATEGORY_NAMES[item.category]),
        CATEGORY_NAMES[item.category],
        ...item.categories,
      ),
    );
    bySection(body, shown, (cards, item) => {
      const element = card(
        cards,
        item.name,
        "CC0",
        image(item.thumbnail),
        () => void this.downloadPolyHaven(item),
      );
      element.dataset.id = item.id;
      if (this.busy.has(item.id)) element.classList.add("busy");
    });
    note(
      body,
      t(
        "Realistic models from polyhaven.com, CC0 1.0. A click downloads the model with 1k textures (a few MB). The plan file then contains it.",
      ),
    );
  }

  private async downloadPolyHaven(item: PolyHavenItem): Promise<void> {
    if (this.busy.has(item.id)) return;
    const current = this.host.captureTarget();
    const existing = this.host
      .building()
      .models.find((m) => m.origin === "polyhaven" && m.ref === item.id);
    if (existing) {
      this.host.place(
        newFurniture({ kind: "model", modelId: existing.id }, { x: 0, y: 0 }, existing),
        existing,
      );
      return;
    }
    this.busy.add(item.id);
    this.markBusy(item.id, true);
    this.host.status(t("Downloading {name} from Poly Haven…", { name: item.name }));
    try {
      const model = await downloadModel(item);
      if (!current()) return;
      this.host.addModel(model);
      this.host.status(t("Downloaded {name}. Click on the plan to place it.", { name: item.name }));
      this.host.place(
        newFurniture({ kind: "model", modelId: model.id }, { x: 0, y: 0 }, model),
        model,
      );
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.delete(item.id);
      this.markBusy(item.id, false);
    }
  }

  /** Marks the card of a Poly Haven item. A render can replace the card while it downloads. */
  private markBusy(id: string, busy: boolean): void {
    for (const card of this.element.querySelectorAll<HTMLElement>(".card[data-id]")) {
      if (card.dataset.id === id) card.classList.toggle("busy", busy);
    }
  }

  private renderPlan(body: HTMLElement): void {
    const actions = document.createElement("div");
    actions.className = "actions";
    const button = document.createElement("button");
    button.className = "primary";
    button.innerHTML = icon("upload");
    button.append(t("Import a model (.glb, .gltf)"));
    button.addEventListener("click", () => void this.importFile());
    actions.append(button);
    body.append(actions);

    const models = this.host.building().models.filter((m) => this.matches(m.name, m.origin));
    if (models.length === 0) {
      note(
        body,
        t("The plan has no models yet. Import a model, or use one from Kenney or Poly Haven."),
      );
      return;
    }
    const cards = section(body, t("Models in this plan"));
    for (const model of models) {
      const origin = { import: t("Imported"), kenney: "Kenney", polyhaven: "Poly Haven" }[
        model.origin
      ];
      card(cards, model.name, origin, symbolPicture(null), () =>
        this.host.place(
          newFurniture({ kind: "model", modelId: model.id }, { x: 0, y: 0 }, model),
          model,
        ),
      );
    }
  }

  private async importFile(): Promise<void> {
    const current = this.host.captureTarget();
    const file = await pickFile(".glb,.gltf,model/gltf-binary,model/gltf+json");
    if (!file) return;
    this.host.status(t("Reading {name}…", { name: file.name }));
    try {
      const model = await importModelFile(file);
      if (!current()) return;
      this.host.addModel(model);
      this.host.status(t("Imported {name}. Click on the plan to place it.", { name: file.name }));
      this.render();
      this.host.place(
        newFurniture({ kind: "model", modelId: model.id }, { x: 0, y: 0 }, model),
        model,
      );
    } catch (error) {
      this.fail(error);
    }
  }

  // ----- The library -----

  private renderLibrary(body: HTMLElement): void {
    if (!this.library) {
      this.loadList(
        "library",
        body,
        t("Loading the library…"),
        async () => {
          const source = currentLibrary();
          return { source, packs: await source.list() };
        },
        (library) => (this.library = library),
      );
      return;
    }
    const { source, packs } = this.library;
    if (source.canAdd) {
      const actions = document.createElement("div");
      actions.className = "actions";
      actions.append(
        button(t("Add furniture (.zip, .glb)"), () => void this.addPackage(source), {
          kind: "primary",
          icon: "upload",
          title: t("A package of furniture: a ZIP file with GLB models and plan symbols"),
        }),
      );
      if (source.canShare) {
        actions.append(
          checkbox(t("For all accounts"), this.shared, (value) => (this.shared = value)).element,
        );
      }
      body.append(actions);
    }
    note(
      body,
      source.where === "browser"
        ? t("The library is in this browser. Its furniture is ready in each plan.")
        : source.canAdd
          ? t("The library is on the server. Its furniture is ready in each of your plans.")
          : t("Log in to add your own furniture."),
    );

    const pieces = packs.flatMap((pack) =>
      pack.items
        .filter((item) =>
          this.matches(
            item.name,
            pack.name,
            t(CATEGORY_NAMES[item.category] ?? "Other"),
            CATEGORY_NAMES[item.category] ?? "Other",
          ),
        )
        .map((item) => ({ ...item, pack })),
    );
    if (packs.length > 0) {
      bySection(body, pieces, (cards, item) => {
        const picture = item.thumbnail ? image(item.thumbnail) : symbolPicture(null);
        if (picture instanceof HTMLImageElement)
          picture.addEventListener("error", () => picture.replaceWith(symbolPicture(null)), {
            once: true,
          });
        const element = card(
          cards,
          item.name,
          `${size(item.size.x)} × ${size(item.size.y)}`,
          picture,
          () => void this.placeFromLibrary(source, item),
        );
        element.dataset.id = item.id;
        if (this.busy.has(item.id)) element.classList.add("busy");
      });
    }

    if (packs.length === 0) {
      note(body, t("The library has no furniture yet."));
      return;
    }
    const list = section(body, t("Packages"));
    list.className = "packages";
    for (const pack of packs) {
      const row = document.createElement("div");
      row.className = "package";
      const label = document.createElement("span");
      label.textContent = pack.name;
      label.title = pack.name;
      const detail = document.createElement("small");
      detail.textContent = [
        t("{count} pieces", { count: pack.items.length }),
        pack.shared ? t("for all accounts") : source.where === "server" ? t("only for you") : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const text = document.createElement("span");
      text.className = "text";
      text.append(label, detail);
      row.append(text);
      if (pack.manage) {
        row.append(
          iconButton("trash", t("Delete"), () => void this.removePackage(source, pack), {
            danger: true,
            label: `${t("Delete")}: ${pack.name}`,
          }),
        );
      }
      list.append(row);
    }
  }

  /** Reads a package, measures its models, and stores it in the library. */
  private async addPackage(source: Library): Promise<void> {
    const file = await pickFile(".zip,.glb,application/zip,model/gltf-binary");
    if (!file) return;
    const shared = source.canShare && this.shared;
    this.error = null;
    this.host.status(t("Reading {name}…", { name: file.name }));
    try {
      const draft = readFurniturePackage(file.name, new Uint8Array(await file.arrayBuffer()));
      const items: NewLibraryItem[] = [];
      for (const [i, item] of draft.items.entries()) {
        this.host.status(
          t("Preparing {name} ({done} of {count})…", {
            name: item.name,
            done: i + 1,
            count: draft.items.length,
          }),
        );
        items.push(await prepare(item));
      }
      await source.add(draft.name, shared, items, (done) =>
        this.host.status(
          t("Storing {name} ({done} of {count})…", {
            name: draft.name,
            done,
            count: items.length,
          }),
        ),
      );
      this.host.status(
        t("Added {count} pieces of {name} to the library.", {
          count: items.length,
          name: draft.name,
        }),
      );
      this.library = null;
      this.render();
    } catch (error) {
      this.fail(error);
    }
  }

  private async removePackage(source: Library, pack: LibraryPack): Promise<void> {
    const text = pack.shared
      ? t('Delete the package "{name}" for all accounts? Plans keep the pieces that they use.', {
          name: pack.name,
        })
      : t('Delete the package "{name}"? Plans keep the pieces that they use.', {
          name: pack.name,
        });
    if (!confirm(text)) return;
    try {
      await source.remove(pack.id);
      this.library = null;
      this.render();
    } catch (error) {
      this.fail(error);
    }
  }

  /** Copies a piece of the library into the plan, once, and places it. */
  private async placeFromLibrary(
    source: Library,
    item: LibraryPack["items"][number],
  ): Promise<void> {
    const existing = this.host.building().models.find((m) => m.library === item.id);
    if (existing) {
      this.host.place(this.libraryPiece(existing, item.elevation), existing);
      return;
    }
    if (this.busy.has(item.id)) return;
    const current = this.host.captureTarget();
    this.busy.add(item.id);
    this.markBusy(item.id, true);
    this.host.status(t("Loading {name}…", { name: item.name }));
    try {
      const data = await source.data(item.id);
      if (!current()) return;
      const model: Model = {
        id: newId("m"),
        name: item.name,
        origin: "import",
        ref: item.name,
        data: data.model,
        size: { ...item.size },
        license: item.license,
        credit: item.credit,
        library: item.id,
        ...(data.symbol ? { symbol: data.symbol } : {}),
      };
      this.host.addModel(model);
      this.host.status(t("Click on the plan to place {name}.", { name: item.name }));
      this.host.place(this.libraryPiece(model, item.elevation), model);
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.delete(item.id);
      this.markBusy(item.id, false);
    }
  }

  private libraryPiece(model: Model, elevation: number): Furniture {
    const piece = newFurniture({ kind: "model", modelId: model.id }, { x: 0, y: 0 }, model);
    piece.elevation = elevation;
    return piece;
  }

  private fail(error: unknown): void {
    // The messages of the model have a translation in the dictionary.
    this.error = errorText(error);
    this.host.status(this.error, true);
    this.render();
  }
}

// ----- Small parts -----

/**
 * Makes a piece of a package ready for the library: its size from the model if the package has
 * none, and a picture for the catalog. The picture is the one of the package, or else the symbol,
 * or else the model seen from above.
 */
async function prepare(item: DraftItem): Promise<NewLibraryItem> {
  let size = item.size;
  let thumbnail = item.thumbnail ?? item.symbol;
  // The app loads each model once, and only if it needs its size or its picture. The model does
  // not go into the caches of the plan, so a large package does not stay in the memory.
  if (!size || !thumbnail) {
    let scene;
    try {
      scene = await loadGltf(item.model.slice().buffer);
    } catch (error) {
      throw new TextError('The app cannot read the model "{name}" ({reason}).', {
        name: item.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    const raw = measure(scene);
    if (!(raw.x > 0 || raw.y > 0 || raw.z > 0))
      throw new TextError('The model "{name}" has no geometry.', { name: item.name });
    if (!size) {
      const factor = guessUnitFactor(raw);
      const r = roundSize({ x: raw.x * factor, y: raw.y * factor, z: raw.z * factor });
      size = { x: Math.max(r.x, 0.01), y: Math.max(r.y, 0.01), z: Math.max(r.z, 0.01) };
    }
    if (!thumbnail) {
      try {
        thumbnail = sceneTopView(scene, 160);
      } catch {
        // Without WebGL, the card shows a box.
      }
    }
  }
  return {
    name: item.name,
    category: item.category,
    size,
    elevation: item.elevation,
    license: item.license,
    credit: item.credit,
    model: glbDataUrl(item.model),
    symbol: item.symbol,
    thumbnail,
  };
}

/**
 * The usual height above the floor of a piece that hangs: an upper kitchen cabinet, a mirror, or
 * a lamp or a fan at a ceiling of 2.5 m. Other pieces stand on the floor.
 */
function hangingHeight(name: string, height: number): number {
  const text = name.toLowerCase();
  if (text.includes("ceiling")) return Math.max(0, 2.5 - height);
  if (text.includes("upper")) return 1.45;
  if (text.includes("mirror")) return 1.1;
  return 0;
}

const size = (meters: number) => `${Math.round(meters * 100)}`;

/**
 * Shows the items in one section for each category, in the order of `CATEGORY_NAMES`. The items
 * of a category keep their order.
 */
function bySection<T extends { category: Category }>(
  body: HTMLElement,
  items: T[],
  fill: (cards: HTMLElement, item: T) => void,
): void {
  if (items.length === 0) {
    note(body, t("Nothing matches the search."));
    return;
  }
  for (const category of Object.keys(CATEGORY_NAMES) as Category[]) {
    const inCategory = items.filter((item) => item.category === category);
    if (inCategory.length === 0) continue;
    const cards = section(body, t(CATEGORY_NAMES[category]));
    for (const item of inCategory) fill(cards, item);
  }
}

function section(body: HTMLElement, title: string): HTMLElement {
  const heading = document.createElement("h3");
  heading.textContent = title;
  const cards = document.createElement("div");
  cards.className = "cards";
  body.append(heading, cards);
  return cards;
}

function note(body: HTMLElement, text: string, error = false): void {
  const element = document.createElement("p");
  element.className = error ? "note error" : "note";
  element.textContent = text;
  body.append(element);
}

function card(
  cards: HTMLElement,
  name: string,
  detail: string,
  picture: HTMLElement | SVGElement,
  action: () => void,
): HTMLButtonElement {
  const element = document.createElement("button");
  element.className = "card";
  element.title = name;
  const thumb = document.createElement("span");
  thumb.className = "thumb";
  thumb.append(picture);
  const label = document.createElement("span");
  label.textContent = name;
  const small = document.createElement("small");
  small.textContent = detail;
  element.append(thumb, label, small);
  element.addEventListener("click", action);
  cards.append(element);
  return element;
}

function image(url: string): HTMLImageElement {
  const element = document.createElement("img");
  element.src = url;
  element.alt = "";
  element.loading = "lazy";
  return element;
}

/** A small SVG of the plan symbol of a piece. Null gives a box with a cross, for a model. */
function symbolPicture(piece: Furniture | null): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const template = piece ?? newFurniture({ kind: "generic", type: "box" }, { x: 0, y: 0 });
  const symbol = furnitureSymbol(template);
  const w = template.width / 2;
  const d = template.depth / 2;
  const margin = Math.max(w, d) * 0.08;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute(
    "viewBox",
    `${-w - margin} ${-d - margin} ${2 * (w + margin)} ${2 * (d + margin)}`,
  );
  const stroke = String(Math.max(w, d) * 0.03);
  for (const shape of symbol.shapes) {
    const polygon = document.createElementNS(ns, "polygon");
    polygon.setAttribute("points", shape.map((p) => `${p.x},${p.y}`).join(" "));
    polygon.setAttribute("class", "shape");
    polygon.setAttribute("stroke-width", stroke);
    svg.append(polygon);
  }
  for (const [a, b] of symbol.lines) {
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", String(a.x));
    line.setAttribute("y1", String(a.y));
    line.setAttribute("x2", String(b.x));
    line.setAttribute("y2", String(b.y));
    line.setAttribute("class", "line");
    line.setAttribute("stroke-width", stroke);
    svg.append(line);
  }
  return svg;
}
