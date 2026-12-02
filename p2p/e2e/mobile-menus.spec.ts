import { expect, test, devices, type Page, type Locator } from "playwright/test";

const MENUS = ["file", "edit", "view", "insert", "format", "tools", "extensions", "help"] as const;

async function openDoc(page: Page): Promise<void> {
  await page.goto("/proofpen/?wire=test");
  await page.locator("#blank").tap();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
}

async function closeMenu(page: Page): Promise<void> {
  const open = await page.evaluate(() => document.body.classList.contains("menu-open"));
  if (!open) return;
  const scrim = page.locator(".menu-scrim");
  const box = await scrim.boundingBox();
  if (box && box.height > 8) await page.touchscreen.tap(box.x + box.width / 2, box.y + 8);
  else await page.keyboard.press("Escape");
  await expect.poll(async () => page.evaluate(() => document.body.classList.contains("menu-open"))).toBe(false);
}

async function openTopMenu(page: Page, name: string): Promise<Locator> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  if (await btn.isVisible()) {
    await btn.tap();
  } else {
    const more = page.locator("#menu-more");
    await expect(more).toBeVisible();
    const morePop = page.locator("[data-pop='more']");
    if (!(await morePop.isVisible())) await more.tap();
    await morePop.locator(`[data-open-menu="${name}"]`).tap();
  }
  const pop = page.locator(`#menubar [data-pop="${name}"]`);
  await expect(pop).toBeVisible();
  return pop;
}

function inViewport(box: { x: number; y: number; width: number; height: number }, vw: number, vh: number): boolean {
  return box.x >= -1 && box.y >= -1 && box.x + box.width <= vw + 1 && box.y + box.height <= vh + 1;
}

async function reveal(item: Locator, vw: number, vh: number): Promise<void> {
  await item.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
  const box = await item.boundingBox();
  expect(box, "item should have a box after scrollIntoView").toBeTruthy();
  expect(inViewport(box!, vw, vh), `item should be in the viewport ${JSON.stringify(box)}`).toBe(true);
  await expect(item).toBeVisible();
}

/** Tap a menu command without running its action (so we can keep walking the menu). */
async function tapCommand(item: Locator): Promise<void> {
  await item.evaluate((el) => {
    el.addEventListener(
      "click",
      (ev) => {
        ev.stopImmediatePropagation();
        ev.preventDefault();
        (window as unknown as { __menuTap?: string }).__menuTap = (el as HTMLElement).dataset.act || (el.textContent || "").trim();
      },
      { capture: true, once: true },
    );
  });
  await item.tap();
  await expect.poll(async () => item.evaluate((el) => (window as unknown as { __menuTap?: string }).__menuTap === ((el as HTMLElement).dataset.act || (el.textContent || "").trim()))).toBe(true);
}

async function assertMenusReachable(page: Page): Promise<void> {
  const vw = page.viewportSize()!.width;
  const vh = page.viewportSize()!.height;
  await expect(page.locator("#menu-more")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Your account" })).toBeVisible();

  for (const name of MENUS) {
    const pop = await openTopMenu(page, name);
    const subLabels = pop.locator(":scope > .menu-sub > .sub-label");
    const commands = pop.locator(":scope > button[data-act]");
    const nSubs = await subLabels.count();
    const nCmds = await commands.count();
    expect(nSubs + nCmds, `${name} should have items`).toBeGreaterThan(0);
    for (let i = 0; i < nSubs; i++) {
      const label = subLabels.nth(i);
      await reveal(label, vw, vh);
      await label.tap();
      const sub = label.locator("xpath=../div[contains(@class,'menu-pop')]");
      await expect(sub).toBeVisible();
      const subCmds = sub.locator("button[data-act]");
      const n = await subCmds.count();
      expect(n, `${name} submenu should have items`).toBeGreaterThan(0);
      for (let j = 0; j < n; j++) {
        const cmd = subCmds.nth(j);
        await reveal(cmd, vw, vh);
        await tapCommand(cmd);
      }
    }
    for (let i = 0; i < nCmds; i++) {
      const cmd = commands.nth(i);
      await reveal(cmd, vw, vh);
      await tapCommand(cmd);
    }
    await closeMenu(page);
  }

  const comment = page.locator("#toolbar #comment");
  await comment.evaluate((el) => el.scrollIntoView({ inline: "nearest", block: "nearest" }));
  await reveal(comment, vw, vh);
  await tapCommand(comment);

  await page.getByRole("button", { name: "Your account" }).tap();
  await expect(page.locator("#identity-pop")).toBeVisible();
}

function phoneUse(dev: (typeof devices)[string]) {
  return { viewport: dev.viewport, userAgent: dev.userAgent, isMobile: dev.isMobile, hasTouch: dev.hasTouch, deviceScaleFactor: dev.deviceScaleFactor };
}

test.describe("ProvenPen menus on an iPhone-sized phone", () => {
  test.use(phoneUse(devices["iPhone 13"]));
  test("every top-level menu and its items can be reached and tapped", async ({ page }) => {
    await openDoc(page);
    await assertMenusReachable(page);
  });
});

test.describe("ProvenPen menus on a Pixel-sized phone", () => {
  test.use(phoneUse(devices["Pixel 5"]));
  test("every top-level menu and its items can be reached and tapped", async ({ page }) => {
    await openDoc(page);
    await assertMenusReachable(page);
  });
});

test("desktop menus stay in the bar and do not use More", async ({ page }) => {
  await page.goto("/proofpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  await expect(page.locator("#menu-overflow")).toBeHidden();
  for (const name of MENUS) {
    await expect(page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`)).toBeVisible();
  }
  await page.locator('.menu-btn[data-menu="format"]').click();
  const pop = page.locator('[data-pop="format"]');
  await expect(pop).toBeVisible();
  // Desktop: submenus stay closed until hover, not pre-expanded.
  await expect(pop.locator(".menu-pop.sub").first()).toBeHidden();
  await pop.locator(".sub-label").first().hover();
  await expect(pop.locator(".menu-sub").first().locator(".menu-pop.sub")).toBeVisible();
});
