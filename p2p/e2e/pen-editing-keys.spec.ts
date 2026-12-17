import { expect, test, type Page } from "playwright/test";

type Para = { list?: string; check?: boolean };

async function newDoc(page: Page): Promise<string> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  return page.url();
}

async function text(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText());
}

async function para(page: Page): Promise<Para> {
  return page.evaluate(() => (window as unknown as { __editor: { paraAt: (i: number) => Para } }).__editor.paraAt(0));
}

test("Ctrl+Backspace deletes a word and Ctrl+Alt+Enter toggles a checklist", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hello world");
  await page.keyboard.press("Control+Backspace");
  await expect.poll(() => text(page)).toBe("hello ");

  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type("hello world");
  await page.keyboard.press("Home");
  await page.keyboard.press("Control+Delete");
  await expect.poll(() => text(page)).toBe("world");

  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type("task");
  await page.keyboard.press("Control+Alt+Enter");
  await expect.poll(async () => (await para(page)).list).toBe("check");
  expect((await para(page)).check).toBeFalsy();
  await page.keyboard.press("Control+Alt+Enter");
  await expect.poll(async () => (await para(page)).check).toBe(true);
  expect(await text(page)).toBe("task");
});

test("Alt+Enter opens the link and Ctrl+Shift+Y opens the dictionary", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("docs");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Control+K");
  await expect(page.locator("#link-pop")).toBeVisible();
  await page.locator("#link-url").fill("https://example.com/docs");
  await page.locator("#link-apply").click();
  await page.evaluate(() => {
    (window as unknown as { __opened?: string }).__opened = "";
    window.open = (url?: string | URL) => {
      (window as unknown as { __opened?: string }).__opened = String(url ?? "");
      return null;
    };
  });
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Alt+Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened?: string }).__opened || "")).toBe("https://example.com/docs");

  await page.keyboard.press("Escape");
  await page.keyboard.type("hello");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Control+Shift+Y");
  await expect(page.locator("#dialog-title")).toHaveText("Dictionary");
  await expect(page.locator("#lk-word")).toHaveValue("hello");
});

test("own comments can be edited, deleted, and resolved with U", async ({ browser }) => {
  const owner = await browser.newContext();
  const guest = await browser.newContext();
  const pa = await owner.newPage();
  const url = await newDoc(pa);
  await pa.keyboard.type("noted");
  await pa.keyboard.press("Control+A");
  await pa.keyboard.press("Control+Alt+M");
  await pa.locator(".note.composer textarea").fill("first note");
  await pa.locator(".note.composer").getByRole("button", { name: "Comment" }).click();
  await expect(pa.locator(".note[data-thread]")).toContainText("first note");

  const pb = await guest.newPage();
  await pb.goto(url);
  await pb.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await expect(pb.locator(".note[data-thread]")).toContainText("first note");

  await pa.locator(".note[data-thread]").getByRole("button", { name: "Comment actions" }).click();
  await pa.locator(".note[data-thread]").getByRole("button", { name: "Edit", exact: true }).click();
  await pa.locator(".note[data-thread] textarea").fill("edited note");
  await pa.locator(".note[data-thread]").getByRole("button", { name: "Save" }).click();
  await expect(pa.locator(".note[data-thread]")).toContainText("edited note");
  await expect(pb.locator(".note[data-thread]")).toContainText("edited note");

  await pa.locator(".note[data-thread]").getByRole("button", { name: "Comment actions" }).click();
  await pa.locator(".note[data-thread]").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(pa.locator(".note[data-thread]")).toHaveCount(0);
  await expect(pb.locator(".note[data-thread]")).toHaveCount(0);

  await pa.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
  await pa.keyboard.press("Control+A");
  await pa.keyboard.press("Control+Alt+M");
  await pa.locator(".note.composer textarea").fill("resolve me");
  await pa.locator(".note.composer").getByRole("button", { name: "Comment" }).click();
  const card = pa.locator(".note[data-thread]");
  await expect(card).toContainText("resolve me");
  await card.focus();
  await pa.keyboard.press("u");
  await expect(pa.locator(".note[data-thread]")).toHaveCount(0);
  await expect(pb.locator(".note[data-thread]")).toHaveCount(0);

  await owner.close();
  await guest.close();
});

test("Accept all turns suggestions into plain text", async ({ page }) => {
  await newDoc(page);
  await page.locator("#mode").selectOption("suggest");
  await page.keyboard.type("alpha");
  await page.keyboard.press("Home");
  await page.keyboard.type("beta");
  await expect(page.locator(".note.suggest")).toHaveCount(2);
  await page.locator('[data-menu="tools"]').click();
  await page.getByRole("button", { name: "Review suggested edits" }).hover();
  await page.getByRole("button", { name: "Accept all" }).click();
  await expect(page.locator(".note.suggest")).toHaveCount(0);
  expect(await text(page)).toBe("betaalpha");
});

test("Find Match case counts Foo foo as 1 or 2", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Foo foo");
  await page.keyboard.press("Control+F");
  await page.locator("#find-case").check();
  await page.locator("#find-q").fill("foo");
  await expect(page.locator("#find-count")).toHaveText("1 of 1");
  await page.locator("#find-case").uncheck();
  await expect(page.locator("#find-count")).toHaveText("1 of 2");
});

test("find bar and review menu stay on screen on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await page.keyboard.press("Control+F");
  await expect(page.locator("#find-case")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");

  const tools = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="tools"]`);
  if (await tools.isVisible()) await tools.click();
  else {
    await page.locator("#menu-more").click();
    await page.locator(`[data-pop="more"] [data-open-menu="tools"]`).click();
  }
  const label = page.getByRole("button", { name: "Review suggested edits" });
  await expect(label).toBeVisible();
  await label.click();
  const accept = page.getByRole("button", { name: "Accept all" });
  await expect(accept).toBeVisible();
  const box = await accept.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("find bar stays on screen at 720px", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await newDoc(page);
  await page.keyboard.press("Control+F");
  await expect(page.locator("#find-case")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(720);
});
