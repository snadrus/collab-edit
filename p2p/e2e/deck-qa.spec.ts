import { expect, test, type Page } from "playwright/test";

async function waitDeck(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __deck?: { ready: boolean } }).__deck?.ready === true);
}

async function openOwner(page: Page): Promise<void> {
  await page.goto("/provendeck/?wire=test");
  await waitDeck(page);
  await page.locator("#share").click();
  await page.waitForURL(/\/d\//);
  await waitDeck(page);
}

async function copyRole(page: Page, id: string): Promise<string> {
  await page.locator("#share").click();
  await expect(page.getByText("View link", { exact: true })).toBeVisible();
  await page.locator(id).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.locator("#share-close").click();
  return link;
}

async function ask(page: Page, text: string): Promise<void> {
  await page.locator("#audience-qa-input").fill(text);
  await page.locator("#audience-qa-form").getByRole("button", { name: "Ask", exact: true }).click();
}

test("view guest asks, presenter pins, rate limit rejects a fourth question, close blocks asks", async ({ browser }) => {
  const perms = { permissions: ["clipboard-read" as const, "clipboard-write" as const] };
  const ownerCtx = await browser.newContext(perms);
  const guestCtx = await browser.newContext(perms);
  const owner = await ownerCtx.newPage();
  await openOwner(owner);
  const link = await copyRole(owner, "#copy-view-link");
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await waitDeck(guest);

  await owner.locator("#present").click();
  await expect(guest.locator("#present-root")).toBeVisible();
  await owner.locator("#present-view-btn").click();
  await expect(owner.locator("#presenter-view")).toBeVisible();
  await owner.locator("#qa-toggle").click();
  await expect(owner.locator("#qa-state")).toHaveText("Q&A open");
  await expect(guest.locator("#audience-qa-form")).toBeVisible();

  await ask(guest, "When do we ship?");
  await expect(owner.locator("#qa-list")).toContainText("When do we ship?");
  await guest.locator("#audience-qa-list .qa-vote").click();
  await expect(owner.locator("#qa-list .qa-votes")).toContainText("1 vote");

  await owner.locator("#qa-list .qa-pin").click();
  await expect(owner.locator("#pin-banner")).toContainText("When do we ship?");
  await expect(guest.locator("#audience-pin-banner")).toContainText("When do we ship?");

  await ask(guest, "Second question");
  await expect(owner.locator("#qa-list")).toContainText("Second question");
  await ask(guest, "Third question");
  await expect(owner.locator("#qa-list")).toContainText("Third question");
  await ask(guest, "Fourth question");
  await expect(guest.locator("#audience-qa-error")).toContainText("Rate limit");
  await expect(owner.locator("#qa-list")).not.toContainText("Fourth question");

  await owner.locator("#qa-list .qa-card").filter({ hasText: "Second question" }).locator(".qa-dismiss").click();
  await expect(owner.locator("#qa-list")).not.toContainText("Second question");
  await expect(guest.locator("#audience-qa-list")).not.toContainText("Second question");

  await owner.locator("#qa-toggle").click();
  await expect(owner.locator("#qa-state")).toHaveText("Q&A closed");
  await expect(guest.locator("#audience-qa-form")).toBeHidden();
  await guest.evaluate(() => {
    const input = document.querySelector("#audience-qa-input") as HTMLTextAreaElement;
    input.value = "Should fail";
    (document.querySelector("#audience-qa-form") as HTMLFormElement).requestSubmit();
  });
  await expect(guest.locator("#audience-qa-error")).toContainText("Q&A closed");

  await ownerCtx.close();
  await guestCtx.close();
});
