import { Effect, type Scope } from "effect";
import { KeyId, type Envelope } from "@ichinichi/contracts";

let counter = 0;

/** A distinct envelope each time, like a real one with a random nonce. */
export function envelope(label = ""): Envelope {
  counter++;
  return {
    v: 1,
    keyId: KeyId.make("test-key"),
    nonce: Uint8Array.of(counter >> 16, counter >> 8, counter),
    ciphertext: Uint8Array.from(`${counter}:${label}`, (char) => char.charCodeAt(0)),
  };
}

/** Runs a test effect with its own scope. Any failure fails the test. */
export const runTest = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>): Promise<A> =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.timeout("4 seconds")));
