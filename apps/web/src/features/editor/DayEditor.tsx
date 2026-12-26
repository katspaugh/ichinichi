import type { Day, Note } from "@ichinichi/core";
import { Check } from "lucide-react";
import { useCallback, useMemo, type KeyboardEvent, type ReactNode } from "react";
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
import { modeOf, type EditorEvent, type Open, type Region } from "./machine";
import { moonOn } from "./moon";
import { connectRegion } from "./region";
import { Editors } from "./service";

type Send = (event: EditorEvent) => void;

/** An element whose text the user edits. `region` says which part of the note it is. */
function useText(blocks: Blocks, seen: number, region: () => Region, send: Send) {
  const value = useMemo(() => ({ blocks, seen }), [blocks, seen]);
  return useConnection(
    (element: HTMLDivElement) =>
      connectRegion(element, (edit) => send({ _tag: "Edited", region: region(), ...edit })),
    value,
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
  entry,
  seen,
  isNew,
  canRemove,
  send,
}: {
  readonly entry: Entry;
  readonly seen: number;
  readonly isNew: boolean;
  readonly canRemove: boolean;
  readonly send: Send;
}) {
  const { id, label, blocks } = entry;
  const [connect] = useText(blocks, seen, () => ({ _tag: "Entry", id }), send);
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
  const [connect, box] = useText(
    useMemo(
      () => (state.composer === null ? [] : blocksOf(state.text, state.composer)),
      [state.text, state.composer],
    ),
    state.seen,
    () => ({ _tag: "Composer", rule: ruleFor(new Date()) }),
    send,
  );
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
            entry={entry}
            seen={state.seen}
            isNew={entry.id === state.finished}
            canRemove={entries.length > 1}
            send={send}
          />
        ))}
      </div>
    </>
  );
}

/** Text that is only shown. Goes through the same cleaning as text that is edited. */
function ReadOnlyText({ blocks }: { readonly blocks: Blocks }) {
  const value = useMemo(() => ({ blocks, seen: 0 }), [blocks]);
  const [connect] = useConnection(
    (element: HTMLDivElement) => connectRegion(element, () => undefined),
    value,
  );
  return (
    <div ref={connect} className={`${content.content} ${card.cardContent}`} data-readonly="true" />
  );
}

function ClosedDay({ text }: { readonly text: Blocks }) {
  const entries = entriesOf(text);
  if (entries.length === 0) return <div className={list.emptyState}>Nothing written on this day.</div>;
  return (
    <div className={list.stack}>
      {entries.reverse().map(({ id, label, blocks }) => (
        <div key={id} className={card.card}>
          {label && <div className={card.timestamp}>{label}</div>}
          <ReadOnlyText blocks={blocks} />
        </div>
      ))}
    </div>
  );
}

function Page({ state, send }: { readonly state: Open; readonly send: Send }) {
  const [connect] = useText(state.text, state.seen, () => ({ _tag: "Note" }), send);
  return (
    <div className={styles.body}>
      <div
        {...editable}
        ref={connect}
        className={`${content.content} ${styles.text}`}
        aria-label="Note"
        data-placeholder={emptyMessage(state.day)}
      />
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
  const [state, send] = useActor(useService(Editors).open(day));
  const [{ today }, navigate] = useActor(useService(Navigation));
  useVisit(
    () => send({ _tag: "Entered" }),
    () => send({ _tag: "Left" }),
  );

  const mode = state._tag === "Open" ? modeOf(state) : null;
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
          <ClosedDay text={state.text} />
          {extras(state.base, null)}
        </>
      )}
    </div>
  );
}
