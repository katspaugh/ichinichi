// @vitest-environment jsdom
import { compareDays, parseDay, type Day } from "@ichinichi/core";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Intro } from "../../src/features/intro";
import { previewDays } from "../../src/features/intro/previewDays";
import { links } from "../../src/features/settings";
import { run } from "./screens";

const day = (text: string) => parseDay(text) as Day;

describe("the month in the preview", () => {
  it("begins under its weekday, in weeks that begin on Monday", () => {
    // 1 December 2026 is a Tuesday, 1 November a Sunday, 1 June a Monday.
    expect(previewDays(day("26-12-2026")).blanks).toBe(1);
    expect(previewDays(day("26-11-2026")).blanks).toBe(6);
    expect(previewDays(day("26-06-2026")).blanks).toBe(0);
    expect(previewDays(day("29-02-2028")).days).toHaveLength(29);
  });

  it("has notes on some past days only, always the same ones", () => {
    const today = day("26-12-2026");
    const { days } = previewDays(today);
    const written = days.filter(({ hasNote }) => hasNote);
    expect(written.length).toBeGreaterThan(5);
    expect(written.length).toBeLessThan(25);
    expect(written.every((one) => compareDays(one.day, today) < 0)).toBe(true);
    expect(previewDays(today)).toEqual({ blanks: 1, days });
  });
});

describe("the preview", () => {
  const isShown = (name: string) => {
    const dialog = within(screen.getByRole("dialog", { name }));
    dialog.getByText("One note per day. Simple and calm.");
    dialog.getByText("Happy journaling!");
  };

  it("is in the introduction", async () => {
    localStorage.clear();
    await run("/", [{ name: "intro", Overlay: Intro }]);
    isShown("Welcome to Ichinichi");
  });

  it("is in About, but not in the privacy policy", async () => {
    await run("/", [links]);
    const openPage = async (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
      fireEvent.click(await screen.findByRole("button", { name }));
    };
    await openPage("About");
    await screen.findByRole("dialog", { name: "About Ichinichi" });
    isShown("About Ichinichi");
    fireEvent.keyDown(window, { key: "Escape" });
    await openPage("Privacy Policy");
    await screen.findByRole("dialog", { name: "Privacy Policy" });
    expect(screen.queryByText("Happy journaling!")).toBeNull();
  });
});
