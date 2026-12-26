import { Effect, Redacted } from "effect";
import { describe, expect, it, vi } from "vitest";
import { checkPassword, deriveFromPassword } from "../src/index";
import { ACCENTED_LOGIN_SECRET, EMAIL, LOGIN_SECRET, PASSWORD } from "./vectors";
import { runSlow, SLOW } from "./slow";

vi.setConfig({ testTimeout: SLOW });

const loginSecret = (email: string, password: string) =>
  Effect.map(deriveFromPassword(email, Redacted.make(password)), (derived) =>
    Redacted.value(derived.loginSecret),
  );

describe("deriveFromPassword", () => {
  it("still derives the login secret existing accounts use", () =>
    runSlow(
      Effect.map(loginSecret(EMAIL, PASSWORD), (secret) => expect(secret).toBe(LOGIN_SECRET)),
    ));

  it("ignores email case and surrounding spaces", () =>
    runSlow(
      Effect.map(loginSecret("  Ada@Example.COM\n", PASSWORD), (secret) =>
        expect(secret).toBe(LOGIN_SECRET),
      ),
    ));

  it.each([
    ["composed", "\u00e9t\u00e9 \u3067"],
    ["decomposed", "e\u0301te\u0301 \u3066\u3099"],
    ["full-width, as some input methods type it", "\u00e9\uff54\u00e9\u3000\u3067"],
  ])("gives one secret however the password is encoded: %s", (_name, password) =>
    runSlow(
      Effect.map(loginSecret(EMAIL, password), (secret) =>
        expect(secret).toBe(ACCENTED_LOGIN_SECRET),
      ),
    ),
  );

  it.each([
    ["email", "bob@example.com", PASSWORD],
    ["case in the password", EMAIL, PASSWORD.toUpperCase()],
    ["space after the password", EMAIL, `${PASSWORD} `],
  ])("gives another secret for another %s", (_name, email, password) =>
    runSlow(
      Effect.map(loginSecret(email, password), (secret) => expect(secret).not.toBe(LOGIN_SECRET)),
    ),
  );

  it("reports a password that cannot be derived from", () =>
    runSlow(
      Effect.map(Effect.flip(deriveFromPassword(EMAIL, Redacted.make(""))), (error) =>
        expect(error).toMatchObject({ _tag: "KeyDerivationFailed" }),
      ),
    ));

  it("keeps the wrapping key inside WebCrypto and the login secret out of logs", () =>
    runSlow(
      Effect.gen(function* () {
        const derived = yield* deriveFromPassword(EMAIL, Redacted.make(PASSWORD));
        expect(derived.wrappingKey.extractable).toBe(false);
        expect(`${derived.loginSecret} ${JSON.stringify(derived)}`).not.toContain(LOGIN_SECRET);
      }),
    ));
});

describe("checkPassword", () => {
  const check = (password: string, email = EMAIL) =>
    runSlow(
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
    ["a password of score 2", "velvetkettle", "PasswordTooWeak"],
    ["a password of score 3", "violet kettle", "ok"],
    ["a passphrase", PASSWORD, "ok"],
  ])("%s", async (_name, password, expected) => expect(await check(password)).toBe(expected));

  it("does not count the user's own email as strength", async () => {
    const email = "zbigniewkrol@mxtoolwerk.example";
    expect(await check("zbigniewkrol")).toBe("ok");
    expect(await check("zbigniewkrol", email)).toBe("PasswordTooWeak");
    expect(await check("ZbigniewKrol1", email)).toBe("PasswordTooWeak");
    expect(await check(email, email)).toBe("PasswordTooWeak");
  });

  it.each([
    ["zbigniew.krolowski", "zbigniew.krolowski@example.com"],
    ["krolowski1987", "zbigniew.krolowski@example.com"],
    ["jo.li.xu.ed.wu", "jo.li.xu.ed.wu@example.com"],
    ["qx-vb-zt-wk.example", "ada@qx-vb-zt-wk.example"],
  ])("rejects %s for %s", async (password, email) => {
    expect(await check(password)).toBe("ok");
    expect(await check(password, email)).toBe("PasswordTooWeak");
  });

  it("says so when the word lists cannot be loaded, and works once they can", async () => {
    vi.resetModules();
    vi.doMock("@zxcvbn-ts/language-en", () => {
      throw new Error("offline");
    });
    const offline = await import("../src/password");
    const attempt = () => runSlow(Effect.flip(offline.checkPassword(Redacted.make("password1234"), EMAIL)));
    expect(await attempt()).toMatchObject({ _tag: "PasswordCheckUnavailable" });
    vi.doUnmock("@zxcvbn-ts/language-en");
    expect(await attempt()).toMatchObject({ _tag: "PasswordTooWeak" });
  });
});
