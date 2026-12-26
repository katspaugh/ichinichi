import { describe, expect, it } from "vitest";
import { machine, preferencesFrom } from "../../src/features/preferences/machine";

const nothing = () => null;
const start = preferencesFrom(nothing, 1);
const { transition } = machine(start);

describe("stored preferences", () => {
  it("fall back when missing or not understood", () => {
    expect(start).toEqual({ theme: "system", weekStart: 1, isSidebarOpen: true, isPanelOpen: false });
    expect(preferencesFrom(() => "nonsense", 0)).toMatchObject({ theme: "system", weekStart: 0 });
  });

  it("are read under the names the old app uses", () => {
    const stored: Record<string, string> = {
      dailynote_theme_v1: "dark",
      dailynote_week_start_v1: "0",
      dailynote_sidebar_collapsed_v1: "1",
    };
    expect(preferencesFrom((key) => stored[key] ?? null, 1)).toMatchObject({
      theme: "dark",
      weekStart: 0,
      isSidebarOpen: false,
    });
  });
});

describe("changing them", () => {
  it("applies and stores a theme; the system's own is stored as none", () => {
    const [dark, commands] = transition(start, { _tag: "ThemeChosen", theme: "dark" });
    expect(dark.theme).toBe("dark");
    expect(commands).toEqual([
      { _tag: "Store", key: "dailynote_theme_v1", value: "dark" },
      { _tag: "ApplyTheme", theme: "dark" },
    ]);
    expect(transition(dark, { _tag: "ThemeChosen", theme: "system" })[1]).toContainEqual({
      _tag: "Store",
      key: "dailynote_theme_v1",
      value: null,
    });
  });

  it("stores the first day of the week and the sidebar", () => {
    expect(transition(start, { _tag: "WeekStartChosen", weekStart: 0 })).toEqual([
      { ...start, weekStart: 0 },
      [{ _tag: "Store", key: "dailynote_week_start_v1", value: "0" }],
    ]);
    expect(transition(start, { _tag: "SidebarToggled" })).toEqual([
      { ...start, isSidebarOpen: false },
      [{ _tag: "Store", key: "dailynote_sidebar_collapsed_v1", value: "1" }],
    ]);
  });

  it("does not remember that the settings were open", () => {
    const [open, commands] = transition(start, { _tag: "PanelOpened" });
    expect(open.isPanelOpen).toBe(true);
    expect(commands).toBeUndefined();
    expect(transition(open, { _tag: "PanelClosed" })[0]).toEqual(start);
    expect(transition(start, { _tag: "PanelClosed" })[0]).toBe(start);
  });

  it("applies the stored theme at start", () => {
    expect(machine({ ...start, theme: "dark" }).initial[1]).toEqual([
      { _tag: "ApplyTheme", theme: "dark" },
    ]);
  });
});
