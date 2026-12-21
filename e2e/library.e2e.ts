// The library of the furniture in the app without a server: a package goes into the browser, and
// each plan can use its pieces.

import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { clickPlan, isPhone, openApp } from "./helpers";
import { emptyBuilding } from "../src/model/building";
import { serializeBuilding } from "../src/model/file";
import { openServerApp, PASSWORD, startServer, stopServers } from "./server-helpers";

const SYMBOL =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 200">' +
  '<rect x="2" y="2" width="156" height="196" fill="#fff" stroke="#000" stroke-width="4"/>' +
  '<rect x="10" y="10" width="64" height="40" fill="none" stroke="#000" stroke-width="3"/>' +
  '<rect x="86" y="10" width="64" height="40" fill="none" stroke="#000" stroke-width="3"/></svg>';

function furniturePackage(): Buffer {
  const glb = new Uint8Array(readFileSync("public/models/kenney/bedDouble.glb"));
  const manifest = [
    "name: Bedroom test",
    "license: CC0 1.0",
    "items:",
    "  - name: Test bed",
    "    model: bed.glb",
    "    symbol: bed.svg",
    "  - name: Test desk",
    "    model: desk.glb",
  ].join("\n");
  const desk = new Uint8Array(readFileSync("public/models/kenney/desk.glb"));
  return Buffer.from(
    zipSync({
      "furniture.yaml": strToU8(manifest),
      "bed.glb": glb,
      "bed.svg": strToU8(SYMBOL),
      "desk.glb": desk,
    }),
  );
}

test("adds a furniture package to the browser and uses it in two plans", async ({ page }) => {
  await openApp(page);
  test.skip(await isPhone(page), "The test places with a mouse, so it runs on the desktop only.");
  page.on("dialog", (dialog) => void dialog.accept());
  await page.locator(".project-start", { hasText: "New plan" }).click();
  await page.locator('[data-topic-tab="interior"]').click();
  await page.locator("#furniture").click();
  const catalog = page.locator("#catalog");
  await catalog.locator(".tabs button", { hasText: "Library" }).click();
  await expect(catalog).toContainText("The library has no furniture yet.");

  const chooser = page.waitForEvent("filechooser");
  await catalog.getByRole("button", { name: "Add furniture (.zip, .glb)" }).click();
  await (
    await chooser
  ).setFiles({ name: "bedroom.zip", mimeType: "application/zip", buffer: furniturePackage() });
  await expect(catalog.locator(".card", { hasText: "Test bed" })).toBeVisible({ timeout: 15_000 });
  await expect(catalog.locator(".card", { hasText: "Test desk" })).toBeVisible();
  await expect(catalog.locator(".package")).toContainText("Bedroom test");
  await expect(catalog.locator(".package")).toContainText("2 pieces");
  // The desk has no picture in the package, so the app draws it from above.
  await expect(catalog.locator(".card", { hasText: "Test desk" }).locator("img")).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );

  if (process.env.LIBRARY_SHOTS)
    await catalog.screenshot({ path: `${process.env.LIBRARY_SHOTS}/catalog.png` });
  await catalog.locator(".card", { hasText: "Test bed" }).click();
  // The card of an empty plan is in the middle of the view, so the click is beside it. The
  // editor places at the cursor, so the mouse moves there first.
  const box = (await page.locator("#plan-2d svg.editor2d").boundingBox())!;
  await page.mouse.move(box.x + 150, box.y + 600);
  await page.mouse.move(box.x + 160, box.y + 610);
  await clickPlan(page, 160, 610);
  // The 2D plan shows the symbol of the package, not the model from above.
  await expect(page.locator("#plan-2d image.top-view").first()).toHaveAttribute(
    "href",
    /^data:image\/svg\+xml/,
  );

  if (process.env.LIBRARY_SHOTS)
    await page.locator("#plan-2d").screenshot({ path: `${process.env.LIBRARY_SHOTS}/plan.png` });
  // A second plan has the same library.
  await page.locator("#brand").click();
  await page.locator(".project-start", { hasText: "New plan" }).click();
  await page.locator('[data-topic-tab="interior"]').click();
  await page.locator("#furniture").click();
  await catalog.locator(".tabs button", { hasText: "Library" }).click();
  await expect(catalog.locator(".card", { hasText: "Test bed" })).toBeVisible();

  await catalog.getByRole("button", { name: "Delete: Bedroom test" }).click();
  await expect(catalog).toContainText("The library has no furniture yet.");
});

test.describe("on a server", () => {
  test.afterEach(stopServers);

  test("the admin adds furniture for all accounts, and an account adds its own", async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "Uses two desktop browser contexts.");
    const { store, admin, base, login } = await startServer();
    const adminAccess = store.access(store.createSession(admin))!;
    const code = store.makeInvite(adminAccess, { createPlans: true });
    const anna = await store.acceptLink(code, "Anna", PASSWORD);
    const data = serializeBuilding(emptyBuilding());
    const adminPlan = store.createPlan(adminAccess, "Admin plan", data);
    const annaPlan = store.createPlan(store.access(store.createSession(anna))!, "Anna plan", data);

    const openLibrary = async (page: import("@playwright/test").Page, planId: string) => {
      await openServerApp(page, base, `/app/plans/${planId}`);
      await page.locator('[data-topic-tab="interior"]').click();
      await page.locator("#furniture").click();
      await page.locator("#catalog .tabs button", { hasText: "Library" }).click();
      return page.locator("#catalog");
    };
    const a = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    const b = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    try {
      await login(a);
      const adminPage = await a.newPage();
      adminPage.on("dialog", (dialog) => void dialog.accept());
      let catalog = await openLibrary(adminPage, adminPlan.id);
      await expect(catalog).toContainText("The library is on the server.");
      await catalog.getByLabel("For all accounts").check();
      const chooser = adminPage.waitForEvent("filechooser");
      await catalog.getByRole("button", { name: "Add furniture (.zip, .glb)" }).click();
      await (
        await chooser
      ).setFiles({ name: "bedroom.zip", mimeType: "application/zip", buffer: furniturePackage() });
      await expect(catalog.locator(".package")).toContainText("for all accounts", {
        timeout: 15_000,
      });

      await login(b, anna);
      const annaPage = await b.newPage();
      catalog = await openLibrary(annaPage, annaPlan.id);
      await expect(catalog.locator(".card", { hasText: "Test bed" })).toBeVisible();
      // The picture comes from the server.
      await expect(
        catalog.locator(".card", { hasText: "Test bed" }).locator("img"),
      ).toHaveAttribute("src", /\/api\/furniture\/.+\/thumbnail$/);
      await expect(catalog.getByLabel("For all accounts")).toHaveCount(0);
      await expect(catalog.getByRole("button", { name: "Delete: Bedroom test" })).toHaveCount(0);
      const own = annaPage.waitForEvent("filechooser");
      await catalog.getByRole("button", { name: "Add furniture (.zip, .glb)" }).click();
      await (
        await own
      ).setFiles({
        name: "loungeSofa.glb",
        mimeType: "model/gltf-binary",
        buffer: readFileSync("public/models/kenney/loungeSofa.glb"),
      });
      await expect(catalog.locator(".package", { hasText: "Lounge sofa" })).toContainText(
        "only for you",
        { timeout: 15_000 },
      );
      await catalog.locator(".card", { hasText: "Test bed" }).click();
      // The model loads from the server, and the catalog closes for the placement.
      await expect(annaPage.locator("#catalog")).toBeHidden();

      // The admin does not see the own furniture of Anna.
      await adminPage.reload();
      catalog = await openLibrary(adminPage, adminPlan.id);
      await expect(catalog.locator(".card", { hasText: "Test bed" })).toBeVisible();
      await expect(catalog.locator(".card", { hasText: "Lounge sofa" })).toHaveCount(0);
    } finally {
      await a.close();
      await b.close();
    }
  });
});
