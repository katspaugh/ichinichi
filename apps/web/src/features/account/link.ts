import { Redacted } from "effect";

/** What a link in an email brings along. */
export type EmailLink =
  | {
      readonly _tag: "Session";
      readonly purpose: "Reset" | "Confirm";
      readonly accessToken: Redacted.Redacted<string>;
      readonly refreshToken: Redacted.Redacted<string>;
    }
  | { readonly _tag: "Expired" };

/** Null if the address has nothing to do with an email of ours. */
export function parseLink(hash: string): EmailLink | null {
  const fields = new URLSearchParams(hash.replace(/^#/, ""));
  const [access, refresh] = [fields.get("access_token"), fields.get("refresh_token")];
  if (access && refresh) {
    return {
      _tag: "Session",
      purpose: fields.get("type") === "recovery" ? "Reset" : "Confirm",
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
