import { canEdit, compareDays, dayParts, type Day } from "@ichinichi/core";
import { useActor, useService } from "../../platform/runtime";
import { monthName, userLocale } from "../../ui/dates";
import type { MarksFor } from "../../ui/feature";
import { Navigation } from "../navigation";
import { Preferences } from "../preferences";
import cell from "./DayCell.module.css";
import { cellLabel, weekdays, weeksOf } from "./grid";
import { latestIn, type Notes } from "./machine";
import styles from "./MonthGrid.module.css";

const classes = (...names: ReadonlyArray<string | false>) => names.filter(Boolean).join(" ");

function DayCell({
  day,
  today,
  types,
  marks,
  isSelected,
  onOpen,
}: {
  readonly day: Day;
  readonly today: Day;
  /** Undefined when the day has no note. */
  readonly types: ReadonlyArray<string> | undefined;
  readonly marks: ReturnType<MarksFor>;
  readonly isSelected: boolean;
  readonly onOpen: () => void;
}) {
  const hasNote = types !== undefined;
  const order = compareDays(day, today);
  const canOpen = order <= 0 && (hasNote || canEdit(day, { today, isEmpty: true }));
  const look = order === 0 ? cell.today : order < 0 ? cell.past : cell.future;
  const className = classes(cell.dayCell, look, canOpen && cell.clickable, isSelected && cell.selected);
  const { day: date } = dayParts(day);
  const label = cellLabel(day, hasNote, marks.map(({ label }) => label));
  const dots =
    marks.length > 0 ? (
      <span className={cell.dots} aria-hidden="true">
        {hasNote && <span className={cell.dot} />}
        {marks.map(({ label, hue }) => (
          <span key={label} className={cell.dot} data-hue-slot={hue} />
        ))}
      </span>
    ) : (
      hasNote && <span className={cell.indicator} aria-hidden="true" />
    );
  if (!canOpen) {
    const words = marks.length > 0 ? { role: "img", "aria-label": label } : {};
    return (
      <div className={className} {...words}>
        {date}
        {dots}
      </div>
    );
  }
  return (
    <div
      className={className}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-current={order === 0 ? "date" : undefined}
      aria-pressed={isSelected || undefined}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
    >
      {date}
      {dots}
    </div>
  );
}

/** One month. `selected` is the open day when the month stands beside it. */
export function MonthGrid({
  year,
  month,
  notes,
  marksFor,
  selected = null,
}: {
  readonly year: number;
  readonly month: number;
  readonly notes: Notes;
  readonly marksFor: MarksFor;
  readonly selected?: Day | null;
}) {
  const [{ today }, navigate] = useActor(useService(Navigation));
  const [{ weekStart }, prefer] = useActor(useService(Preferences));
  const now = dayParts(today);
  const name = monthName(month);
  const openLatest = () => {
    const day = latestIn(year, month, notes.keys(), today);
    if (day) navigate({ _tag: "DayOpened", day });
  };
  return (
    <div
      className={styles.monthGrid}
      data-current-month={(now.year === year && now.month === month) || undefined}
      data-month-view={selected ? "true" : undefined}
    >
      {!selected && (
        <div className={styles.headerWrap}>
          <button
            type="button"
            className={styles.headerButton}
            onClick={openLatest}
            aria-label={`View ${name}`}
          >
            {name}
          </button>
        </div>
      )}
      <div className={styles.weekdays}>
        {weekdays(userLocale(), weekStart).map(({ index, label }) =>
          index === 0 ? (
            <button
              key={index}
              type="button"
              className={styles.weekdayButton}
              onClick={() => prefer({ _tag: "WeekStartChosen", weekStart: weekStart === 0 ? 1 : 0 })}
              aria-label={`Set week start to ${weekStart === 0 ? "Monday" : "Sunday"}`}
            >
              {label}
            </button>
          ) : (
            <div key={index} className={styles.weekdayLabel}>
              {label}
            </div>
          ),
        )}
      </div>
      <div className={styles.days}>
        {weeksOf(year, month, weekStart).map((week, row) => (
          <div key={row} className={styles.week}>
            {week.map((day, column) => {
              if (!day) return <div key={column} className={classes(cell.dayCell, cell.empty)} />;
              const types = notes.get(day);
              return (
                <DayCell
                  key={column}
                  day={day}
                  today={today}
                  types={types}
                  marks={marksFor(day, types ?? [])}
                  isSelected={selected === day}
                  onOpen={() => navigate({ _tag: "DayOpened", day })}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
