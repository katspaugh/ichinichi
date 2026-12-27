import { Effect, Redacted } from "effect";
import { runTest } from "@ichinichi/testing";
import { describe, expect, it } from "vitest";
import { readOnlyFetch } from "../src/cloud";
import { readCloud, readDevice } from "../src/reader";
import {
  CLOUD_PASSWORD,
  EMAIL,
  golden,
  installDevice,
  installServer,
  SERVER,
  type Golden,
} from "./oldApp";

const read = (password = CLOUD_PASSWORD, keys = new Map()) =>
  readCloud(SERVER, EMAIL, Redacted.make(password), keys);

const account = (change: (cloud: Golden["cloud"]) => void = () => {}) => {
  const { cloud } = golden();
  change(cloud);
  return cloud;
};

const imageOf = (cloud: Golden["cloud"], name: string, isDown?: (path: string) => boolean) => {
  installServer(cloud, isDown);
  return Effect.flatMap(read(), ({ images }) => images.find((image) => image.name === name)!.bytes);
};

describe("an old account", () => {
  it("gives its notes, deleted ones included", async () => {
    installServer(account());
    const { id, notes, unreadNotes } = await runTest(read());
    expect(id).toBe(account().userId);
    // Their key is lost. The old app skipped such rows without a word.
    expect(unreadNotes).toEqual([
      { date: "23-03-2026", reason: "NoKey", place: "cloud" },
      { date: "25-03-2026", reason: "NoKey", place: "cloud" },
    ]);
    expect(notes.map(({ day, isDeleted, place }) => [day, isDeleted, place])).toEqual([
      ["21-03-2026", false, "cloud"],
      ["22-03-2026", true, "cloud"],
      ["24-03-2026", false, "cloud"],
    ]);
    expect(notes[0].blocks[0]).toBe("<p>from the cloud</p>");
    expect(notes[0].weather?.city).toBe("Köln");
  });

  it.each(["c.png", "d.png"])("gives %s, one per way of storing files", async (name) => {
    const bytes = await runTest(imageOf(account(), name));
    expect(Buffer.from(bytes).toString("latin1").at(-1)).toBe(name[0].toUpperCase());
  });

  it("gives an image from before encryption", async () => {
    const cloud = account((old) => {
      const { userId } = old;
      old.images[1] = {
        ...old.images[1],
        nonce: null,
        key_id: null,
        sha256: null,
        ciphertext_path: null,
        storage_path: `${userId}/d.jpg`,
      };
      old.files = { [`${userId}/d.jpg`]: Buffer.from("plain").toString("base64") };
    });
    expect(Buffer.from(await runTest(imageOf(cloud, "d.png"))).toString()).toBe("plain");
  });

  it("reads past the server's limit of rows", async () => {
    const cloud = account((old) => {
      const [note] = old.notes;
      old.notes = Array.from({ length: 7 }, (_, i) => ({ ...note, date: `0${i + 1}-01-2026` }));
    });
    installServer(cloud);
    expect((await runTest(read())).notes).toHaveLength(7);
  });

  it("asks only for the user's own rows", async () => {
    installServer(
      account((old) => old.notes.push({ ...old.notes[0], date: "01-01-2026", user_id: "other" })),
    );
    expect((await runTest(read())).notes).toHaveLength(3);
  });

  it("goes by `deleted` where `_deleted` does not exist yet", async () => {
    installServer(
      account((old) => {
        delete old.notes[0]._deleted;
        old.notes[0].deleted = true;
      }),
    );
    expect((await runTest(read())).notes[0].isDeleted).toBe(true);
  });
});

describe("keys", () => {
  it("lists notes whose key the password does not open", async () => {
    installServer(account((old) => void (old.keyrings.length = 0)));
    const { notes, unreadNotes } = await runTest(read());
    expect(notes).toEqual([]);
    expect(unreadNotes.map(({ date, reason }) => [date, reason])).toEqual([
      ["21-03-2026", "NoKey"],
      ["22-03-2026", "NoKey"],
      ["23-03-2026", "NoKey"],
      ["24-03-2026", "NoKey"],
      ["25-03-2026", "NoKey"],
    ]);
  });

  it("opens them with a key from this device", async () => {
    await installDevice(golden());
    const { keys } = await runTest(readDevice());
    installServer(account((old) => void (old.keyrings.length = 0)));
    const { notes } = await runTest(read(CLOUD_PASSWORD, new Map(keys)));
    expect(notes.map(({ day }) => day)).toEqual(["21-03-2026", "22-03-2026", "24-03-2026"]);
  });
});

describe("failures", () => {
  it.each<[string, (cloud: Golden["cloud"]) => void, string]>([
    ["is lost", (old) => void (old.files = {}), "Missing"],
    ["is not the one the row describes", (old) => void (old.images[0].sha256 = "00"), "Damaged"],
    [
      "was altered",
      (old) => {
        const path = Object.keys(old.files).find((name) => name.endsWith(".enc"))!;
        const file = JSON.parse(Buffer.from(old.files[path], "base64").toString());
        file.ciphertext = `AAAA${file.ciphertext.slice(4)}`;
        old.files[path] = Buffer.from(JSON.stringify(file)).toString("base64");
      },
      "Damaged",
    ],
  ])("an image that %s", async (_name, change, reason) => {
    expect(await runTest(Effect.flip(imageOf(account(change), "c.png")))).toMatchObject({ reason });
  });

  it("an image the server does not answer for", async () => {
    const image = imageOf(account(), "c.png", (path) => path.startsWith("/storage"));
    expect(await runTest(Effect.flip(image))).toMatchObject({ reason: "Unreachable" });
  });

  it("damaged rows are listed", async () => {
    installServer(
      account((old) => {
        old.notes[0].nonce = 5;
        old.images[0] = { id: old.images[0].id, user_id: old.userId };
      }),
    );
    const { notes, unreadNotes, images } = await runTest(read());
    expect(unreadNotes).toContainEqual({ date: "21-03-2026", reason: "Damaged", place: "cloud" });
    expect(notes).toHaveLength(2);
    const reasons = images.map(({ bytes }) => runTest(Effect.result(bytes)));
    expect(await Promise.all(reasons)).toMatchObject([
      { failure: { reason: "Damaged" } },
      { _tag: "Success" },
    ]);
  });

  it("a wrong password", async () => {
    installServer(account());
    expect(await runTest(Effect.flip(read("wrong")))).toMatchObject({ _tag: "WrongSignIn" });
  });

  it.each(["/auth/v1/token", "/rest/v1/user_keyrings"])(
    "no answer from %s",
    async (path) => {
      installServer(account(), (asked) => asked === path);
      const outcome = Effect.timeout(Effect.flip(read()), "30 seconds");
      expect(await Effect.runPromise(outcome)).toMatchObject({ _tag: "Offline" });
    },
    30_000,
  );
});

describe("read-only", () => {
  it("sends nothing but GET requests after signing in", async () => {
    const { refused, requests } = installServer(account());
    const { images } = await runTest(read());
    for (const { bytes } of images) await runTest(bytes);
    expect(refused).toEqual([]);
    expect(requests.filter((one) => !one.startsWith("GET "))).toEqual(["POST /auth/v1/token"]);
    expect(requests.length).toBeGreaterThan(8);
  });

  it("refuses other uses of the sign-in address, such as renewing a session", async () => {
    const { requests } = installServer(account());
    const url = `${SERVER.url}/auth/v1/token?grant_type=refresh_token`;
    await expect(readOnlyFetch(url, { method: "POST" })).rejects.toThrow("Refused");
    expect(requests).toEqual([]);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("refuses to send %s at all", async (method) => {
    const { requests } = installServer(account());
    await expect(readOnlyFetch(`${SERVER.url}/rest/v1/notes`, { method })).rejects.toThrow(
      "Refused",
    );
    await expect(
      readOnlyFetch(`${SERVER.url}/storage/v1/object/note-images/a`, { method }),
    ).rejects.toThrow("Refused");
    expect(requests).toEqual([]);
  });
});
