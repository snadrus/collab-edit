import { expect, test, devices, type Browser, type BrowserContext, type Page } from "playwright/test";

/** Long guest-style names (adjective + animal) that fit under the 40-character wire cap. */
const NAMES = ["Thoughtful Hummingbird", "Optimistic Chinchilla", "Easygoing Salamander"] as const;

function phoneUse() {
  const dev = devices["iPhone 13"];
  return {
    viewport: { width: 390, height: 844 },
    userAgent: dev.userAgent,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: dev.deviceScaleFactor,
  };
}

async function contextWithName(browser: Browser, name: string, phone: boolean): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    ...(phone ? phoneUse() : { viewport: { width: 1280, height: 800 } }),
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await ctx.addInitScript((n) => localStorage.setItem("fifolders:display-name", n), name);
  return ctx;
}

async function share(page: Page): Promise<string> {
  await page.locator("#share").click();
  await page.locator("#copy-link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#dialog-close").click();
  return link;
}

type Issues = { issues: string[]; scrollWidth: number; vw: number };

async function nameFitReport(page: Page, expected: string[]): Promise<Issues> {
  return page.evaluate((names) => {
    const vw = window.innerWidth;
    const issues: string[] = [];
    const textOf = (el: Element) =>
      ((el as HTMLInputElement).value && el.tagName === "INPUT" ? (el as HTMLInputElement).value : (el as HTMLElement).innerText || el.textContent || "").trim();
    const nameNodes = [...document.querySelectorAll("#name-btn, .avatar-name")];
    for (const el of nameNodes) {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const text = textOf(el);
      if (!text) continue;
      if (s.display === "none" || s.visibility === "hidden" || r.width < 1 || r.height < 1) issues.push(`hidden: ${text}`);
      if (text.includes("…") || /\.\.\.$/.test(text)) issues.push(`ellipsis character: ${text}`);
      const node = el as HTMLElement;
      if (node.scrollWidth > node.clientWidth + 1 && (s.textOverflow === "ellipsis" || (s.whiteSpace === "nowrap" && s.overflow !== "visible"))) {
        issues.push(`ellipsized: ${JSON.stringify(text)} scroll=${node.scrollWidth} client=${node.clientWidth}`);
      }
      if (r.width > 1 && ((r.left < -1 && r.right > 1) || (r.left < vw - 1 && r.right > vw + 1))) {
        issues.push(`clipped: ${JSON.stringify(text)} @${Math.round(r.left)}-${Math.round(r.right)} vw=${vw}`);
      }
    }
    for (const name of names) {
      if (!nameNodes.some((el) => textOf(el).includes(name))) issues.push(`missing name: ${name}`);
    }
    const hiddenPeers = [...document.querySelectorAll("#avatars .avatar:not(.self)")].filter((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display === "none" || r.width < 1;
    });
    if (hiddenPeers.length) issues.push(`hidden peer avatars: ${hiddenPeers.length}`);
    const ellipsizedChrome = [...document.querySelectorAll(".topbar #title, .topbar #status, .tab-row .tab-name, .toc-list button")].filter((el) => {
      const s = getComputedStyle(el);
      const node = el as HTMLElement;
      return s.textOverflow === "ellipsis" && node.scrollWidth > node.clientWidth + 1;
    });
    for (const el of ellipsizedChrome) issues.push(`ellipsized chrome: ${textOf(el)}`);
    return { issues, scrollWidth: document.documentElement.scrollWidth, vw };
  }, expected);
}

async function assertNamesFit(page: Page, expected: string[]): Promise<void> {
  const vw = page.viewportSize()!.width;
  await expect.poll(async () => page.locator("#avatars .avatar").count(), { timeout: 20_000 }).toBe(expected.length);
  const report = await nameFitReport(page, [...expected]);
  expect(report.scrollWidth, JSON.stringify(report)).toBeLessThanOrEqual(vw);
  expect(report.issues, JSON.stringify(report)).toEqual([]);
}

async function trio(browser: Browser, kind: "pen" | "grid", phone: boolean) {
  const ownerCtx = await contextWithName(browser, NAMES[0], phone);
  const g1Ctx = await contextWithName(browser, NAMES[1], phone);
  const g2Ctx = await contextWithName(browser, NAMES[2], phone);
  const owner = await ownerCtx.newPage();
  if (kind === "pen") {
    await owner.goto("/provenpen/?wire=test");
    await owner.locator("#blank").click();
    await owner.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1);
  } else {
    await owner.goto("/provengrid/?wire=test");
    await owner.locator("#blank").click();
    await owner.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1);
  }
  const link = kind === "pen" ? await share(owner) : owner.url();
  const g1 = await g1Ctx.newPage();
  await g1.goto(link);
  if (kind === "pen") await g1.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  else await g1.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true);
  const g2 = await g2Ctx.newPage();
  await g2.goto(link);
  if (kind === "pen") await g2.waitForFunction(() => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true);
  else await g2.waitForFunction(() => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true);
  if (kind === "grid") {
    // Grid peers only appear after a selection is announced.
    for (const page of [owner, g1, g2]) {
      const cell = page.locator("#grid");
      if (await cell.count()) await cell.click({ position: { x: 80, y: 40 } });
    }
  }
  return {
    owner,
    guests: [g1, g2],
    close: async () => {
      await ownerCtx.close();
      await g1Ctx.close();
      await g2Ctx.close();
    },
  };
}

function describeFit(title: string, kind: "pen" | "grid", phone: boolean) {
  test(title, async ({ browser }) => {
    const session = await trio(browser, kind, phone);
    try {
      await assertNamesFit(session.owner, [...NAMES]);
      for (const guest of session.guests) await assertNamesFit(guest, [...NAMES]);
    } finally {
      await session.close();
    }
  });
}

test.describe("names fit on a 390px phone", () => {
  describeFit("ProvenPen shows every wallet name with no ellipsis, clip, or hidden peer", "pen", true);
  describeFit("ProvenGrid shows every wallet name with no ellipsis, clip, or hidden peer", "grid", true);
});

test.describe("names fit on desktop", () => {
  describeFit("ProvenPen shows every wallet name with no ellipsis, clip, or hidden peer", "pen", false);
  describeFit("ProvenGrid shows every wallet name with no ellipsis, clip, or hidden peer", "grid", false);
});
