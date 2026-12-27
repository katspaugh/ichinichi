import { Effect } from "effect";

/** Hands a file to the browser. Some browsers read it only after the click is over. */
export const download = Effect.fnUntraced(function* (blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  yield* Effect.sleep("1 minute").pipe(
    Effect.andThen(Effect.sync(() => URL.revokeObjectURL(url))),
    Effect.forkDetach,
  );
});
