import { compareDays, dayParts, parseDay, type Day } from "@ichinichi/core";
import type { Command, Machine, Step } from "@ichinichi/machine";

export type View = "day" | "year";

export type NavigationState =
  | { readonly _tag: "Year"; readonly today: Day; readonly year: number; readonly intro: boolean }
  | { readonly _tag: "Day"; readonly today: Day; readonly day: Day };

export type NavigationEvent =
  | { readonly _tag: "DayOpened"; readonly day: Day }
  /** Without a year: the year of the open day. */
  | { readonly _tag: "YearOpened"; readonly year?: number }
  /** The browser went back or forward. */
  | { readonly _tag: "AddressChanged"; readonly address: string }
  | { readonly _tag: "DayPassed"; readonly today: Day }
  | { readonly _tag: "IntroClosed" };

export type NavigationCommand = Command &
  (
    | { readonly _tag: "Push" | "Replace"; readonly address: string }
    | { readonly _tag: "Remember"; readonly view: View }
    | { readonly _tag: "RememberIntro" }
  );

type Page =
  | { readonly _tag: "Day"; readonly day: Day }
  | { readonly _tag: "Year"; readonly year: number };

/** Behind `#`, which a browser keeps to itself. Behind `?` it would tell the server which day is read. */
const addressOf = (page: Page) =>
  page._tag === "Day" ? `#date=${page.day}` : `#year=${page.year}`;

/**
 * The page an address asks for. Null when it asks for none. Bookmarks of the current
 * app have it behind `?`.
 */
function pageAt(address: string, today: Day): Page | null {
  const [search, hash = ""] = address.split("#");
  return pageIn(new URLSearchParams(hash), today) ?? pageIn(new URLSearchParams(search), today);
}

function pageIn(params: URLSearchParams, today: Day): Page | null {
  const date = params.get("date");
  if (date !== null) {
    const day = parseDay(date);
    return { _tag: "Day", day: day && compareDays(day, today) <= 0 ? day : today };
  }
  const year = params.get("year") ?? params.get("month")?.replace(/-\d{2}$/, "");
  if (year === undefined) return null;
  return { _tag: "Year", year: /^[1-9]\d{3}$/.test(year) ? Number(year) : dayParts(today).year };
}

const stateOf = (page: Page, today: Day, intro = false): NavigationState =>
  page._tag === "Day" ? { ...page, today } : { ...page, today, intro };

/** Corrects the address if it does not name the page that is shown. */
const correct = (address: string, page: Page): ReadonlyArray<NavigationCommand> =>
  address === addressOf(page) ? [] : [{ _tag: "Replace", address: addressOf(page) }];

export interface Start {
  /** The part of it from `?` or `#` on. */
  readonly address: string;
  readonly today: Day;
  readonly lastView: View;
  readonly introSeen: boolean;
}

type Next = Step<NavigationState, NavigationCommand>;

export function machine(
  start: Start,
): Machine<NavigationState, NavigationEvent, NavigationCommand> {
  return { initial: first(start), transition };
}

function first({ address, today, lastView, introSeen }: Start): Next {
  const asked = pageAt(address, today);
  if (asked) return [stateOf(asked, today), correct(address, asked)];
  const thisYear: Page = { _tag: "Year", year: dayParts(today).year };
  if (!introSeen) return [stateOf(thisYear, today, true), []];
  if (lastView === "year") return [stateOf(thisYear, today), []];
  const page: Page = { _tag: "Day", day: today };
  return [stateOf(page, today), correct(address, page)];
}

function transition(state: NavigationState, event: NavigationEvent): Next {
  const { today } = state;
  switch (event._tag) {
    case "DayOpened":
      if (compareDays(event.day, today) > 0) return [state];
      return go(state, { _tag: "Day", day: event.day });
    case "YearOpened": {
      const year = event.year ?? (state._tag === "Day" ? dayParts(state.day).year : state.year);
      return go(state, { _tag: "Year", year });
    }
    case "AddressChanged": {
      const page = pageAt(event.address, today);
      if (!page) return [stateOf({ _tag: "Year", year: dayParts(today).year }, today), []];
      return [stateOf(page, today), correct(event.address, page)];
    }
    case "DayPassed":
      return event.today === today ? [state] : [{ ...state, today: event.today }];
    case "IntroClosed":
      if (state._tag !== "Year" || !state.intro) return [state];
      return [{ ...state, intro: false }, [{ _tag: "RememberIntro" }]];
  }
}

function go(state: NavigationState, page: Page): Next {
  const isOpen =
    state._tag === "Day"
      ? page._tag === "Day" && page.day === state.day
      : page._tag === "Year" && page.year === state.year;
  if (isOpen) return [state];
  return [
    stateOf(page, state.today),
    [
      { _tag: "Push", address: addressOf(page) },
      { _tag: "Remember", view: page._tag === "Day" ? "day" : "year" },
    ],
  ];
}
