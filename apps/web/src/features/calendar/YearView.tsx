import { ChevronLeft, ChevronRight } from "lucide-react";
import { useOnShow } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import { Button } from "../../ui/Button";
import type { MarksFor } from "../../ui/feature";
import { explain } from "../../ui/problems";
import { Navigation } from "../navigation";
import styles from "./Calendar.module.css";
import { MonthGrid } from "./MonthGrid";
import { Calendar } from "./service";
import { useNotes } from "./useNotes";

export function YearSwitch({ year }: { readonly year: number }) {
  const [, navigate] = useActor(useService(Navigation));
  return (
    <>
      <button
        type="button"
        className={styles.navButton}
        onClick={() => navigate({ _tag: "YearOpened", year: year - 1 })}
        aria-label="Previous year"
      >
        <ChevronLeft className={styles.navIcon} />
      </button>
      <span className={styles.year}>{year}</span>
      <button
        type="button"
        className={styles.navButton}
        onClick={() => navigate({ _tag: "YearOpened", year: year + 1 })}
        aria-label="Next year"
      >
        <ChevronRight className={styles.navIcon} />
      </button>
    </>
  );
}

/** On phones, starts at the current month and then lets months snap into place. */
function startAtCurrentMonth(calendar: HTMLElement) {
  if (!window.matchMedia("(max-width: 768px)").matches) return;
  calendar.scrollTo(0, 0);
  const month = calendar.querySelector("[data-current-month]");
  if (month?.previousElementSibling) month.scrollIntoView({ block: "start", behavior: "instant" });
  // Snapping would otherwise fight with the jump above.
  const frame = requestAnimationFrame(() => void (calendar.dataset.scrollSnap = ""));
  return () => {
    cancelAnimationFrame(frame);
    delete calendar.dataset.scrollSnap;
  };
}

export function YearView({
  year,
  marksFor,
}: {
  readonly year: number;
  readonly marksFor: MarksFor;
}) {
  const [state, send] = useActor(useService(Calendar));
  const notes = useNotes();
  const calendar = useOnShow<HTMLDivElement>(startAtCurrentMonth, year);
  return (
    <div ref={calendar} className={styles.calendar}>
      {state._tag === "Failed" && (
        <p role="alert">
          Your notes could not be listed. {explain(state.error)}{" "}
          <Button onClick={() => send({ _tag: "Retry" })}>Try again</Button>
        </p>
      )}
      <div className={styles.grid}>
        {Array.from({ length: 12 }, (_, index) => (
          <MonthGrid
            key={index}
            year={year}
            month={index + 1}
            notes={notes}
            marksFor={marksFor}
          />
        ))}
      </div>
    </div>
  );
}
