import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserContext, BrowserType, Page } from "playwright";
import type { BrowserCommand } from "vitest/node";
import type {} from "@vitest/browser-playwright";
import type { FillResult } from "./filler";
import type { ReadResult } from "./reader";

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
 * Lets `writer.ts` store pages until `kill` ends it. Returns the last page the writer
 * was told is stored.
 */
async function writeUntilKilled(
  page: Page,
  script: string,
  database: string,
  delay: number,
  kill: () => Promise<void> | void,
): Promise<number> {
  let lastStored = 0;
  await new Promise<void>((resolve, reject) => {
    page.on("pageerror", reject);
    runScript(page, script, database, (text) => {
      lastStored = Number(text);
      resolve();
    }).catch(reject);
  });
  await new Promise((resolve) => setTimeout(resolve, delay));
  await kill();
  return lastStored;
}

/** Closes the writer's tab without warning. */
export const killWriter: BrowserCommand<[script: string, database: string, delay: number]> =
  async ({ context }, script, database, delay) => {
    const page = await context.newPage();
    return writeUntilKilled(page, script, database, delay, () => page.close());
  };

/** Firefox now and then hangs while it starts, before it opens any page. */
async function launch(browserType: BrowserType, profile: string): Promise<BrowserContext> {
  const start = () => browserType.launchPersistentContext(profile, { timeout: 10_000 });
  return start().catch(start);
}

/** Kills a whole browser while it writes, then starts it again and reads. */
export const killBrowser: BrowserCommand<[writer: string, reader: string, delay: number]> =
  async ({ context }, writer, reader, delay) => {
    const browserType = context.browser()?.browserType();
    if (!browserType) throw new Error("no browser");
    const profile = await mkdtemp(join(tmpdir(), "store-profile-"));
    try {
      const doomed = await launch(browserType, profile);
      const closed = new Promise<void>((resolve) => doomed.once("close", () => resolve()));
      const lastStored = await writeUntilKilled(
        await doomed.newPage(),
        writer,
        "killed",
        delay,
        async () => {
          // Only this browser has the new folder's name in its command line.
          execFileSync("pkill", ["-KILL", "-f", profile]);
          await closed;
        },
      );
      const restarted = await launch(browserType, profile);
      try {
        const page = await restarted.newPage();
        const read = await new Promise<ReadResult>((resolve, reject) => {
          page.on("pageerror", reject);
          runScript(page, reader, "killed", (text) => resolve(JSON.parse(text))).catch(reject);
        });
        return { lastStored, ...read };
      } finally {
        await restarted.close();
      }
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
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
    killBrowser(
      writer: string,
      reader: string,
      delay: number,
    ): Promise<ReadResult & { lastStored: number }>;
    fillDisk(script: string): Promise<FillResult>;
  }
}
