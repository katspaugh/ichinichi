import { describe, expect, it } from "vitest";
import { canEdit, compareDays, dayFromDate, monthBefore, parseDay, previousDay, type Day } from "../src/index";

const day = (text: string) => parseDay(text) as Day;

describe("days", () => {
  it.each(["", "1-1-2026", "2026-01-01", "31-04-2026", "29-02-2025", "00-01-2026", "01-13-2026", " 01-01-2026"])(
    "rejects %j",
    (text) => expect(parseDay(text)).toBeNull(),
  );

  it("accepts leap days", () => {
    expect(parseDay("29-02-2024")).toBe("29-02-2024");
    expect(parseDay("29-02-1900")).toBeNull();
    expect(parseDay("29-02-2000")).toBe("29-02-2000");
  });

  it("uses the device's local date", () => {
    expect(dayFromDate(new Date(2026, 0, 5, 23, 59))).toBe("05-01-2026");
  });

  it("orders days by date, not by text", () => {
    expect(compareDays(day("31-01-2026"), day("01-02-2026"))).toBeLessThan(0);
    expect(compareDays(day("01-01-2027"), day("31-12-2026"))).toBeGreaterThan(0);
  });

  it("steps back across months and years", () => {
    expect(previousDay(day("01-03-2024"))).toBe("29-02-2024");
    expect(previousDay(day("01-01-2026"))).toBe("31-12-2025");
    expect(monthBefore(day("31-03-2025"))).toBe("28-02-2025");
    expect(monthBefore(day("15-01-2026"))).toBe("15-12-2025");
  });
});

describe("canEdit", () => {
  const today = day("31-03-2026");
  it.each([
    ["31-03-2026", false, true],
    ["30-03-2026", false, true],
    ["29-03-2026", false, false],
    ["29-03-2026", true, true],
    ["28-02-2026", true, true],
    ["27-02-2026", true, false],
    ["01-04-2026", true, false],
  ])("%s, empty %s: %s", (text, isEmpty, expected) => {
    expect(canEdit(day(text), { today, isEmpty })).toBe(expected);
  });
});
