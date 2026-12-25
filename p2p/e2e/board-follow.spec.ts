import { expect, test, type Page } from "playwright/test";

async function waitBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
}

async function openOwner(page: Page, name: string): Promise<void> {
  await page.addInitScript((who) => localStorage.setItem("fifolders:display-name", who), name);
  await page.goto("/provenboard/?wire=test");
  await waitBoard(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitBoard(page);
}

async function shareLive(page: Page): Promise<string> {
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await page.locator("#copy-link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.locator("#share-dialog")).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

async function cameraOf(page: Page): Promise<{ x: number; y: number; zoom: number }> {
  return page.evaluate(() => (window as unknown as { __board: { camera: () => { x: number; y: number; zoom: number } } }).__board.camera());
}

async function sidOf(page: Page): Promise<string> {
  return page.evaluate(() => sessionStorage.getItem("provenboard-sid") || "");
}

test("follow-me, spotlight, and view-link spotlight rejection", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const aCtx = await browser.newContext(perms);
  const bCtx = await browser.newContext(perms);
  const cCtx = await browser.newContext(perms);
  const viewCtx = await browser.newContext(perms);
  const a = await aCtx.newPage();
  await openOwner(a, "A");
  const link = await shareLive(a);
  const b = await bCtx.newPage();
  await b.addInitScript(() => localStorage.setItem("fifolders:display-name", "B"));
  await b.goto(link);
  await waitBoard(b);
  const c = await cCtx.newPage();
  await c.addInitScript(() => localStorage.setItem("fifolders:display-name", "C"));
  await c.goto(link);
  await waitBoard(c);

  await a.locator('[data-tool="hand"]').click();
  const aBox = await a.locator("#viewport").boundingBox();
  expect(aBox).toBeTruthy();
  await a.mouse.move(aBox!.x + 400, aBox!.y + 300);
  await a.mouse.down();
  await a.mouse.move(aBox!.x + 250, aBox!.y + 180, { steps: 8 });
  await a.mouse.up();
  await a.locator("#zoom-in").click();
  await a.locator("#zoom-in").click();

  const aCam = await cameraOf(a);
  const aSid = await sidOf(a);
  await expect(b.locator(`#avatars .avatar[data-sid="${aSid}"]`)).toBeVisible();
  await b.locator(`#avatars .avatar[data-sid="${aSid}"]`).click();
  await expect(b.locator("#follow-banner")).toBeVisible();
  await expect(b.locator("#follow-label")).toHaveText("Following A");
  await expect(b.locator("#follow-stop")).toHaveText("Stop");
  await expect.poll(async () => {
    const cam = await cameraOf(b);
    return Math.abs(cam.x - aCam.x) < 1 && Math.abs(cam.y - aCam.y) < 1 && Math.abs(cam.zoom - aCam.zoom) < 0.01;
  }).toBe(true);

  await a.mouse.move(aBox!.x + 260, aBox!.y + 200);
  await a.mouse.down();
  await a.mouse.move(aBox!.x + 180, aBox!.y + 140, { steps: 6 });
  await a.mouse.up();
  const aCam2 = await cameraOf(a);
  await expect.poll(async () => {
    const cam = await cameraOf(b);
    return Math.abs(cam.x - aCam2.x) < 1.5 && Math.abs(cam.y - aCam2.y) < 1.5;
  }).toBe(true);

  const bBox = await b.locator("#viewport").boundingBox();
  await b.locator('[data-tool="hand"]').click();
  await b.mouse.move(bBox!.x + 300, bBox!.y + 240);
  await b.mouse.down();
  await b.mouse.move(bBox!.x + 360, bBox!.y + 280, { steps: 6 });
  await b.mouse.up();
  await expect(b.locator("#follow-banner")).toBeHidden();

  await a.locator("#spotlight-btn").click();
  await expect(b.locator("#follow-label")).toHaveText("Following A (spotlight)");
  await expect(b.locator("#follow-stop")).toHaveText("Stop following");
  await expect(c.locator("#follow-label")).toHaveText("Following A (spotlight)");
  const spot = await cameraOf(a);
  await expect.poll(async () => {
    const cam = await cameraOf(c);
    return Math.abs(cam.x - spot.x) < 1 && Math.abs(cam.y - spot.y) < 1 && Math.abs(cam.zoom - spot.zoom) < 0.01;
  }).toBe(true);

  await c.locator("#follow-stop").click();
  await expect(c.locator("#follow-banner")).toBeHidden();

  const viewLink = await copyRole(a, "#copy-view-link");
  const viewer = await viewCtx.newPage();
  await viewer.addInitScript(() => localStorage.setItem("fifolders:display-name", "Viewer"));
  await viewer.goto(viewLink);
  await waitBoard(viewer);
  await expect(viewer.locator("#spotlight-btn")).toBeHidden();
  await viewer.evaluate(() => {
    (window as unknown as { __board: { forceOp: (msg: unknown) => void } }).__board.forceOp({
      t: "spotlight",
      view: { x: 12, y: 34, zoom: 1.1 },
    });
  });
  await expect.poll(async () => viewer.evaluate(() => (window as unknown as { __board: { lastReject: () => string } }).__board.lastReject())).toBe("view only");

  await aCtx.close();
  await bCtx.close();
  await cCtx.close();
  await viewCtx.close();
});
