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
import { machine, type ImportCommand, type ImportEvent, type ImportState, type Mark } from "./machine";

/** "1" once the import was finished or declined in this browser, "0" while it is unfinished. */
const SETTLED = "ichinichi_import_settled_v1";
const readMark = (): Mark => {
  const stored = readSetting(SETTLED);
  if (stored === null) return null;
  return stored === "0" ? "Begun" : "Settled";
};
const writeMark = (mark: NonNullable<Mark>) => writeSetting(SETTLED, mark === "Settled" ? "1" : "0");

/** Brings over the notes of the old app. */
export class Importer extends Context.Service<
  Importer,
  {
    readonly actor: Actor<ImportState, ImportEvent>;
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
        /** Every password that the old server was sent. Only in memory. */
        const sent = new Set<string>();
        const run = Effect.fnUntraced(function* (command: ImportCommand) {
          switch (command._tag) {
            case "FindTraces":
              return { _tag: "TracesFound", traces: yield* findTraces } satisfies ImportEvent;
            case "Remember":
              return writeMark(command.mark);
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
          writeMark("Begun");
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
        return { actor, hasCloud: server !== null, accounts };
      }),
    );
}
