import { useActor, useService } from "../../platform/runtime";
import type { DayExtraProps } from "../../ui/feature";
import { Navigation } from "../navigation";
import { Preferences } from "../preferences";
import { Search } from "../search";
import { dayCounts, hueOf, streakOf } from "./habits";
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
            data-hue-slot={hueOf(type)}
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

const daysText = (days: number) => (days === 1 ? "1 day" : `${days} days`);

/** All section types that notes have. A pinned one is a habit. */
export function HabitSettings() {
  const [{ pinned }, send] = useActor(useService(Habits));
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
              data-hue-slot={hueOf(type)}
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
            onClick={() => send({ _tag: "Toggled", type })}
          >
            <span className={styles.switchThumb} />
          </button>
        </div>
      ))}
    </div>
  );
}
