import { dayParts, type Day } from "@ichinichi/core";
import { ChevronLeft, ChevronRight, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { ReactNode } from "react";
import { useConnection, useWindowEvent } from "../../platform/hooks";
import { useActor, useService } from "../../platform/runtime";
import arrow from "../../ui/NavigationArrow.module.css";
import { monthName } from "../../ui/dates";
import type { MarksFor } from "../../ui/feature";
import { Navigation } from "../navigation";
import { Preferences } from "../preferences";
import page from "./DayView.module.css";
import styles from "./DayViewLayout.module.css";
import { latestIn, neighbours } from "./machine";
import { MonthGrid } from "./MonthGrid";
import { connectPull } from "./pull";
import { useNotes } from "./useNotes";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, textarea, select"));

/** An open day (`children`) with its month beside it. */
export function DayLayout({
  day,
  marksFor,
  children,
}: {
  readonly day: Day;
  readonly marksFor: MarksFor;
  readonly children: ReactNode;
}) {
  const [{ today }, navigate] = useActor(useService(Navigation));
  const [{ isSidebarOpen }, prefer] = useActor(useService(Preferences));
  const notes = useNotes();
  const { year, month } = dayParts(day);
  const near = neighbours(day, notes.keys(), today);
  const open = (target: Day | null) => {
    if (target) navigate({ _tag: "DayOpened", day: target });
  };
  const openMonth = (step: 1 | -1) => {
    const index = year * 12 + month - 1 + step;
    const target = { year: Math.floor(index / 12), month: (index % 12) + 1 };
    const now = dayParts(today);
    const isNow = target.year === now.year && target.month === now.month;
    open(isNow ? today : latestIn(target.year, target.month, notes.keys(), today));
  };

  useWindowEvent("keydown", (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTyping(event.target)) return;
    if (event.key === "ArrowLeft") open(near.previous);
    if (event.key === "ArrowRight") open(near.next);
  });
  const [pane] = useConnection(
    (element: HTMLDivElement) => connectPull(element),
    (step: -1 | 1) => open(step < 0 ? near.previous : near.next),
  );

  const toggle = () => prefer({ _tag: "SidebarToggled" });
  return (
    <div className={page.root}>
      <div className={styles.layout} data-sidebar-collapsed={!isSidebarOpen || undefined}>
        {isSidebarOpen ? (
          <div className={styles.sidebar}>
            <div className={styles.sidebarHeader}>
              <button
                type="button"
                className={styles.sidebarNavButton}
                onClick={() => openMonth(-1)}
                aria-label="Previous month"
              >
                <ChevronLeft className={styles.sidebarNavIcon} />
              </button>
              <button
                type="button"
                className={styles.monthLabel}
                onClick={() => navigate({ _tag: "YearOpened" })}
                aria-label="Return to year view"
              >
                {year}, {monthName(month)}
              </button>
              <button
                type="button"
                className={styles.sidebarNavButton}
                onClick={() => openMonth(1)}
                aria-label="Next month"
              >
                <ChevronRight className={styles.sidebarNavIcon} />
              </button>
              <button
                type="button"
                className={styles.sidebarNavButton}
                onClick={toggle}
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose className={styles.sidebarNavIcon} />
              </button>
            </div>
            <div className={styles.monthGridWrap}>
              <MonthGrid
                year={year}
                month={month}
                notes={notes}
                marksFor={marksFor}
                selected={day}
              />
            </div>
            <nav className={styles.monthNav} aria-label="Note navigation">
              <button
                type="button"
                className={arrow.arrow}
                onClick={() => open(near.previous)}
                disabled={!near.previous}
                aria-label="Previous note"
              >
                ←
              </button>
              <button
                type="button"
                className={arrow.arrow}
                onClick={() => open(near.next)}
                disabled={!near.next}
                aria-label="Next note"
              >
                →
              </button>
            </nav>
          </div>
        ) : (
          <button
            type="button"
            className={styles.expandButton}
            onClick={toggle}
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen className={styles.sidebarNavIcon} />
          </button>
        )}
        <div ref={pane} className={styles.editorPane}>
          {children}
        </div>
      </div>
    </div>
  );
}
