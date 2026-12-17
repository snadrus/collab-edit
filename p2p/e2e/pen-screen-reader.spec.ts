import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

test("the accessibility tree exposes typed text and the caret", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello world");
  const mirror = page.locator("#sr-mirror");
  await expect(mirror).toHaveAttribute("aria-hidden", "false");
  const snap = await mirror.ariaSnapshot();
  expect(snap).toContain("Hello world");
  await expect.poll(() => mirror.getAttribute("data-head")).toBe("11");

  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => mirror.getAttribute("data-head")).toBe("10");
  const next = await mirror.locator("[data-caret]").last().evaluate((el) => el.nextSibling?.textContent ?? "");
  expect(next.startsWith("d")).toBe(true);
});

test("screen reader support announces on and off", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("hi");
  await page.keyboard.press("Control+Alt+Z");
  await expect(page.locator("#sr-live")).toHaveText("Screen reader support off");
  await expect(page.locator("#sr-mirror")).toHaveAttribute("aria-hidden", "true");

  await page.keyboard.press("Control+Alt+Z");
  await expect(page.locator("#sr-live")).toHaveText("Screen reader support on");
  await expect(page.locator("#sr-mirror")).toContainText("hi");

  await page.keyboard.press("Control+B");
  await expect(page.locator("#sr-live")).toHaveText("Bold");
  await page.keyboard.press("Control+Alt+2");
  await expect(page.locator("#sr-live")).toHaveText("Heading 2");
  await expect(page.locator("#sr-mirror h2")).toContainText("hi");
});

test("axe reports no critical violations", async ({ page }) => {
  await newDoc(page);
  await page.keyboard.type("Hello world");
  const results = await new AxeBuilder({ page }).analyze();
  const critical = results.violations.filter((item) => item.impact === "critical");
  expect(critical.map((item) => item.id)).toEqual([]);
});

test("Accessibility settings stays on screen on a phone and at 720px", async ({ page }) => {
  for (const width of [390, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await newDoc(page);
    const tools = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="tools"]`);
    if (await tools.isVisible()) await tools.click();
    else {
      await page.locator("#menu-more").click();
      await page.locator(`[data-pop="more"] [data-open-menu="tools"]`).click();
    }
    await page.getByRole("button", { name: "Accessibility settings" }).click();
    const box = page.getByRole("checkbox", { name: "Turn on screen reader support" });
    await expect(box).toBeVisible();
    const rect = await box.boundingBox();
    expect(rect).toBeTruthy();
    expect(rect!.x).toBeGreaterThanOrEqual(-1);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});
