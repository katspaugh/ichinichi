import { Effect } from "effect";
import { runTest } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { commands, server } from "vitest/browser";
import { freshName, openTab } from "../helpers";

const script = (name: string) => new URL(name, import.meta.url).href;

describe(`real storage in ${server.browser}`, () => {
  it("is not a stand-in", () => {
    expect(String(IDBFactory.prototype.open)).toContain("[native code]");
    expect(String(BroadcastChannel)).toContain("[native code]");
  });

  it.each([0, 5, 20, 60])(
    "keeps every stored page whole when the tab is killed after %i ms",
    async (delay) => {
      const name = freshName();
      const lastStored = await commands.killWriter(script("./writer.ts"), name, delay);
      await runTest(Effect.gen(function* () {
        const { records } = yield* openTab(name);
        const cursor = Number(yield* records.cursor);
        expect(cursor).toBeGreaterThanOrEqual(lastStored);
        const stored = yield* records.list;
        expect(stored.map((record) => record.incoming?.seq)).toEqual(Array(20).fill(cursor));
      }));
    },
  );

  it.each([0, 30])(
    "keeps every stored page whole when the browser is killed after %i ms",
    { timeout: 60_000 },
    async (delay) => {
      const { lastStored, cursor, pages } = await commands.killBrowser(
        script("./writer.ts"),
        script("./reader.ts"),
        delay,
      );
      expect(cursor).toBeGreaterThanOrEqual(lastStored);
      expect(pages).toEqual(Array(20).fill(cursor));
    },
  );

  // WebKit offers no way to lower its limit, which is a share of the whole disk.
  it.skipIf(server.browser === "webkit")("says so when the disk is full, and loses nothing", { timeout: 60_000 }, async () => {
    const { stored, ...rest } = await commands.fillDisk(script("./filler.ts"));
    expect(stored).toBeGreaterThan(0);
    expect(rest).toEqual({
      error: "StoreFull",
      pending: stored,
      readable: stored,
      restIsGone: true,
    });
  });
});
