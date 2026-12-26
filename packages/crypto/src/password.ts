import type { ZxcvbnFactory } from "@zxcvbn-ts/core";
import { Effect, Redacted, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import { argon2id, deriveAesKey, deriveBytes, utf8, type Argon2Cost } from "./primitives";

/**
 * Version 1 of the password derivation, together with the "v1" labels. Changing
 * any of it locks every user out: add a version 2 beside it instead.
 */
const COST_V1: Argon2Cost = { memoryKiB: 64 * 1024, passes: 3, lanes: 1 };

const MINIMUM_LENGTH = 12;
const MINIMUM_SCORE = 3;

/** This device could not run the derivation, for example for lack of memory. */
export class KeyDerivationFailed extends Schema.TaggedError<KeyDerivationFailed>()(
  "KeyDerivationFailed",
  { cause: Schema.Defect() },
) {}

export class PasswordTooShort extends Schema.TaggedError<PasswordTooShort>()("PasswordTooShort", {
  minimum: Schema.Int,
}) {}

export class PasswordTooWeak extends Schema.TaggedError<PasswordTooWeak>()("PasswordTooWeak", {}) {}

/** The word lists could not be loaded, usually for lack of network. Try again. */
export class PasswordCheckUnavailable extends Schema.TaggedError<PasswordCheckUnavailable>()(
  "PasswordCheckUnavailable",
  { cause: Schema.Defect() },
) {}

const normaliseEmail = (email: string) => email.trim().normalize("NFKC").toLowerCase();

/** Keyboards and input methods encode the same visible text in different ways. */
const normalisePassword = (password: Redacted.Redacted<string>) =>
  Redacted.value(password).normalize("NFKC");

/**
 * `loginSecret` goes to the server in place of the password. `wrappingKey` stays
 * here. Takes about a second and blocks the thread it runs on.
 */
export const deriveFromPassword = Effect.fn("deriveFromPassword")(function* (
  email: string,
  password: Redacted.Redacted<string>,
) {
  // The hash gives every email a salt of the same length. No lookup needed.
  const salt = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", utf8(`ichinichi/v1/password-salt:${normaliseEmail(email)}`)),
  );
  const master = yield* argon2id(
    utf8(normalisePassword(password)),
    new Uint8Array(salt),
    COST_V1,
  ).pipe(Effect.mapError(({ cause }) => new KeyDerivationFailed({ cause })));
  const loginSecret = Base64Url.encode(yield* deriveBytes(master, "login-secret"));
  return {
    loginSecret: Redacted.make(loginSecret, { label: "LoginSecret" }),
    wrappingKey: yield* deriveAesKey(master, "password-wrapping-key"),
  };
});

let loaded: ZxcvbnFactory | undefined;

/** Loaded on demand: the word lists are larger than the rest of the app. */
const loadEstimator = async () => {
  if (loaded) return loaded;
  const [core, common, english] = await Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]);
  loaded = new core.ZxcvbnFactory({
    graphs: common.adjacencyGraphs,
    dictionary: { ...common.dictionary, ...english.dictionary },
  });
  return loaded;
};

/** For choosing a new password. Never use it to refuse a sign-in. */
export const checkPassword = Effect.fn("checkPassword")(function* (
  password: Redacted.Redacted<string>,
  email: string,
) {
  const text = normalisePassword(password);
  if ([...text].length < MINIMUM_LENGTH) {
    return yield* new PasswordTooShort({ minimum: MINIMUM_LENGTH });
  }
  const estimator = yield* Effect.tryPromise({
    try: loadEstimator,
    catch: (cause) => new PasswordCheckUnavailable({ cause }),
  });
  const address = normaliseEmail(email);
  // Whole parts too: pieces such as "jo" and "li" are too short to be matched alone.
  const known = [
    "ichinichi",
    address,
    ...address.split("@"),
    ...address.split(/[^\p{L}\p{N}]+/u),
  ];
  const { score } = estimator.check(
    text,
    known.filter((word) => word.length > 2),
  );
  if (score < MINIMUM_SCORE) return yield* new PasswordTooWeak();
});
