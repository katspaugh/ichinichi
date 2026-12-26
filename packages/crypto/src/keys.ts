import { Brand, Effect, Redacted, Schema } from "effect";
import { randomBytes, type Bytes } from "./primitives";

export const JOURNAL_KEY_BYTES = 32;

/** 256 random bits that every key of one journal is derived from. */
export type JournalKey = Redacted.Redacted<Uint8Array & Brand.Brand<"JournalKey">>;

/** Holds the text to show the user, in its only correct spelling. */
export type RecoveryKey = Redacted.Redacted<string & Brand.Brand<"RecoveryKey">>;

export class InvalidRecoveryKey extends Schema.TaggedError<InvalidRecoveryKey>()(
  "InvalidRecoveryKey",
  {},
) {}

const journalKeyBytes = Brand.nominal<Uint8Array & Brand.Brand<"JournalKey">>();
const recoveryKeyText = Brand.nominal<string & Brand.Brand<"RecoveryKey">>();

export const toJournalKey = (bytes: Uint8Array): JournalKey =>
  Redacted.make(journalKeyBytes(bytes), { label: "JournalKey" });

export const createJournalKey: Effect.Effect<JournalKey> = Effect.sync(() =>
  toJournalKey(randomBytes(JOURNAL_KEY_BYTES)),
);

/** The kind of key `wrapForDevice` expects. It can be stored but never read out. */
export const createDeviceKey: Effect.Effect<CryptoKey> = Effect.promise(() =>
  crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
);

// Crockford base32: no I, L, O or U.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SECRET_BYTES = 20;
const SECRET_SYMBOLS = 32;
const CHECK_SYMBOLS = 4;
/**
 * The largest prime that fits the check symbols. Changing one symbol changes the
 * number by less than 32 times a power of 32, which this can never divide. So one
 * wrong symbol is always noticed, not just very likely.
 */
const CHECK_PRIME = 1_048_573n;

const toSymbols = (value: bigint, length: number) =>
  Array.from({ length }, (_, index) => {
    const shift = BigInt(5 * (length - 1 - index));
    return ALPHABET[Number((value >> shift) & 31n)];
  }).join("");

const fromSymbols = (symbols: string) =>
  [...symbols].reduce((value, symbol) => value * 32n + BigInt(ALPHABET.indexOf(symbol)), 0n);

const format = (secret: bigint): RecoveryKey => {
  const symbols =
    toSymbols(secret, SECRET_SYMBOLS) + toSymbols(secret % CHECK_PRIME, CHECK_SYMBOLS);
  const text = symbols.replace(/.{4}(?=.)/g, "$&-");
  return Redacted.make(recoveryKeyText(text), { label: "RecoveryKey" });
};

const secretOf = (key: RecoveryKey) =>
  fromSymbols(Redacted.value(key).replaceAll("-", "").slice(0, SECRET_SYMBOLS));

/** The random bits behind the text. */
export const recoverySecret = (key: RecoveryKey): Bytes => {
  const secret = secretOf(key);
  return Uint8Array.from({ length: SECRET_BYTES }, (_, index) =>
    Number((secret >> BigInt(8 * (SECRET_BYTES - 1 - index))) & 255n),
  );
};

export const createRecoveryKey: Effect.Effect<RecoveryKey> = Effect.sync(() =>
  format(randomBytes(SECRET_BYTES).reduce((value, byte) => value * 256n + BigInt(byte), 0n)),
);

const WELL_FORMED = new RegExp(`^[${ALPHABET}]{${SECRET_SYMBOLS + CHECK_SYMBOLS}}$`);

/** Accepts any case and spacing, O for 0, and I or L for 1. */
export const parseRecoveryKey = Effect.fnUntraced(function* (typed: string) {
  const symbols = typed
    .replace(/[\s\p{Dash}]/gu, "")
    // Not `toUpperCase`: it would also turn letters such as U+017F into valid ones.
    .replace(/[a-z]/g, (letter) => letter.toUpperCase())
    .replaceAll("O", "0")
    .replace(/[IL]/g, "1");
  if (!WELL_FORMED.test(symbols)) return yield* new InvalidRecoveryKey();
  const secret = fromSymbols(symbols.slice(0, SECRET_SYMBOLS));
  if (fromSymbols(symbols.slice(SECRET_SYMBOLS)) !== secret % CHECK_PRIME) {
    return yield* new InvalidRecoveryKey();
  }
  return format(secret);
});
