import { JournalId, Offline, Unauthorized, type SyncPermit } from "@ichinichi/contracts";
import { Redacted } from "effect";
import { describe, expect, it } from "vitest";
import { AlreadyMoved } from "../../../src/features/account/errors";
import {
  machine,
  type AccountCommand,
  type AccountEvent,
  type AccountState,
  type Draft,
  type Ready,
  type Scene,
} from "../../../src/features/account/machine";

const account = { id: "user-1", email: "ann@example.org" };
const secret = {} as CryptoKey;
const permit = { journalId: JournalId.make("j") } as SyncPermit;
const draft = { journalId: "j", recovery: Redacted.make("KEY"), secret, isKnown: false } as unknown as Draft;
const ready = { journalId: "j", permit } as unknown as Ready;
const entry = { journalId: JournalId.make("j"), passwordSlot: 1, recoverySlot: 2, receipt: 3 };
const password = Redacted.make("a long password");
const error = new Offline();

const at = (scene: Scene, more: Partial<AccountState> = {}): AccountState => ({
  scene,
  isOpen: true,
  sync: null,
  left: 0,
  bringsOld: false,
  ...more,
});
/** The state after some events, and the commands of the last one. */
const play = (state: AccountState, ...events: ReadonlyArray<AccountEvent>) => {
  let commands: ReadonlyArray<AccountCommand> = [];
  for (const event of events) [state, commands = []] = machine.transition(state, event);
  return { state, scene: state.scene, commands: commands.map(({ _tag }) => _tag) };
};

const scenes: ReadonlyArray<Scene> = [
  { _tag: "Starting" },
  { _tag: "SignedOut", mode: "SignIn", email: "", isBusy: false, error: null },
  { _tag: "SignedOut", mode: "SignIn", email: "", isBusy: true, error: null },
  { _tag: "EmailSent", email: account.email, purpose: "Reset" },
  { _tag: "SignedOut", mode: "SignUp", email: "", isBusy: false, error: null },
  { _tag: "Returning", email: account.email, isBusy: false, error: null },
  { _tag: "PasswordNeeded", account, isBusy: false, error: null },
  { _tag: "NewPassword", account, isBusy: false, error: null },
  { _tag: "Finding", account, secret, error: null },
  { _tag: "Finding", account, secret: null, error },
  { _tag: "Locked", account, secret, entry, isTooNew: false, isGivingUp: false, isBusy: false, error: null },
  { _tag: "ShowKey", account, draft },
  { _tag: "TypeKey", account, draft, error: null },
  { _tag: "Storing", account, draft, entry, error: null },
  { _tag: "Preparing", account, ready, error: null },
  { _tag: "Asking", account, ready, relation: { _tag: "Local", notes: 1, deleted: 0 } },
  { _tag: "Moving", account, ready, join: true, error: null },
  { _tag: "SignOut", account, back: { _tag: "ShowKey", account, draft }, unsynced: null, hidesNotes: true, isBusy: false, error: null },
  { _tag: "Leaving" },
  { _tag: "Linked", account, task: null },
];
const events: ReadonlyArray<AccountEvent> = [
  { _tag: "Started", account, permit, hasSession: true, link: null, error: null },
  { _tag: "Opened" },
  { _tag: "Closed" },
  { _tag: "ModeChosen", mode: "SignUp" },
  { _tag: "Submitted", email: account.email, password },
  { _tag: "OldAccountNamed", email: account.email, password },
  { _tag: "OldAccountFound", email: account.email },
  { _tag: "ResetAsked", email: account.email },
  { _tag: "KeySaved" },
  { _tag: "KeyAskedAgain" },
  { _tag: "KeyTyped", typed: "KEY" },
  { _tag: "OldPasswordTyped", password },
  { _tag: "GivingUp", isGivingUp: true },
  { _tag: "NewJournalChosen" },
  { _tag: "Agreed" },
  { _tag: "Retry" },
  { _tag: "ChangePasswordAsked" },
  { _tag: "PasswordChosen", password, again: password, current: null },
  { _tag: "SignOutAsked" },
  { _tag: "SignOutConfirmed" },
  { _tag: "SyncClicked" },
  { _tag: "JournalChanged" },
  { _tag: "LookAgain" },
  { _tag: "Authenticated", account, secret },
  { _tag: "EmailSent", email: account.email, purpose: "Reset" },
  { _tag: "Found", found: { _tag: "Missing" } },
  { _tag: "FoundElsewhere" },
  { _tag: "Drafted", draft },
  { _tag: "Confirmed", entry },
  { _tag: "Stored" },
  { _tag: "Prepared", relation: { _tag: "Same" } },
  { _tag: "Moved" },
  { _tag: "PasswordChanged", secret },
  { _tag: "Counted", unsynced: 0, hidesNotes: true },
  { _tag: "SignedOut" },
  { _tag: "Failed", error },
  { _tag: "LeftBehind", count: 0 },
];

describe("an account of the old app", () => {
  const returning = at({ _tag: "Returning", email: account.email, isBusy: false, error: null }, { bringsOld: true });

  it("is looked for only with what was typed into the sign-in form", () => {
    for (const scene of scenes) {
      for (const event of events) {
        const [, commands = []] = machine.transition(at(scene), event);
        const isForm = scene._tag === "SignedOut" && scene.mode === "SignIn" && !scene.isBusy;
        for (const command of commands) {
          if (command._tag === "FindOldAccount") {
            expect([isForm, event._tag]).toEqual([true, "OldAccountNamed"]);
          }
          // A mistyped password of an account that is known to be here must not go there.
          if (command._tag === "Authenticate" && scene._tag !== "SignedOut") {
            expect(command.mayBeOld).toBe(false);
          }
        }
      }
    }
  });

  it("brings its notes once, as soon as the new account has a journal", () => {
    const { state, commands } = play(
      returning,
      { _tag: "PasswordChosen", password, again: password, current: null },
      { _tag: "Authenticated", account, secret },
      { _tag: "Found", found: { _tag: "Missing" } },
      { _tag: "Drafted", draft },
      { _tag: "KeySaved" },
      { _tag: "KeyTyped", typed: "KEY" },
      { _tag: "Confirmed", entry },
      { _tag: "Stored" },
      { _tag: "Found", found: { _tag: "Ready", ready } },
      { _tag: "Prepared", relation: { _tag: "Same" } },
    );
    expect(state).toMatchObject({ scene: { _tag: "Linked" }, isOpen: false, bringsOld: false });
    expect(commands).toEqual(["StartSync", "BringOldNotes"]);
    expect(play(state, { _tag: "LookAgain" }).commands).toEqual(["Look"]);
  });

  it("is forgotten if the user goes back, so that no other account gets its notes", () => {
    const { state } = play(returning, { _tag: "Closed" });
    expect(state).toMatchObject({
      scene: { _tag: "SignedOut", email: account.email },
      isOpen: false,
      bringsOld: false,
    });
  });

  it("leads back to the sign-in if it has moved before", () => {
    const { scene } = play(returning, { _tag: "Failed", error: new AlreadyMoved() });
    expect(scene).toMatchObject({ _tag: "SignedOut", mode: "SignIn", email: account.email });
    expect(play(returning, { _tag: "Failed", error }).scene).toMatchObject({ _tag: "Returning", error });
  });
});

describe("the account, whatever happens when", () => {
  it("starts sync only from a permit: at the start, or for the journal on screen", () => {
    for (const scene of scenes) {
      for (const event of events) {
        const { commands } = play(at(scene), event);
        if (!commands.includes("StartSync")) continue;
        const isStart = event._tag === "Started" && ["Starting", "SignedOut"].includes(scene._tag);
        expect(isStart || (event._tag === "Prepared" && scene._tag === "Preparing")).toBe(true);
      }
    }
  });

  it("stores keys only after the recovery key was confirmed", () => {
    for (const scene of scenes) {
      for (const event of events) {
        const { commands } = play(at(scene), event);
        if (commands.includes("Store")) expect([scene._tag, event._tag]).toEqual(["TypeKey", "Confirmed"]);
        if (commands.includes("SignOut")) expect(scene._tag).toBe("SignOut");
      }
    }
  });

  it("moves to another journal only when asked, or when there is nothing to ask", () => {
    for (const scene of scenes) {
      for (const event of events) {
        if (!play(at(scene), event).commands.includes("Move")) continue;
        expect([scene._tag, event._tag]).toEqual(["Asking", "Agreed"]);
      }
    }
    const preparing = at({ _tag: "Preparing", account, ready, error: null });
    for (const _tag of ["Empty", "Older"] as const) {
      const { scene, commands } = play(preparing, { _tag: "Prepared", relation: { _tag } });
      expect(commands).toEqual(["Move"]);
      expect(scene).toMatchObject({ _tag: "Moving", join: true });
    }
  });

  it("never signs out before the user has seen what is not synced", () => {
    const linked = at({ _tag: "Linked", account, task: null });
    const asked = play(linked, { _tag: "SignOutAsked" });
    expect(asked.commands).toEqual(["Count"]);
    expect(play(asked.state, { _tag: "SignOutConfirmed" }).commands).toEqual([]);
    const counted = play(asked.state, { _tag: "Counted", unsynced: 3, hidesNotes: true }, { _tag: "SignOutConfirmed" });
    expect(counted.commands).toEqual(["SignOut"]);
    expect(play(asked.state, { _tag: "Closed" }).scene).toEqual(linked.scene);
  });

  it("asks about signing out in a dialog, which opens from the settings", () => {
    for (const scene of scenes) {
      if (!("account" in scene)) continue;
      const { state } = play(at(scene, { isOpen: false }), { _tag: "SignOutAsked" });
      if (state.scene._tag === "SignOut" && scene._tag !== "SignOut") expect(state.isOpen).toBe(true);
    }
    const linked = at({ _tag: "Linked", account, task: null }, { isOpen: false });
    const { state } = play(linked, { _tag: "SignOutAsked" }, { _tag: "Counted", unsynced: 1, hidesNotes: true });
    expect(state).toMatchObject({ isOpen: true, scene: { _tag: "SignOut", unsynced: 1 } });
  });

  it("counts again when counting before the sign-out has failed", () => {
    const linked = at({ _tag: "Linked", account, task: null });
    const failed = play(linked, { _tag: "SignOutAsked" }, { _tag: "Failed", error });
    expect(failed.scene).toMatchObject({ unsynced: null, error: { _tag: "Offline" } });
    const again = play(failed.state, { _tag: "SignOutAsked" });
    expect(again.commands).toEqual(["Count"]);
    expect(again.scene).toMatchObject({ _tag: "SignOut", unsynced: null, error: null });
    // Once is enough while it runs, and the way back is still the same.
    expect(play(again.state, { _tag: "SignOutAsked" }).commands).toEqual([]);
    expect(play(again.state, { _tag: "Closed" }).scene).toEqual(linked.scene);
  });

  it("waking up leaves a half typed password alone", () => {
    for (const isBusy of [false, true]) {
      const form = at({ _tag: "PasswordNeeded", account, isBusy, error: null });
      const woken = play(form, { _tag: "LookAgain" });
      expect(woken.scene).toBe(form.scene);
      expect(woken.commands).toEqual(isBusy ? [] : ["FindAgain"]);
    }
    const form = at({ _tag: "PasswordNeeded", account, isBusy: false, error: null });
    // Another tab has finished it.
    const found = play(form, { _tag: "Found", found: { _tag: "Ready", ready } });
    expect(found.commands).toEqual(["Prepare"]);
    expect(play(form, { _tag: "Found", found: { _tag: "Missing" } }).scene).toBe(form.scene);
  });

  it("can load the page again if the user stayed", () => {
    for (const event of [{ _tag: "Opened" }, { _tag: "SyncClicked" }] as const) {
      expect(play(at({ _tag: "Leaving" }), event).commands).toEqual(["Reload"]);
    }
  });

  it("starts no new journal while an update would open the old one", () => {
    const locked = at({
      _tag: "Locked", account, secret, entry, isTooNew: true, isGivingUp: false, isBusy: false, error: null,
    });
    const { commands } = play(locked, { _tag: "GivingUp", isGivingUp: true }, { _tag: "NewJournalChosen" });
    expect(commands).toEqual([]);
  });

  it("does nothing twice when a button is pressed twice", () => {
    const form = at({ _tag: "SignedOut", mode: "SignIn", email: "", isBusy: false, error: null });
    const submit = { _tag: "Submitted", email: account.email, password } as const;
    expect(play(form, submit).commands).toEqual(["Authenticate"]);
    expect(play(form, submit, submit).commands).toEqual([]);
  });

  it("different passwords are told apart before anything is sent", () => {
    const chosen = {
      _tag: "PasswordChosen",
      password,
      again: Redacted.make("another one"),
      current: null,
    } as const;
    const { scene, commands } = play(at({ _tag: "NewPassword", account, isBusy: false, error: null }), chosen);
    expect(commands).toEqual([]);
    expect(scene).toMatchObject({ error: { _tag: "PasswordsDiffer" } });
  });

  it("closing the dialog keeps the recovery key that is not confirmed yet", () => {
    const { state } = play(at({ _tag: "TypeKey", account, draft, error: null }), { _tag: "Closed" });
    expect(state).toMatchObject({ isOpen: false, scene: { _tag: "ShowKey", draft } });
    expect(play(state, { _tag: "SyncClicked" }).state.isOpen).toBe(true);
  });

  it("sends the same keys again after a failure", () => {
    const storing = at({ _tag: "Storing", account, draft, entry, error });
    const [, commands] = machine.transition(storing, { _tag: "Retry" });
    expect(commands).toEqual([{ _tag: "Store", account, draft, entry }]);
  });

  it("asks for the password when the session has ended", () => {
    const finding = at({ _tag: "Finding", account, secret: null, error: null });
    const { scene } = play(finding, { _tag: "Failed", error: new Unauthorized() });
    expect(scene._tag).toBe("PasswordNeeded");
  });

  it("opens by itself only for a link or its error", () => {
    const start = at({ _tag: "Starting" }, { isOpen: false });
    const started = { _tag: "Started", account, permit: null, hasSession: true, link: null, error: null } as const;
    expect(play(start, started).state.isOpen).toBe(false);
    const link = { purpose: "Reset", account } as const;
    expect(play(start, { ...started, link }).state.isOpen).toBe(true);
  });

  it("a click on the indicator syncs, and explains only when something is wrong", () => {
    const good = at({ _tag: "Linked", account, task: null }, {
      isOpen: false,
      sync: { _tag: "Idle", problems: [], unsynced: 0 },
    });
    expect(play(good, { _tag: "SyncClicked" })).toMatchObject({ commands: ["SyncNow"], state: { isOpen: false } });
    const bad = { ...good, sync: { _tag: "Idle", problems: [], unsynced: 1 } } as const;
    expect(play(bad, { _tag: "SyncClicked" })).toMatchObject({
      commands: ["SyncNow"],
      state: { isOpen: true, scene: { task: { _tag: "Details" } } },
    });
    for (const left of [2, null]) {
      expect(play({ ...good, left }, { _tag: "SyncClicked" })).toMatchObject({
        commands: ["SyncNow"],
        state: { isOpen: true, scene: { task: { _tag: "Details" } } },
      });
    }
  });
});
