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

async function column(page: Page, x: number, values: string[]): Promise<void> {
  await page.locator("#grid").click({ position: { x, y: 40 } });
  for (const value of values) {
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  }
}

test("sort range keeps the header and moves the whole row", async ({ page }) => {
  await newSheet(page);
  await column(page, 80, ["header", "c", "a", "b"]);
  await column(page, 180, ["pair", "3", "1", "2"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 108 }, modifiers: ["Shift"] });
  await openMenu(page, "data");
  await page.locator("#menubar").getByRole("button", { name: "Sort range A to Z" }).click();
  expect(await raw(page, 0, 0)).toBe("header");
  expect(await raw(page, 1, 0)).toBe("a");
  expect(await raw(page, 2, 0)).toBe("b");
  expect(await raw(page, 3, 0)).toBe("c");
  expect(await raw(page, 1, 1)).toBe("1");
  expect(await raw(page, 2, 1)).toBe("2");
  expect(await raw(page, 3, 1)).toBe("3");
  await page.keyboard.press("Control+z");
  expect(await raw(page, 1, 0)).toBe("c");
  expect(await raw(page, 1, 1)).toBe("3");
});

test("a list rejects a value that is not in it, and a checkbox toggles", async ({ page }) => {
  await newSheet(page);
  await page.keyboard.type("yes");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 84 }, modifiers: ["Shift"] });
  await openMenu(page, "data");
  await page.locator("#menubar").getByRole("button", { name: "Data validation" }).click();
  await page.locator("#valid-items").fill("yes, no");
  await page.locator("#valid-ok").click();
  await expect(page.locator("#valid")).toBeVisible();
  await expect(page.locator("#valid option")).toContainText(["yes", "no"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.type("maybe");
  await page.keyboard.press("Enter");
  await expect(page.locator("#valid-error")).toContainText("Rejected: maybe");
  expect(await raw(page, 0, 0)).toBe("yes");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await openMenu(page, "data");
  await page.locator("#menubar").getByRole("button", { name: "Data validation" }).click();
  await page.locator("#valid-kind").selectOption("checkbox");
  await page.locator("#valid-ok").click();
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  expect(await raw(page, 0, 1)).toBe("TRUE");
  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  expect(await raw(page, 0, 1)).toBe("FALSE");
});

test("a greater-than rule fills matching cells and can be deleted", async ({ page }) => {
  await newSheet(page);
  await column(page, 80, ["1", "4", "5"]);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 80, y: 132 }, modifiers: ["Shift"] });
  await openMenu(page, "format");
  await page.locator("#menubar").getByRole("button", { name: "Conditional formatting" }).click();
  await page.locator("#cf-op").selectOption("gt");
  await page.locator("#cf-value").fill("3");
  await page.locator("#cf-add").click();
  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  const green = await page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const px = canvas.getContext("2d")!.getImageData(50, 52, 8, 8).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 1] > px[i] + 20 && px[i + 1] > px[i + 2]) n++;
    return n;
  });
  expect(green).toBeGreaterThan(0);
  await page.locator("#cf-list").getByRole("button", { name: "Delete" }).click();
  const after = await page.evaluate(() => {
    const canvas = document.querySelector("#grid") as HTMLCanvasElement;
    const px = canvas.getContext("2d")!.getImageData(50, 52, 8, 8).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 1] > px[i] + 20 && px[i + 1] > px[i + 2]) n++;
    return n;
  });
  expect(after).toBe(0);
  const rules = await page.evaluate(() => (window as unknown as { __sheet: { rules: () => unknown[] } }).__sheet.rules());
  expect(rules).toEqual([]);
});

test("data validation stays on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await openMenu(page, "data");
  await page.locator("#menubar, #menu-overflow").getByRole("button", { name: "Data validation" }).click();
  const box = await page.locator("#valid-dialog").boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
