import { expect, test, type Page } from "playwright/test";
import { readFileSync } from "node:fs";

/* Real clicks through today's ProvenPen features at desktop and phone sizes. */
type Ed = {
  ready: boolean;
  getText: () => string;
  insertText: (text: string) => void;
  insertTable: (rows: number, cols: number) => void;
  insertImage: (src: string, alt: string, w: number, h: number) => void;
  insertEquation: (src: string) => void;
  setSelection: (a: number, b: number) => void;
  mergeCells: () => void;
  tableMerges: () => string[];
  setMode: (mode: string) => void;
  lineNumbers: boolean;
  page: () => { textWidth: string; pageless: boolean; differentOddEven: boolean; headerEven: string };
  styleAt: (i: number) => { wp?: string; mg?: string; label?: string; embed?: string };
  undo: () => void;
  redo: () => void;
  addComment: (text: string) => boolean;
};

const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
const ed = (page: Page) => page.evaluate.bind(page) as <T>(fn: (arg?: Ed) => T) => Promise<T>;

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: Ed }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

async function openMenu(page: Page, name: string): Promise<void> {
  const direct = page.locator(`#menubar > .menu:not(#menu-overflow) > .menu-btn[data-menu="${name}"]`);
  if (await direct.isVisible()) {
    await direct.click();
    return;
  }
  await page.locator("#menu-more").click();
  await page.locator(`[data-pop="more"] [data-open-menu="${name}"]`).click();
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  return errors;
}

async function fits(page: Page, selector: string, width: number, height: number): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, selector).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.y).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height + 1);
}

test("a .pspen download keeps text, a merged cell, and page setup", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newDoc(page);
  await page.keyboard.type("Round trip");
  await page.evaluate(() => {
    const editor = (window as unknown as { __editor: Ed }).__editor;
    editor.insertTable(2, 2);
    editor.mergeCells();
  });
  await openMenu(page, "view");
  await page.locator("[data-pop=view] .sub-label", { hasText: "Text width" }).click();
  await page.locator("[data-pop=view] [data-act=text-narrow]").click();
  await openMenu(page, "insert");
  await page.locator("[data-pop=insert]").getByRole("button", { name: "Header", exact: true }).click();
  await page.locator("#hf-odd").check();
  await page.locator("#hf-even").fill("Even head");
  await page.locator("#hf-apply").click();
  const download = page.waitForEvent("download");
  await openMenu(page, "file");
  await page.locator('[data-act="download-felarumi"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.pspen$/);
  const raw = readFileSync(await file.path(), "utf8");
  const parsed = JSON.parse(raw) as { page?: { textWidth?: string; headerEven?: string; differentOddEven?: boolean }; snapshot?: { text?: string; runs?: { s?: { mg?: string } }[] } };
  expect(parsed.snapshot?.text).toContain("Round trip");
  expect(parsed.page?.textWidth).toBe("narrow");
  expect(parsed.page?.differentOddEven).toBe(true);
  expect(parsed.page?.headerEven).toBe("Even head");
  expect(parsed.snapshot?.runs?.some((run) => run.s?.mg)).toBe(true);

  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: Ed }).__editor?.ready === true);
  await page.locator("#import-file").setInputFiles({ name: "Round trip.pspen", mimeType: "application/json", buffer: Buffer.from(raw) });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.getText())).toContain("Round trip");
  const back = await page.evaluate(() => {
    const editor = (window as unknown as { __editor: Ed & { exportFelarumi: () => string } }).__editor;
    return { page: editor.page(), file: editor.exportFelarumi() };
  });
  expect(back.page.textWidth).toBe("narrow");
  expect(back.page.pageless).toBe(true);
  expect(back.page.differentOddEven).toBe(true);
  expect(back.page.headerEven).toBe("Even head");
  expect(back.file).toContain('"mg"');
});

test("desktop 1280 keeps today's controls on screen and undo works", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = watchErrors(page);
  await newDoc(page);
  await page.keyboard.type("Undo me");
  await page.keyboard.press("Control+z");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.getText().replace(/\n$/, ""))).toBe("Undo m");
  await page.keyboard.press("Control+y");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.getText())).toContain("Undo me");

  await page.evaluate((gif) => {
    const editor = (window as unknown as { __editor: Ed }).__editor;
    editor.setSelection(0, 0);
    editor.insertImage(gif, "dot", 80, 40);
    editor.setSelection(0, 0);
  }, GIF);
  await page.locator("#input").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.locator("#context").getByRole("button", { name: "Wrap text", exact: true })).toBeVisible();
  await expect(page.locator("#context").getByRole("button", { name: "Replace image", exact: true })).toBeVisible();
  await expect(page.locator("#context").getByRole("button", { name: "Reset image", exact: true })).toBeVisible();
  await fits(page, "#context", 1280, 800);
  await page.locator("#context").getByRole("button", { name: "Wrap text", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.styleAt(0).wp)).toBe("wrap");
  await page.keyboard.press("Control+z");
  expect(await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.styleAt(0).wp || "")).toBe("");

  await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.insertTable(2, 2));
  await page.locator("#cell-merge").click();
  expect(await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.tableMerges().length)).toBeGreaterThan(0);

  await openMenu(page, "tools");
  const lineNumbers = page.locator("[data-pop=tools] [data-act=line-numbers]");
  await lineNumbers.scrollIntoViewIfNeeded();
  await lineNumbers.click();
  await expect(page.locator("[data-act=line-numbers]")).toHaveAttribute("aria-pressed", "true");
  await openMenu(page, "insert");
  const insertComment = page.locator("[data-pop=insert] [data-act=comment]");
  await insertComment.scrollIntoViewIfNeeded();
  await fits(page, "[data-pop=insert]", 1280, 800);
  await expect(insertComment).toBeVisible();
  await page.keyboard.press("Escape");
  await openMenu(page, "format");
  await page.locator("[data-pop=format] .sub-label", { hasText: "Columns" }).click();
  const two = page.locator("[data-pop=format] [data-act=cols-2]");
  await expect(two).toBeVisible();
  await fits(page, "[data-pop=format]", 1280, 800);
  await two.click();

  await page.evaluate(() => {
    const editor = (window as unknown as { __editor: Ed }).__editor;
    editor.setSelection(0, 4);
    editor.addComment("audit note");
  });
  const react = page.locator("#notes .note-react").first();
  await react.scrollIntoViewIfNeeded();
  const reactBox = await react.boundingBox();
  expect(reactBox).toBeTruthy();
  expect(reactBox!.x).toBeGreaterThanOrEqual(-1);
  expect(reactBox!.x + reactBox!.width).toBeLessThanOrEqual(1281);
  expect(reactBox!.y + reactBox!.height).toBeLessThanOrEqual(801);
  await react.click();
  await expect(react).toHaveAttribute("aria-pressed", "true");

  if (await page.locator("#outline").isHidden()) await page.locator("#tabs-toggle").click();
  await page.locator("#tab-add").click();
  await expect(page.locator("#outline .tab-row")).toHaveCount(2);

  await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.insertEquation("E=mc^2"));
  await expect(page.locator("#eq-tools")).toBeVisible();
  await fits(page, "#eq-tools", 1280, 800);
  await page.locator("#eq-tools").getByRole("button", { name: "Subscript" }).click();

  page.once("dialog", (dialog) => void dialog.accept("Audit draft"));
  await openMenu(page, "file");
  await page.locator("[data-act=name-version]").click();

  expect(errors, errors.join("\n")).toEqual([]);
});

test("phone 390 keeps menus and the equation bar inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = watchErrors(page);
  await newDoc(page);
  await page.keyboard.type("Phone");
  const canvas = page.locator("#pages canvas").first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + 80, { button: "right" });
  await expect(page.locator("#context").getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  await fits(page, "#context", 390, 844);
  await page.keyboard.press("Escape");

  await openMenu(page, "insert");
  await page.locator("[data-pop=insert]").getByRole("button", { name: "Header", exact: true }).click();
  await expect(page.locator("#hf-odd")).toBeVisible();
  await fits(page, "#dialog .dialog-card", 390, 844);
  await page.keyboard.press("Escape");

  await page.evaluate(() => (window as unknown as { __editor: Ed }).__editor.insertEquation("a+b"));
  const bar = page.locator("#eq-tools");
  await bar.scrollIntoViewIfNeeded();
  await fits(page, "#eq-tools", 390, 844);
  await expect(bar.getByRole("button", { name: "Greater or equal" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Left arrow" })).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
  expect(errors, errors.join("\n")).toEqual([]);
});
