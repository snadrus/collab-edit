import { expect, test, type Page } from "playwright/test";

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openInsert(page: Page): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="insert"]`);
  if (await btn.isVisible()) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="insert"]`).click();
}

type Spec = { header: string; headerEven: string; differentOddEven: boolean; footer: string; footerEven: string };

function spec(page: Page): Promise<Spec> {
  return page.evaluate(() => (window as unknown as { __editor: { page: () => Spec } }).__editor.page());
}

async function headerInk(page: Page): Promise<{ ink: number; sig: number }[]> {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll("#pages .page canvas")] as HTMLCanvasElement[];
    return canvases.slice(0, 2).map((canvas) => {
      const ctx = canvas.getContext("2d")!;
      const dpr = window.devicePixelRatio || 1;
      const x = Math.round(280 * dpr);
      const w = Math.round(260 * dpr);
      let ink = 0;
      let sig = 0;
      for (let row = 32; row <= 44; row++) {
        const data = ctx.getImageData(x, Math.round(row * dpr), w, 1).data;
        for (let i = 0; i < data.length; i += 4) {
          sig = (Math.imul(sig, 33) + data[i]) >>> 0;
          if (data[i] < 180) ink++;
        }
      }
      return { ink, sig };
    });
  });
}

test("even pages use their own header", async ({ page }) => {
  await newDoc(page);
  await openInsert(page);
  await page.locator("[data-pop=insert]").getByRole("button", { name: "Header", exact: true }).click();
  await page.locator("#hf-main").fill("Alpha");
  await page.locator("#hf-odd").check();
  await page.locator("#hf-even").fill("Beta");
  await page.locator("#hf-apply").click();
  await expect(page.locator("#sr-live")).toContainText("Header");
  expect(await spec(page)).toMatchObject({ header: "Alpha", headerEven: "Beta", differentOddEven: true });

  await page.locator("#input").focus();
  await page.keyboard.press("Control+Enter");
  await page.waitForFunction(() => document.querySelectorAll("#pages .page canvas").length >= 2);
  const bands = await headerInk(page);
  expect(bands).toHaveLength(2);
  expect(bands[0].ink).toBeGreaterThan(8);
  expect(bands[1].ink).toBeGreaterThan(8);
  expect(bands[0].sig).not.toBe(bands[1].sig);
});

test("odd and even header fields fit a phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newDoc(page);
  await openInsert(page);
  const item = page.locator("[data-pop=insert]").getByRole("button", { name: "Header", exact: true });
  await item.scrollIntoViewIfNeeded();
  await item.click();
  const even = page.locator("#hf-even");
  await even.scrollIntoViewIfNeeded();
  const box = await even.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.locator("#hf-main").fill("Alpha");
  await page.locator("#hf-odd").check();
  await even.fill("Beta");
  await page.locator("#hf-apply").click();
  expect(await spec(page)).toMatchObject({ header: "Alpha", headerEven: "Beta", differentOddEven: true });
});
