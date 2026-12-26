import { runTest } from "@ichinichi/testing";
import { Effect, Redacted } from "effect";
import { describe, expect, it } from "vitest";
import { checkPassword, deriveFromPassword } from "../src/index";
import { EMAIL, LOGIN_SECRET, PASSWORD } from "./vectors";

const loginSecret = (email: string, password: string) =>
  Effect.map(deriveFromPassword(email, Redacted.make(password)), (derived) =>
    Redacted.value(derived.loginSecret),
  );

describe("deriveFromPassword", () => {
  it("still derives the login secret existing accounts use", () =>
    runTest(
      Effect.map(loginSecret(EMAIL, PASSWORD), (secret) => expect(secret).toBe(LOGIN_SECRET)),
    ));

  it("ignores email case and surrounding spaces", () =>
    runTest(
      Effect.map(loginSecret("  Ada@Example.COM\n", PASSWORD), (secret) =>
        expect(secret).toBe(LOGIN_SECRET),
      ),
    ));

  it("treats composed and decomposed passwords as the same", () =>
    runTest(
      Effect.gen(function* () {
        const [composed, decomposed] = ["\u00e9t\u00e9 \u3067", "e\u0301te\u0301 \u3066\u3099"];
        expect(composed).not.toBe(decomposed);
        expect(yield* loginSecret(EMAIL, composed)).toBe(yield* loginSecret(EMAIL, decomposed));
      }),
    ));

  it("treats full-width and half-width letters as the same, as input methods mix them", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* loginSecret(EMAIL, "\uff41\uff42\uff43")).toBe(
          yield* loginSecret(EMAIL, "abc"),
        );
      }),
    ));

  it("gives different secrets for different emails and passwords", () =>
    runTest(
      Effect.gen(function* () {
        expect(yield* loginSecret("bob@example.com", PASSWORD)).not.toBe(LOGIN_SECRET);
        // Case and spaces matter in a password.
        expect(yield* loginSecret(EMAIL, `${PASSWORD} `)).not.toBe(LOGIN_SECRET);
      }),
    ));

  it("reports a password that cannot be derived from", () =>
    runTest(
      Effect.map(Effect.flip(deriveFromPassword(EMAIL, Redacted.make(""))), (error) =>
        expect(error).toMatchObject({ _tag: "KeyDerivationFailed" }),
      ),
    ));

  it("keeps the wrapping key inside WebCrypto and the login secret out of logs", () =>
    runTest(
      Effect.gen(function* () {
        const derived = yield* deriveFromPassword(EMAIL, Redacted.make(PASSWORD));
        expect(derived.wrappingKey.extractable).toBe(false);
        expect(`${derived.loginSecret} ${JSON.stringify(derived)}`).not.toContain(LOGIN_SECRET);
      }),
    ));
});

describe("checkPassword", () => {
  const check = (password: string, email = EMAIL) =>
    runTest(
      checkPassword(Redacted.make(password), email).pipe(
        Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "ok" }),
      ),
    );

  it.each([
    ["eleven characters", "xK9#mQ2$vL7", "PasswordTooShort"],
    ["twelve characters", "xK9#mQ2$vL7p", "ok"],
    ["characters, not UTF-16 units", "\u{1f98a}\u{1f335}\u{1f3ba}\u{1fa90}\u{1f9ca}\u{1f33b}", "PasswordTooShort"],
    ["a common password", "password1234", "PasswordTooWeak"],
    ["one character repeated", "aaaaaaaaaaaaaaaa", "PasswordTooWeak"],
    ["a keyboard run", "qwertyuiop[]", "PasswordTooWeak"],
    ["a passphrase", PASSWORD, "ok"],
  ])("%s", async (_name, password, expected) => expect(await check(password)).toBe(expected));

  it("does not count the user's own email as strength", async () => {
    const email = "zbigniewkrol@mxtoolwerk.example";
    expect(await check("zbigniewkrol")).toBe("ok");
    expect(await check("zbigniewkrol", email)).toBe("PasswordTooWeak");
    expect(await check("ZbigniewKrol1", email)).toBe("PasswordTooWeak");
    expect(await check(email, email)).toBe("PasswordTooWeak");
  });
});
