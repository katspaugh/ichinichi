// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { Effect, Layer } from "effect";
import { beforeEach, expect, it, vi } from "vitest";
import { account, OldAccounts, WrongCredentials } from "../../../src/features/account";
import { run } from "../screens";

const hint = /Sign in with the same email and password, and your notes come along/;

const signIn = vi.fn((_email: string, _password: unknown) => Effect.void as Effect.Effect<void, WrongCredentials>);
const old = Layer.succeed(
  OldAccounts,
  OldAccounts.of({
    wereUsedHere: Effect.succeed(false),
    signIn,
    isKnown: () => false,
    bring: Effect.void,
  }),
);

const openSignIn = async (oldAccounts: typeof old | null) => {
  await run("/?date=01-01-2020", [account(oldAccounts)]);
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  return screen.findByRole("dialog", { name: "Account" });
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({}));
beforeEach(() => {
  signIn.mockClear();
  fetch.mockClear();
  vi.stubGlobal("fetch", fetch);
});

it("tells people of the old app to sign in as before, also those who begin to sign up", async () => {
  await openSignIn(old);
  expect(screen.getByText(hint)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
  await screen.findByRole("heading", { name: "Create an account" });
  expect(screen.getByText(/with the same email and password instead/)).toBeTruthy();
  const dialog = screen.getByRole("dialog", { name: "Account" });
  fireEvent.click(within(dialog).getAllByRole("button", { name: "Sign in" })[0]);
  await screen.findByText(hint);
  expect(fetch).not.toHaveBeenCalled();
  expect(signIn).not.toHaveBeenCalled();
});

it("says that no link comes for an old account, after Forgot password", async () => {
  await openSignIn(old);
  type("Email", "ann@example.org");
  fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
  await screen.findByRole("heading", { name: "Check your email" });
  expect(screen.getByText(/No link comes for an account from before December 27, 2026/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Create a new account" }));
  await screen.findByRole("heading", { name: "Create an account" });
  // The address is known by now.
  expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe("ann@example.org");
});

it("says nothing of an old app in a build that does not know its server", async () => {
  await openSignIn(null);
  expect(screen.queryByText(/before\?|old/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
  await screen.findByRole("heading", { name: "Create an account" });
  expect(screen.queryByText(/before\?|old/)).toBeNull();
});
