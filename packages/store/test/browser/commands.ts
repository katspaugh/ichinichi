import type { BrowserCommand } from "vitest/node";
import type {} from "@vitest/browser-playwright";
import type { FillResult } from "./filler";

type Page = Awaited<ReturnType<Parameters<BrowserCommand<[]>>[0]["context"]["newPage"]>>;

/** Opens a tab that runs one script, and passes on what the script logs. */
async function runScript(
  page: Page,
  script: string,
  database: string,
  onLog: (text: string) => void,
): Promise<void> {
  page.on("console", (message) => {
    // Browsers add warnings of their own.
    if (message.type() === "log") onLog(message.text());
  });
  const url = new URL("/script.html", script);
  url.searchParams.set("database", database);
  await page.route(url.href, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><script type="module" src="${script}"></script>`,
    }),
  );
  await page.goto(url.href);
}

/**
 * Lets `writer.ts` store pages in a tab of its own, then kills that tab without
 * warning. Returns the last page the writer was told is stored.
 */
export const killWriter: BrowserCommand<[script: string, database: string, delay: number]> =
  async ({ context }, script, database, delay) => {
    const page = await context.newPage();
    let lastStored = 0;
    await new Promise<void>((resolve, reject) => {
      page.on("pageerror", reject);
      runScript(page, script, database, (text) => {
        lastStored = Number(text);
        resolve();
      }).catch(reject);
    });
    await new Promise((resolve) => setTimeout(resolve, delay));
    await page.close();
    return lastStored;
  };

/** Runs `filler.ts` in a profile of its own, whose disk space ends at 20 MB or less. */
export const fillDisk: BrowserCommand<[script: string]> = async ({ context }, script) => {
  const browser = context.browser();
  if (!browser) throw new Error("no browser");
  const profile = await browser.newContext();
  try {
    const page = await profile.newPage();
    if (browser.browserType().name() === "chromium") {
      const session = await profile.newCDPSession(page);
      const { origin } = new URL(script);
      await session.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 20 * 1024 * 1024 });
    }
    return await new Promise<FillResult>((resolve, reject) => {
      page.on("pageerror", reject);
      runScript(page, script, "full", (text) => resolve(JSON.parse(text))).catch(reject);
    });
  } finally {
    await profile.close();
  }
};

declare module "vitest/browser" {
  interface BrowserCommands {
    killWriter(script: string, database: string, delay: number): Promise<number>;
    fillDisk(script: string): Promise<FillResult>;
  }
}
