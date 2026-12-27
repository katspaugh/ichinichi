import { compareDays, dayParts, type Day } from "@ichinichi/core";
import { useActor, useService } from "../../platform/runtime";
import { dateOf, monthName } from "../../ui/dates";
import { Navigation } from "../navigation";
import { previewDays } from "./previewDays";
import styles from "./Preview.module.css";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const shortDate = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
});

function MiniCalendar({ today }: { readonly today: Day }) {
  const { year, month } = dayParts(today);
  const { blanks, days } = previewDays(today);
  return (
    // Only a picture: its dots are invented.
    <div className={styles.miniCalendar} aria-hidden="true">
      <div className={styles.calendarHeader}>
        {monthName(month)} {year}
      </div>
      <div className={styles.weekdayRow}>
        {weekdays.map((weekday) => (
          <div key={weekday} className={styles.weekday}>
            {weekday.charAt(0)}
          </div>
        ))}
      </div>
      <div className={styles.daysGrid}>
        {days.map(({ day, hasNote }, index) => {
          const order = compareDays(day, today);
          const look = order === 0 ? styles.todayDay : order > 0 ? styles.futureDay : "";
          return (
            <div
              key={day}
              className={`${styles.dayCell} ${look}`}
              style={index === 0 ? { gridColumnStart: blanks + 1 } : undefined}
            >
              {dayParts(day).day}
              {hasNote && <span className={styles.indicator} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MiniNote({ today }: { readonly today: Day }) {
  const mod = /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";
  return (
    <div className={styles.miniEditor}>
      <div className={styles.editorHeader}>
        <span className={styles.editorDate}>{shortDate.format(dateOf(today))}</span>
      </div>
      <div className={styles.editorContent}>
        <p>One note per day. Simple and calm.</p>
        <hr data-label="2:30 PM" />
        <p>
          Format with <strong>{mod}+B</strong>, <em>{mod}+I</em>, <u>{mod}+U</u>,{" "}
          <s>{mod}+Shift+X</s>
        </p>
        <p>
          <strong>
            <em>
              <u>Happy journaling!</u>
            </em>
          </strong>
        </p>
      </div>
    </div>
  );
}

/** A small picture of the app: this month, and a note. */
export function Preview() {
  const [{ today }] = useActor(useService(Navigation));
  return (
    <div className={styles.preview}>
      <MiniCalendar today={today} />
      <MiniNote today={today} />
    </div>
  );
}
