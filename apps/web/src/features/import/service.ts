import { findTraces, loadReader, type OldServer } from "@ichinichi/legacy-import";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer } from "effect";
import { readSetting, writeSetting } from "../../platform/storage";
import { machine, type ImportCommand, type ImportEvent, type ImportState } from "./machine";

/** Set once the import was finished or declined in this browser. */
const SETTLED = "ichinichi_import_settled_v1";

/** Brings over the notes of the old app. */
export class Importer extends Context.Service<
  Importer,
  {
    readonly actor: Actor<ImportState, ImportEvent>;
    /** False if this build does not know the old app's server. */
    readonly hasCloud: boolean;
  }
>()("@ichinichi/web/Importer") {
  static readonly layer = (server: OldServer | null) =>
    Layer.effect(
      Importer,
      Effect.gen(function* () {
        const reader = Effect.promise(loadReader);
        const run = Effect.fnUntraced(function* (command: ImportCommand) {
          switch (command._tag) {
            case "FindTraces":
              return { _tag: "TracesFound", traces: yield* findTraces } satisfies ImportEvent;
            case "Remember":
              return writeSetting(SETTLED, command.isSettled ? "1" : null);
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
        const actor: Actor<ImportState, ImportEvent> = yield* spawn(machine(readSetting(SETTLED) !== null), {
          run,
          onCrash: (): ImportEvent => ({ _tag: "StepCrashed" }),
        });
        return { actor, hasCloud: server !== null };
      }),
    );
}
