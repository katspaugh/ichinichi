import { dayParts, type Day } from "@ichinichi/core";
import { Search as SearchIcon } from "lucide-react";
import type { KeyboardEvent, UIEvent } from "react";
import { OpenDialog } from "../../platform/dialogs";
import { useOnShow, useWindowEvent } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import { dateOf } from "../../ui/dates";
import { explain } from "../../ui/problems";
import type { SearchResult } from "./find";
import type { Notes, Panel, SearchEvent } from "./machine";
import styles from "./Search.module.css";
import { Search } from "./service";

type Send = (event: SearchEvent) => void;

export function SearchButton() {
  const [, send] = useActor(useService(Search));
  return (
    <button
      type="button"
      className={styles.openButton}
      onClick={() => send({ _tag: "Opened", tag: null })}
      aria-label="Search notes"
    >
      <SearchIcon className={styles.openIcon} />
    </button>
  );
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
});

const idOf = (day: Day) => `search-result-${day}`;

function Result({ result, isSelected, send }: {
  readonly result: SearchResult;
  readonly isSelected: boolean;
  readonly send: Send;
}) {
  const { day, before, match, after } = result;
  return (
    <div
      id={idOf(day)}
      role="option"
      aria-selected={isSelected}
      className={isSelected ? `${styles.resultItem} ${styles.resultItemSelected}` : styles.resultItem}
      onClick={() => send({ _tag: "Chosen", day })}
    >
      <div className={styles.resultDate}>
        <span className={styles.resultDateLabel}>{dateFormat.format(dateOf(day))}</span>
        <span className={styles.resultYear}>{dayParts(day).year}</span>
      </div>
      <div className={styles.resultSnippet}>
        {before}
        {match && <mark className={styles.highlight}>{match}</mark>}
        {after}
      </div>
    </div>
  );
}

function Results({ panel, send }: { readonly panel: Panel; readonly send: Send }) {
  const { results, selected, shown } = panel;
  const list = useOnShow<HTMLDivElement>(
    (element) =>
      element.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }),
    selected,
  );
  const onScroll = ({ currentTarget: list }: UIEvent<HTMLElement>) => {
    const isNearEnd = list.scrollTop + 2 * list.clientHeight > list.scrollHeight;
    if (isNearEnd) send({ _tag: "EndSeen" });
  };
  return (
    <>
      <div className={styles.resultCount} role="status">
        {results.length} {results.length === 1 ? "note" : "notes"} found
      </div>
      <div
        ref={list}
        id="search-results"
        role="listbox"
        aria-label="Notes found"
        className={styles.resultsList}
        onScroll={onScroll}
      >
        {results.slice(0, shown).map((result, place) => (
          <Result
            key={result.day}
            result={result}
            isSelected={place === selected}
            send={send}
          />
        ))}
      </div>
    </>
  );
}

function Answer({ notes, panel, send }: {
  readonly notes: Notes;
  readonly panel: Panel;
  readonly send: Send;
}) {
  const { query, tag, results } = panel;
  if (notes._tag === "Failed") {
    return (
      <div className={styles.emptyState} role="alert">
        Your notes could not be searched. {explain(notes.error)}
        <div className={styles.retry}>
          <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!query.trim() && tag === null) return null;
  if (results.length === 0 && notes._tag === "Reading" && !notes.known) {
    return (
      <div className={styles.emptyState} role="status">
        Reading your notes…
      </div>
    );
  }
  return (
    <>
      {notes._tag === "Ready" && notes.error && (
        <div className={styles.outdated} role="alert">
          Some changes may be missing here. {explain(notes.error)}
          <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
        </div>
      )}
      {results.length > 0 ? (
        <Results panel={panel} send={send} />
      ) : (
        <div className={styles.emptyState} role="status">
          {query.trim() ? `No notes found matching “${query}”` : `No entries tagged “${tag}”`}
        </div>
      )}
      <div className={styles.footer} aria-hidden="true">
        <span>↑↓ navigate</span>
        <span>↵ open note</span>
        <span>esc close</span>
      </div>
    </>
  );
}

/** Moves the focus round inside the dialog, so that the keyboard stays with it. */
function stayInside(event: KeyboardEvent<HTMLElement>) {
  event.preventDefault();
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>("input, button")];
  const now = all.findIndex((element) => element === document.activeElement);
  const next = event.shiftKey ? (now <= 0 ? all.length : now) - 1 : (now + 1) % all.length;
  all[next]?.focus();
}

function OpenSearch({ notes, panel, send }: {
  readonly notes: Notes;
  readonly panel: Panel;
  readonly send: Send;
}) {
  const { tag, results, selected } = panel;
  const input = useOnShow<HTMLInputElement>((element) => {
    const before = document.activeElement;
    element.focus();
    return () => {
      // Unless a day was opened, which takes the focus itself.
      const now = document.activeElement;
      const isFree = now === null || now === document.body || now === element;
      if (isFree && before instanceof HTMLElement) before.focus();
    };
  });
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Tab") return stayInside(event);
    const keys: Readonly<Record<string, SearchEvent>> = {
      Escape: { _tag: "Closed" },
      ArrowDown: { _tag: "Moved", step: 1 },
      ArrowUp: { _tag: "Moved", step: -1 },
      Enter: { _tag: "Chosen" },
    };
    const meaning = keys[event.key];
    const isOnButton = event.key === "Enter" && event.target instanceof HTMLButtonElement;
    if (!meaning || isOnButton) return;
    event.preventDefault();
    send(meaning);
  };
  const selectedDay = results[selected]?.day;
  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      // A click on the text of a result list must not take the keyboard elsewhere.
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if (event.target === event.currentTarget) send({ _tag: "Closed" });
      }}
    >
      <OpenDialog />
      <div className={styles.container}>
        <div className={styles.inputWrapper}>
          <SearchIcon className={styles.searchIcon} />
          {tag !== null && <span className={styles.tagFilter}>{tag}</span>}
          {/* Keeps its own text: a value from outside would arrive late and move the caret. */}
          <input
            ref={input}
            className={styles.input}
            type="text"
            role="combobox"
            aria-label="Search notes"
            aria-expanded={results.length > 0}
            aria-controls="search-results"
            aria-activedescendant={selectedDay && idOf(selectedDay)}
            placeholder={tag === null ? "Search notes..." : `Search within ${tag}...`}
            onChange={(event) => send({ _tag: "Typed", query: event.target.value })}
            autoComplete="off"
            spellCheck={false}
          />
          <span className={styles.escBadge}>ESC</span>
        </div>
        <Answer notes={notes} panel={panel} send={send} />
      </div>
    </div>
  );
}

/** The search, above everything else. Opens with Cmd or Ctrl and K. */
export function SearchDialog() {
  const [{ notes, panel }, send] = useActor(useService(Search));
  useWindowEvent("keydown", (event) => {
    // With Caps Lock it is "K". Shift belongs to a shortcut of the browser.
    const isShortcut = event.key.toLowerCase() === "k" && !event.shiftKey;
    if (!isShortcut || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    send({ _tag: "Opened", tag: null });
  });
  if (!panel) return null;
  // Another tag is another search, with an empty box.
  return <OpenSearch key={panel.tag ?? ""} notes={notes} panel={panel} send={send} />;
}
