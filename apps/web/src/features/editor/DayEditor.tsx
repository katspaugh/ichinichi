import type { Day, Note } from "@ichinichi/core";
import { Check, ImagePlus } from "lucide-react";
import { useCallback, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useConnection, useOnShow, useVisit, useWindowEvent } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { dateOf, dayName } from "../../ui/dates";
import type { AddToNewEntry } from "../../ui/feature";
import { explain } from "../../ui/problems";
import { Navigation } from "../navigation";
import content from "./content.module.css";
import styles from "./DayView.module.css";
import { emptyMessage } from "./emptyDays";
import { blocksOf, entriesOf, ruleFor, type Blocks, type Entry } from "./entries";
import list from "./Entries.module.css";
import card from "./Entry.module.css";
import { modeOf, type EditorEvent, type Open, type Place, type Region } from "./machine";
import { moonOn } from "./moon";
import { connectRegion, isOwnDrag, type Region as TextRegion } from "./region";
import { Editors } from "./service";

type Send = (event: EditorEvent) => void;

/**
 * An element whose text the user edits. `region` says which part of the note it is.
 * Returns also what adds images where the caret was when it is called.
 */
function useText(day: Day, blocks: Blocks, seen: number, region: () => Region, send: Send) {
  const value = useMemo(() => ({ blocks, seen }), [blocks, seen]);
  const { addImages, watchImage } = useService(Editors);
  return useConnection(
    (element: HTMLDivElement) =>
      connectRegion(element, (edit) => send({ _tag: "Edited", region: region(), ...edit }), {
        watch: watchImage,
        onFiles: (files, place) => addImages(day, region(), place, files),
      }),
    value,
  );
}

/** A text that the user may be writing in. */
interface TextOnPage {
  readonly region: () => Region;
  readonly connection: { readonly current: TextRegion | null };
}

/**
 * Lets the user choose images. They go where the caret was when the button was pressed.
 * If it was in none of the texts that `texts` returns, they go to the end of the first.
 */
function ImageButton({
  day,
  texts,
}: {
  readonly day: Day;
  readonly texts: () => readonly [TextOnPage, ...TextOnPage[]];
}) {
  const { addImages } = useService(Editors);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<{ readonly region: Region; readonly place: Place | null }>(null);
  return (
    <div className={list.toolbar}>
      <button
        type="button"
        className={list.toolbarButton}
        aria-label="Insert image"
        title="Insert image"
        // Leaves the caret in the text, and the keyboard of a phone open.
        onPointerDown={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const all = texts();
          const places = all.map(({ connection }) => connection.current?.place() ?? null);
          const at = Math.max(0, places.findIndex(Boolean));
          target.current = { region: all[at].region(), place: places[at] };
          input.current?.click();
        }}
      >
        <ImagePlus size={18} />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={({ currentTarget }) => {
          const files = [...(currentTarget.files ?? [])];
          // Or the same file could not be chosen a second time.
          currentTarget.value = "";
          if (files.length === 0 || !target.current) return;
          addImages(day, target.current.region, target.current.place, files);
        }}
      />
    </div>
  );
}

const editable = {
  role: "textbox",
  "aria-multiline": true,
  contentEditable: true,
  suppressContentEditableWarning: true,
} as const;

const isSubmit = (event: KeyboardEvent) => event.key === "Enter" && (event.metaKey || event.ctrlKey);

function placeCaretAtEnd(element: HTMLElement) {
  element.focus();
  const selection = window.getSelection();
  selection?.selectAllChildren(element);
  selection?.collapseToEnd();
}

function Composer({
  connect,
  send,
  children,
}: {
  readonly connect: (element: HTMLDivElement) => () => void;
  readonly children: ReactNode;
  readonly send: Send;
}) {
  const box = useOnShow<HTMLDivElement>((element) =>
    element.querySelector<HTMLElement>("[contenteditable]")?.focus(),
  );
  const focus = () => box.current?.querySelector<HTMLElement>("[contenteditable]")?.focus();
  const finish = () => {
    send({ _tag: "EntryFinished" });
    focus();
  };
  useWindowEvent("keydown", (event) => {
    if (event.key !== "n" || event.metaKey || event.ctrlKey || event.altKey) return;
    const { target } = event;
    if (target instanceof HTMLElement && (target.isContentEditable || target.matches("input"))) return;
    event.preventDefault();
    focus();
  });
  return (
    <div className={list.topCard} ref={box}>
      <div
        {...editable}
        ref={connect}
        className={`${content.content} ${list.editor}`}
        aria-label="New entry"
        data-placeholder="What's on your mind?"
        onKeyDown={(event) => {
          if (!isSubmit(event)) return;
          event.preventDefault();
          finish();
        }}
      />
      <button type="button" className={list.saveButton} onClick={finish} aria-label="Save entry">
        <Check size={18} />
      </button>
      {children}
    </div>
  );
}

function EntryCard({
  day,
  entry,
  seen,
  isNew,
  canRemove,
  onFocus,
  send,
}: {
  readonly day: Day;
  readonly entry: Entry;
  readonly seen: number;
  readonly isNew: boolean;
  readonly canRemove: boolean;
  readonly onFocus: (text: TextOnPage) => void;
  readonly send: Send;
}) {
  const { id, label, blocks } = entry;
  const region = (): Region => ({ _tag: "Entry", id });
  const [connect, connection] = useText(day, blocks, seen, region, send);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const element = event.currentTarget;
    if (isSubmit(event) || event.key === "Escape") {
      event.preventDefault();
      element.blur();
    }
    if (event.key === "Backspace" && canRemove && element.hasAttribute("data-empty")) {
      event.preventDefault();
      const card = element.parentElement;
      const near = card?.previousElementSibling ?? card?.nextElementSibling;
      const text = near?.querySelector<HTMLElement>("[contenteditable]");
      if (text) placeCaretAtEnd(text);
      send({ _tag: "EntryRemoved", id });
    }
  };
  return (
    <div className={card.card} data-just-saved={isNew || undefined}>
      {label && <div className={card.timestamp}>{label}</div>}
      <div
        {...editable}
        ref={connect}
        className={`${content.content} ${card.cardContent}`}
        aria-label={label ? `Entry at ${label}` : "Entry"}
        onFocus={() => onFocus({ region, connection })}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

function Entries({
  state,
  send,
  extras,
}: {
  readonly state: Open;
  readonly send: Send;
  readonly extras: (addToNewEntry: AddToNewEntry) => ReactNode;
}) {
  const region = (): Region => ({ _tag: "Composer", rule: ruleFor(new Date()) });
  const [connect, box] = useText(
    state.day,
    useMemo(
      () => (state.composer === null ? [] : blocksOf(state.text, state.composer)),
      [state.text, state.composer],
    ),
    state.seen,
    region,
    send,
  );
  const focused = useRef<TextOnPage | null>(null);
  const addToNewEntry = useCallback<AddToNewEntry>((blocks) => box.current?.append(blocks), [box]);
  const entries = entriesOf(state.text).filter(({ id }) => id !== state.composer);
  return (
    <>
      <Composer connect={connect} send={send}>
        {extras(addToNewEntry)}
      </Composer>
      <div className={list.stack}>
        {entries.reverse().map((entry) => (
          <EntryCard
            key={entry.id}
            day={state.day}
            entry={entry}
            seen={state.seen}
            isNew={entry.id === state.finished}
            canRemove={entries.length > 1}
            onFocus={(text) => void (focused.current = text)}
            send={send}
          />
        ))}
      </div>
      <ImageButton
        day={state.day}
        texts={() => [{ region, connection: box }, ...(focused.current ? [focused.current] : [])]}
      />
    </>
  );
}

/** Text that is only shown. Goes through the same cleaning as text that is edited. */
function ReadOnlyText({ day, blocks }: { readonly day: Day; readonly blocks: Blocks }) {
  const value = useMemo(() => ({ blocks, seen: 0 }), [blocks]);
  const { addImages, watchImage } = useService(Editors);
  const [connect] = useConnection(
    (element: HTMLDivElement) =>
      connectRegion(element, () => undefined, {
        watch: watchImage,
        // Says that the day is closed.
        onFiles: (files) => addImages(day, { _tag: "Note" }, null, files),
      }),
    value,
  );
  return (
    <div ref={connect} className={`${content.content} ${card.cardContent}`} data-readonly="true" />
  );
}

function ClosedDay({ day, text }: { readonly day: Day; readonly text: Blocks }) {
  const entries = entriesOf(text);
  if (entries.length === 0) return <div className={list.emptyState}>Nothing written on this day.</div>;
  return (
    <div className={list.stack}>
      {entries.reverse().map(({ id, label, blocks }) => (
        <div key={id} className={card.card}>
          {label && <div className={card.timestamp}>{label}</div>}
          <ReadOnlyText day={day} blocks={blocks} />
        </div>
      ))}
    </div>
  );
}

function Page({ state, send }: { readonly state: Open; readonly send: Send }) {
  const region = (): Region => ({ _tag: "Note" });
  const [connect, text] = useText(state.day, state.text, state.seen, region, send);
  return (
    <div className={styles.body}>
      <div
        {...editable}
        ref={connect}
        className={`${content.content} ${styles.text}`}
        aria-label="Note"
        data-placeholder={emptyMessage(state.day)}
      />
      <ImageButton day={state.day} texts={() => [{ region, connection: text }]} />
    </div>
  );
}

function SaveStatus({ state, send }: { readonly state: Open; readonly send: Send }) {
  if (state.save._tag !== "Failed") return null;
  return (
    <span className={`${styles.status} ${styles.statusError}`} role="alert">
      Not saved. {explain(state.save.error)}
      <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
    </span>
  );
}

export interface DayParts {
  /** Beside the date. */
  readonly header: (note: Note | null) => ReactNode;
  /** Under the box for a new entry, or under the text of an older day. */
  readonly extras: (note: Note | null, addToNewEntry: AddToNewEntry | null) => ReactNode;
}

export function DayEditor({ day, header, extras }: DayParts & { readonly day: Day }) {
  const editors = useService(Editors);
  const [state, send] = useActor(editors.open(day));
  const [{ today }, navigate] = useActor(useService(Navigation));
  useVisit(
    () => send({ _tag: "Entered" }),
    () => send({ _tag: "Left" }),
  );

  const mode = state._tag === "Open" ? modeOf(state) : null;
  // A file that misses the text would replace the app in this tab.
  useWindowEvent("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  useWindowEvent("drop", (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (event.defaultPrevented || files.length === 0) return;
    if (isOwnDrag(event.dataTransfer)) {
      const isOnText = event.target instanceof Element && event.target.closest("[contenteditable]");
      // There the browser moves it.
      if (!isOnText) event.preventDefault();
      return;
    }
    event.preventDefault();
    const region: Region =
      mode === "entries" ? { _tag: "Composer", rule: ruleFor(new Date()) } : { _tag: "Note" };
    editors.addImages(day, region, null, files);
  });
  const moon = moonOn(dateOf(day));
  return (
    <div
      className={mode === "page" ? styles.editor : list.cardStack}
      onBlur={() => {
        // The caret comes back when only the window lost the focus.
        if (document.hasFocus()) send({ _tag: "CaretLeft" });
      }}
    >
      <div className={styles.header}>
        <div className={styles.headerTitle}>
          <h1 className={styles.date}>
            <span className={styles.moonEmoji} title={moon.name}>
              {moon.emoji}
            </span>{" "}
            {dayName(day)}
          </h1>
          {state._tag === "Open" && header(state.base)}
          {mode === "closed" && (
            <>
              <span className={styles.readonlyBadge}>Read only</span>
              <button
                type="button"
                className={styles.jumpToTodayButton}
                onClick={() => navigate({ _tag: "DayOpened", day: today })}
              >
                Jump to today
              </button>
            </>
          )}
        </div>
        {state._tag === "Open" && <SaveStatus state={state} send={send} />}
      </div>
      {state._tag === "Unreadable" && (
        <div className={list.emptyState} role="alert">
          This note cannot be opened. {explain(state.error)}{" "}
          <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
        </div>
      )}
      {state._tag === "Open" && mode === "entries" && (
        <Entries state={state} send={send} extras={(add) => extras(state.base, add)} />
      )}
      {state._tag === "Open" && mode === "page" && (
        <>
          <Page state={state} send={send} />
          {extras(state.base, null)}
        </>
      )}
      {state._tag === "Open" && mode === "closed" && (
        <>
          <ClosedDay day={day} text={state.text} />
          {extras(state.base, null)}
        </>
      )}
    </div>
  );
}
