// The furniture packages of the library: a ZIP file with 3D models, and for each model an optional
// symbol for the plan and an optional picture. The library keeps the furniture apart from the plans,
// so that a person can use it in each building. This module reads a package. It has no DOM and no
// Three.js, so the tests run in Node; the catalog measures the models that have no size.
//
// The layout of a package:
//   furniture.yaml       The list of the furniture (optional, see below).
//   <any>.glb            The 3D model of a piece: one GLB file, in meters or in a smaller unit.
//   <any>.svg, .png      The symbol of a piece on the plan, seen from above. The image fills the box
//                        of the piece: the back of the piece is at the top of the image, and its
//                        front is at the bottom.
//
// furniture.yaml:
//   name: Kitchens 2027            The name of the package. Default: the name of the file.
//   license: CC BY 4.0             The license and the author of all pieces (optional).
//   credit: Example Ltd.
//   items:
//     - name: Sofa Lino            Default: from the name of the model file.
//       model: models/sofa.glb     The only field that is necessary.
//       symbol: plan/sofa.svg      Optional. Default: the image with the name of the model.
//       thumbnail: thumbs/sofa.png Optional. The picture in the catalog.
//       category: living           Optional. Default: from the name.
//       size: {x: 2.1, y: 0.95, z: 0.8}   Optional, in meters: across, deep, up. Default: the model.
//       elevation: 0               Optional. The height above the floor, in meters.
//       license: ..., credit: ...  Optional. Default: the ones of the package.
//
// A package without furniture.yaml has one piece for each GLB file. An SVG or a PNG file with the
// same name in the same folder is its symbol. One GLB file alone is a package with one piece.

import { strFromU8, unzipSync } from "fflate";
import { CATEGORY_NAMES, type Category } from "../model/furniture";
import { TextError } from "../model/errors";
import { isObject } from "../model/history";
import { parseText } from "../model/yaml";
import { encodeDataUrl, isPackage } from "../io/package";
import { guessCategory, nameFromFile } from "./names";

export const MANIFEST = "furniture.yaml";
/** The most pieces of one package. */
export const MAX_ITEMS = 500;
const IMAGE_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export type Size = { x: number; y: number; z: number };

/** A piece of a package that the app has read, before the library stores it. */
export interface DraftItem {
  name: string;
  category: Category;
  /** The GLB file. */
  model: Uint8Array;
  /** The symbol on the plan as a data URL, or null. */
  symbol: string | null;
  /** The picture of the catalog as a data URL, or null. */
  thumbnail: string | null;
  /** The size in meters, or null if the model gives it. */
  size: Size | null;
  elevation: number;
  license: string;
  credit: string;
}

export interface DraftPackage {
  name: string;
  items: DraftItem[];
}

/** True if the bytes are a GLB file: they start with "glTF". */
export function isGlb(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x67 &&
    bytes[1] === 0x6c &&
    bytes[2] === 0x54 &&
    bytes[3] === 0x46
  );
}

const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
const withoutExtension = (name: string) => name.replace(/\.[^./]+$/, "");
const text = (value: unknown, fallback: string, max = 200) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback;

/** The name of a package from the name of its file: "Kitchens 2027.zip" gives "Kitchens 2027". */
export function packageName(fileName: string): string {
  return (
    withoutExtension(fileName.replace(/^.*[\\/]/, ""))
      .trim()
      .slice(0, 120) || "Furniture"
  );
}

/** A data URL of an image of the package, by the extension of its name. */
function imageUrl(name: string, bytes: Uint8Array): string {
  const mime = IMAGE_TYPES[extension(name)];
  if (!mime)
    throw new TextError('The package has an image of an unknown type: "{name}".', { name });
  return encodeDataUrl(mime, bytes);
}

function sizeOf(value: unknown, where: string): Size | null {
  if (value === undefined || value === null) return null;
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100;
  if (!isObject(value) || !ok(value.x) || !ok(value.y) || !ok(value.z))
    throw new TextError('The size of "{name}" must have x, y, and z in meters.', { name: where });
  return { x: value.x as number, y: value.y as number, z: value.z as number };
}

/**
 * Reads a furniture package, or one GLB file. It throws an Error with a message for the user.
 */
export function readFurniturePackage(fileName: string, bytes: Uint8Array): DraftPackage {
  if (isGlb(bytes)) {
    return { name: nameFromFile(fileName), items: [draft(nameFromFile(fileName), bytes)] };
  }
  if (!isPackage(bytes)) throw new Error("Choose a furniture package (.zip) or a .glb file.");
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error("The package is damaged: it is not a valid ZIP file.");
  }
  // Folders and the files of macOS (__MACOSX/, .DS_Store) are no part of the package.
  const names = Object.keys(files).filter(
    (n) => !n.endsWith("/") && !n.startsWith("__MACOSX/") && !/(^|\/)\./.test(n),
  );
  const file = (name: string) => (Object.hasOwn(files, name) ? files[name] : undefined);
  const manifestName = names.find((n) => n.replace(/^[^/]*\//, "") === MANIFEST || n === MANIFEST);
  const result = manifestName
    ? fromManifest(fileName, manifestName, file, names)
    : fromFiles(fileName, file, names);
  if (result.items.length === 0) throw new Error("The package has no .glb models.");
  if (result.items.length > MAX_ITEMS)
    throw new TextError("A package can have at most {count} pieces.", { count: MAX_ITEMS });
  return result;
}

function draft(name: string, model: Uint8Array, symbol: string | null = null): DraftItem {
  return {
    name,
    category: guessCategory(name),
    model,
    symbol,
    thumbnail: null,
    size: null,
    elevation: 0,
    license: "",
    credit: "",
  };
}

/** A package without furniture.yaml: one piece for each GLB file. */
function fromFiles(
  fileName: string,
  file: (name: string) => Uint8Array | undefined,
  names: string[],
): DraftPackage {
  const items: DraftItem[] = [];
  for (const name of names.filter((n) => extension(n) === "glb").sort()) {
    const model = file(name)!;
    if (!isGlb(model)) throw new TextError('"{name}" is not a GLB file.', { name });
    const base = withoutExtension(name);
    const symbolName = names.find(
      (n) => withoutExtension(n) === base && (extension(n) === "svg" || extension(n) === "png"),
    );
    const symbol = symbolName ? imageUrl(symbolName, file(symbolName)!) : null;
    items.push(draft(nameFromFile(name), model, symbol));
  }
  return { name: packageName(fileName), items };
}

/** A package with furniture.yaml. The paths in it are relative to its folder. */
function fromManifest(
  fileName: string,
  manifestName: string,
  file: (name: string) => Uint8Array | undefined,
  names: string[],
): DraftPackage {
  let raw: unknown;
  try {
    raw = parseText(strFromU8(file(manifestName)!));
  } catch {
    throw new TextError('The package is damaged: "{file}" is not valid YAML.', { file: MANIFEST });
  }
  if (!isObject(raw) || !Array.isArray(raw.items))
    throw new TextError('"{file}" needs a list "items".', { file: MANIFEST });
  const folder = manifestName.slice(0, manifestName.length - MANIFEST.length);
  const path = (value: string) => folder + value.replace(/^\.?\//, "");
  const license = text(raw.license, "");
  const credit = text(raw.credit, "");
  const items = raw.items.map((entry, i): DraftItem => {
    if (!isObject(entry) || typeof entry.model !== "string")
      throw new TextError('Piece {number} in "{file}" has no "model".', {
        number: i + 1,
        file: MANIFEST,
      });
    const modelName = path(entry.model);
    const model = file(modelName);
    if (!model)
      throw new TextError('The package is damaged: the file "{name}" is missing.', {
        name: entry.model,
      });
    if (!isGlb(model)) throw new TextError('"{name}" is not a GLB file.', { name: entry.model });
    const name = text(entry.name, nameFromFile(entry.model), 120);
    const image = (key: "symbol" | "thumbnail"): string | null => {
      const value = entry[key];
      let found: string | undefined;
      if (typeof value === "string") {
        found = path(value);
        if (!file(found))
          throw new TextError('The package is damaged: the file "{name}" is missing.', {
            name: value,
          });
      } else if (key === "symbol") {
        // The image beside the model with its name.
        const base = withoutExtension(modelName);
        found = names.find(
          (n) => withoutExtension(n) === base && (extension(n) === "svg" || extension(n) === "png"),
        );
      }
      return found ? imageUrl(found, file(found)!) : null;
    };
    const category =
      typeof entry.category === "string" && Object.hasOwn(CATEGORY_NAMES, entry.category)
        ? (entry.category as Category)
        : guessCategory(name);
    const elevation =
      typeof entry.elevation === "number" && Number.isFinite(entry.elevation)
        ? Math.max(0, Math.min(entry.elevation, 10))
        : 0;
    return {
      name,
      category,
      model,
      symbol: image("symbol"),
      thumbnail: image("thumbnail"),
      size: sizeOf(entry.size, name),
      elevation,
      license: text(entry.license, license),
      credit: text(entry.credit, credit),
    };
  });
  return { name: text(raw.name, packageName(fileName), 120), items };
}
