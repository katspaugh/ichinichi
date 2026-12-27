// @vitest-environment jsdom
import { Redacted } from "effect";
import { describe, expect, it } from "vitest";
import { parseLink, takeLink } from "../../../src/features/account/link";

/** As the server signs them: three parts in base64url without padding. */
const token = (claims: object) =>
  ["{}", JSON.stringify(claims), "signature"]
    .map((part) => Buffer.from(part).toString("base64url"))
    .join(".");
const access = token({ sub: "user-1", email: "änn@example.org", aud: "authenticated" });
const hash = (type: string) => `#access_token=${access}&expires_in=3600&refresh_token=r1&type=${type}`;

describe("a link from an email", () => {
  it("names its account and purpose", () => {
    const link = parseLink(hash("recovery"));
    expect(link).toMatchObject({
      _tag: "Session",
      purpose: "Reset",
      account: { id: "user-1", email: "änn@example.org" },
    });
    if (link?._tag !== "Session") throw new Error("no link");
    expect(Redacted.value(link.accessToken)).toBe(access);
    expect(Redacted.value(link.refreshToken)).toBe("r1");
    expect(JSON.stringify(link)).not.toContain(access);
    expect(parseLink(hash("signup"))).toMatchObject({ purpose: "Confirm" });
  });

  it("is of no use with an error or a token that is none", () => {
    const expired = "#error=access_denied&error_code=otp_expired&error_description=Email+link";
    expect(parseLink(expired)).toEqual({ _tag: "Expired" });
    for (const broken of ["abc", "a.b.c", token({ sub: 1 }), token([])]) {
      expect(parseLink(`#access_token=${broken}&refresh_token=r`)).toEqual({ _tag: "Expired" });
    }
  });

  it("is told apart from other addresses", () => {
    for (const other of ["", "#", "#section", "#access_token=x"]) expect(parseLink(other)).toBeNull();
  });

  it("leaves the address at once, and nothing else in it changes", () => {
    window.history.replaceState({ kept: true }, "", `/?date=01-01-2020${hash("recovery")}`);
    expect(takeLink()).not.toBeNull();
    expect(location.href).toMatch(/\/\?date=01-01-2020$/);
    expect(window.history.state).toEqual({ kept: true });
    window.history.replaceState(null, "", "/#section");
    expect(takeLink()).toBeNull();
    expect(location.hash).toBe("#section");
  });
});
