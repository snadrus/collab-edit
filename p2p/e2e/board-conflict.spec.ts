import { expect, test, type Page } from "playwright/test";

async function waitBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __board?: { ready: boolean } }).__board?.ready === true);
}

async function openOwner(page: Page): Promise<void> {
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

test("concurrent moves of different stickies are both kept", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  await owner.locator('[data-tool="sticky"]').click();
  const box = await owner.locator("#viewport").boundingBox();
  await owner.mouse.click(box!.x + 200, box!.y + 180);
  await owner.locator("#title").click();
  await owner.locator('[data-tool="sticky"]').click();
  await owner.mouse.click(box!.x + 480, box!.y + 180);
  await owner.locator("#title").click();
  await expect(owner.locator(".obj.sticky")).toHaveCount(2);
  const link = await shareLive(owner);
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitBoard(guest);
  await expect(guest.locator(".obj.sticky")).toHaveCount(2);

  const a = owner.locator(".obj.sticky").nth(0);
  const b = guest.locator(".obj.sticky").nth(1);
  const aBox = await a.boundingBox();
  const bBox = await b.boundingBox();
  const aId = await a.getAttribute("data-obj-id");
  const bId = await b.getAttribute("data-obj-id");
  await owner.locator('#toolbar [data-tool="select"]').click();
  await guest.locator('#toolbar [data-tool="select"]').click();
  await Promise.all([
    (async () => {
      await owner.mouse.move(aBox!.x + 20, aBox!.y + 20);
      await owner.mouse.down();
      await owner.mouse.move(aBox!.x + 80, aBox!.y + 70, { steps: 6 });
      await owner.mouse.up();
    })(),
    (async () => {
      await guest.mouse.move(bBox!.x + 20, bBox!.y + 20);
      await guest.mouse.down();
      await guest.mouse.move(bBox!.x + 40, bBox!.y + 110, { steps: 6 });
      await guest.mouse.up();
    })(),
  ]);
  await expect.poll(async () => {
    const ownerA = await owner.locator(`.obj[data-obj-id="${aId}"]`).getAttribute("data-x");
    const guestA = await guest.locator(`.obj[data-obj-id="${aId}"]`).getAttribute("data-x");
    const ownerB = await owner.locator(`.obj[data-obj-id="${bId}"]`).getAttribute("data-y");
    const guestB = await guest.locator(`.obj[data-obj-id="${bId}"]`).getAttribute("data-y");
    return ownerA === guestA && ownerB === guestB ? "ok" : "";
  }).toBe("ok");
  const ownerA = Number(await owner.locator(`.obj[data-obj-id="${aId}"]`).getAttribute("data-x"));
  const ownerB = Number(await owner.locator(`.obj[data-obj-id="${bId}"]`).getAttribute("data-y"));
  expect(ownerA).not.toBe(Number(await owner.locator(`.obj[data-obj-id="${bId}"]`).getAttribute("data-x")));
  expect(ownerB).toBeGreaterThan(0);
  await ownerCtx.close();
  await guestCtx.close();
});

test("concurrent moves of the same sticky converge", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const], viewport: { width: 1280, height: 800 } };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  await owner.locator('[data-tool="sticky"]').click();
  const box = await owner.locator("#viewport").boundingBox();
  await owner.mouse.click(box!.x + 260, box!.y + 200);
  await owner.locator("#title").click();
  const link = await shareLive(owner);
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitBoard(guest);
  await expect(guest.locator(".obj.sticky")).toHaveCount(1);
  const id = await owner.locator(".obj.sticky").getAttribute("data-obj-id");
  const ownerBox = await owner.locator(`.obj[data-obj-id="${id}"]`).boundingBox();
  const guestBox = await guest.locator(`.obj[data-obj-id="${id}"]`).boundingBox();
  await owner.locator('#toolbar [data-tool="select"]').click();
  await guest.locator('#toolbar [data-tool="select"]').click();
  await Promise.all([
    (async () => {
      await owner.mouse.move(ownerBox!.x + 20, ownerBox!.y + 20);
      await owner.mouse.down();
      await owner.mouse.move(ownerBox!.x + 90, ownerBox!.y + 50, { steps: 6 });
      await owner.mouse.up();
    })(),
    (async () => {
      await guest.mouse.move(guestBox!.x + 24, guestBox!.y + 24);
      await guest.mouse.down();
      await guest.mouse.move(guestBox!.x + 50, guestBox!.y + 100, { steps: 6 });
      await guest.mouse.up();
    })(),
  ]);
  await expect.poll(async () => {
    const a = await owner.locator(`.obj[data-obj-id="${id}"]`).getAttribute("data-x");
    const b = await guest.locator(`.obj[data-obj-id="${id}"]`).getAttribute("data-x");
    const ay = await owner.locator(`.obj[data-obj-id="${id}"]`).getAttribute("data-y");
    const by = await guest.locator(`.obj[data-obj-id="${id}"]`).getAttribute("data-y");
    return a === b && ay === by ? a + "," + ay : "";
  }).not.toBe("");
  await ownerCtx.close();
  await guestCtx.close();
});
