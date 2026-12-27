import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import type { DayExtraBelowProps, DayExtraProps } from "../../ui/feature";
import { explain } from "../../ui/problems";
import { newSection, sectionHue } from "../../ui/sections";
import { Navigation } from "../navigation";
import { Preferences } from "../preferences";
import { Search } from "../search";
import { dayCounts, streakOf } from "./habits";
import styles from "./Habits.module.css";
import { Habits } from "./service";
import { useDayTypes } from "./useDayTypes";

/** How long each habit has been kept up. Only beside today's date. */
export function Streaks({ day }: DayExtraProps) {
  const [{ pinned }] = useActor(useService(Habits));
  const [{ today }] = useActor(useService(Navigation));
  const days = useDayTypes();
  if (day !== today || pinned.length === 0) return null;
  return (
    <span className={styles.streaks} role="group" aria-label="Habit streaks">
      {pinned.map((type) => {
        const streak = streakOf(days, type, today);
        return (
          <span
            key={type}
            className={`${styles.streak} ${styles.hue}`}
            data-hue-slot={sectionHue(type)}
            title={`${type}: ${streak} day streak`}
          >
            <span className={styles.streakDot} aria-hidden="true" />
            <b>{streak}</b> {type}
          </span>
        );
      })}
    </span>
  );
}

/**
 * The habits under the box for a new entry. One that is done today is filled. Writing
 * a section is how a habit gets done, so each starts one.
 */
export function HabitChips({ day, addToNewEntry }: DayExtraBelowProps) {
  const [{ pinned }] = useActor(useService(Habits));
  const done = useDayTypes().get(day) ?? [];
  if (!addToNewEntry || pinned.length === 0) return null;
  return (
    <div className={styles.chips} role="group" aria-label="Habits">
      {pinned.map((type) => {
        const isDone = done.includes(type);
        return (
          <button
            key={type}
            type="button"
            className={`${styles.chip} ${styles.hue}`}
            data-hue-slot={sectionHue(type)}
            data-done={isDone || undefined}
            aria-label={isDone ? `${type}, done today` : type}
            title={`Start a +${type} entry`}
            onClick={() => addToNewEntry(newSection(type))}
          >
            <span className={styles.chipDot} aria-hidden="true" />
            {type}
          </button>
        );
      })}
    </div>
  );
}

/** Says what went wrong with the list of habits, and offers a way on. */
function HabitProblem() {
  const [state, send] = useActor(useService(Habits));
  if (state._tag === "Reading" || state.error === null) return null;
  const isUnread = state._tag === "Failed";
  return (
    <div className={styles.problem} role="alert">
      <p className={styles.help}>
        {isUnread ? "Your habits cannot be read. " : "Your habits are not stored. "}
        {explain(state.error)}
      </p>
      <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
      {isUnread && (
        <Button onClick={() => send({ _tag: "StartedOver" })}>Start a new list</Button>
      )}
    </div>
  );
}

const daysText = (days: number) => (days === 1 ? "1 day" : `${days} days`);

/** All section types that notes have. A pinned one is a habit. */
export function HabitSettings() {
  const [{ _tag, pinned }, send] = useActor(useService(Habits));
  const [, search] = useActor(useService(Search));
  const [, prefer] = useActor(useService(Preferences));
  const types = dayCounts(useDayTypes(), pinned);
  const show = (tag: string) => {
    prefer({ _tag: "PanelClosed" });
    search({ _tag: "Opened", tag });
  };
  return (
    <div className={styles.section}>
      <p className={styles.sectionLabel}>Habits</p>
      {types.length === 0 ? (
        <p className={styles.help}>No activity tags yet.</p>
      ) : (
        <p className={styles.help}>Switch on what you want to see on the calendar and today.</p>
      )}
      <HabitProblem />
      {types.map(({ type, days }) => (
        <div key={type} className={styles.row}>
          <button
            type="button"
            className={styles.type}
            aria-label={`${type}, ${daysText(days)}`}
            onClick={() => show(type)}
          >
            <span
              className={`${styles.swatch} ${styles.hue}`}
              data-hue-slot={sectionHue(type)}
              aria-hidden="true"
            />
            <span className={styles.name}>{type}</span>
            <span className={styles.count}>{daysText(days)}</span>
          </button>
          <button
            type="button"
            className={styles.switch}
            role="switch"
            aria-checked={pinned.includes(type)}
            aria-label={`Track ${type} as a habit`}
            disabled={_tag === "Failed"}
            onClick={() => send({ _tag: "Toggled", type })}
          >
            <span className={styles.switchThumb} />
          </button>
        </div>
      ))}
    </div>
  );
}
