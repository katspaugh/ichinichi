// The page of the other tests has a clock of its own, which is no good for measuring.
import { expect, test } from "@playwright/test";
import { open } from "./app";

/**
 * Not a check but a measurement, so it only runs when asked:
 * `MEASURE=1 yarn workspace @ichinichi/web test:e2e searchSpeed`
 * This measures the dev build. For another one that has the harness, set MEASURE_AT to
 * its address.
 */
test("how long search takes with 3000 notes", async ({ page }) => {
  test.skip(!process.env.MEASURE, "Set MEASURE=1");
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem("dailynote_intro_seen_v1", "1"));
  await open(page, process.env.MEASURE_AT ?? "/");
  await page.evaluate(async () => {
    const words =
      "morning walk by the river with coffee and a long talk about garden plans tea rain bread letter music".split(" ");
    let seed = 7;
    const next = (count: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % count;
    const date = new Date(2018, 0, 1);
    const two = (part: number) => String(part).padStart(2, "0");
    const notes = Array.from({ length: 3000 }, (_, place) => {
      const text = Array.from({ length: 250 }, () => words[next(words.length)]).join(" ");
      const day = `${two(date.getDate())}-${two(date.getMonth() + 1)}-${date.getFullYear()}`;
      date.setDate(date.getDate() + 1);
      return { day, blocks: [`<div>${text}</div>`, `<div>${place === 1500 ? "zanzibar" : "end"}</div>`] };
    });
    for (let from = 0; from < notes.length; from += 100) {
      const some = notes.slice(from, from + 100);
      await Promise.all(some.map(({ day, blocks }) => window.harness.write(day, { blocks })));
    }
  });
  await page.reload();
  await page.waitForFunction(() => "harness" in window);
  await page.getByRole("button", { name: "Search notes" }).waitFor();
  const times = await page.evaluate(async () => {
    const dialog = () => document.querySelector('[role="dialog"][aria-label="Search"]');
    /** Milliseconds until the page has changed, and until that is on screen. */
    const measure = async (act: () => void, isDone: () => boolean) => {
      const began = performance.now();
      act();
      await new Promise<void>((resolve) => {
        if (isDone()) return resolve();
        const observer = new MutationObserver(() => {
          if (!isDone()) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      const changed = performance.now() - began;
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      return { changed: Math.round(changed), onScreen: Math.round(performance.now() - began) };
    };
    const type = (text: string) => {
      const input = dialog()?.querySelector("input") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const shows = (text: string) => () => dialog()?.textContent?.includes(text) ?? false;
    const press = () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
    const open = await measure(press, () => dialog() !== null);
    const first = await measure(() => type("tea"), shows("3000 notes found"));
    const all = [];
    for (let i = 0; i < 5; i++) {
      all.push({
        one: await measure(() => type("zanzibar"), shows("1 note found")),
        none: await measure(() => type("nothing like it"), shows("No notes found")),
        every: await measure(() => type("coffee"), shows("3000 notes found")),
      });
    }
    return { open, first, all };
  });
  console.log(JSON.stringify(times));
  expect(times.all).toHaveLength(5);
});
