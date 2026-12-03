import { expect, test, devices, type Browser, type Page } from "playwright/test";
import { guestName } from "provenperson/view";

/** A few of the longest names the real guest-name generator actually produces. */
function longestGeneratedNames(count: number): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (let i = 0; i < 25_000; i++) {
    const name = guestName("browser-" + i);
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  names.sort((a, b) => b.length - a.length || a.localeCompare(b));
  return names.slice(0, count);
}

const LONG_NAMES = longestGeneratedNames(4);
const PEER_NAME = longestGeneratedNames(5)[4] || "Optimistic Chinchilla";
const DESKTOP_WIDTHS = [1024, 1280, 1440] as const;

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

async function openAs(
  browser: Browser,
  kind: "pen" | "grid",
  name: string,
  view: { phone: true } | { phone?: false; width: number },
): Promise<Page> {
  const ctx = await browser.newContext({
    ...(view.phone ? phoneUse() : { viewport: { width: view.width, height: 800 } }),
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await ctx.addInitScript((n) => localStorage.setItem("fifolders:display-name", n), name);
  const page = await ctx.newPage();
  const path = kind === "pen" ? "/provenpen/?wire=test" : "/provengrid/?wire=test";
  const readyHash =
    kind === "pen"
      ? () => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true && location.hash.length > 1
      : () => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true && location.hash.length > 1;
  await page.goto(path);
  await page.locator("#blank").click();
  await page.waitForFunction(readyHash);
  return page;
}

async function assertSelfLabelFits(page: Page, kind: "pen" | "grid", name: string): Promise<void> {
  const sel = kind === "pen" ? "#name-btn" : ".avatar-chip.self .avatar-name";
  const loc = page.locator(sel);
  await expect(loc).toBeVisible();
  await expect(loc).toHaveText(name);
  const report = await loc.evaluate((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const text = (el.textContent || "").trim();
    const issues: string[] = [];
    if (s.display === "none" || s.visibility === "hidden" || r.width < 1 || r.height < 1) issues.push("hidden");
    if (s.textOverflow.includes("ellipsis") || text.includes("…") || /\.\.\.$/.test(text)) issues.push("ellipsis");
    if (s.overflow === "hidden" && s.whiteSpace === "nowrap") issues.push("clipped nowrap");
    if (el.scrollWidth > el.clientWidth + 1) issues.push(`scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
    if (r.right > window.innerWidth + 1) issues.push(`extends past viewport (${r.right} > ${window.innerWidth})`);
    if (r.left < -1) issues.push("clipped on the left");
    const overlap = (b: DOMRect | undefined) =>
      !!b && r.right > b.left + 2 && r.left < b.right - 2 && r.bottom > b.top + 2 && r.top < b.bottom - 2;
    if (overlap(document.querySelector("#title")?.getBoundingClientRect())) issues.push("overlaps title");
    if (overlap(document.querySelector("#p2p-save")?.getBoundingClientRect())) issues.push("overlaps Save");
    if (overlap(document.querySelector("#share")?.getBoundingClientRect())) issues.push("overlaps Share");
    return { issues, text, scrollWidth: document.documentElement.scrollWidth, vw: window.innerWidth };
  });
  expect(report.text, report.issues.join("; ")).toBe(name);
  expect(report.issues, report.issues.join("; ")).toEqual([]);
  expect(report.scrollWidth).toBeLessThanOrEqual(report.vw);
}

async function assertPhoneCompact(page: Page, kind: "pen" | "grid"): Promise<void> {
  if (kind === "pen") {
    await expect(page.locator("#name-btn")).toBeHidden();
    await expect(page.locator("#avatars .avatar.self")).toBeVisible();
  } else {
    const name = page.locator(".avatar-chip.self .avatar-name");
    if (await name.count()) await expect(name).toBeHidden();
    await expect(page.locator("#avatars .avatar.self")).toBeVisible();
  }
  const report = await page.evaluate(() => {
    const bar = [...document.querySelectorAll(".topbar")].find((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== "none" && r.height > 0;
    });
    return {
      scrollWidth: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      barHeight: bar ? bar.getBoundingClientRect().height : 0,
    };
  });
  expect(report.scrollWidth).toBeLessThanOrEqual(report.vw);
  // Compact single-row chrome: the self label must not force a second name row.
  expect(report.barHeight).toBeLessThanOrEqual(100);
}

for (const width of DESKTOP_WIDTHS) {
  test.describe(`self name fits on desktop at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });
    for (const kind of ["pen", "grid"] as const) {
      const app = kind === "pen" ? "ProvenPen" : "ProvenGrid";
      const names = width === 1280 ? LONG_NAMES : LONG_NAMES.slice(0, 1);
      for (const name of names) {
        test(`${app} shows the full generated name "${name}"`, async ({ browser }) => {
          const page = await openAs(browser, kind, name, { width });
          await assertSelfLabelFits(page, kind, name);
          await page.context().close();
        });
      }
    }
  });
}

test.describe("self name stays compact on a 390px phone", () => {
  test.use(phoneUse());
  for (const kind of ["pen", "grid"] as const) {
    const app = kind === "pen" ? "ProvenPen" : "ProvenGrid";
    test(`${app} hides the long self label and does not scroll sideways`, async ({ browser }) => {
      const page = await openAs(browser, kind, LONG_NAMES[0], { phone: true });
      await assertPhoneCompact(page, kind);
      await page.context().close();
    });
  }
});

test.describe("peer avatars stay circles and show their name", () => {
  async function twoPeers(browser: Browser, kind: "pen" | "grid", phone: boolean): Promise<{ owner: Page; peer: Page; peerName: string }> {
    const owner = await openAs(browser, kind, LONG_NAMES[0], phone ? { phone: true } : { width: 1280 });
    let link = owner.url();
    if (kind === "pen") {
      await owner.locator("#share").click();
      await owner.locator("#copy-link").click();
      link = await owner.evaluate(() => navigator.clipboard.readText());
      await owner.locator("#dialog-close").click();
    }
    const peerCtx = await browser.newContext({
      ...(phone ? phoneUse() : { viewport: { width: 1280, height: 800 } }),
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await peerCtx.addInitScript((n) => localStorage.setItem("fifolders:display-name", n), PEER_NAME);
    const peer = await peerCtx.newPage();
    const ready =
      kind === "pen"
        ? () => (window as unknown as { __editor?: { ready: boolean } }).__editor?.ready === true
        : () => (window as unknown as { __sheet?: { ready: boolean } }).__sheet?.ready === true;
    await peer.goto(link);
    await peer.waitForFunction(ready);
    if (kind === "grid") {
      await peer.locator("#grid").click({ position: { x: 80, y: 40 } });
    }
    await expect.poll(async () => owner.locator("#avatars .avatar:not(.self)").count(), { timeout: 20_000 }).toBeGreaterThan(0);
    return { owner, peer, peerName: PEER_NAME };
  }

  test("desktop hover and click show a peer's name; they stay a circle", async ({ browser }) => {
    const { owner, peer, peerName } = await twoPeers(browser, "pen", false);
    const avatar = owner.locator("#avatars .avatar:not(.self)").first();
    await expect(avatar).toBeVisible();
    await expect(avatar).toHaveAttribute("title", peerName);
    await expect(owner.locator("#avatars .avatar:not(.self) + .avatar-name")).toHaveCount(0);
    await avatar.hover();
    await expect(owner.locator("#avatar-tip")).toHaveText(peerName);
    await expect(owner.locator("#avatar-tip")).toBeVisible();
    await owner.mouse.move(0, 0);
    await expect(owner.locator("#avatar-tip")).toBeHidden();
    await avatar.click();
    await expect(owner.locator("#avatar-tip")).toHaveText(peerName);
    await expect(owner.locator("#avatar-tip")).toBeVisible();
    await peer.context().close();
    await owner.context().close();
  });

  test("phone tap shows a peer's name on ProvenGrid; they stay a circle", async ({ browser }) => {
    const { owner, peer, peerName } = await twoPeers(browser, "grid", true);
    const avatar = owner.locator("#avatars .avatar:not(.self)").first();
    await expect(avatar).toBeVisible();
    await expect(avatar).toHaveAttribute("title", peerName);
    await expect(owner.locator(".avatar-chip:not(.self)")).toHaveCount(0);
    await avatar.tap();
    await expect(owner.locator("#avatar-tip")).toHaveText(peerName);
    await expect(owner.locator("#avatar-tip")).toBeVisible();
    await peer.context().close();
    await owner.context().close();
  });
});

test("ProvenGrid shows the self chip even when the /relay socket fails", async ({ page }) => {
  await page.addInitScript((n) => localStorage.setItem("fifolders:display-name", n), LONG_NAMES[0]);
  await page.routeWebSocket(/\/relay(\?|$)/, (ws) => {
    ws.close();
  });
  await page.goto("/provengrid/?wire=test");
  await page.locator("#blank").click();
  const self = page.locator("#avatars .avatar.self");
  await expect(self).toBeVisible({ timeout: 15_000 });
  const name = page.locator(".avatar-chip.self .avatar-name");
  await expect(name).toBeVisible();
  await expect(name).toHaveText(LONG_NAMES[0]);
  // The banner may say the wire failed; the self label must still be present.
  await expect(page.locator("#avatars")).not.toBeEmpty();
});
