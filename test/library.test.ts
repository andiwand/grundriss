import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { isGlb, packageName, readFurniturePackage } from "../src/furniture/library";
import { parseBuilding, serializeBuilding } from "../src/model/file";
import { emptyBuilding } from "../src/model/building";
import { planToSvg } from "../src/export/svg";
import { modelSymbols, storyExtras } from "../src/export/context";
import { newFurniture } from "../src/model/furniture";
import { diffBuildings, patchBuilding } from "../src/model/patch";

/** The header of a GLB file, which is enough for the reader. */
const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
const SVG = strToU8('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"/>');

describe("furniture packages", () => {
  it("reads one GLB file as a package with one piece", () => {
    expect(isGlb(GLB)).toBe(true);
    const pack = readFurniturePackage("sofaCorner.glb", GLB);
    expect(pack.name).toBe("Sofa corner");
    expect(pack.items).toHaveLength(1);
    expect(pack.items[0]).toMatchObject({ name: "Sofa corner", category: "living", symbol: null });
  });

  it("reads a package without a list: each GLB file, with the SVG of the same name", () => {
    const zip = zipSync({
      "models/bedDouble.glb": GLB,
      "models/bedDouble.svg": SVG,
      "models/desk.glb": GLB,
      "__MACOSX/models/._desk.glb": strToU8("x"),
      "readme.txt": strToU8("hi"),
    });
    const pack = readFurniturePackage("Bedroom 2027.zip", zip);
    expect(pack.name).toBe("Bedroom 2027");
    expect(pack.items.map((i) => [i.name, i.category, !!i.symbol])).toEqual([
      ["Bed double", "sleeping", true],
      ["Desk", "work", false],
    ]);
    expect(pack.items[0].symbol).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it("reads furniture.yaml with names, sizes, symbols, and the license of the package", () => {
    const manifest = [
      "name: Kitchens",
      "license: CC BY 4.0",
      "credit: Example Ltd.",
      "items:",
      "  - name: Upper cabinet",
      "    model: glb/upper.glb",
      "    symbol: plan/upper.svg",
      "    thumbnail: thumbs/upper.png",
      "    category: kitchen",
      "    size: {x: 0.6, y: 0.35, z: 0.7}",
      "    elevation: 1.45",
      "  - model: glb/fridge.glb",
      "    license: CC0",
    ].join("\n");
    const zip = zipSync({
      "kitchens/furniture.yaml": strToU8(manifest),
      "kitchens/glb/upper.glb": GLB,
      "kitchens/glb/fridge.glb": GLB,
      "kitchens/plan/upper.svg": SVG,
      "kitchens/thumbs/upper.png": new Uint8Array([137, 80, 78, 71]),
    });
    const pack = readFurniturePackage("x.zip", zip);
    expect(pack.name).toBe("Kitchens");
    expect(pack.items[0]).toMatchObject({
      name: "Upper cabinet",
      category: "kitchen",
      size: { x: 0.6, y: 0.35, z: 0.7 },
      elevation: 1.45,
      license: "CC BY 4.0",
      credit: "Example Ltd.",
    });
    expect(pack.items[0].thumbnail).toMatch(/^data:image\/png;base64,/);
    expect(pack.items[1]).toMatchObject({ name: "Fridge", category: "kitchen", license: "CC0" });
  });

  it("says what is wrong with a package", () => {
    expect(() => readFurniturePackage("a.txt", strToU8("hello"))).toThrow(/\.zip/);
    expect(() => readFurniturePackage("a.zip", zipSync({ "a.txt": strToU8("x") }))).toThrow(
      "The package has no .glb models.",
    );
    const missing = zipSync({ "furniture.yaml": strToU8("items:\n  - model: a.glb") });
    expect(() => readFurniturePackage("a.zip", missing)).toThrow(/"a.glb" is missing/);
    const notGlb = zipSync({ "furniture.yaml": strToU8("items:\n  - model: a.glb"), "a.glb": SVG });
    expect(() => readFurniturePackage("a.zip", notGlb)).toThrow(/not a GLB/);
    const badSize = zipSync({
      "furniture.yaml": strToU8("items:\n  - model: a.glb\n    size: {x: 1}"),
      "a.glb": GLB,
    });
    expect(() => readFurniturePackage("a.zip", badSize)).toThrow(/size/);
    expect(packageName("dir/Living room.zip")).toBe("Living room");
  });

  it("keeps the symbol and the library of a model in the plan file, and draws it in the SVG", () => {
    const building = emptyBuilding();
    const symbol = "data:image/svg+xml;base64,PHN2Zy8+";
    building.models.push({
      id: "m1",
      name: "Sofa",
      origin: "import",
      ref: "Sofa",
      data: "data:model/gltf-binary;base64,Z2xURg==",
      size: { x: 2, y: 1, z: 0.8 },
      license: "",
      credit: "",
      symbol,
      library: "item-1",
    });
    const story = building.stories[0];
    story.furniture.push(
      newFurniture({ kind: "model", modelId: "m1" }, { x: 1, y: 1 }, building.models[0]),
    );
    const read = parseBuilding(serializeBuilding(building));
    expect(read.models[0]).toMatchObject({ symbol, library: "item-1" });
    const svg = planToSvg(read.stories[0], {
      ...storyExtras(read, read.stories[0]),
      symbols: modelSymbols(read),
    });
    expect(svg).toContain(`<image href="${symbol}"`);
    // Live editing on a server sends the new model with its symbol.
    const patch = diffBuildings(emptyBuilding(), read);
    expect(patchBuilding(emptyBuilding(), patch).models[0]).toMatchObject({
      symbol,
      library: "item-1",
    });
    // A symbol that is not an image does not come into the plan.
    const bad = JSON.parse(serializeBuilding(building));
    bad.models[0].symbol = "javascript:alert(1)";
    expect(parseBuilding(JSON.stringify(bad)).models[0].symbol).toBeUndefined();
  });
});
