import { deriveFromPassword } from "@ichinichi/crypto";
import { Effect, Redacted, Schema } from "effect";

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({ email: Schema.String, password: Schema.String }),
);

/** Answers with the two keys, or with null. Never with a reason, which might quote the password. */
self.onmessage = ({ data }: MessageEvent<unknown>) =>
  Effect.runPromise(
    decode(data).pipe(
      Effect.flatMap(({ email, password }) => deriveFromPassword(email, Redacted.make(password))),
      Effect.map(({ loginSecret, wrappingKey }) => ({
        loginSecret: Redacted.value(loginSecret),
        wrappingKey,
      })),
      Effect.catchCause(() => Effect.succeed(null)),
      Effect.map((answer) => self.postMessage(answer)),
    ),
  );
