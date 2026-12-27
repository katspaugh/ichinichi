/** What the old app stores for a journal. Without an account its id is `local`. */
export async function installOldNotes(rows: ReadonlyArray<object>, id = "local") {
  const request = indexedDB.open(`rxdb-dexie-ichinichi-${id}--1--notes`, 10);
  request.onupgradeneeded = () => {
    const docs = request.result.createObjectStore("docs", { keyPath: "date" });
    for (const row of rows) docs.put(row);
  };
  await new Promise((resolve, reject) => {
    request.onsuccess = resolve;
    request.onerror = reject;
  });
  request.result.close();
}

export const oldNote = (date: string, content: unknown) => ({
  date,
  content,
  updatedAt: "2026-03-01T10:00:00.000Z",
  isDeleted: false,
});
