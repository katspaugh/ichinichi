import { Offline } from "@ichinichi/contracts";
import {
  findTraces,
  loadReader,
  type OldDevice,
  type OldJournal,
  type OldServer,
} from "@ichinichi/legacy-import";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer, Redacted } from "effect";
import { readSetting, writeSetting } from "../../platform/storage";
import { OldAccounts, WrongCredentials } from "../account";
import { entryMachine, type EntryEvent, type EntryState } from "./entry";
import { machine, type ImportCommand, type ImportEvent, type ImportState, type Mark } from "./machine";

const SETTLED = "ichinichi_import_settled_v1";
/** On the day of the release, "1" also stood for a finished copy. */
const stored = { Begun: "0", Settled: "1", Copied: "2", DeviceCopied: "3" } as const;
const readMark = (): Mark => {
  const value = readSetting(SETTLED);
  if (value === null) return null;
  const marks = Object.keys(stored) as ReadonlyArray<keyof typeof stored>;
  return marks.find((mark) => stored[mark] === value) ?? "Settled";
};

/** Brings over the notes of the old app. */
export class Importer extends Context.Service<
  Importer,
  {
    readonly actor: Actor<ImportState, ImportEvent>;
    /** The button in the settings. */
    readonly entry: Actor<EntryState, EntryEvent>;
    /** False if this build does not know the old app's server. */
    readonly hasCloud: boolean;
    /** For the sign-in, which finds old accounts and brings their notes. */
    readonly accounts: OldAccounts["Service"];
  }
>()("@ichinichi/web/Importer") {
  static readonly layer = (server: OldServer | null) =>
    Layer.effect(
      Importer,
      Effect.gen(function* () {
        const reader = Effect.promise(loadReader);
        const entry: Actor<EntryState, EntryEvent> = yield* spawn(entryMachine(readMark()), {
          run: () =>
            Effect.map(findTraces, (traces): EntryEvent => ({ _tag: "TracesFound", traces })),
          onCrash: (): EntryEvent => ({ _tag: "TracesFound", traces: null }),
        });
        const remember = (mark: NonNullable<Mark>) => {
          writeSetting(SETTLED, stored[mark]);
          return entry.send({ _tag: "Marked", mark });
        };
        /** Every password that the old server was sent. Only in memory. */
        const sent = new Set<string>();
        const run = Effect.fnUntraced(function* (command: ImportCommand) {
          switch (command._tag) {
            case "FindTraces":
              return { _tag: "TracesFound", traces: yield* findTraces } satisfies ImportEvent;
            case "Remember":
              return yield* remember(command.mark);
            case "ReadDevice": {
              const { readDevice } = yield* reader;
              return yield* readDevice(command.password).pipe(
                Effect.orElseSucceed(() => null),
                Effect.map((device): ImportEvent => ({ _tag: "DeviceRead", device })),
              );
            }
            case "ReadCloud": {
              if (!server) return undefined;
              const { readCloud } = yield* reader;
              const { email, password } = command.signIn;
              const keys = command.device?.keys ?? new Map();
              sent.add(Redacted.value(password));
              return yield* readCloud(server, email, password, keys).pipe(
                Effect.map((cloud): ImportEvent => ({ _tag: "SignedIn", cloud })),
                Effect.catch((error) =>
                  Effect.succeed<ImportEvent>({ _tag: "SignInFailed", error }),
                ),
              );
            }
            case "Import": {
              const { importJournals } = yield* reader;
              const report = yield* importJournals(command.journals, (progress) =>
                actor.send({ _tag: "Progressed", progress }),
              );
              return { _tag: "Imported", report } satisfies ImportEvent;
            }
          }
        });
        const actor: Actor<ImportState, ImportEvent> = yield* spawn(machine(readMark()), {
          run,
          onCrash: (): ImportEvent => ({ _tag: "StepCrashed" }),
        });

        /** Only in memory. Lost if the page closes, and then the next start offers it again. */
        let arrival: {
          readonly device: OldDevice | null;
          readonly cloud: OldJournal;
        } | null = null;
        const signIn = Effect.fnUntraced(function* (
          email: string,
          password: Redacted.Redacted<string>,
        ) {
          if (!server) return yield* new WrongCredentials();
          const { readCloud, readDevice } = yield* Effect.tryPromise({
            try: loadReader,
            catch: () => new Offline(),
          });
          const readHere = (localPassword: Redacted.Redacted<string> | null) =>
            readDevice(localPassword).pipe(Effect.orElseSucceed(() => null));
          let device = yield* readHere(null);
          if (device?.isLocked) {
            // Many people use the same password for the device.
            const opened = yield* readHere(password);
            if (opened && !opened.isLocked) device = opened;
          }
          sent.add(Redacted.value(password));
          const cloud = yield* readCloud(server, email, password, device?.keys ?? new Map()).pipe(
            Effect.catchTag("WrongSignIn", () => Effect.fail(new WrongCredentials())),
          );
          arrival = { device, cloud };
          yield* remember("Begun");
        });
        const accounts = OldAccounts.of({
          wereUsedHere: Effect.map(findTraces, (traces) => traces?.hasSignedIn ?? false),
          signIn,
          isKnown: (password) => sent.has(Redacted.value(password)),
          bring: Effect.suspend(() => {
            if (!arrival) return Effect.void;
            const { device, cloud } = arrival;
            arrival = null;
            return actor.send({ _tag: "Arrived", device, cloud });
          }),
        });
        return { actor, entry, hasCloud: server !== null, accounts };
      }),
    );
}
