import { readFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";

/* Release pass over today's ProvenGrid features. Real clicks and keys, both sizes. */

type SheetApi = {
  ready: boolean;
  raw: (r: number, c: number) => string;
  display: (r: number, c: number) => string;
  style: (r: number, c: number) => { border?: boolean; bt?: boolean; numFmt?: string } | null;
  rowHeight: (r: number) => number;
  colWidth: (c: number) => number;
  views: () => { name: string }[];
  protects: () => { r1: number; c1: number }[];
  validations: () => { check?: boolean }[];
  charts: () => { title?: string; kind?: string; color?: string }[];
  spark: (r: number, c: number) => { nums: number[]; kind: string } | null;
  image: (r: number, c: number) => string;
  note: (r: number, c: number) => string;
  sheetNames: () => string[];
  copyState: () => { raw: string };
};

function api(page: Page): SheetApi {
  return new Proxy({} as SheetApi, {
    get: (_target, key) => {
      if (key === "ready") return undefined;
      return (...args: unknown[]) => page.evaluate(([name, inner]) => {
        const sheet = (window as unknown as { __sheet: SheetApi }).__sheet;
        const value = sheet[name as keyof SheetApi];
        return typeof value === "function" ? (value as (...xs: unknown[]) => unknown).apply(sheet, inner) : value;
      }, [String(key), args] as const);
    },
  });
}

async function newSheet(page: Page): Promise<void> {
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
}

async function openMenu(page: Page, name: string): Promise<void> {
  const btn = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  const box = await btn.boundingBox();
  const vw = page.viewportSize()?.width ?? 1280;
  if (box && box.width > 0 && box.x >= -1 && box.x + box.width <= vw + 1) {
    await btn.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-open-menu="${name}"]`).click();
}

async function fits(page: Page, selector: string): Promise<void> {
  const view = page.viewportSize() ?? { width: 1280, height: 800 };
  const box = await page.locator(selector).boundingBox();
  expect(box, selector).toBeTruthy();
  expect(box!.x, selector).toBeGreaterThanOrEqual(-1);
  expect(box!.y, selector).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, selector).toBeLessThanOrEqual(view.width + 1);
  expect(box!.y + box!.height, selector).toBeLessThanOrEqual(view.height + 1);
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  return errors;
}

async function clickTool(page: Page, id: string): Promise<void> {
  const btn = page.locator(`#${id}`);
  const box = await btn.boundingBox();
  const view = page.viewportSize() ?? { width: 1280, height: 800 };
  const onScreen = !!box && box.width > 0 && box.x >= -1 && box.y >= -1 && box.x + box.width <= view.width + 1 && box.y + box.height <= view.height + 1;
  const more = page.locator("#toolbar-more");
  if (!onScreen) await more.click();
  await btn.click();
  if ((await more.getAttribute("aria-expanded")) === "true") {
    const scrim = page.locator(".menu-scrim");
    if (await scrim.isVisible()) await scrim.click({ position: { x: 12, y: 12 }, force: true });
  }
}

async function typeCell(page: Page, x: number, y: number, value: string): Promise<void> {
  await page.locator("#grid").click({ position: { x, y } });
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
}

test("desktop 1280 walks today's grid and a .psgrid round trip", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = watchErrors(page);
  await newSheet(page);
  await page.locator("#title").fill("Audit");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });

  await page.keyboard.type("keep");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+z");
  await expect.poll(() => api(page).raw(0, 0)).toBe("");
  await page.keyboard.press("Control+y");
  await expect.poll(() => api(page).raw(0, 0)).toBe("keep");

  await typeCell(page, 180, 40, "Cat");
  await typeCell(page, 180, 64, "cat");
  await page.keyboard.press("Control+h");
  await fits(page, "#findbar");
  await page.getByRole("checkbox", { name: "Match case" }).check();
  await page.getByRole("textbox", { name: "Find" }).fill("Cat");
  await expect(page.locator("#namebox")).toHaveText("B1");
  await page.getByRole("checkbox", { name: "Match case" }).uncheck();
  await page.getByRole("checkbox", { name: "Regex" }).check();
  await page.getByRole("textbox", { name: "Find" }).fill("c.t");
  await page.getByRole("textbox", { name: "Replace with" }).fill("dog");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect.poll(() => api(page).raw(0, 1)).toBe("dog");
  await page.locator("#find-close").click();

  await typeCell(page, 380, 40, "1234.5");
  await page.locator("#grid").click({ position: { x: 380, y: 40 } });
  await openMenu(page, "format");
  await fits(page, "[data-pop=format]");
  await page.locator("[data-pop=format] [data-act=numfmt]").click();
  await fits(page, "#fmt-dialog");
  await page.locator("#fmt-pattern").fill("#,##0.00");
  await page.locator("#fmt-ok").click();
  await expect.poll(() => api(page).display(0, 3)).toBe("1,234.50");

  await typeCell(page, 80, 160, "10");
  await typeCell(page, 180, 160, "20");
  await typeCell(page, 280, 160, "30");
  await page.locator("#grid").click({ position: { x: 180, y: 160 } });
  await openMenu(page, "edit");
  await fits(page, "[data-pop=edit]");
  await page.locator("[data-pop=edit] [data-act=shift-left]").click();
  await expect.poll(() => api(page).raw(5, 1)).toBe("30");
  await page.keyboard.press("Control+z");
  await expect.poll(() => api(page).raw(5, 1)).toBe("20");

  await page.locator("#grid").click({ position: { x: 80, y: 184 } });
  await openMenu(page, "insert");
  await fits(page, "[data-pop=insert]");
  await page.locator("[data-act=checkbox]").click();
  await page.locator("#grid").click({ position: { x: 80, y: 184 } });
  await expect.poll(() => api(page).raw(6, 0)).toBe("TRUE");

  await page.locator("#grid").click({ position: { x: 80, y: 208 } });
  await page.keyboard.press("Shift+ArrowRight");
  await clickTool(page, "border");
  await fits(page, "#border-pop");
  await page.locator("#border-pop").getByRole("menuitem", { name: "Outer border" }).click();
  await expect.poll(() => api(page).style(7, 0)).toMatchObject({ bt: true });

  await typeCell(page, 80, 256, "gone");
  await page.locator("#grid").click({ button: "right", position: { x: 20, y: 256 } });
  await fits(page, "#header-menu");
  await page.locator("#header-menu").getByRole("menuitem", { name: "Hide" }).click();
  await expect.poll(() => api(page).rowHeight(9)).toBe(0);
  await openMenu(page, "view");
  await fits(page, "[data-pop=view]");
  await page.locator("[data-pop=view] [data-act=unhide-rows]").click();
  await expect.poll(() => api(page).rowHeight(9)).toBeGreaterThan(0);

  await page.locator("#grid").click({ position: { x: 180, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 64 }, modifiers: ["Shift"] });
  await clickTool(page, "filter-tool");
  await page.getByRole("button", { name: "Filter B" }).click();
  await fits(page, "#filter-pop");
  await page.getByLabel("Filter condition").selectOption("gt");
  await page.getByLabel("Condition value").fill("0");
  await openMenu(page, "data");
  await fits(page, "[data-pop=data]");
  await page.locator("[data-act=filter-views]").click();
  await fits(page, "#view-dialog");
  await page.locator("#view-name").fill("Audit view");
  await page.locator("#view-save").click();
  await expect.poll(() => api(page).views().then((views) => views.map((view) => view.name))).toEqual(["Audit view"]);
  await page.locator("#view-close").click();
  await clickTool(page, "filter-tool");

  await typeCell(page, 80, 40, "Fruit");
  await typeCell(page, 80, 64, "Apple");
  await typeCell(page, 80, 88, "Pear");
  await typeCell(page, 180, 64, "2");
  await typeCell(page, 180, 88, "5");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 88 }, modifiers: ["Shift"] });
  await clickTool(page, "chart-tool");
  await expect(page.locator("#chartbox")).toBeVisible();
  await page.locator("#chart-edit").click();
  await fits(page, "#chart-dialog");
  await page.locator("#chart-title").fill("Fruit");
  await page.locator("#chart-kind").selectOption("line");
  await page.locator("#chart-color").fill("#4285f4");
  await page.locator("#chart-save").click();
  await expect(page.locator("#chartbox h3")).toHaveText("Fruit");

  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  await openMenu(page, "data");
  await page.locator("[data-act=protect]").click();
  await fits(page, "#protect-dialog");
  await page.locator("#protect-save").click();
  await page.locator("#protect-close").click();
  await page.locator("#grid").click({ position: { x: 80, y: 64 } });
  await page.keyboard.type("nope");
  await page.keyboard.press("Enter");
  expect(await api(page).raw(1, 0)).toBe("Apple");
  await openMenu(page, "data");
  await page.locator("[data-act=protect]").click();
  await page.getByRole("button", { name: "Remove A2" }).click();
  await page.locator("#protect-close").click();

  await page.locator("#grid").click({ position: { x: 280, y: 40 } });
  await page.keyboard.type("line");
  await page.keyboard.press("Alt+Enter");
  await page.keyboard.type("break");
  await page.keyboard.press("Enter");
  await expect.poll(() => api(page).raw(0, 2)).toBe("line\nbreak");
  await page.keyboard.press("Control+z");
  await expect.poll(() => api(page).raw(0, 2)).toBe("");
  await page.keyboard.press("Control+y");
  await expect.poll(() => api(page).raw(0, 2)).toBe("line\nbreak");

  await page.locator("#grid").click({ position: { x: 580, y: 40 } });
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 480, y: 40 } });
  await page.keyboard.type("=SPARKLINE(F1:F2)");
  await page.keyboard.press("Enter");
  await expect.poll(() => api(page).spark(0, 4)).toEqual({ nums: [2, 5], kind: "line" });
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 4;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 4, 4);
    return canvas.toDataURL("image/png");
  });
  await page.keyboard.insertText(`=IMAGE("${picture}")`);
  await page.keyboard.press("Enter");
  await expect.poll(() => api(page).image(1, 4)).toBe(picture);

  await page.getByRole("button", { name: "Sheet menu" }).click();
  await fits(page, "#sheet-menu");
  await page.getByRole("button", { name: "Green", exact: true }).click();
  await expect.poll(() => page.locator("#tabs button.sheet.on").evaluate((el) => getComputedStyle(el).boxShadow)).toContain("24, 128, 56");
  await page.locator("#undo").click();
  await expect.poll(() => page.locator("#tabs button.sheet.on").evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
  await page.getByRole("button", { name: "Sheet menu" }).click();
  await page.getByRole("button", { name: "Green", exact: true }).click();

  await page.locator("#grid").click({ button: "right", position: { x: 80, y: 40 } });
  await fits(page, "#cell-menu");
  await page.locator("#cell-menu").getByRole("menuitem", { name: "Note" }).click();
  await fits(page, "#cell-dialog");
  await page.locator("#cell-dialog-body").fill("remember");
  await page.locator("#cell-dialog-ok").click();
  await expect.poll(() => api(page).note(0, 0)).toBe("remember");

  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.locator("#grid").click({ position: { x: 180, y: 88 }, modifiers: ["Shift"] });
  await openMenu(page, "insert");
  await page.locator("[data-act=pivot]").click();
  await fits(page, "#pivot-dialog");
  await page.locator("#pivot-create").click();
  await expect(page.locator("#tabs")).toContainText("Pivot");
  await expect.poll(() => api(page).raw(0, 1)).toContain("SUM of");

  await page.locator('[data-menu="file"]').click();
  await fits(page, "[data-pop=file]");
  await page.locator("#p2p-end").click();
  await fits(page, "#p2p-dialog .card");
  const download = page.waitForEvent("download");
  await page.locator("#p2p-file").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.psgrid$/);
  const raw = readFileSync(await file.path(), "utf8");
  const parsed = JSON.parse(raw) as { kind?: string; title?: string; book?: { sheets?: { color?: string; cells?: Record<string, { v?: string; note?: string }> }[]; charts?: { title?: string }[] } };
  expect(parsed.kind).toBe("felanumio-p2p");
  expect(parsed.title).toBe("Audit");
  const saved = JSON.stringify(parsed.book);
  expect(saved).toContain("line\\nbreak");
  expect(saved).toContain("SPARKLINE");
  expect(saved).toContain("IMAGE");
  expect(saved).toContain("#188038");
  expect(saved).toContain("remember");
  expect(parsed.book?.charts?.[0]?.title).toBe("Fruit");

  await page.locator("#p2p-close").click();
  await page.evaluate((text) => (window as unknown as { __p2p: { loadFile: (raw: string) => Promise<void> } }).__p2p.loadFile(text), raw);
  await expect.poll(() => api(page).sheetNames()).toContain("Pivot");
  await page.locator("#tabs").getByRole("button", { name: "Sheet1", exact: true }).click();
  await expect.poll(() => api(page).raw(0, 2)).toBe("line\nbreak");
  await expect.poll(() => api(page).display(0, 3)).toBe("1,234.50");
  await expect.poll(() => api(page).note(0, 0)).toBe("remember");
  await expect.poll(() => api(page).spark(0, 4)).toEqual({ nums: [2, 5], kind: "line" });
  await expect.poll(() => api(page).image(1, 4)).toBe(picture);
  expect(await page.locator("#tabs button.sheet").first().evaluate((el) => getComputedStyle(el).boxShadow)).toContain("24, 128, 56");
  expect(errors, errors.join("\n")).toEqual([]);
});

test("phone 390 keeps today's menus on screen", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = watchErrors(page);
  await newSheet(page);
  await page.keyboard.type("phone");
  await page.keyboard.press("Enter");
  await page.locator("#grid").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("Control+h");
  await fits(page, "#findbar");
  await page.locator("#find-close").click();

  await clickTool(page, "border");
  await fits(page, "#border-pop");
  await page.locator("#border-pop").getByRole("menuitem", { name: "All borders" }).click();
  await expect.poll(() => api(page).style(0, 0)).toMatchObject({ border: true });

  await openMenu(page, "data");
  await fits(page, "[data-pop=data]");
  await page.locator("[data-act=protect]").click();
  await fits(page, "#protect-dialog");
  await page.locator("#protect-close").click();
  await openMenu(page, "data");
  await page.locator("[data-act=filter-views]").click();
  await fits(page, "#view-dialog");
  await page.locator("#view-close").click();
  await openMenu(page, "insert");
  await fits(page, "[data-pop=insert]");
  await page.locator("[data-act=pivot]").click();
  await fits(page, "#pivot-dialog");
  await page.locator("#pivot-close").click();
  await openMenu(page, "format");
  await page.locator("[data-act=numfmt]").click();
  await fits(page, "#fmt-dialog");
  await page.locator("#fmt-cancel").click();

  await page.locator("#grid").click({ button: "right", position: { x: 80, y: 40 } });
  await fits(page, "#cell-menu");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sheet menu" }).click();
  await fits(page, "#sheet-menu");
  await page.getByRole("button", { name: "Blue", exact: true }).click();
  await openMenu(page, "file");
  await fits(page, "[data-pop=file]");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors, errors.join("\n")).toEqual([]);
});
