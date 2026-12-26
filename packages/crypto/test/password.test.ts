import { Effect, Redacted, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { checkPassword, deriveFromPassword, KeySlot, unwrapWithPassword } from "../src/index";
import {
  ACCENTED_LOGIN_SECRET,
  ACCENTED_PASSWORD_SLOT,
  EMAIL,
  LOGIN_SECRET,
  PASSWORD,
  PASSWORD_SLOT,
} from "./vectors";
import { runSlow, SLOW } from "./slow";

vi.setConfig({ testTimeout: SLOW });

const loginSecret = (email: string, password: string) =>
  Effect.map(deriveFromPassword(email, Redacted.make(password)), (derived) =>
    Redacted.value(derived.loginSecret),
  );

describe("deriveFromPassword", () => {
  const accented = { secret: ACCENTED_LOGIN_SECRET, slot: ACCENTED_PASSWORD_SLOT };
  const plain = { secret: LOGIN_SECRET, slot: PASSWORD_SLOT };

  it.each([
    ["exactly as at sign-up", EMAIL, PASSWORD, plain],
    ["another email case and spaces", "  Ada@Example.COM\n", PASSWORD, plain],
    ["composed", "zo\u00eb@example.com", "\u00e9t\u00e9 \u3067", accented],
    ["a decomposed email", "zoe\u0308@example.com", "\u00e9t\u00e9 \u3067", accented],
    ["a decomposed password", "zo\u00eb@example.com", "e\u0301te\u0301 \u3066\u3099", accented],
    ["full-width, from an input method", "zo\u00eb@example.com", "\u00e9\uff54\u00e9\u3000\u3067", accented],
  ])("gives existing users both of their values: %s", (_name, email, password, expected) =>
    runSlow(
      Effect.gen(function* () {
        const derived = yield* deriveFromPassword(email, Redacted.make(password));
        expect(Redacted.value(derived.loginSecret)).toBe(expected.secret);
        const slot = yield* Schema.decodeUnknownEffect(KeySlot)(expected.slot);
        const key = yield* unwrapWithPassword(slot, derived.wrappingKey);
        expect([...Redacted.value(key)]).toEqual(Array.from({ length: 32 }, (_, index) => index));
      }),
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
