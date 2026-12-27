import {
  KeySlot,
  NewerSlotFormat,
  unwrapWithPassword,
  type JournalKey,
} from "@ichinichi/crypto";
import type { WrappedKey } from "@ichinichi/remote-supabase";
import { Effect, Option, Schema } from "effect";

const SlotJson = Schema.toCodecJson(KeySlot);

export const encodeSlot = Schema.encodeSync(SlotJson);
const decodeSlot = Schema.decodeUnknownOption(SlotJson);

/** A slot in a form that this version does not know. */
const unknownSlot = () => new NewerSlotFormat({ version: 0 });

export const readSlot = (json: WrappedKey): Effect.Effect<KeySlot, NewerSlotFormat> =>
  Option.match(decodeSlot(json), { onNone: () => unknownSlot(), onSome: Effect.succeed });

const listOf = (json: WrappedKey): ReadonlyArray<WrappedKey> =>
  Array.isArray(json) ? (json as ReadonlyArray<WrappedKey>) : [json];

/**
 * Changing the password takes several requests. Meanwhile the server holds a list with
 * the slot of the new password and those of the old one. So whichever password signs
 * in, one of the slots opens with it.
 */
export const withNewSlot = (slot: KeySlot, before: WrappedKey): WrappedKey => [
  encodeSlot(slot),
  ...listOf(before),
];

/** Fails if a slot was written by a newer app. Such a slot must never be written over. */
export const mayReplace = (json: WrappedKey): Effect.Effect<void, NewerSlotFormat> =>
  Effect.forEach(
    listOf(json),
    (one) =>
      Effect.flatMap(readSlot(one), (slot) =>
        slot.v === 1 ? Effect.void : Effect.fail(new NewerSlotFormat({ version: slot.v })),
      ),
    { discard: true },
  );

/** The key, and whether slots of other passwords are left to be removed. */
export const openPasswordSlots = Effect.fnUntraced(function* (json: WrappedKey, secret: CryptoKey) {
  const slots = listOf(json);
  let newer: NewerSlotFormat | null = null;
  for (const [index, one] of slots.entries()) {
    const opened = yield* readSlot(one).pipe(
      Effect.flatMap((slot) => unwrapWithPassword(slot, secret)),
      Effect.catchTags({
        WrongSecret: () => Effect.succeed(null),
        NewerSlotFormat: (error) => Effect.succeed(error),
      }),
    );
    if (opened instanceof NewerSlotFormat) newer = opened;
    else if (opened) {
      return { key: opened as JournalKey, only: slots[index], isAlone: slots.length === 1 };
    }
  }
  // The right slot may be the one that cannot be read, so nobody may say "wrong password".
  if (newer) return yield* newer;
  return null;
});
