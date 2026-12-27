// @vitest-environment jsdom
import { Effect, Exit, Layer, Scope } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keyboard } from "../../src/features/keyboard";

let scrollY = 0;
let scope: Scope.Closeable;
const inset = () => document.documentElement.style.getPropertyValue("--keyboard-inset-bottom");

/** An iPhone: with the keyboard, only the visual viewport gets smaller. */
class Viewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
  change(type: "resize" | "scroll", to: { readonly height?: number; readonly offsetTop?: number }) {
    Object.assign(this, to);
    this.dispatchEvent(new Event(type));
  }
}

async function start(viewport: Viewport | null) {
  vi.stubGlobal("visualViewport", viewport);
  await Effect.runPromise(Layer.buildWithScope(keyboard.layer as Layer.Layer<never>, scope));
}

beforeEach(async () => {
  scrollY = 0;
  scope = await Effect.runPromise(Scope.make());
  vi.stubGlobal("innerHeight", 800);
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
  vi.stubGlobal(
    "scrollTo",
    vi.fn((_: number, y: number) => void (scrollY = y)),
  );
});
afterEach(async () => {
  await Effect.runPromise(Scope.close(scope, Exit.void));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("tells the styles how high the keyboard is", async () => {
  const viewport = new Viewport();
  await start(viewport);
  expect(inset()).toBe("0px");
  viewport.change("resize", { height: 500 });
  expect(inset()).toBe("300px");
  expect(window.scrollTo).not.toHaveBeenCalled();
  viewport.change("resize", { height: 800 });
  expect(inset()).toBe("0px");
});

it("puts the app back when the phone moves it under the keyboard", async () => {
  const viewport = new Viewport();
  await start(viewport);
  viewport.change("scroll", { height: 500, offsetTop: 120 });
  expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
});

it("puts the app back when the page itself is scrolled", async () => {
  await start(new Viewport());
  scrollY = 60;
  window.dispatchEvent(new Event("scroll"));
  expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  expect(scrollY).toBe(0);
});

it("does nothing while the page is zoomed, which also makes the visible part smaller", async () => {
  const viewport = new Viewport();
  await start(viewport);
  viewport.scale = 2;
  viewport.change("resize", { height: 400 });
  viewport.change("scroll", { offsetTop: 120 });
  window.dispatchEvent(new Event("scroll"));
  expect(inset()).toBe("0px");
  expect(window.scrollTo).not.toHaveBeenCalled();
  // Phones do not always come back to exactly 1.
  viewport.scale = 1.001;
  viewport.change("resize", { height: 500, offsetTop: 0 });
  expect(inset()).toBe("300px");
});

it("takes the inset away when somebody zooms in while the keyboard is open", async () => {
  const viewport = new Viewport();
  await start(viewport);
  viewport.change("resize", { height: 500 });
  expect(inset()).toBe("300px");
  viewport.scale = 2;
  viewport.change("resize", { height: 250 });
  expect(inset()).toBe("0px");
  expect(window.scrollTo).not.toHaveBeenCalled();
});

it("stops with the app, and does nothing without a visual viewport", async () => {
  const viewport = new Viewport();
  await start(viewport);
  await Effect.runPromise(Scope.close(scope, Exit.void));
  expect(inset()).toBe("");
  viewport.change("scroll", { height: 500, offsetTop: 120 });
  expect(inset()).toBe("");
  expect(window.scrollTo).not.toHaveBeenCalled();
  scope = await Effect.runPromise(Scope.make());
  await start(null);
  expect(inset()).toBe("");
});
