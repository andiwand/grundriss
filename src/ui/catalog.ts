// The furniture catalog: a large panel over the 2D editor. A list at the side chooses what the
// panel shows: all the pieces, the favorites, the models of the plan, or one source. The sources
// are the generic pieces of the app, the bundled Kenney kit, Poly Haven (loaded from the internet
// on demand), and the library: packages of furniture for all plans, on the server or in the
// browser (src/io/library.ts). The packages with the same credit (for example "IKEA") make one
// source. The pieces show in a section for each category, and a section folds. A click on a card
// gives a template piece to the caller, and the caller starts the furniture tool with it.
//
// The favorites are in the storage of the browser, as keys of the pieces ("kenney:desk.glb").

import { importModelFile } from "../furniture/import";
import { loadGltf, measure } from "../furniture/gltf";
import { readFurniturePackage, type DraftItem } from "../furniture/library";
import { glbDataUrl, guessUnitFactor, roundSize } from "../furniture/names";
import { browserLibrary, serverLibrary, type Library, type LibraryPack } from "../io/library";
import type { NewLibraryItem } from "../io/server";
import { newId } from "../model/plan";
import { sceneTopView } from "../view3d/models";
import { remoteHooks } from "./projects";
import { kenneyModel, kenneyUrl, loadKenneyCatalog, type KenneyItem } from "../furniture/kenney";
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

/** A source of pieces, the side list of the catalog. "lib:<name>" is a group of packages. */
type Source = "generic" | "kenney" | "polyhaven" | `lib:${string}`;
type View = "all" | "favorites" | "plan" | "packages" | Source;

/** A piece of a source, as one card. */
interface Entry {
  /** The key of the favorites. */
  key: string;
  name: string;
  category: Category;
  /** The name of the source, for the list of all pieces. */
  source: string;
  /** The size: across × deep, in cm. Empty if not known. */
  size: string;
  /** More texts that the search finds. */
  terms: string[];
  picture(): HTMLElement | SVGElement;
  place(): void;
  /** The id of the card while the model loads. */
  busy?: string;
}

const FAVORITES_KEY = "grundriss-furniture-favorites";
const WIDE_KEY = "grundriss-catalog-wide";
/** A view with more pieces than this shows its sections folded, until the user opens one. */
const FOLD_FROM = 150;
/** A section shows this many cards, and a button shows the rest. */
const PAGE = 120;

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

/**
 * The name of the source of a package: the credit of its pieces if they all have the same one,
 * else the name of the package.
 */
export function packageGroup(name: string, credits: (string | undefined)[]): string {
  const first = credits[0]?.trim();
  return first && credits.every((credit) => credit?.trim() === first) ? first : name;
}

const groupOf = (pack: LibraryPack) =>
  packageGroup(
    pack.name,
    pack.items.map((item) => item.credit),
  );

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
  private view: View = "all";
  private query = "";
  private kenney: KenneyItem[] | null = null;
  private polyHaven: PolyHavenItem[] | null = null;
  private library: { source: Library; packs: LibraryPack[] } | null = null;
  /** True if the next package goes to all accounts (only the admin). */
  private shared = false;
  /** The error of the last action: a download, an import, or a package. */
  private error: string | null = null;
  /** The errors of the lists that did not load. */
  private loadErrors = new Map<"kenney" | "polyhaven" | "library", string>();
  private busy = new Set<string>();
  /** The lists that load now. */
  private loading = new Set<"kenney" | "polyhaven" | "library">();
  private favorites = readFavorites();
  /** The sections that the user opened (true) or folded (false), by view and category. */
  private folds = new Map<string, boolean>();
  /** The sections that show all their cards. */
  private expanded = new Set<string>();
  private wide = localStorage.getItem(WIDE_KEY) === "1";
  private body: HTMLElement | null = null;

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
    // The lists load again after an error, and the library each time, because another tab or
    // person can change it.
    this.loadErrors.clear();
    this.error = null;
    this.library = null;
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
    this.startLoads();
    const root = this.element;
    root.classList.toggle("wide", this.wide);
    const scroll = this.body?.scrollTop ?? 0;
    // A list that loads renders the catalog again, also while the user types a search.
    const typing = document.activeElement === root.querySelector(".search input");
    root.replaceChildren();

    const header = document.createElement("header");
    const title = document.createElement("span");
    title.textContent = t("Furniture");
    const search = document.createElement("label");
    search.className = "search";
    const input = textInput(this.query, { type: "search", placeholder: t("Search") });
    input.addEventListener("input", () => {
      this.query = input.value;
      this.renderBody(true);
    });
    search.append(input);
    header.append(
      title,
      search,
      iconButton(this.wide ? "shrink" : "expand", this.wide ? t("Smaller") : t("Larger"), () => {
        this.wide = !this.wide;
        localStorage.setItem(WIDE_KEY, this.wide ? "1" : "0");
        this.render();
      }),
      iconButton("close", t("Close (Esc)"), () => this.close()),
    );

    const views = this.views();
    // The source of a package waits for the library, which loads again after a change.
    const waits = this.view.startsWith("lib:") && !this.library;
    if (!waits && !views.some(([view]) => view === this.view)) this.view = "all";
    const nav = document.createElement("nav");
    nav.className = "sources";
    for (const [view, name, count] of views) {
      if (view === "generic" || view === "packages") {
        const line = document.createElement("hr");
        nav.append(line);
      }
      const item = document.createElement("button");
      item.type = "button";
      item.classList.toggle("active", view === this.view);
      item.dataset.view = view;
      const label = document.createElement("span");
      label.textContent = name;
      item.append(label);
      if (count !== null) {
        const small = document.createElement("small");
        small.textContent = String(count);
        item.append(small);
      }
      item.addEventListener("click", () => {
        this.view = view;
        this.error = null;
        if (this.body) this.body.scrollTop = 0;
        this.render();
      });
      nav.append(item);
    }

    const body = document.createElement("div");
    body.className = "body";
    this.body = body;
    const main = document.createElement("div");
    main.className = "main";
    main.append(nav, body);
    root.append(header, main);
    this.renderBody(false);
    body.scrollTop = scroll;
    if (typing) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  /** The views of the side list: the view, its name, and the number of its pieces. */
  private views(): [View, string, number | null][] {
    const views: [View, string, number | null][] = [
      ["all", t("All"), null],
      ["favorites", t("Favorites"), this.favorites.size],
      ["plan", t("In this plan"), this.host.building().models.length],
      ["generic", t("Generic"), GENERIC_TYPES.length],
      ["kenney", "Kenney", this.kenney?.length ?? null],
      ["polyhaven", "Poly Haven", this.polyHaven?.length ?? null],
    ];
    const groups = new Map<string, number>();
    for (const pack of this.library?.packs ?? []) {
      const group = groupOf(pack);
      groups.set(group, (groups.get(group) ?? 0) + pack.items.length);
    }
    for (const [group, count] of [...groups].sort(([a], [b]) => a.localeCompare(b)))
      views.push([`lib:${group}`, group, count]);
    const library = this.library;
    if (!library || library.source.canAdd || library.packs.length > 0)
      views.push(["packages", t("Packages"), library?.packs.length ?? null]);
    return views;
  }

  /** Loads the lists that the views need: the kit and the library at once, Poly Haven on demand. */
  private startLoads(): void {
    if (!this.kenney) this.load("kenney", loadKenneyCatalog, (items) => (this.kenney = items));
    if (!this.library)
      this.load(
        "library",
        async () => {
          const source = currentLibrary();
          return { source, packs: await source.list() };
        },
        (library) => (this.library = library),
      );
    // The app asks polyhaven.com only when the user opens its view, or has a favorite of it.
    const wantsPolyHaven =
      this.view === "polyhaven" ||
      (this.view === "favorites" &&
        [...this.favorites].some((key) => key.startsWith("polyhaven:")));
    if (!this.polyHaven && wantsPolyHaven)
      this.load("polyhaven", listFurniture, (items) => (this.polyHaven = items));
  }

  /**
   * Loads a list once. After an error, the list loads again only when the catalog opens again,
   * so that a failed request does not repeat without end.
   */
  private load<T>(
    name: "kenney" | "polyhaven" | "library",
    load: () => Promise<T>,
    done: (items: T) => void,
  ): void {
    if (this.loading.has(name) || this.loadErrors.has(name)) return;
    this.loading.add(name);
    let promise: Promise<T>;
    try {
      promise = load();
    } catch (error) {
      promise = Promise.reject(error);
    }
    promise
      .then((items) => {
        this.loading.delete(name);
        done(items);
        this.render();
      })
      .catch((error: unknown) => {
        this.loading.delete(name);
        this.loadErrors.set(name, errorText(error));
        this.render();
      });
  }

  private renderBody(keepScroll: boolean): void {
    const body = this.body;
    if (!body) return;
    const scroll = body.scrollTop;
    body.replaceChildren();
    const view = this.view;
    if (view === "plan") this.renderPlan(body);
    else if (view === "packages") this.renderPackages(body);
    else this.renderPieces(body);
    if (this.error) note(body, this.error, true);
    if (keepScroll) body.scrollTop = scroll;
  }

  private matches(...texts: string[]): boolean {
    const words = fold(this.query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    const text = fold(texts.join(" "));
    return words.every((word) => text.includes(word));
  }

  // ----- The pieces -----

  /** The pieces of a source, or null while its list loads. */
  private entries(source: Source): Entry[] | null {
    if (source === "generic") return this.genericEntries();
    if (source === "kenney") return this.kenney && this.kenneyEntries(this.kenney);
    if (source === "polyhaven") return this.polyHaven && this.polyHavenEntries(this.polyHaven);
    if (!this.library) return null;
    const group = source.slice(4);
    return this.libraryEntries(
      this.library.source,
      this.library.packs.filter((pack) => groupOf(pack) === group),
    );
  }

  private renderPieces(body: HTMLElement): void {
    const view = this.view as "all" | "favorites" | Source;
    const sources: Source[] =
      view === "all" || view === "favorites"
        ? [
            "generic",
            "kenney",
            ...[...new Set((this.library?.packs ?? []).map(groupOf))].map(
              (group) => `lib:${group}` as const,
            ),
            "polyhaven",
          ]
        : [view];
    const waiting: string[] = [];
    let entries: Entry[] = [];
    for (const source of sources) {
      const list = this.entries(source);
      if (list) entries.push(...list);
      else if (source === "kenney" && !this.loadErrors.has("kenney"))
        waiting.push(t("Loading the Kenney kit…"));
      else if (source === "polyhaven" && this.loading.has("polyhaven"))
        waiting.push(
          t("Loading the furniture of Poly Haven… The app asks polyhaven.com for the list."),
        );
    }
    if (!this.library && !this.loadErrors.has("library") && view !== "generic")
      waiting.push(t("Loading the library…"));
    if (view === "favorites") {
      entries = entries.filter((entry) => this.favorites.has(entry.key));
      if (this.favorites.size === 0)
        note(body, t("No favorites yet. The star on a card adds the piece to the favorites."));
    }
    const shown = entries.filter((entry) =>
      this.matches(
        entry.name,
        entry.source,
        t(CATEGORY_NAMES[entry.category]),
        CATEGORY_NAMES[entry.category],
        ...entry.terms,
      ),
    );
    for (const text of waiting) note(body, text);
    if (
      shown.length > 0 ||
      (waiting.length === 0 && this.favorites.size > 0) ||
      view !== "favorites"
    )
      this.sections(body, shown, waiting.length > 0, entries.length);

    const errors: string[] = [];
    if (view === "all" || view === "favorites") errors.push(...this.loadErrors.values());
    else if (view === "kenney" || view === "polyhaven") {
      const error = this.loadErrors.get(view);
      if (error) errors.push(error);
    } else if (view.startsWith("lib:")) {
      const error = this.loadErrors.get("library");
      if (error) errors.push(error);
    }
    for (const error of errors) note(body, error, true);

    if (view === "kenney") note(body, t("Kenney Furniture Kit, CC0 1.0 (kenney.nl)."));
    if (view === "polyhaven" && this.polyHaven)
      note(
        body,
        t(
          "Realistic models from polyhaven.com, CC0 1.0. A click downloads the model with 1k textures (a few MB). The plan file then contains it.",
        ),
      );
    if (view === "all" && !this.polyHaven)
      note(
        body,
        t(
          "Poly Haven shows here after you open its list, because the app then asks polyhaven.com.",
        ),
      );
    const credit = view.startsWith("lib:") ? this.libraryCredit(view.slice(4)) : null;
    if (credit) note(body, credit);
  }

  /** The licenses of a group of packages, if all its pieces have the same one. */
  private libraryCredit(group: string): string | null {
    const items = (this.library?.packs ?? [])
      .filter((pack) => groupOf(pack) === group)
      .flatMap((pack) => pack.items);
    const licenses = new Set(items.map((item) => item.license).filter(Boolean));
    return licenses.size === 1 ? [...licenses][0] : null;
  }

  /**
   * Shows the pieces in one section for each category, in the order of `CATEGORY_NAMES`. A view
   * with many pieces shows its sections folded, except while the user searches.
   */
  private sections(body: HTMLElement, entries: Entry[], loading: boolean, total: number): void {
    if (entries.length === 0) {
      if (!loading) note(body, t("Nothing matches the search."));
      return;
    }
    const searching = this.query.trim() !== "";
    const withSource = this.view === "all" || this.view === "favorites";
    for (const category of Object.keys(CATEGORY_NAMES) as Category[]) {
      const inCategory = entries.filter((entry) => entry.category === category);
      if (inCategory.length === 0) continue;
      const key = `${this.view}|${category}`;
      const open = searching ? true : (this.folds.get(key) ?? total <= FOLD_FROM);
      const head = document.createElement("button");
      head.type = "button";
      head.className = "section";
      head.setAttribute("aria-expanded", String(open));
      head.innerHTML = icon("chevron");
      const name = document.createElement("span");
      name.textContent = t(CATEGORY_NAMES[category]);
      const count = document.createElement("small");
      count.textContent = String(inCategory.length);
      head.append(name, count);
      head.disabled = searching;
      head.addEventListener("click", () => {
        this.folds.set(key, !open);
        this.renderBody(true);
      });
      body.append(head);
      if (!open) continue;
      const cards = document.createElement("div");
      cards.className = "cards";
      body.append(cards);
      const all = this.expanded.has(key);
      for (const entry of all ? inCategory : inCategory.slice(0, PAGE))
        this.card(cards, entry, withSource);
      if (!all && inCategory.length > PAGE) {
        const more = button(
          t("Show all {count}", { count: inCategory.length }),
          () => {
            this.expanded.add(key);
            this.renderBody(true);
          },
          { kind: "quiet" },
        );
        more.classList.add("more");
        body.append(more);
      }
    }
  }

  private card(cards: HTMLElement, entry: Entry, withSource: boolean): void {
    const element = document.createElement("div");
    element.className = "card";
    if (entry.busy) {
      element.dataset.id = entry.busy;
      if (this.busy.has(entry.busy)) element.classList.add("busy");
    }
    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "pick";
    pick.title = [entry.name, entry.source].join("\n");
    const thumb = document.createElement("span");
    thumb.className = "thumb";
    thumb.append(entry.picture());
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = entry.name;
    const small = document.createElement("small");
    small.textContent = [entry.size, withSource ? entry.source : ""].filter(Boolean).join(" · ");
    pick.append(thumb, label, small);
    pick.addEventListener("click", () => entry.place());

    const favorite = this.favorites.has(entry.key);
    const star = document.createElement("button");
    star.type = "button";
    star.className = "star";
    star.classList.toggle("on", favorite);
    star.innerHTML = icon("star");
    star.title = favorite ? t("Remove from the favorites") : t("Add to the favorites");
    star.setAttribute("aria-label", `${star.title}: ${entry.name}`);
    star.setAttribute("aria-pressed", String(favorite));
    star.addEventListener("click", () => {
      if (this.favorites.has(entry.key)) this.favorites.delete(entry.key);
      else this.favorites.add(entry.key);
      writeFavorites(this.favorites);
      // The count in the side list changes too.
      this.render();
    });
    element.append(pick, star);
    cards.append(element);
  }

  private genericEntries(): Entry[] {
    // The search finds a piece by its name in the language of the app, and in English.
    return GENERIC_TYPES.map((type) => {
      const template = newFurniture({ kind: "generic", type: type.type }, { x: 0, y: 0 });
      return {
        key: `generic:${type.type}`,
        name: t(type.name),
        category: type.category,
        source: t("Generic"),
        size: `${size(type.width)} × ${size(type.depth)}`,
        terms: [type.name],
        picture: () => symbolPicture(template),
        place: () =>
          this.host.place(newFurniture({ kind: "generic", type: type.type }, { x: 0, y: 0 })),
      };
    });
  }

  private kenneyEntries(items: KenneyItem[]): Entry[] {
    return items.map((item) => ({
      key: `kenney:${item.file}`,
      name: item.name,
      category: item.category,
      source: "Kenney",
      size: `${size(item.size.x)} × ${size(item.size.y)}`,
      terms: [],
      picture: () => (item.thumbnail ? image(kenneyUrl(item.thumbnail)) : symbolPicture(null)),
      place: () => {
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
    }));
  }

  private polyHavenEntries(items: PolyHavenItem[]): Entry[] {
    return items.map((item) => ({
      key: `polyhaven:${item.id}`,
      name: item.name,
      category: item.category,
      source: "Poly Haven",
      size: item.size.x > 0 && item.size.y > 0 ? `${size(item.size.x)} × ${size(item.size.y)}` : "",
      terms: item.categories,
      picture: () => image(item.thumbnail),
      place: () => void this.downloadPolyHaven(item),
      busy: item.id,
    }));
  }

  private libraryEntries(source: Library, packs: LibraryPack[]): Entry[] {
    return packs.flatMap((pack) => {
      const group = groupOf(pack);
      return pack.items.map((item) => ({
        key: `library:${item.id}`,
        name: item.name,
        category: item.category in CATEGORY_NAMES ? item.category : "other",
        source: group,
        size: `${size(item.size.x)} × ${size(item.size.y)}`,
        terms: [pack.name],
        picture: () => {
          if (!item.thumbnail) return symbolPicture(null);
          const picture = image(item.thumbnail);
          picture.addEventListener("error", () => picture.replaceWith(symbolPicture(null)), {
            once: true,
          });
          return picture;
        },
        place: () => void this.placeFromLibrary(source, item),
        busy: item.id,
      }));
    });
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

  // ----- The models of the plan -----

  private renderPlan(body: HTMLElement): void {
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(
      button(t("Import a model (.glb, .gltf)"), () => void this.importFile(), {
        icon: "upload",
        title: t("A model only for this plan. The packages put furniture into all plans."),
      }),
    );
    body.append(actions);

    const models = this.host.building().models.filter((m) => this.matches(m.name, m.origin));
    if (this.host.building().models.length === 0) {
      note(
        body,
        t("The plan has no models yet. A model comes here when you place it, or import it."),
      );
      return;
    }
    if (models.length === 0) {
      note(body, t("Nothing matches the search."));
      return;
    }
    const cards = document.createElement("div");
    cards.className = "cards";
    body.append(cards);
    const pictures = new Map(
      (this.library?.packs ?? []).flatMap((pack) =>
        pack.items.map((item) => [item.id, item.thumbnail] as const),
      ),
    );
    for (const model of models) {
      const origin = model.library
        ? t("Library")
        : { import: t("Imported"), kenney: "Kenney", polyhaven: "Poly Haven" }[model.origin];
      const thumbnail = model.library ? pictures.get(model.library) : undefined;
      this.card(
        cards,
        {
          key: `plan:${model.id}`,
          name: model.name,
          category: "other",
          source: origin,
          size: `${size(model.size.x)} × ${size(model.size.y)}`,
          terms: [],
          picture: () => (thumbnail ? image(thumbnail) : symbolPicture(null)),
          place: () =>
            this.host.place(
              newFurniture({ kind: "model", modelId: model.id }, { x: 0, y: 0 }, model),
              model,
            ),
        },
        true,
      );
    }
    // A model of the plan is not a favorite: the favorites are for all plans.
    for (const star of cards.querySelectorAll(".star")) star.remove();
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

  // ----- The packages of the library -----

  private renderPackages(body: HTMLElement): void {
    if (!this.library) {
      const error = this.loadErrors.get("library");
      note(body, error ?? t("Loading the library…"), Boolean(error));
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
    if (packs.length === 0) {
      note(body, t("The library has no furniture yet."));
      return;
    }
    const list = document.createElement("div");
    list.className = "packages";
    body.append(list);
    for (const pack of packs.filter((pack) => this.matches(pack.name, groupOf(pack)))) {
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
      // The catalog shows the pieces of the new package.
      this.view = `lib:${packageGroup(
        draft.name,
        items.map((item) => item.credit),
      )}`;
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

function readFavorites(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

function writeFavorites(favorites: Set<string>): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
  } catch {
    // Without the storage, the favorites stay until the page closes.
  }
}

/** A text for the search: small letters, without accents ("Älvdalen" finds "alvdalen"). */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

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

function note(body: HTMLElement, text: string, error = false): void {
  const element = document.createElement("p");
  element.className = error ? "note error" : "note";
  element.textContent = text;
  body.append(element);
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
