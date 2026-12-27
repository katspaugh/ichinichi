import { isBlobId, type BlobId } from "@ichinichi/contracts";
import type { Shown } from "./images";

/** Calls `show` with every change, until the returned function is called. */
export type WatchImage = (id: BlobId, type: string, show: (shown: Shown) => void) => () => void;

type Watched = { shown: Shown | null; url: string | null; readonly stop: () => void };

const waiting = { shown: null, url: null };
const lost = { shown: { _tag: "Failed" }, url: null } as const;

const texts = { Missing: "Not on this device yet", Failed: "Failed to load image" } as const;

/** An empty picture. It keeps the space, so the text does not jump later. */
const empty = (image: HTMLImageElement) => {
  const size = (name: string, otherwise: number) => Number(image.getAttribute(name)) || otherwise;
  const [width, height] = [size("width", 600), size("height", 120)];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

/**
 * Gives the images in an element their pictures. What it adds to them is never
 * stored: `sanitize` drops it. `change` must make each change, so that the caller
 * knows that it was not the user's.
 */
export function showPictures(
  element: HTMLElement,
  watch: WatchImage,
  change: (image: HTMLImageElement, make: () => void) => void,
) {
  const watched = new Map<string, Watched>();
  const all = () => element.querySelectorAll<HTMLImageElement>("img[data-image-id]");

  function apply(image: HTMLImageElement) {
    const { imageId: id } = image.dataset;
    // Nobody can find one without a proper id.
    const { shown, url } = isBlobId(id) ? (watched.get(id) ?? waiting) : lost;
    const state = shown === null ? "Loading" : shown._tag;
    const src = url ?? empty(image);
    if (image.getAttribute("src") === src && image.dataset.state === state) return;
    change(image, () => {
      image.dataset.state = state;
      if (state === "Missing" || state === "Failed") image.title = texts[state];
      else image.removeAttribute("title");
      image.src = src;
    });
  }

  /** Call it when there may be other images on the page than before. */
  function update() {
    for (const image of all()) {
      const { imageId: id, imageType = "" } = image.dataset;
      if (isBlobId(id) && !watched.has(id)) {
        const show = (shown: Shown) => {
          const entry = watched.get(id);
          if (!entry) return;
          if (entry.url) URL.revokeObjectURL(entry.url);
          entry.shown = shown;
          entry.url = shown._tag === "Picture" ? URL.createObjectURL(shown.blob) : null;
          for (const one of all()) if (one.dataset.imageId === id) apply(one);
        };
        watched.set(id, { shown: null, url: null, stop: watch(id, imageType, show) });
      }
      apply(image);
    }
  }

  /** It could be opened, but it is not an image that this browser can show. */
  const onError = ({ target }: Event) => {
    if (!(target instanceof HTMLImageElement)) return;
    const entry = watched.get(target.dataset.imageId ?? "");
    if (!entry?.url || target.src !== entry.url) return;
    URL.revokeObjectURL(entry.url);
    entry.url = null;
    entry.shown = { _tag: "Failed" };
    apply(target);
  };
  // Such events do not rise from an image to its parents.
  element.addEventListener("error", onError, true);

  return {
    update,
    disconnect: () => {
      element.removeEventListener("error", onError, true);
      for (const { url, stop } of watched.values()) {
        stop();
        if (url) URL.revokeObjectURL(url);
      }
      watched.clear();
    },
  };
}
