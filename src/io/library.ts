// The library of the furniture: packages of models that a person uses in each building. The app of
// a server keeps it on the server: the packages of the admin for all accounts, and the own packages
// of each account. The app without a server keeps it in IndexedDB of this browser. Both give the
// same `Library`, so the catalog does not know where the furniture is.

import type { Category } from "../model/furniture";
import {
  listPackages,
  loadFurniture,
  removePackage,
  savePackage,
  type StoredFurniture,
} from "./projects";
import type { Account, NewLibraryItem, ServerClient } from "./server";

export interface LibraryPiece {
  id: string;
  name: string;
  category: Category;
  size: { x: number; y: number; z: number };
  elevation: number;
  license: string;
  credit: string;
  /** The address of the picture, or null. */
  thumbnail: string | null;
}

export interface LibraryPack {
  id: string;
  name: string;
  /** True for the packages of the admin, which all accounts see. */
  shared: boolean;
  /** True if this person can delete the package. */
  manage: boolean;
  items: LibraryPiece[];
}

export interface Library {
  /** "browser" for the app without a server. */
  where: "browser" | "server";
  /** True if this person can add packages. */
  canAdd: boolean;
  /** True if this person can add packages for all accounts: the admin. */
  canShare: boolean;
  list(): Promise<LibraryPack[]>;
  /** Adds a package. `progress` gets the number of the pieces that are stored. */
  add(
    name: string,
    shared: boolean,
    items: NewLibraryItem[],
    progress?: (done: number) => void,
  ): Promise<void>;
  remove(id: string): Promise<void>;
  /** The model and the symbol of a piece, as data URLs. */
  data(id: string): Promise<{ model: string; symbol: string | null }>;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The library in IndexedDB of this browser. */
export function browserLibrary(): Library {
  return {
    where: "browser",
    canAdd: true,
    canShare: false,
    list: async () =>
      (await listPackages()).map((p) => ({
        id: p.id,
        name: p.name,
        shared: false,
        manage: true,
        items: p.items.map((item) => ({ ...item, category: item.category as Category })),
      })),
    async add(name, _shared, items, progress) {
      const pieces: StoredFurniture[] = [];
      const data = items.map(({ model, symbol, thumbnail, ...rest }) => {
        const id = newId();
        pieces.push({
          ...rest,
          id,
          symbol: symbol !== null,
          thumbnail,
          bytes: model.length + (symbol?.length ?? 0) + (thumbnail?.length ?? 0),
          created: Date.now(),
        });
        return { id, model, symbol };
      });
      await savePackage({ id: newId(), name, created: Date.now(), items: pieces }, data);
      progress?.(items.length);
    },
    remove: removePackage,
    async data(id) {
      const found = await loadFurniture(id);
      if (!found) throw new Error("The furniture does not exist.");
      return { model: found.model, symbol: found.symbol };
    },
  };
}

/** The library on the server of the app. */
export function serverLibrary(client: ServerClient, account: Account | null): Library {
  return {
    where: "server",
    canAdd: account !== null,
    canShare: !!account?.admin,
    list: async () =>
      (await client.library()).map((p) => ({
        id: p.id,
        name: p.name,
        shared: p.shared,
        manage: p.manage,
        items: p.items.map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category as Category,
          size: item.size,
          elevation: item.elevation,
          license: item.license,
          credit: item.credit,
          thumbnail: client.thumbnailUrl(item.id),
        })),
      })),
    async add(name, shared, items, progress) {
      // One request for each piece, so that each one stays below the limit of the server.
      const pack = await client.createPackage(name, shared);
      try {
        for (const [i, item] of items.entries()) {
          await client.addFurniture(pack.id, item);
          progress?.(i + 1);
        }
      } catch (error) {
        await client.deletePackage(pack.id).catch(() => undefined);
        throw error;
      }
    },
    remove: async (id) => void (await client.deletePackage(id)),
    data: (id) => client.furniture(id),
  };
}
