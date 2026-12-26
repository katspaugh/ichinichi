import { Effect, Option, Schema } from "effect";
import { openText, type OldKeys } from "./keys";
import {
  CannotRead,
  makeNote,
  unreadNote,
  type OldNote,
  type Place,
  type UnreadNote,
} from "./oldJournal";

/** A sealed note, whatever its storage calls the fields. */
export interface SealedNote {
  readonly date: string;
  readonly keyId: string | null | undefined;
  readonly ciphertext: string;
  readonly nonce: string;
  readonly updatedAt: number;
  readonly isDeleted: boolean;
}

const Payload = Schema.fromJsonString(
  Schema.Struct({ content: Schema.String, weather: Schema.optional(Schema.Unknown) }),
);

const open = Effect.fnUntraced(function* (place: Place, keys: OldKeys, sealed: SealedNote) {
  const { date, keyId, updatedAt, isDeleted } = sealed;
  // The old app noted down which days the account has, without their text.
  if (place === "device" && sealed.ciphertext === "") {
    return yield* new CannotRead({ reason: "OnlyInCloud" });
  }
  const damaged = new CannotRead({ reason: "Damaged" });
  const bytes = yield* openText(keys, "note", keyId, sealed);
  const { content, weather } = yield* Effect.mapError(
    Schema.decodeUnknownEffect(Payload)(new TextDecoder().decode(bytes)),
    () => damaged,
  );
  const note = makeNote(place, { date, content, weather, updatedAt, isDeleted });
  return note ?? (yield* damaged);
});

/** Opens every row it can. `decode` gives null for a row that is not a sealed note. */
export const openNotes = Effect.fnUntraced(function* (
  place: Place,
  keys: OldKeys,
  rows: ReadonlyArray<unknown>,
  decode: (row: unknown) => SealedNote | null,
) {
  const notes: OldNote[] = [];
  const unreadNotes: UnreadNote[] = [];
  for (const row of rows) {
    const sealed = decode(row);
    const opened = sealed
      ? yield* Effect.catch(open(place, keys, sealed), ({ reason }) => Effect.succeed(reason))
      : "Damaged";
    if (typeof opened === "object") notes.push(opened);
    else unreadNotes.push(unreadNote(place, row, opened));
  }
  return { notes, unreadNotes };
});

/** For the `decode` above. */
export const decodeWith =
  <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    convert: (row: S["Type"]) => SealedNote,
  ) =>
  (row: unknown): SealedNote | null =>
    Option.getOrNull(Option.map(Schema.decodeUnknownOption(schema)(row), convert));
