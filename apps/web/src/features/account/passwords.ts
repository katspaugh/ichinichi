import {
  checkPassword,
  KeyDerivationFailed,
  type PasswordCheckUnavailable,
  type PasswordTooShort,
  type PasswordTooWeak,
} from "@ichinichi/crypto";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import type { LoginSecret } from "./auth";

export interface FromPassword {
  readonly loginSecret: LoginSecret;
  /** Wraps the journal key. Never leaves the device, and cannot be exported. */
  readonly wrappingKey: CryptoKey;
}

export class Passwords extends Context.Service<
  Passwords,
  {
    /** Refuses a new password that is easy to guess. */
    check(
      password: Redacted.Redacted<string>,
      email: string,
    ): Effect.Effect<void, PasswordTooShort | PasswordTooWeak | PasswordCheckUnavailable>;
    derive(
      email: string,
      password: Redacted.Redacted<string>,
    ): Effect.Effect<FromPassword, KeyDerivationFailed>;
  }
>()("@ichinichi/web/Passwords") {}

/** What the worker answers. */
const Derived = Schema.Struct({
  loginSecret: Schema.String,
  wrappingKey: Schema.instanceOf(CryptoKey),
});
const isDerived = Schema.is(Derived);

/**
 * In a worker, because it blocks its thread for seconds. Each time in a new one, which
 * then ends: that is the only way to free the memory which held the password.
 */
const deriveInWorker = (email: string, password: Redacted.Redacted<string>) =>
  Effect.acquireUseRelease(
    Effect.sync(
      () => new Worker(new URL("./derive.worker.ts", import.meta.url), { type: "module" }),
    ),
    (worker) =>
      Effect.callback<FromPassword, KeyDerivationFailed>((resume) => {
        const fail = (cause: unknown) => resume(Effect.fail(new KeyDerivationFailed({ cause })));
        worker.onmessage = ({ data }: MessageEvent<unknown>) => {
          if (!isDerived(data)) return fail(new Error("The worker failed"));
          const { loginSecret, wrappingKey } = data;
          resume(Effect.succeed({ loginSecret: Redacted.make(loginSecret), wrappingKey }));
        };
        worker.onerror = () => fail(new Error("The worker did not start"));
        worker.postMessage({ email, password: Redacted.value(password) });
      }),
    (worker) => Effect.sync(() => worker.terminate()),
  );

export const layer = Layer.succeed(
  Passwords,
  Passwords.of({ check: checkPassword, derive: deriveInWorker }),
);
