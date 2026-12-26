import { BUILT, composer, entries, expect, test, TODAY } from "./app";

/** Everything in the app's databases, and in `localStorage`, as text. */
const everythingStored = async () => {
  const answer = <A>(request: IDBRequest<A>) =>
    new Promise<A>((resolve) => (request.onsuccess = () => resolve(request.result)));
  const show = (_: string, value: unknown) =>
    value instanceof Uint8Array ? new TextDecoder("latin1").decode(value) : value;
  const found: unknown[] = [{ ...localStorage }];
  for (const { name } of await indexedDB.databases()) {
    const database = await answer(indexedDB.open(name as string));
    for (const store of database.objectStoreNames) {
      found.push(await answer(database.transaction(store).objectStore(store).getAll()));
    }
    database.close();
  }
  return JSON.stringify(found, show);
};

test("the built app stores notes, but nothing of them in the clear", async ({ page }) => {
  await page.goto(`${BUILT}/?date=${TODAY}`);
  await composer(page).pressSequentially("precious");
  await page.reload();
  await expect(entries(page)).toHaveText("precious");
  const stored = await page.evaluate(everythingStored);
  // The day's name is not in the clear either.
  expect(stored).toContain("wrappedKey");
  expect(stored).toContain("ciphertext");
  expect(stored).not.toContain("precious");
  expect(stored).not.toContain(TODAY);
});
