import { expect, test, type Page } from "playwright/test";

async function openDeck(page: Page): Promise<void> {
  await page.goto("/provendeck/");
  await page.evaluate(() => indexedDB.deleteDatabase("felarumi-p2p"));
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function seedWorkbook(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const book = {
      sheets: [
        {
          id: "s1",
          name: "Sheet1",
          rows: 20,
          cols: 8,
          cells: {
            "0,0": { v: "Region" },
            "0,1": { v: "Sales" },
            "1,0": { v: "West" },
            "1,1": { v: "12" },
          },
          rowH: {},
          colW: {},
          freezeR: 0,
          freezeC: 0,
        },
      ],
      charts: [],
    };
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("felarumi-p2p", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("records")) db.createObjectStore("records", { keyPath: "key" });
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("records", "readwrite");
        tx.objectStore("records").put({
          key: "book:sales1",
          kind: "book",
          id: "sales1",
          title: "Sales",
          updated: Date.now(),
          rev: 0,
          data: { title: "Sales", rev: 0, book },
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  });
}

async function updateWorkbook(page: Page, sales: string): Promise<void> {
  await page.evaluate(async (value) => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("felarumi-p2p", 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("records", "readwrite");
        const store = tx.objectStore("records");
        const get = store.get("book:sales1");
        get.onsuccess = () => {
          const row = get.result;
          row.data.book.sheets[0].cells["1,1"] = { v: value };
          store.put(row);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, sales);
}

test("insert ProvenGrid embed, refresh live source, then fall back to snapshot", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDeck(page);
  await seedWorkbook(page);

  await page.locator("#insert-btn").click();
  await page.locator('[data-insert="grid"]').click();
  await expect(page.locator("#grid-dialog")).toBeVisible();
  await expect(page.locator("#grid-dialog")).toContainText("My Folders");
  await page.locator("#grid-range").fill("A1:B2");
  await page.locator("#grid-insert").click();

  const embed = page.locator(".obj.grid-embed");
  await expect(embed).toBeVisible();
  await expect(embed).toContainText("Region");
  await expect(embed).toContainText("West");
  await expect(embed).toContainText("12");
  await expect(embed.locator(".embed-refresh")).toBeVisible();
  await expect(embed.locator(".embed-time")).toContainText("Updated");

  await updateWorkbook(page, "44");
  await embed.locator(".embed-refresh").click();
  await expect(embed).toContainText("44");

  await page.evaluate(() => (window as unknown as { __deck: { setGridUnavailable: (on: boolean) => void } }).__deck.setGridUnavailable(true));
  await expect(page.locator(".embed-badge")).toHaveText("Showing saved snapshot (source unavailable)");
  await expect(embed).toContainText("44");
  await expect(embed).toContainText("West");
});

test("phone embed layout has no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDeck(page);
  await seedWorkbook(page);
  await page.locator("#overflow-btn").click();
  await page.locator('[data-overflow="insert"]').click();
  await page.locator('[data-insert="grid"]').click();
  await page.locator("#grid-insert").click();
  await expect(page.locator(".obj.grid-embed")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
