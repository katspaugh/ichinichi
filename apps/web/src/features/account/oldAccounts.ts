import type { RemoteError } from "@ichinichi/contracts";
import { Context, Effect, Layer, type Redacted } from "effect";
import { WrongCredentials } from "./errors";

type Password = Redacted.Redacted<string>;

/** Accounts of the old app, which are on a server of their own and can only be read. */
export class OldAccounts extends Context.Service<
  OldAccounts,
  {
    /** Whether somebody had one in this browser. */
    readonly wereUsedHere: Effect.Effect<boolean>;
    /**
     * Sends the password itself, as the old app did, and reads all notes of the account.
     * They wait for `bring`.
     */
    signIn(email: string, password: Password): Effect.Effect<void, WrongCredentials | RemoteError>;
    /** Whether the old server was sent this password since the page was loaded, right or wrong. */
    isKnown(password: Password): boolean;
    /** Copies the notes that `signIn` has read into the journal on screen. */
    readonly bring: Effect.Effect<void>;
  }
>()("@ichinichi/web/OldAccounts") {}

/** For a build that does not know the old server. */
export const noOldAccounts = Layer.succeed(
  OldAccounts,
  OldAccounts.of({
    wereUsedHere: Effect.succeed(false),
    signIn: () => Effect.fail(new WrongCredentials()),
    isKnown: () => false,
    bring: Effect.void,
  }),
);
