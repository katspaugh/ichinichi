import type { Command, Machine } from "@ichinichi/machine";

const THEME = "dailynote_theme_v1";
const WEEK_START = "dailynote_week_start_v1";
const SIDEBAR_COLLAPSED = "dailynote_sidebar_collapsed_v1";

export type Theme = "system" | "light" | "dark";

export interface PreferencesState {
  readonly theme: Theme;
  /** 0 is Sunday. */
  readonly weekStart: number;
  /** The month beside a day. */
  readonly isSidebarOpen: boolean;
  /** The settings. */
  readonly isPanelOpen: boolean;
}

export type PreferencesEvent =
  | { readonly _tag: "ThemeChosen"; readonly theme: Theme }
  | { readonly _tag: "WeekStartChosen"; readonly weekStart: number }
  | { readonly _tag: "SidebarToggled" }
  | { readonly _tag: "PanelOpened" }
  | { readonly _tag: "PanelClosed" };

export type PreferencesCommand = Command &
  (
    | { readonly _tag: "Store"; readonly key: string; readonly value: string | null }
    | { readonly _tag: "ApplyTheme"; readonly theme: Theme }
  );

export function preferencesFrom(
  read: (key: string) => string | null,
  localWeekStart: number,
): PreferencesState {
  const theme = read(THEME);
  const weekStart = read(WEEK_START);
  return {
    theme: theme === "light" || theme === "dark" ? theme : "system",
    weekStart: weekStart !== null && /^[0-6]$/.test(weekStart) ? Number(weekStart) : localWeekStart,
    isSidebarOpen: read(SIDEBAR_COLLAPSED) !== "1",
    isPanelOpen: false,
  };
}

const store = (key: string, value: string | null): PreferencesCommand => ({
  _tag: "Store",
  key,
  value,
});

export const machine = (
  start: PreferencesState,
): Machine<PreferencesState, PreferencesEvent, PreferencesCommand> => ({
  initial: [start, [{ _tag: "ApplyTheme", theme: start.theme }]],
  transition: (state, event) => {
    switch (event._tag) {
      case "ThemeChosen": {
        const { theme } = event;
        return [
          { ...state, theme },
          [store(THEME, theme === "system" ? null : theme), { _tag: "ApplyTheme", theme }],
        ];
      }
      case "WeekStartChosen":
        return [
          { ...state, weekStart: event.weekStart },
          [store(WEEK_START, String(event.weekStart))],
        ];
      case "SidebarToggled":
        return [
          { ...state, isSidebarOpen: !state.isSidebarOpen },
          [store(SIDEBAR_COLLAPSED, state.isSidebarOpen ? "1" : "0")],
        ];
      case "PanelOpened":
      case "PanelClosed": {
        const isPanelOpen = event._tag === "PanelOpened";
        return [isPanelOpen === state.isPanelOpen ? state : { ...state, isPanelOpen }];
      }
    }
  },
});
