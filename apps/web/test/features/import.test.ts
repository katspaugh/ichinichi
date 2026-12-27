// @vitest-environment jsdom
import { Offline, StoreFull } from "@ichinichi/contracts";
import { parseDay, type Day } from "@ichinichi/core";
import {
  loadReader,
  type OldDevice,
  type OldJournal,
  type OldNote,
  type Report,
  type WrongSignIn,
} from "@ichinichi/legacy-import";
import { Effect, Redacted } from "effect";
import { describe, expect, it } from "vitest";
import {
  choicesOf,
  chosenJournals,
  found,
  machine as machineAfter,
  type Choosing,
  type ImportEvent,
  type ImportState,
} from "../../src/features/import/machine";
import { describe as explain, textOf } from "../../src/features/import/texts";

/** As in a browser where the offer was answered. */
const machine = machineAfter("Settled");
const { WrongSignIn: Wrong } = await loadReader();
const day = parseDay("01-03-2026") as Day;
const password = Redacted.make("secret");
const signIn = { email: "a@example.com", password };
const journal = (more: Partial<OldJournal> = {}): OldJournal => ({
  id: "local",
  notes: [],
  images: [],
  unreadNotes: [{ date: day, reason: "NoKey", place: "device" }],
  unreadDatabases: [],
  ...more,
});
const device = (isLocked = false, journals = [journal()]): OldDevice => ({
  journals,
  isLocked,
  keys: new Map(),
});
const report: Report = {
  imported: [day],
  alreadyImported: [],
  keptBoth: [],
  deleted: [],
  newImages: 0,
  problems: [],
};

const run = ({ initial, transition }: typeof machine, events: ImportEvent[]) =>
  events.reduce<ReturnType<typeof transition>>(
    ([state], event) => transition(state, event),
    initial,
  );
const after = (...events: ImportEvent[]) => run(machine, events);
const opened = (found: OldDevice | null = device()): ImportEvent[] => [
  { _tag: "Opened" },
  { _tag: "DeviceRead", device: found },
];

describe("the import", () => {
  it("looks at this device when it is opened", () => {
    expect(after({ _tag: "Opened" })).toEqual([
      { _tag: "Looking" },
      [{ _tag: "ReadDevice", key: "read", password: null }],
    ]);
  });

  it("offers the account when the device cannot be read", () => {
    const next = (event: ImportEvent) => after({ _tag: "Opened" }, event)[0];
    const nothing = { _tag: "Choosing", device: null };
    expect(next({ _tag: "DeviceRead", device: null })).toMatchObject({ ...nothing, problem: null });
    expect(next({ _tag: "StepCrashed" })).toMatchObject({ ...nothing, problem: "Crashed" });
  });

  it("copies the device and the account together", () => {
    const cloud = journal({ id: "account" });
    const [state, commands] = after(
      ...opened(),
      { _tag: "SignInAsked", signIn },
      { _tag: "SignedIn", cloud },
      { _tag: "ImportAsked" },
    );
    expect(state._tag).toBe("Importing");
    expect(commands).toContainEqual({ _tag: "Import", journals: [journal(), cloud] });
  });

  it("does one thing at a time", () => {
    const busy = after(...opened(device(true)), { _tag: "SignInAsked", signIn })[0];
    for (const event of [
      { _tag: "SignInAsked", signIn },
      { _tag: "UnlockAsked", password },
      { _tag: "ImportAsked" },
    ] as const) {
      expect(machine.transition(busy, event)).toEqual([busy]);
    }
  });

  it("does not start with nothing to copy", () => {
    const [state, commands] = after(...opened(device(false, [])), { _tag: "ImportAsked" });
    expect(state._tag).toBe("Choosing");
    expect(commands).toBeUndefined();
  });

  it("says why signing in or unlocking failed, and lets the user try again", () => {
    const failed = (error: WrongSignIn | Offline) =>
      after(...opened(), { _tag: "SignInAsked", signIn }, { _tag: "SignInFailed", error })[0];
    expect(failed(new Wrong())).toMatchObject({ busy: null, problem: "WrongSignIn" });
    expect(failed(new Offline())).toMatchObject({ busy: null, problem: "Offline" });
    const locked = [
      ...opened(device(true)),
      { _tag: "UnlockAsked", password },
      { _tag: "DeviceRead", device: device(true) },
    ] satisfies ImportEvent[];
    expect(after(...locked)[0]).toMatchObject({ busy: null, problem: "WrongLocalPassword" });
    expect(
      after(
        ...locked,
        { _tag: "UnlockAsked", password },
        { _tag: "DeviceRead", device: device() },
      )[0],
    ).toMatchObject({ busy: null, problem: null, device: { isLocked: false } });
  });

  it("does not call the password wrong when the device could not be read", () => {
    const state = after(
      ...opened(device(true)),
      { _tag: "UnlockAsked", password },
      { _tag: "DeviceRead", device: null },
    )[0];
    expect(state).toMatchObject({ busy: null, problem: "DeviceNotRead", device: device(true) });
  });

  it("asks to sign in again if the unlocked keys may open more of the account", () => {
    const unlocked = (cloud: OldJournal) =>
      after(
        ...opened(device(true)),
        { _tag: "SignInAsked", signIn },
        { _tag: "SignedIn", cloud },
        { _tag: "UnlockAsked", password },
        { _tag: "DeviceRead", device: device() },
      )[0] as Choosing;
    expect(unlocked(journal()).cloud).toBeNull();
    expect(unlocked(journal({ unreadNotes: [] })).cloud).not.toBeNull();
  });

  it("cannot be closed while it copies, and always ends", () => {
    const importing = after(...opened(), { _tag: "ImportAsked" })[0];
    expect(machine.transition(importing, { _tag: "Closed" })).toEqual([importing]);
    const progress = { done: 1, total: 2 };
    expect(machine.transition(importing, { _tag: "Progressed", progress })[0]).toMatchObject({
      progress,
    });
    const [finished] = machine.transition(importing, { _tag: "Imported", report });
    expect(finished).toEqual({ _tag: "Finished", report, leftOut: [], isAll: true });
    const [crashed] = machine.transition(importing, { _tag: "StepCrashed" });
    expect(crashed).toEqual({ _tag: "Crashed" });
    for (const state of [finished, crashed]) {
      expect(machine.transition(state, { _tag: "Closed" })).toEqual([{ _tag: "Closed" }]);
    }
  });

  it("never keeps a password in its state", () => {
    const states: ImportState[] = [
      after(...opened(device(true)), { _tag: "UnlockAsked", password })[0],
      after(...opened(), { _tag: "SignInAsked", signIn })[0],
    ];
    for (const state of states) {
      expect(state).toMatchObject({ _tag: "Choosing" });
      expect(JSON.stringify(state)).not.toMatch(/password|example\.com/);
    }
  });

  it("ignores an answer that comes after it was closed", () => {
    expect(after({ _tag: "Opened" }, { _tag: "Closed" }, opened()[1])[0]).toEqual({
      _tag: "Closed",
    });
  });
});

describe("the offer at the first start", () => {
  const start = (...events: ImportEvent[]) => run(machineAfter(null), events);
  const drawn: ImportEvent = { _tag: "Drawn" };
  const traces = (hasSignedIn: boolean): ImportEvent => ({
    _tag: "TracesFound",
    traces: { hasSignedIn },
  });
  const read = (found: OldDevice | null): ImportEvent => ({ _tag: "DeviceRead", device: found });
  const nothing = journal({ unreadNotes: [] });
  const closed = { _tag: "Closed" };
  const remember = (mark: "Settled" | "DeviceCopied" | "Begun") => ({ _tag: "Remember", mark });

  it("does nothing before the app is drawn, and then looks for the old app once", () => {
    const [idle, commands] = start();
    expect(commands).toBeUndefined();
    const [searching, first] = machine.transition(idle, drawn);
    expect(first).toEqual([{ _tag: "FindTraces" }]);
    expect(machine.transition(searching, drawn)).toEqual([searching]);
  });

  it("never looks again in a browser where it was answered", () => {
    expect(after(drawn)).toEqual([closed]);
  });

  it("reads nothing where the old app was never used", () => {
    expect(start(drawn, { _tag: "TracesFound", traces: null })).toEqual([closed]);
  });

  it("reads the device before it says anything, and then offers its notes", () => {
    const [reading, commands] = start(drawn, traces(false));
    expect(reading._tag).toBe("Reading");
    expect(commands).toEqual([{ _tag: "ReadDevice", key: "read", password: null }]);
    expect(machine.transition(reading, read(device()))[0]).toMatchObject({
      _tag: "Choosing",
      device: device(),
      offer: "Notes",
    });
  });

  it("offers nothing if there is nothing, and nobody had an account", () => {
    for (const found of [device(false, []), device(false, [nothing]), null]) {
      expect(start(drawn, traces(false), read(found))).toEqual([closed]);
    }
  });

  it("offers the account of somebody who had one, if this device has no notes", () => {
    const empty = [device(false, []), device(false, [nothing]), null];
    for (const found of empty) {
      const [state] = start(drawn, traces(true), read(found));
      expect(state).toMatchObject({ _tag: "Choosing", offer: "Account" });
    }
    // The old app made this journal for an account. It is empty, as before the first sync.
    const theirs = device(false, [journal({ id: "u", unreadNotes: [] })]);
    const [state] = start(drawn, traces(false), read(theirs));
    expect(state).toMatchObject({ _tag: "Choosing", offer: "Account" });
  });

  it("is quiet if it fails, and tries again at the next start", () => {
    const crashed: ImportEvent = { _tag: "StepCrashed" };
    expect(start(drawn, crashed)).toEqual([closed]);
    expect(start(drawn, traces(true), crashed)).toEqual([closed]);
  });

  it("gives way when the user opens the import in the settings meanwhile", () => {
    const opened: ImportEvent = { _tag: "Opened" };
    const readDevice = { _tag: "ReadDevice", key: "read", password: null };
    for (const events of [[], [drawn]]) {
      expect(start(...events, opened)).toEqual([{ _tag: "Looking" }, [readDevice]]);
    }
    // What was found meanwhile starts nothing.
    expect(start(drawn, opened, traces(true))).toEqual([{ _tag: "Looking" }]);
    // The device is being read already.
    expect(start(drawn, traces(true), opened)).toEqual([{ _tag: "Looking" }]);
    const [state] = start(drawn, traces(true), opened, read(device(false, [])));
    expect(state).toMatchObject({ _tag: "Choosing", offer: null });
  });

  it("remembers Not now, but not that somebody only closed it", () => {
    const offered = [drawn, traces(false), read(device())];
    expect(start(...offered, { _tag: "Declined" })).toEqual([closed, [remember("Settled")]]);
    expect(start(...offered, { _tag: "Closed" })).toEqual([closed]);
    // The same in the settings.
    expect(after(...opened(), { _tag: "Declined" })).toEqual([closed, [remember("Settled")]]);
  });

  it("remembers an import once it is finished, and forgets while it runs", () => {
    const [importing, begin] = after(...opened(), { _tag: "ImportAsked" });
    expect(begin?.[0]).toEqual(remember("Begun"));
    expect(machine.transition(importing, { _tag: "Declined" })).toEqual([importing]);
    const [finished, end] = machine.transition(importing, { _tag: "Imported", report });
    expect(end).toEqual([remember("DeviceCopied")]);
    expect(machine.transition(finished, { _tag: "Closed" })).toEqual([closed]);
    expect(machine.transition(importing, { _tag: "StepCrashed" })).toEqual([{ _tag: "Crashed" }]);
  });
});

describe("the notes of an old account that has just signed in", () => {
  const cloud = journal({ id: "me", unreadNotes: [] });
  const arrived = (found: OldDevice | null, notes = cloud): ImportEvent => ({
    _tag: "Arrived",
    device: found,
    cloud: notes,
  });
  const withNote = journal({ id: "me" });

  it("are copied without a question, with those written here before the account", () => {
    const [state, commands] = after(arrived(device(), withNote));
    expect(state).toMatchObject({ _tag: "Importing", leftOut: [] });
    expect(commands).toEqual([
      { _tag: "Remember", mark: "Begun" },
      { _tag: "Import", journals: [...device().journals, withNote] },
    ]);
  });

  it("are copied in place of the offer, whatever that was doing", () => {
    for (const before of [[], [{ _tag: "Opened" }], opened()] as const) {
      expect(after(...before, arrived(null, withNote))[0]._tag).toBe("Importing");
    }
    const [importing] = after(...opened(), { _tag: "ImportAsked" });
    expect(machine.transition(importing, arrived(null, withNote))).toEqual([importing]);
  });

  it("wait for an answer if there are locked notes, or notes of another account", () => {
    const theirs = device(false, [journal({ id: "someone else" })]);
    for (const found of [device(true), theirs]) {
      const [state, commands] = after(arrived(found, withNote));
      expect(state).toMatchObject({ _tag: "Choosing", cloud: withNote, account: "me", offer: null });
      expect(commands).toBeUndefined();
      const chosen = chosenJournals(state as Choosing).map(({ id }) => id);
      expect(chosen).not.toContain("someone else");
    }
  });

  it("are not mentioned if there are none", () => {
    expect(after(arrived(null))).toEqual([
      { _tag: "Closed" },
      [{ _tag: "Remember", mark: "Settled" }],
    ]);
  });
});

describe("an import that did not reach its end", () => {
  const start = (...events: ImportEvent[]) => run(machineAfter("Begun"), events);
  const found = (traces: { hasSignedIn: boolean } | null): ImportEvent[] => [
    { _tag: "Drawn" },
    { _tag: "TracesFound", traces },
  ];

  it("is offered again on a device that the old app was never used on", () => {
    // Somebody had signed in to their old account through the settings.
    for (const traces of [null, { hasSignedIn: false }]) {
      const [reading, commands] = start(...found(traces));
      expect(commands).toEqual([{ _tag: "ReadDevice", key: "read", password: null }]);
      const empty: ImportEvent = { _tag: "DeviceRead", device: device(false, []) };
      expect(machine.transition(reading, empty)[0]).toMatchObject({
        _tag: "Choosing",
        offer: "Account",
      });
    }
  });

  it("is offered with the notes of this device if there are any", () => {
    const [state] = start(...found(null), { _tag: "DeviceRead", device: device() });
    expect(state).toMatchObject({ _tag: "Choosing", offer: "Notes" });
  });

  it("is not finished while something could not be stored or fetched", () => {
    const [importing] = after(...opened(), { _tag: "ImportAsked" });
    const commandsAfter = (problem: Report["problems"][number]) =>
      machine.transition(importing, {
        _tag: "Imported",
        report: { ...report, problems: [problem] },
      })[1];
    const image = { day, id: "i", name: "a.png", hasOtherCopy: false };
    expect(commandsAfter({ _tag: "NoteNotSaved", day, error: new StoreFull() })).toBeUndefined();
    expect(
      commandsAfter({ _tag: "ImageNotRead", ...image, reason: "Unreachable", place: "cloud" }),
    ).toBeUndefined();
    // Another try would not bring this one over either.
    expect(
      commandsAfter({ _tag: "ImageNotRead", ...image, reason: "Damaged", place: "cloud" }),
    ).toEqual([{ _tag: "Remember", mark: "DeviceCopied" }]);
    // This one would come with the account.
    expect(
      commandsAfter({ _tag: "ImageNotRead", ...image, reason: "OnlyInCloud", place: "device" }),
    ).toEqual([{ _tag: "Remember", mark: "Settled" }]);
  });

  it("leaves nothing to copy only if all was there to choose, and chosen", () => {
    const cloud = journal({ id: "me" });
    const markAfter = (...events: ImportEvent[]) => {
      const [importing] = after(...events);
      return machine.transition(importing, { _tag: "Imported", report })[1];
    };
    const arrived = (found: OldDevice | null): ImportEvent => ({ _tag: "Arrived", device: found, cloud });
    const read = (found: OldDevice): ImportEvent[] => [
      { _tag: "Opened" },
      { _tag: "DeviceRead", device: found },
      { _tag: "ImportAsked" },
    ];
    expect(markAfter(arrived(device()))).toEqual([{ _tag: "Remember", mark: "Copied" }]);
    const settled = [{ _tag: "Remember", mark: "Settled" }];
    expect(markAfter(arrived(null))).toEqual(settled);
    expect(markAfter(...read(device(true)))).toEqual(settled);
    // The account that these are from may have more.
    expect(markAfter(...read(device(false, [cloud])))).toEqual(settled);
    const others = device(false, [journal({ id: "someone else" })]);
    expect(markAfter(arrived(others), { _tag: "ImportAsked" })).toEqual(settled);
  });
});

describe("what was found", () => {
  const note = (date: string, more: Partial<OldNote> = {}): OldNote => ({
    day: parseDay(date) as Day,
    blocks: ["<p>a</p>"],
    weather: null,
    updatedAt: 1,
    isDeleted: false,
    place: "device",
    ...more,
  });
  const image = (id: string, isDeleted = false): OldJournal["images"][number] => ({
    id,
    name: "",
    type: "image/png",
    width: 1,
    height: 1,
    date: day,
    isDeleted,
    place: "device",
    bytes: Effect.succeed(new Uint8Array(1)),
  });
  const choosing = (journals: OldJournal[], cloud: OldJournal | null = null): Choosing => ({
    _tag: "Choosing",
    device: device(false, journals),
    cloud,
    account: cloud?.id ?? null,
    busy: null,
    problem: null,
    picked: {},
    offer: null,
  });
  const written = (id: string) => journal({ id, notes: [note("01-03-2026")], unreadNotes: [] });
  const copied = (state: ImportState) => {
    const [, commands = []] = machine.transition(state, { _tag: "ImportAsked" });
    return commands.flatMap((command) =>
      command._tag === "Import" ? command.journals.map(({ id }) => id) : [],
    );
  };
  const toggle = (state: ImportState, id: string) =>
    machine.transition(state, { _tag: "JournalToggled", id })[0];

  it("copies one account's notes, and those from before it, without asking", () => {
    expect(copied(choosing([written("local"), written("a")]))).toEqual(["local", "a"]);
    // An empty journal of another account is no reason to ask.
    const empty = journal({ id: "b", unreadNotes: [] });
    expect(copied(choosing([written("a"), empty]))).toEqual(["a"]);
  });

  it("copies no account's notes unasked if several people may have used this browser", () => {
    const shared = choosing([written("local"), written("a"), written("b")]);
    expect(choicesOf(shared).map(({ id, isChosen }) => [id, isChosen])).toEqual([
      ["local", true],
      ["a", false],
      ["b", false],
    ]);
    expect(copied(shared)).toEqual(["local"]);
    expect(copied(toggle(shared, "b"))).toEqual(["local", "b"]);
    expect(copied(toggle(toggle(shared, "b"), "b"))).toEqual(["local"]);
    // The end of the import still says that there is more.
    const [importing] = machine.transition(shared, { _tag: "ImportAsked" });
    const [finished] = machine.transition(importing, { _tag: "Imported", report });
    expect(finished).toMatchObject({ _tag: "Finished", leftOut: [{ id: "a" }, { id: "b" }] });
    // Nothing chosen, nothing to do.
    expect(toggle(shared, "local")).toMatchObject({ _tag: "Choosing" });
    expect(copied(toggle(shared, "local"))).toEqual([]);
  });

  it("takes the account that the user signed in to for theirs, and no other", () => {
    expect(copied(choosing([written("a"), written("b")], written("b")))).toEqual(["b", "b"]);
    expect(copied(choosing([written("a")], written("b")))).toEqual(["b"]);
    // What the user picked stays picked.
    const state = toggle(choosing([written("a"), written("b")]), "a");
    const signedIn = [
      { _tag: "SignInAsked", signIn },
      { _tag: "SignedIn", cloud: written("b") },
    ] satisfies ImportEvent[];
    const after = signedIn.reduce((now, event) => machine.transition(now, event)[0], state);
    expect(copied(after)).toEqual(["a", "b", "b"]);
  });

  it("does not take somebody's notes for the user's when the account is to be read again", () => {
    const cloud = journal({ id: "b" }); // Has a note that no key opens yet.
    const state = {
      ...choosing([written("a")], cloud),
      device: device(true, [written("a")]),
    };
    const unlocked = [
      { _tag: "UnlockAsked", password },
      { _tag: "DeviceRead", device: device(false, [written("a")]) },
    ] satisfies ImportEvent[];
    const after = unlocked.reduce<ImportState>(
      (now, event) => machine.transition(now, event)[0],
      state,
    );
    expect(after).toMatchObject({ cloud: null, account: "b" });
    expect(copied(after)).toEqual([]);
    expect(copied(toggle(after, "a"))).toEqual(["a"]);
  });

  it("lets the user pick another account's notes when their own account is empty", () => {
    const state = choosing([written("a")], journal({ id: "b", unreadNotes: [] }));
    expect(copied(state)).toEqual([]);
    expect(copied(toggle(state, "a"))).toEqual(["a"]);
  });

  it("counts every day and image once, however many copies there are", () => {
    const copies = journal({
      notes: [
        note("01-03-2026"),
        note("02-03-2026"),
        note("02-03-2026", { isDeleted: true }),
        note("03-03-2026", { isDeleted: true }),
        note("04-03-2026", { blocks: ["<p><br></p>"] }),
      ],
      images: [image("a"), image("b"), image("c", true)],
      unreadNotes: [],
    });
    expect(found([copies, copies, copies])).toEqual({
      days: 2,
      deleted: 1,
      images: 2,
      unread: 0,
      onlyInCloud: 0,
      databases: 0,
    });
  });

  it("counts what cannot be read, unless another copy can", () => {
    const unread = (date: string, reason: "NoKey" | "OnlyInCloud") =>
      ({ date, reason, place: "device" }) as const;
    const one = journal({
      notes: [note("01-03-2026")],
      unreadNotes: [
        unread("01-03-2026", "NoKey"),
        unread("02-03-2026", "NoKey"),
        unread("?", "NoKey"),
        unread("?", "NoKey"),
        unread("03-03-2026", "OnlyInCloud"),
      ],
      unreadDatabases: ["x"],
    });
    expect(found([one])).toMatchObject({
      days: 1,
      unread: 3,
      onlyInCloud: 1,
      databases: 1,
    });
  });

  it("starts for images alone, so that they are listed", () => {
    const state = choosing([journal({ images: [image("a")], unreadNotes: [] })]);
    expect(machine.transition(state, { _tag: "ImportAsked" })[0]._tag).toBe("Importing");
  });
});

describe("the report", () => {
  it("names the day and the reason", () => {
    const base = { _tag: "NoteNotRead", reason: "NoKey", place: "cloud" } as const;
    expect(explain({ ...base, date: day, hasOtherCopy: false })).toBe(
      "Sunday, March 1, 2026: not brought over, because it is encrypted with a key that was not found.",
    );
    expect(explain({ ...base, date: day, hasOtherCopy: true })).toMatch(
      /^Sunday.*brought over, but/,
    );
    expect(explain({ ...base, date: "31-02-2026", hasOtherCopy: false })).toMatch(/^"31-02-2026"/);
    expect(explain({ ...base, date: "?", hasOtherCopy: false })).toMatch(/^An unknown day/);
    expect(explain({ _tag: "NoteNotSaved", day, error: new StoreFull() })).toMatch(/out of space/);
  });

  it("shows the words of text that was left out, and runs nothing in it", () => {
    const html = [
      "<p>a &amp; b<br>c</p>",
      '<img src="x" onerror="globalThis.hacked = 1">',
      "<div>d</div>",
    ];
    expect(textOf(html)).toBe("a & b\nc\n\nd");
    expect(globalThis).not.toHaveProperty("hacked");
  });
});
