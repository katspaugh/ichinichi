import { compareDays, monthBefore, previousDay, type Day } from "./day";

export interface EditContext {
  today: Day;
  /** The day has no text and no images. */
  isEmpty: boolean;
}

/**
 * Today and yesterday stay open. An empty past day can still be filled in for a
 * month. Everything else is read-only, and the future is closed.
 */
export function canEdit(day: Day, { today, isEmpty }: EditContext): boolean {
  if (compareDays(day, today) > 0) return false;
  if (day === today || day === previousDay(today)) return true;
  const oldest = monthBefore(today);
  return isEmpty && oldest !== null && compareDays(day, oldest) >= 0;
}
