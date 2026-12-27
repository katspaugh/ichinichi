import { Option, Redacted, Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import type { Account } from "./registry";

export interface SessionLink {
  readonly _tag: "Session";
  readonly purpose: "Reset" | "Confirm";
  /** As the link claims. Only the server can tell whether that is true. */
  readonly account: Account;
  readonly accessToken: Redacted.Redacted<string>;
  readonly refreshToken: Redacted.Redacted<string>;
}

/** What a link in an email brings along. */
export type EmailLink = SessionLink | { readonly _tag: "Expired" };

const Claims = Schema.fromJsonString(
  Schema.Struct({ sub: Schema.NonEmptyString, email: Schema.String }),
);

const decodeClaims = Schema.decodeUnknownOption(Claims);

/** The middle part of the token is plain JSON. */
const readClaims = (token: string): Account | null =>
  Result.getSuccess(Base64Url.decodeString(token.split(".")[1] ?? "")).pipe(
    Option.flatMap(decodeClaims),
    Option.map(({ sub, email }) => ({ id: sub, email })),
    Option.getOrNull,
  );

/** Null if the address has nothing to do with an email of ours. */
export function parseLink(hash: string): EmailLink | null {
  const fields = new URLSearchParams(hash.replace(/^#/, ""));
  const [access, refresh] = [fields.get("access_token"), fields.get("refresh_token")];
  if (access && refresh) {
    const account = readClaims(access);
    if (!account) return { _tag: "Expired" };
    return {
      _tag: "Session",
      purpose: fields.get("type") === "recovery" ? "Reset" : "Confirm",
      account,
      accessToken: Redacted.make(access),
      refreshToken: Redacted.make(refresh),
    };
  }
  return fields.has("error_code") || fields.has("error_description") ? { _tag: "Expired" } : null;
}

/**
 * Takes the link out of the address, where its tokens could be copied or end up in the
 * history. Call it while the app loads, before anything else changes the address.
 */
export function takeLink(): EmailLink | null {
  const link = parseLink(location.hash);
  if (link) history.replaceState(history.state, "", location.pathname + location.search);
  return link;
}
