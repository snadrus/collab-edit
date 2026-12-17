import { expect, test, type Page } from "playwright/test";

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

test("a comment stays on its cell and can be replied to and resolved", async ({ page }) => {
  await newSheet(page);
  await page.locator(".menu-btn[data-menu=insert]").click();
  await page.locator("#menubar [data-act=comment]").click();
  const box = page.getByRole("textbox", { name: "Comment" });
  await expect(box).toBeVisible();
  await expect(page.locator("#thread-list")).toContainText("Comment on A1");
  await box.fill("Check this");
  await page.locator("#thread-list").getByRole("button", { name: "Comment", exact: true }).click();

  const card = page.locator("#thread-list article.note");
  await expect(card).toContainText("Check this");
  await expect(card).toContainText("A1");
  await expect(card.getByRole("button", { name: "Reply", exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Resolve", exact: true })).toBeVisible();

  await page.locator("#grid").click({ position: { x: 196, y: 40 } });
  await expect(page.locator("#namebox")).toHaveText("B1");
  await expect(card).toContainText("A1");

  await card.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByRole("textbox", { name: "Reply" }).fill("Done");
  await card.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(card.locator(".note-reply")).toHaveText("Done");

  await card.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(page.locator("#thread-list article.note")).toHaveCount(0);
});

test("on a phone, commenting opens in the comments sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newSheet(page);
  await page.locator(".menu-btn[data-menu=insert]").click();
  await page.locator("#menubar [data-act=comment]").click();
  await expect(page.getByRole("textbox", { name: "Comment" })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
