import type { BlobStore, JournalCrypto, RecordStore, StoreError } from "@ichinichi/contracts";
import type { Day, Note } from "@ichinichi/core";
import type { Journal } from "@ichinichi/journal";
import type { Layer } from "effect";
import type { ComponentType } from "react";
import type { ActiveJournal, DeviceJournals, DeviceRegistry } from "../features/account";
import type { Editors } from "../features/editor";
import type { Navigation } from "../features/navigation";
import type { Notices } from "../features/notices";
import type { RemoteImages } from "../platform/remoteImages";
import type { Today } from "../platform/today";

/** A coloured dot on a day of the calendar. */
export interface DayMark {
  /** Read out after the date, so it must make sense there. Unique within a day. */
  readonly label: string;
  /** One of the eight colours of section headers. */
  readonly hue: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

/** `sectionTypes` is empty for a day without a note. */
export type MarksFor = (day: Day, sectionTypes: ReadonlyArray<string>) => ReadonlyArray<DayMark>;

/**
 * Puts HTML blocks at the end of the box for a new entry, with the caret after them,
 * as if the user had written them. See `newSection` for one that starts a section.
 */
export type AddToNewEntry = (blocks: ReadonlyArray<string>) => void;

export interface DayExtraProps {
  readonly day: Day;
  /** The stored note, or null if the day has none. Not drawn before that is known. */
  readonly note: Note | null;
}

export interface DayExtraBelowProps extends DayExtraProps {
  /** Null on days without a box for a new entry, which are all except today. */
  readonly addToNewEntry: AddToNewEntry | null;
}

/** Services that the app provides to a feature's layer. */
export type AppServices =
  | Journal
  | RecordStore
  | BlobStore
  | JournalCrypto
  | ActiveJournal
  | DeviceJournals
  | DeviceRegistry
  | Editors
  | RemoteImages
  | Today
  | Navigation
  | Notices;

/**
 * What a feature adds to the app. Everything is optional. Each part is drawn in
 * its own error boundary, and a layer that fails only leaves its own feature without
 * services. So a feature that is broken does not take the app down.
 */
export interface Feature {
  /** Must be unique. */
  readonly name: string;
  /** The feature's services. Components reach them with `useService`. */
  readonly layer?: Layer.Layer<never, StoreError, AppServices>;
  /** Buttons at the right of the header. */
  readonly HeaderAction?: ComponentType;
  /** A section of the settings panel. */
  readonly SettingsSection?: ComponentType;
  /** A hook that returns the dots for a day. The calendar calls it on every draw. */
  readonly useMarks?: () => MarksFor;
  /** Beside the date of the open day. */
  readonly DayHeader?: ComponentType<DayExtraProps>;
  /** In the card with the box for a new entry, or under the text of an older day. */
  readonly DayExtra?: ComponentType<DayExtraBelowProps>;
  /** Dialogs and messages above everything else. Always drawn, so it can be opened. */
  readonly Overlay?: ComponentType;
}
