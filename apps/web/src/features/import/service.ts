import type { OldServer } from "@ichinichi/legacy-import";
import { spawn, type Actor } from "@ichinichi/machine";
import { Context, Effect, Layer } from "effect";
import { machine, type ImportCommand, type ImportEvent, type ImportState } from "./machine";

/** Loaded when it is needed, which for most people is once or never. */
const loadReader = Effect.promise(() => import("@ichinichi/legacy-import"));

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
        const run = Effect.fnUntraced(function* (command: ImportCommand) {
          const { importJournals, readCloud, readDevice } = yield* loadReader;
          switch (command._tag) {
            case "ReadDevice":
              return yield* readDevice(command.password).pipe(
                Effect.orElseSucceed(() => null),
                Effect.map((device): ImportEvent => ({ _tag: "DeviceRead", device })),
              );
            case "ReadCloud": {
              if (!server) return undefined;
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
              const report = yield* importJournals(command.journals, (progress) =>
                actor.send({ _tag: "Progressed", progress }),
              );
              return { _tag: "Imported", report } satisfies ImportEvent;
            }
          }
        });
        const actor: Actor<ImportState, ImportEvent> = yield* spawn(machine, {
          run,
          onCrash: (): ImportEvent => ({ _tag: "StepCrashed" }),
        });
        return { actor, hasCloud: server !== null };
      }),
    );
}
