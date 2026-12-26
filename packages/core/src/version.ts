import { Schema } from "effect";

/**
 * How many writes by each writer a note includes. Sealed with the note, so the
 * server can neither forge it nor pass one branch off as the successor of another.
 */
export const Version = Schema.Record(
  Schema.String,
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
);
export type Version = typeof Version.Type;

/** Whether `a` includes every write that `b` includes. */
export const includes = (a: Version, b: Version): boolean =>
  Object.entries(b).every(([writer, count]) => (Object.hasOwn(a, writer) ? a[writer] : 0) >= count);

/** The version of a new write by `writer` on top of `parents`. */
export function nextVersion(writer: string, ...parents: ReadonlyArray<Version>): Version {
  const joined = new Map<string, number>();
  for (const parent of parents) {
    for (const [name, count] of Object.entries(parent)) {
      joined.set(name, Math.max(joined.get(name) ?? 0, count));
    }
  }
  joined.set(writer, (joined.get(writer) ?? 0) + 1);
  return Object.fromEntries(joined);
}
