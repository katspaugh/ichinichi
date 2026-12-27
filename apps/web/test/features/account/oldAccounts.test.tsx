// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { account } from "../../../src/features/account";
import { run } from "../screens";

const hint = /Accounts of the old app do not work here/;
const resetHint = /An account of the old app gets no link/;

const openSignIn = async (hasOldAccounts: boolean) => {
  await run("/?date=01-01-2020", [account(hasOldAccounts)]);
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  return screen.findByRole("dialog", { name: "Account" });
};

const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({}));
beforeEach(() => {
  fetch.mockClear();
  vi.stubGlobal("fetch", fetch);
});

it("tells people of the old app what to do instead of signing in", async () => {
  await openSignIn(true);
  expect(screen.getByText(hint).textContent).toContain("Copy notes from the old app");
  fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
  await screen.findByRole("heading", { name: "Create an account" });
  // Whoever comes this way still has to learn what comes next.
  expect(screen.getByText(/Then copy your notes/).textContent).toContain("in the settings");
  expect(fetch).not.toHaveBeenCalled();
});

it("says that no link comes for an old account, after Forgot password", async () => {
  await openSignIn(true);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ann@example.org" } });
  fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
  await screen.findByRole("heading", { name: "Check your email" });
  expect(screen.getByText(resetHint)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
  await screen.findByRole("heading", { name: "Create an account" });
  // The address is known by now.
  expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe("ann@example.org");
});

it("says nothing of an old app in a build that does not know its server", async () => {
  await openSignIn(false);
  expect(screen.queryByText(/old app/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Sign up" }));
  await screen.findByRole("heading", { name: "Create an account" });
  expect(screen.queryByText(/old app/)).toBeNull();
});
