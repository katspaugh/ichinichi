import { DateTime, Effect, Layer, PubSub, Stream } from "effect";
import {
  JournalCrypto,
  RecordStore,
  StaleRecord,
  StoreDamaged,
  type Envelope,
  type LocalRecord,
  type OpenError,
  type RecordId,
} from "@ichinichi/contracts";
import {
  decodeNote,
  encodeNote,
  includes,
  isBlank,
  MalformedNote,
  mergeContent,
  nextVersion,
  sectionTypes,
  type Content,
  type Day,
  type NewerFormat,
  type Note,
} from "@ichinichi/core";
import {
  Journal,
  JournalBusy,
  RolledBack,
  type DaySummary,
  type JournalError,
  type JournalEvent,
} from "./service";

const MAX_RETRIES = 8;

const sameContent = (a: Content, b: Content) =>
  JSON.stringify([a.blocks, a.weather]) === JSON.stringify([b.blocks, b.weather]);

/** What to store. A note that becomes blank remembers the text it replaces. */
function body({ blocks, weather }: Content, ...replaced: ReadonlyArray<Note | null>) {
  if (!isBlank(blocks)) return { blocks, weather };
  const removed = replaced
    .map((note) => (note && !isBlank(note.blocks) ? note.blocks : note?.removed))
    .find((text) => text !== undefined);
  return { blocks: [], weather, ...(removed && { removed }) };
}

const visible = (note: Note | null) => (note && !isBlank(note.blocks) ? note : null);

const isStale = (error: unknown): error is StaleRecord => error instanceof StaleRecord;

const retryStale = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry({ times: MAX_RETRIES, while: isStale }),
    Effect.mapError((error) =>
      isStale(error) ? new JournalBusy() : (error as Exclude<E, StaleRecord>),
    ),
  );

const make = Effect.gen(function* () {
  const store = yield* RecordStore;
  const crypto = yield* JournalCrypto;
  const bus = yield* PubSub.unbounded<JournalEvent>();
  // New for every run, so a copied browser profile cannot reuse a writer's count.
  const writer = yield* crypto.randomId;

  const emit = (event: JournalEvent) => PubSub.publish(bus, event);
  const report = (error: JournalError) => emit({ _tag: "Problem", error });
  const recordIdFor = (day: Day) => crypto.recordIdFor(`note:${day}`);
  const seal = (recordId: RecordId, note: Note) => crypto.seal(recordId, encodeNote(note));
  const timestamp = Effect.map(DateTime.now, DateTime.formatIso);

  const open = Effect.fnUntraced(function* (recordId: RecordId, envelope: Envelope) {
    const note = yield* Effect.flatMap(crypto.open(recordId, envelope), decodeNote);
    // The note must belong to the record it was stored under.
    if ((yield* recordIdFor(note.day)) !== recordId) return yield* new MalformedNote();
    return note;
  });

  const openOptional = (
    recordId: RecordId,
    envelope: Envelope | null | undefined,
  ): Effect.Effect<Note | null, OpenError | MalformedNote | NewerFormat> =>
    envelope ? open(recordId, envelope) : Effect.succeed(null);

  /** Combine a waiting server version with what the user has. */
  const reconcile = Effect.fnUntraced(function* (
    { recordId, local, base: confirmed }: LocalRecord,
    incoming: Envelope,
    theirs: Note,
  ) {
    if (!local) return { envelope: incoming, keptBoth: false };
    const mine = yield* open(recordId, local);
    const base = yield* openOptional(recordId, confirmed?.envelope);
    if (base && includes(base.version, theirs.version)) return yield* new RolledBack();
    if (includes(theirs.version, mine.version)) return { envelope: incoming, keptBoth: false };
    if (includes(mine.version, theirs.version)) return { envelope: local, keptBoth: false };

    // `base` may explain what they removed only if they had really seen it.
    // Otherwise text missing from their side would be mistaken for a deletion.
    const ancestor = base && includes(theirs.version, base.version) ? base : null;
    const merged = mergeContent(ancestor, mine, theirs);
    const envelope = yield* seal(recordId, {
      day: mine.day,
      version: nextVersion(writer, mine.version, theirs.version),
      ...body(merged, mine, theirs),
      updatedAt: yield* timestamp,
    });
    return { envelope, keptBoth: merged.keptBoth };
  });

  const absorbOnce = Effect.fnUntraced(function* (recordId: RecordId) {
    const record = yield* store.get(recordId);
    if (!record?.incoming) return;
    // Opened first, so a version nobody can read never replaces anything.
    const theirs = yield* open(recordId, record.incoming.envelope);
    const merged = yield* reconcile(record, record.incoming.envelope, theirs);
    yield* store.absorbIncoming(recordId, merged.envelope, record.revision);
    if (merged.keptBoth) yield* emit({ _tag: "KeptBoth", day: theirs.day });
  });

  /** One bad record must not hold back the rest. It stays `incoming`. */
  const absorbRecord = (recordId: RecordId) =>
    retryStale(absorbOnce(recordId)).pipe(Effect.catch(report));

  const read = Effect.fn("Journal.read")(function* (day: Day) {
    const recordId = yield* recordIdFor(day);
    const record = yield* store.get(recordId);
    return visible(yield* openOptional(recordId, record?.local));
  });

  const writeOnce = Effect.fnUntraced(function* (
    ...[day, change, basedOn]: Parameters<Journal["Service"]["write"]>
  ) {
    const recordId = yield* recordIdFor(day);
    const record = yield* store.get(recordId);
    // Fails if the stored note cannot be read, so it is never written over.
    const current = yield* openOptional(recordId, record?.local);

    const edited: Content = {
      blocks: change.blocks ?? basedOn?.blocks ?? [],
      weather: change.weather === undefined ? (basedOn?.weather ?? null) : change.weather,
    };
    const origin =
      basedOn && current && includes(current.version, basedOn.version) ? basedOn : null;
    const merged = current ? mergeContent(origin, edited, current) : { ...edited, keptBoth: false };
    if (current && sameContent(merged, current)) return current;

    const note: Note = {
      day,
      version: nextVersion(writer, current?.version ?? {}, basedOn?.version ?? {}),
      ...body(merged, current),
      updatedAt: yield* timestamp,
    };
    yield* store.writeLocal(recordId, yield* seal(recordId, note), record?.revision ?? 0);
    if (merged.keptBoth) yield* emit({ _tag: "KeptBoth", day });
    return note;
  });

  const removed = Effect.fn("Journal.removed")(function* (day: Day) {
    const recordId = yield* recordIdFor(day);
    const note = yield* openOptional(recordId, (yield* store.get(recordId))?.local);
    return (note && !visible(note) && note.removed) || null;
  });

  const notes = Effect.gen(function* () {
    const found: Note[] = [];
    for (const { recordId, local } of yield* store.list) {
      const note = yield* openOptional(recordId, local).pipe(
        Effect.catch((error) => Effect.as(report(error), null)),
      );
      if (note && visible(note)) found.push(note);
    }
    // The store leaves these out of its list, so nobody else would mention them.
    for (const id of yield* store.damaged) yield* report(new StoreDamaged({ id }));
    return found;
  });

  const days = Effect.map(notes, (all) =>
    all.map(({ day, blocks }): DaySummary => ({ day, sectionTypes: sectionTypes(blocks) })),
  );

  const absorb = Effect.flatMap(store.list, (records) =>
    Effect.forEach(
      records.filter((record) => record.incoming),
      (record) => absorbRecord(record.recordId),
      { discard: true },
    ),
  );

  const onChange = Effect.fnUntraced(function* (recordId: RecordId) {
    yield* absorbRecord(recordId);
    const record = yield* store.get(recordId);
    const note = yield* openOptional(recordId, record?.local);
    if (note) yield* emit({ _tag: "Changed", day: note.day });
  }, Effect.catch(report));

  yield* store.changes.pipe(
    Stream.runForEach(onChange),
    Effect.forkScoped({ startImmediately: true }),
  );
  return Journal.of({
    read,
    write: (day, change, basedOn) => retryStale(writeOnce(day, change, basedOn)),
    removed,
    notes,
    days,
    absorb,
    events: Stream.fromPubSub(bus),
  });
});

export const layer = Layer.effect(Journal, make);
