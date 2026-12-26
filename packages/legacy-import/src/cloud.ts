import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Effect, Option, Redacted, Result, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { Offline, Rejected, Unauthorized, type RemoteError } from "@ichinichi/contracts";
import { sha256 } from "./hash";
import { keysOf, openSealed, openText, unwrapWithPassword, type OldKeys } from "./keys";
import { CannotRead, damagedImage, toTime, type OldImage, type OldJournal } from "./oldJournal";
import { decodeWith, openNotes } from "./sealedNotes";

/** The Supabase project of the old app. */
export interface OldServer {
  readonly url: string;
  /** The public ("anon") key. */
  readonly publicKey: string;
}

/** Wrong email or password. */
export class WrongSignIn extends Schema.TaggedError<WrongSignIn>()("WrongSignIn", {}) {}

const BUCKET = "note-images";
/** Supabase answers with at most 1000 rows unless told otherwise. */
const PAGE = 1000;

/**
 * Lets nothing through that could change old data. Reads are GET requests, and
 * signing in is the only other request there is.
 */
export const readOnlyFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname, search } = new URL(request.url);
  // The same address with another grant would renew a session, which changes it.
  const isSignIn =
    request.method === "POST" && pathname + search === "/auth/v1/token?grant_type=password";
  if (request.method !== "GET" && !isSignIn) {
    throw new Error(`Refused to send ${request.method} to the old app's server`);
  }
  return fetch(request);
};

/** Its own session in memory, so the old app stays signed in as it is. */
const connect = ({ url, publicKey }: OldServer) =>
  createClient(url, publicKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: "ichinichi-import",
    },
    global: { fetch: readOnlyFetch },
  });

const isOutage = (status: number) => !status || status === 408 || status === 429 || status >= 500;

function toRemoteError(status: number, message: string): RemoteError {
  if (isOutage(status)) return new Offline();
  return status === 401 || status === 403 ? new Unauthorized() : new Rejected({ message });
}

/** The client reports failures as values, so a throw means no answer. */
const ask = <A>(call: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: async () => call(), catch: () => new Offline() });

/** Every row of the user, page after page, in the order of a column that is unique. */
const readRows = Effect.fnUntraced(function* (
  client: SupabaseClient,
  table: string,
  userId: string,
  column: string,
) {
  const decodeKey = Schema.decodeUnknownOption(Schema.Struct({ [column]: Schema.String }));
  const rows: unknown[] = [];
  for (let last: string | null = null; ; ) {
    const { data, error, status } = yield* ask(() => {
      const query = client.from(table).select("*").eq("user_id", userId);
      return (last === null ? query : query.gt(column, last)).order(column).limit(PAGE);
    });
    if (error) return yield* toRemoteError(status, error.message);
    const page: ReadonlyArray<unknown> = data;
    // Not "fewer than asked for": the server may have a lower limit of its own.
    if (page.length === 0) return rows;
    rows.push(...page);
    const key = Option.getOrNull(decodeKey(page.at(-1)));
    if (!key) return yield* new Rejected({ message: `${table} has a row without ${column}` });
    last = key[column];
  }
});

const optionalText = Schema.optional(Schema.NullOr(Schema.String));
const optionalFlag = Schema.optional(Schema.NullOr(Schema.Boolean));
const base64 = Schema.Uint8ArrayFromBase64;

const KeyRow = Schema.Struct({
  wrapped_dek: base64,
  dek_iv: base64,
  kdf_salt: base64,
  kdf_iterations: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
const decodeKeyRow = Schema.decodeUnknownOption(KeyRow);

const NoteRow = Schema.Struct({
  date: Schema.String,
  key_id: optionalText,
  ciphertext: Schema.String,
  nonce: Schema.String,
  updated_at: optionalText,
  _deleted: optionalFlag,
  /** What `_deleted` was called before April 2026. No longer kept up to date. */
  deleted: optionalFlag,
});

const ImageRow = Schema.Struct({
  id: Schema.String,
  note_date: Schema.String,
  filename: Schema.String,
  mime_type: Schema.String,
  width: Schema.NullOr(Schema.Finite),
  height: Schema.NullOr(Schema.Finite),
  key_id: optionalText,
  nonce: optionalText,
  sha256: optionalText,
  ciphertext_path: optionalText,
  storage_path: optionalText,
  _deleted: optionalFlag,
  deleted: optionalFlag,
});
type ImageRow = typeof ImageRow.Type;
const decodeImageRow = Schema.decodeUnknownOption(ImageRow);

const SealedFile = Schema.fromJsonString(
  Schema.Struct({ keyId: optionalText, ciphertext: Schema.String, nonce: Schema.String }),
);
const decodeSealedFile = Schema.decodeUnknownOption(SealedFile);

const cannot = (reason: CannotRead["reason"]) => new CannotRead({ reason });

/** The file under the first path that exists. Old versions of the app used others. */
const download = Effect.fnUntraced(function* (
  client: SupabaseClient,
  userId: string,
  row: ImageRow,
) {
  const paths = [
    `${userId}/${row.note_date}/${row.id}.enc`,
    row.ciphertext_path,
    row.storage_path,
    `${userId}/${row.id}`,
  ];
  for (const path of new Set(paths.filter((path) => path != null))) {
    const { data, error } = yield* ask(() => client.storage.from(BUCKET).download(path)).pipe(
      Effect.mapError(() => cannot("Unreachable")),
    );
    if (data) {
      const buffer = yield* Effect.tryPromise({
        try: () => data.arrayBuffer(),
        catch: () => cannot("Unreachable"),
      });
      return new Uint8Array(buffer);
    }
    const isMissing = /not.?found/i.test(error.message);
    if (!isMissing) return yield* cannot("Unreachable");
  }
  return yield* cannot("Missing");
});

/** A file is JSON today. It used to be the sealed bytes, and before that the image. */
const readImage = Effect.fnUntraced(function* (
  client: SupabaseClient,
  userId: string,
  keys: OldKeys,
  row: ImageRow,
) {
  const file = yield* download(client, userId, row);
  const sealed = Option.getOrNull(decodeSealedFile(new TextDecoder().decode(file)));
  let bytes = file;
  if (sealed) {
    bytes = yield* openText(keys, "image", sealed.keyId ?? row.key_id, sealed);
  } else if (row.nonce) {
    const nonce = Result.getOrNull(Base64.decode(row.nonce));
    if (!nonce) return yield* cannot("Damaged");
    bytes = yield* openSealed(keys, "image", row.key_id, { nonce, ciphertext: file });
  }
  if (row.sha256 && (yield* sha256(bytes)) !== row.sha256) return yield* cannot("Damaged");
  return bytes;
});

/**
 * Signs in the old way, once, and reads the account's journal. `deviceKeys` help with
 * notes sealed by a key that this password does not open.
 */
export const readCloud = Effect.fn("readCloud")(function* (
  server: OldServer,
  email: string,
  password: Redacted.Redacted<string>,
  deviceKeys: OldKeys,
): Effect.fn.Return<OldJournal, WrongSignIn | RemoteError> {
  const client = connect(server);
  const { data, error } = yield* ask(() =>
    client.auth.signInWithPassword({ email, password: Redacted.value(password) }),
  );
  if (error?.code === "invalid_credentials") return yield* new WrongSignIn();
  if (error) return yield* toRemoteError(error.status ?? 0, error.message);
  const userId = data.user.id;

  const keyRows = yield* readRows(client, "user_keyrings", userId, "key_id");
  const unwrapped = yield* Effect.forEach(keyRows, (row) =>
    Option.match(decodeKeyRow(row), {
      onNone: () => Effect.succeed(null),
      onSome: ({ kdf_salt, kdf_iterations, dek_iv, wrapped_dek }) =>
        unwrapWithPassword(
          password,
          { salt: kdf_salt, iterations: kdf_iterations },
          { nonce: dek_iv, ciphertext: wrapped_dek },
        ),
    }),
  );
  const keys = keysOf([...unwrapped, ...deviceKeys.values()]);

  const { notes, unreadNotes } = yield* openNotes(
    "cloud",
    keys,
    yield* readRows(client, "notes", userId, "date"),
    decodeWith(NoteRow, (row) => ({
      ...row,
      keyId: row.key_id,
      updatedAt: toTime(row.updated_at),
      isDeleted: row._deleted ?? row.deleted ?? false,
    })),
  );
  const images = (yield* readRows(client, "note_images", userId, "id")).map((row): OldImage => {
    const stored = Option.getOrNull(decodeImageRow(row));
    if (!stored) return damagedImage("cloud", row);
    return {
      id: stored.id,
      name: stored.filename,
      type: stored.mime_type,
      width: stored.width ?? 0,
      height: stored.height ?? 0,
      date: stored.note_date,
      isDeleted: stored._deleted ?? stored.deleted ?? false,
      place: "cloud",
      bytes: readImage(client, userId, keys, stored),
    };
  });
  return { id: userId, notes, images, unreadNotes, unreadDatabases: [] };
});
