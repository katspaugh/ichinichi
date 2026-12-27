import { spawn, type Actor } from "@ichinichi/machine";
import type { BlobStore, JournalCrypto, RecordStore } from "@ichinichi/contracts";
import type { Journal } from "@ichinichi/journal";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { crashed } from "../../platform/crashed";
import type { RemoteImages } from "../../platform/remoteImages";
import { Today } from "../../platform/today";
import { collect, type Collected } from "./collect";
import { download } from "./download";
import { machine, type ExportCommand, type ExportEvent, type ExportState } from "./machine";
import { fileOf } from "./markdown";

/** One file at a time, with a break after each image, so that the page stays alive. */
const zip = Effect.fnUntraced(function* (files: Collected["files"]) {
  const parts: BlobPart[] = [];
  const archive = new Zip((error, chunk) => {
    if (error) throw error;
    parts.push(chunk as Uint8Array<ArrayBuffer>);
  });
  for (const [name, bytes] of files) {
    // Images are compressed already.
    const isImage = name.startsWith("images/");
    const file = isImage ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 });
    archive.add(file);
    file.push(bytes, true);
    if (isImage) yield* Effect.sleep(0);
  }
  archive.end();
  return new Blob(parts, { type: "application/zip" });
});

type Needs = Journal | RecordStore | BlobStore | JournalCrypto | RemoteImages;

/** Writes all notes and images into one archive of Markdown files. */
export class Export extends Context.Service<Export, Actor<ExportState, ExportEvent>>()(
  "@ichinichi/web/Export",
) {
  static readonly layerWith = (save: (blob: Blob, name: string) => Effect.Effect<void>) =>
    Layer.effect(
      Export,
      Effect.gen(function* () {
        const today = yield* Today;
        const context = yield* Effect.context<Needs>();

        const run = (command: ExportCommand): Effect.Effect<ExportEvent> => {
          if (command._tag === "ResetLater") {
            return Effect.as(Effect.sleep("2 seconds"), { _tag: "ResetDue" });
          }
          return Effect.gen(function* () {
            const { files, notes, missing } = yield* collect();
            if (notes > 0) {
              const day = yield* SubscriptionRef.get(today.day);
              yield* save(yield* zip(files), `ichinichi-export-${fileOf(day)}.zip`);
            }
            return { _tag: "Exported", notes, missing } satisfies ExportEvent;
          }).pipe(
            Effect.catch((error) => Effect.succeed<ExportEvent>({ _tag: "Failed", error })),
            Effect.provide(context),
          );
        };
        return Export.of(
          yield* spawn(machine, {
            run,
            onCrash: (_, cause): ExportEvent => ({ _tag: "Failed", error: crashed(cause) }),
          }),
        );
      }),
    );
  static readonly layer = Export.layerWith(download);
}
