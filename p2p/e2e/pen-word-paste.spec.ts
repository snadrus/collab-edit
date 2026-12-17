import { expect, test, type Page } from "playwright/test";

const WORD = `<p><b>Hi</b> <font color="#cc0000" face="Georgia" size="5">there</font> <span style="background-color:#fff3cd">mark</span></p>
<p class="MsoHeading1">Chapter</p>
<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.<span style="font:7.0pt">&nbsp;</span></span>First</p>
<p>after</p>`;

async function newDoc(page: Page): Promise<void> {
  await page.goto("/provenpen/?wire=test");
  await page.locator("#blank").click();
  await page.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  await page.locator("#pages .page").first().click({ position: { x: 80, y: 120 } });
}

type Style = { b?: boolean; color?: string; font?: string; size?: number; hl?: string };
type Para = { h?: string; list?: string; lv?: number };

function api(page: Page) {
  return {
    text: () => page.evaluate(() => (window as unknown as { __editor: { getText: () => string } }).__editor.getText()),
    styleAt: (index: number) => page.evaluate((i) => (window as unknown as { __editor: { styleAt: (n: number) => Style } }).__editor.styleAt(i), index),
    paraAt: (index: number) => page.evaluate((i) => (window as unknown as { __editor: { paraAt: (n: number) => Para } }).__editor.paraAt(i), index),
    paste: () => page.evaluate((html) => (window as unknown as { __editor: { pasteHtml: (h: string) => void } }).__editor.pasteHtml(html), WORD),
  };
}

test("Word and web HTML paste keeps formatting, headings, and lists", async ({ page }) => {
  await newDoc(page);
  const pen = api(page);
  await pen.paste();
  const text = await pen.text();
  expect(text).toContain("Hi there mark");
  expect(text).toContain("Chapter");
  expect(text).toContain("First");
  expect(text).not.toContain("1.");

  const bold = await pen.styleAt(0);
  expect(bold.b).toBe(true);
  const colored = await pen.styleAt(text.indexOf("there"));
  expect(colored.color?.replace(/\s/g, "")).toMatch(/cc0000|204,0,0/i);
  expect(colored.font).toBe("Georgia");
  expect(colored.size).toBe(18);
  const mark = await pen.styleAt(text.indexOf("mark"));
  expect(mark.hl?.replace(/\s/g, "")).toMatch(/fff3cd|255,243,205/i);

  const chapter = text.indexOf("Chapter");
  const heading = await pen.paraAt(chapter);
  expect(heading.h).toBe("h1");
  const first = text.indexOf("First");
  const item = await pen.paraAt(first);
  expect(item.list).toBe("numbered");
  expect(item.lv ?? 0).toBe(0);
});

test("Word paste keeps the same text on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await newDoc(page);
  const pen = api(page);
  await pen.paste();
  await expect.poll(() => pen.text()).toContain("Hi there mark");
  const box = await page.locator("#pages .page").first().boundingBox();
  expect(box).toBeTruthy();
  expect(box!.width).toBeGreaterThan(200);
});
