import type { Machine } from "@ichinichi/machine";

export type Page = "Privacy" | "About";

export interface PagesState {
  /** The page that lies over the app. */
  readonly page: Page | null;
}

export type PagesEvent =
  | { readonly _tag: "Opened"; readonly page: Page }
  | { readonly _tag: "Closed" };

export const machine: Machine<PagesState, PagesEvent, never> = {
  initial: [{ page: null }],
  transition: (_, event) => [{ page: event._tag === "Opened" ? event.page : null }],
};
