import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

function raw(page: Page, r: number, c: number): Promise<string> {
  return page.evaluate(([r, c]) => (window as unknown as { __sheet: { raw: (r: number, c: number) => string } }).__sheet.raw(r, c), [r, c]);
}

async function openMenu(page: Page, name: string): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 1440;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="${name}"]`).click();
}

async function applyRule(page: Page, kind: string, value: string, op?: string, mode?: string): Promise<void> {
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Data validation" }).click();
  await page.locator("#valid-kind").selectOption(kind);
  if (op) await page.locator("#valid-op").selectOption(op);
  if (mode) await page.locator("#valid-mode").selectOption(mode);
  await page.locator("#valid-value").fill(value);
  await page.locator("#valid-ok").click();
  await expect(page.locator("#valid-dialog")).toBeHidden();
}

test("number, date, text, and formula rules reject or warn", async ({ page }) => {
  await newSheet(page);
  await applyRule(page, "number", "10", "gt");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText("Rejected: 3 is not greater than 10");
  expect(await raw(page, 0, 0)).toBe("");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 0)).toBe("12");

  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await applyRule(page, "date", "2026-01-15", "dateBefore");
  await page.keyboard.type("2026-01-10");
  await page.keyboard.press("Enter");
  const kept = await raw(page, 0, 1);
  expect(kept).not.toBe("");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.keyboard.type("2026-02-01");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText("Rejected: 2026-02-01 is not before 2026-01-15");
  expect(await raw(page, 0, 1)).toBe(kept);

  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await applyRule(page, "text", "cat", "contains");
  await page.keyboard.type("dog");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText("Rejected: dog does not contain cat");
  expect(await raw(page, 0, 2)).toBe("");
  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.type("bobcat");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 2)).toBe("bobcat");

  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await applyRule(page, "formula", '=D1="ok"');
  await page.keyboard.type("no");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText('Rejected: no fails =D1="ok"');
  expect(await raw(page, 0, 3)).toBe("");
  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await page.keyboard.type("ok");
  await page.keyboard.press("Enter");
  expect(await raw(page, 0, 3)).toBe("ok");

  await page.locator("#grid").click({ position: { x: 480, y: 40 } });
  await applyRule(page, "number", "10", "gt", "warn");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText("Warning: 3 is not greater than 10");
  expect(await raw(page, 0, 4)).toBe("3");
});

test("a number rule stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Data validation" }).click();
  await page.locator("#valid-kind").selectOption("number");
  await page.locator("#valid-value").fill("10");
  const box = await page.locator("#valid-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  await page.locator("#valid-ok").click();
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText("Rejected: 3 is not greater than 10");
  expect(await raw(page, 0, 0)).toBe("");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
