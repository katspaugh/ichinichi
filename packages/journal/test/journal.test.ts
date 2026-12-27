import { Context, Effect, Fiber, Layer, Stream, type Scope } from "effect";
import {
  JournalCrypto,
  KeyId,
  RecordStore,
} from "@ichinichi/contracts";
import { encodeNote, parseDay, type Day, type Note, type Weather } from "@ichinichi/core";
import {
  FakeCrypto,
  makeMemoryServer,
  MemoryRecordStore,
  runTest,
  type MemoryServer,
} from "@ichinichi/testing";
import { describe, expect, it, vi } from "vitest";
import { Journal, layer } from "../src/index";
import { makeDevice, today, type Device } from "./devices";

const sun: Weather = { icon: "sun", temperatureHigh: 4, temperatureLow: -2, unit: "C", city: "Berlin" };

const withDevices = <E>(
  body: (context: {
    phone: Device;
    laptop: Device;
    server: MemoryServer;
    settle: Effect.Effect<void, unknown>;
  }) => Effect.Effect<void, E, Scope.Scope>,
) =>
  runTest(
    Effect.gen(function* () {
      const server = yield* makeMemoryServer;
      const phone = yield* makeDevice(server);
      const laptop = yield* makeDevice(server);
      const settle = Effect.gen(function* () {
        for (let round = 0; round < 4; round++) {
          yield* phone.sync;
          yield* laptop.sync;
        }
        expect(yield* phone.blocks).toEqual(yield* laptop.blocks);
        expect(yield* phone.store.listPending).toEqual([]);
        expect(yield* laptop.store.listPending).toEqual([]);
      });
      yield* body({ phone, laptop, server, settle });
    }),
  );

const test = (title: string, body: Parameters<typeof withDevices>[0]) =>
  it(title, () => withDevices(body));

describe("one device", () => {
  test("reads back what was written, with no server involved", Effect.fnUntraced(function* ({ phone, server }) {
    server.setOnline(false);
    yield* phone.type("<p>hello</p>");
    expect(yield* phone.blocks).toEqual(["<p>hello</p>"]);
    expect(yield* phone.journal.days).toEqual([{ day: today, sectionTypes: [] }]);
  }));

  test("removes the day once its text is cleared", Effect.fnUntraced(function* ({ phone }) {
    yield* phone.type("<p>hello</p>");
    yield* phone.type("<p><br></p>");
    expect(yield* phone.blocks).toBeNull();
    expect(yield* phone.journal.days).toEqual([]);
  }));

  test("can restore a deleted note, also on another device", Effect.fnUntraced(function* ({ phone, laptop, settle }) {
    yield* phone.type("hello");
    expect(yield* phone.journal.removed(today)).toBeNull();
    yield* phone.type("");
    yield* settle;
    const text = yield* laptop.journal.removed(today);
    expect(text).toEqual(["hello"]);
    yield* laptop.type(...(text ?? []));
    yield* settle;
    expect(yield* phone.blocks).toEqual(["hello"]);
    expect(yield* phone.journal.removed(today)).toBeNull();
  }));

  describe("a note that is deleted step by step", () => {
    const steps = Effect.fnUntraced(function* ({ type, journal }: Device, ...texts: string[][]) {
      for (const blocks of texts) yield* type(...blocks);
      return yield* journal.removed(today);
    });
    const letters = [["<p>a <b>bc</b></p>"], ["<p>a <b>b</b></p>"], ["<p>a&nbsp;</p>"], ["<p>a</p>"], []];

    test("comes back whole, also on another device", Effect.fnUntraced(function* ({ phone, laptop, settle }) {
      expect(yield* steps(phone, ...letters)).toEqual(letters[0]);
      yield* settle;
      expect(yield* laptop.journal.removed(today)).toEqual(letters[0]);
    }));

    test("comes back with its image and all of its lines", Effect.fnUntraced(function* ({ phone }) {
      const whole = ["<p>ab</p>", '<p><img data-image-id="i"></p>', "<p>c</p>"];
      expect(
        yield* steps(phone, whole, whole.slice(0, 2), ["<p>ab</p>", "<p><br></p>"], ["<p>ab</p>"], ["<p>a</p>"], []),
      ).toEqual(whole);
    }));

    test("comes back as it was at the end if most of it was cleared at once", Effect.fnUntraced(function* ({ phone }) {
      expect(yield* steps(phone, ["<p>secret, helloo</p>"], ["<p>secret, hello</p>"], [])).toEqual([
        "<p>secret, hello</p>",
      ]);
    }));

    test("comes back as it was before the last text was added", Effect.fnUntraced(function* ({ phone }) {
      expect(yield* steps(phone, ["abcdef"], ["ab"], ["abx"], ["ab"], ["a"], [])).toEqual(["abx"]);
      // What was written after a deletion replaces the old text for good.
      expect(yield* steps(phone, ["y"], [])).toEqual(["y"]);
    }));

    test("begins anew after a pause, and text that somebody else changed", Effect.fnUntraced(function* ({ phone, laptop, settle }) {
      const now = Date.now();
      const later = vi.spyOn(Date, "now");
      yield* Effect.addFinalizer(() => Effect.sync(() => later.mockRestore()));
      yield* steps(phone, ["abcdef"], ["abcd"]);
      later.mockReturnValue(now + 70_000);
      expect(yield* steps(phone, ["ab"], ["a"], [])).toEqual(["abcd"]);

      yield* steps(phone, ["<p>one</p>", "<p>two</p>"], ["<p>one</p>"]);
      yield* settle;
      yield* laptop.type("<p>one, theirs</p>");
      yield* settle;
      expect(yield* steps(phone, ["<p>one</p>"], ["<p>o</p>"], [])).toEqual(["<p>one, theirs</p>"]);
    }));

    test("is not mixed up with another day", Effect.fnUntraced(function* ({ phone }) {
      const yesterday = parseDay("25-12-2026") as Day;
      yield* steps(phone, ["abcdef"], ["a"]);
      const other = yield* phone.journal.write(yesterday, { blocks: ["a"] }, null);
      yield* phone.journal.write(yesterday, { blocks: [] }, other);
      expect(yield* phone.journal.removed(yesterday)).toEqual(["a"]);
    }));

    test("never has the removed text stored while something is left", Effect.fnUntraced(function* ({ phone }) {
      yield* steps(phone, ["abcdef"], ["abc"], ["a"]);
      const { recordId, local } = yield* phone.record;
      if (!local) throw new Error("Nothing is stored");
      expect(yield* phone.crypto.open(recordId, local)).not.toContain("ab");
    }));
  });

  test("returns every note for search, but not deleted ones", Effect.fnUntraced(function* ({ phone }) {
    const yesterday = parseDay("25-12-2026") as Day;
    yield* phone.type("today");
    yield* phone.journal.write(yesterday, { blocks: ["gone"] }, null);
    yield* phone.journal.write(yesterday, { blocks: [] }, yield* phone.journal.read(yesterday));
    expect((yield* phone.journal.notes).map((note) => note.blocks)).toEqual([["today"]]);
  }));

  test("keeps weather when only the text changes, and clears it when asked", Effect.fnUntraced(function* ({ phone: { journal } }) {
    const first = yield* journal.write(today, { blocks: ["a"], weather: sun }, null);
    const second = yield* journal.write(today, { blocks: ["b"] }, first);
    expect(second.weather).toEqual(sun);
    expect((yield* journal.write(today, { weather: null }, second)).weather).toBeNull();
  }));

  test("does not write when nothing changed", Effect.fnUntraced(function* ({ phone }) {
    const first = yield* phone.type("a");
    expect(yield* phone.type("a")).toEqual(first);
  }));

  test("merges two tabs that started from the same text", Effect.fnUntraced(function* ({ phone }) {
    const start = yield* phone.type("a", "b");
    yield* Effect.all(
      [
        phone.journal.write(today, { blocks: ["a1", "b"] }, start),
        phone.journal.write(today, { blocks: ["a", "b2"] }, start),
      ],
      { concurrency: "unbounded" },
    );
    expect(yield* phone.blocks).toEqual(["a1", "b2"]);
  }));

  test("will not write over a note it cannot read", Effect.fnUntraced(function* ({ phone }) {
    yield* phone.type("a");
    const record = yield* phone.record;
    if (!record.local) throw new Error("no local version");
    const foreign = { ...record.local, keyId: KeyId.make("other") };
    yield* phone.store.writeLocal(record.recordId, foreign, record.revision);
    const error = yield* Effect.flip(phone.journal.write(today, { blocks: ["b"] }, null));
    expect(error._tag).toBe("UnknownKey");
    expect((yield* phone.record).local).toEqual(foreign);
  }));
});

describe("two devices", () => {
  test("keeps both notes written offline for the same day, once", Effect.fnUntraced(function* ({ phone, laptop, server, settle }) {
    yield* phone.type("phone");
    yield* laptop.type("laptop");
    yield* settle;
    expect(yield* phone.blocks).toEqual(["laptop", "phone"]);
    const kept = [...phone.events, ...laptop.events].filter(({ _tag }) => _tag === "KeptBoth");
    expect(kept).toHaveLength(1);

    const pushes = server.seen.length;
    yield* settle;
    expect(server.seen).toHaveLength(pushes);
    expect(yield* phone.blocks).toEqual(["laptop", "phone"]);
  }));

  test("combines edits to different paragraphs", Effect.fnUntraced(function* ({ phone, laptop, settle }) {
    yield* phone.type("a", "b");
    yield* settle;
    yield* phone.type("a1", "b");
    yield* laptop.type("a", "b2");
    yield* settle;
    expect(yield* phone.blocks).toEqual(["a1", "b2"]);
  }));

  test("keeps an edit when the other device deleted the note", Effect.fnUntraced(function* ({ phone, laptop, settle }) {
    yield* phone.type("a");
    yield* settle;
    yield* phone.type("");
    yield* laptop.type("a, and more");
    yield* settle;
    expect(yield* phone.blocks).toEqual(["a, and more"]);
  }));

  test("does not repeat text when a reply is lost and typing continues", Effect.fnUntraced(function* ({ phone, laptop, server, settle }) {
    server.loseNextReply();
    yield* phone.type("Hel");
    yield* phone.sync;
    yield* phone.type("Hello");
    yield* settle;
    expect(yield* laptop.blocks).toEqual(["Hello"]);
  }));

  test("merges a server version that arrives while the editor is open", Effect.fnUntraced(function* ({ phone, laptop, settle }) {
    yield* phone.type("a", "b");
    yield* settle;
    const opened = yield* phone.journal.read(today);
    yield* laptop.type("a", "b", "from laptop");
    yield* settle;
    yield* phone.journal.write(today, { blocks: ["a edited", "b"] }, opened);
    expect(yield* phone.blocks).toEqual(["a edited", "b", "from laptop"]);
  }));

  test("works offline and catches up later", Effect.fnUntraced(function* ({ phone, laptop, server, settle }) {
    server.setOnline(false);
    yield* phone.type("offline");
    yield* phone.sync;
    expect(yield* phone.blocks).toEqual(["offline"]);
    server.setOnline(true);
    yield* settle;
    expect(yield* laptop.blocks).toEqual(["offline"]);
  }));
});

it("reports damaged records instead of letting their days vanish", () =>
  runTest(
    Effect.gen(function* () {
      const services = yield* Layer.build(
        Layer.mergeAll(MemoryRecordStore.layer, FakeCrypto.layer()),
      );
      const store = Context.get(services, RecordStore);
      const withDamage = Layer.succeed(RecordStore, {
        ...store,
        damaged: Effect.succeed(["damaged-row"]),
      });
      const journal = Context.get(
        yield* Layer.build(
          layer.pipe(Layer.provide(Layer.merge(Layer.succeedContext(services), withDamage))),
        ),
        Journal,
      );
      const told = yield* journal.events.pipe(
        Stream.filter((event) => event._tag === "Problem"),
        Stream.runHead,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* journal.write(today, { blocks: ["healthy"] }, null);
      expect(yield* journal.days).toHaveLength(1);
      expect(yield* Fiber.join(told)).toMatchObject({
        value: { error: { _tag: "StoreDamaged", id: "damaged-row" } },
      });
    }),
  ));

it("reports a merge that was left over from the last run", () =>
  runTest(
    Effect.gen(function* () {
      const services = yield* Layer.build(
        Layer.mergeAll(MemoryRecordStore.layer, FakeCrypto.layer()),
      );
      const store = Context.get(services, RecordStore);
      const crypto = Context.get(services, JournalCrypto);
      const recordId = yield* crypto.recordIdFor(`note:${today}`);
      const sealed = (writer: string) =>
        crypto.seal(
          recordId,
          encodeNote({
            day: today,
            version: { [writer]: 1 },
            blocks: [writer],
            weather: null,
            updatedAt: "2026-12-26T10:00:00.000Z",
          }),
        );
      yield* store.writeLocal(recordId, yield* sealed("phone"), 0);
      yield* store.receive([{ recordId, seq: 1, envelope: yield* sealed("laptop") }]);

      const journal = Context.get(
        yield* Layer.build(layer.pipe(Layer.provide(Layer.succeedContext(services)))),
        Journal,
      );
      const told = yield* journal.events.pipe(
        Stream.filter((event) => event._tag === "KeptBoth"),
        Stream.runHead,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* journal.absorb;
      expect(yield* Fiber.join(told)).toMatchObject({ value: { _tag: "KeptBoth", day: today } });
      expect((yield* journal.read(today))?.blocks).toEqual(["laptop", "phone"]);
    }),
  ));

describe("a faulty or hostile server", () => {
  for (const [title, change, error] of [
    ["sealed with an unknown key", { keyId: KeyId.make("other") }, "UnknownKey"],
    ["written by a newer app", { v: 2 }, "NewerEnvelope"],
    ["damaged", { ciphertext: Uint8Array.of(1) }, "Tampered"],
  ] as const) {
    test(`keeps local text when the server version is ${title}`, Effect.fnUntraced(function* ({ phone }) {
      yield* phone.type("mine");
      const { recordId, local } = yield* phone.record;
      if (!local) throw new Error("no local version");
      yield* phone.store.receive([{ recordId, seq: 1, envelope: { ...local, ...change } }]);
      yield* phone.journal.absorb;
      expect(yield* phone.blocks).toEqual(["mine"]);
      expect((yield* phone.record).incoming?.seq).toBe(1);
      yield* Effect.sleep("10 millis");
      expect(phone.events).toContainEqual({
        _tag: "Problem",
        error: expect.objectContaining({ _tag: error }),
      });
    }));
  }

  test("cannot replay an old version as new", Effect.fnUntraced(function* ({ phone, settle }) {
    yield* phone.type("old");
    yield* settle;
    const old = (yield* phone.record).base;
    if (!old) throw new Error("not synced");
    yield* phone.type("new");
    yield* settle;
    yield* phone.store.receive([{ ...old, seq: 99 }]);
    yield* phone.journal.absorb;
    expect(yield* phone.blocks).toEqual(["new"]);
    yield* Effect.sleep("10 millis");
    expect(phone.events).toContainEqual({
      _tag: "Problem",
      error: expect.objectContaining({ _tag: "RolledBack" }),
    });
  }));

  test("cannot pass off a separate branch as a deletion", Effect.fnUntraced(function* ({ phone, settle }) {
    yield* phone.type("shared", "only on the phone");
    yield* settle;
    // A device that was never shown the phone's version wrote this one.
    const { recordId } = yield* phone.record;
    const branch: Note = {
      day: today,
      version: { tablet: 40 },
      blocks: ["shared", "only on the tablet"],
      weather: null,
      updatedAt: "2026-12-26T10:00:00.000Z",
    };
    const envelope = yield* phone.crypto.seal(recordId, encodeNote(branch));
    yield* phone.store.receive([{ recordId, seq: 99, envelope }]);
    yield* phone.journal.absorb;
    const blocks = yield* phone.blocks;
    expect(blocks).toContain("only on the phone");
    expect(blocks).toContain("only on the tablet");
  }));

  test("sees no note text or dates in the clear", Effect.fnUntraced(function* ({ phone, server, settle }) {
    yield* phone.type("a");
    yield* settle;
    expect(server.seen).toHaveLength(1);
    // The fake crypto is readable on purpose; the crypto package repeats this for real.
    expect(Object.keys(server.seen[0] as object).sort()).toEqual([
      "baseSeq",
      "envelope",
      "journalId",
      "recordId",
    ]);
  }));
});
