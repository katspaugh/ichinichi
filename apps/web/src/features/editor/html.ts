import DOMPurify from "dompurify";

const allowed = {
  ALLOWED_TAGS: [
    ...["b", "i", "em", "strong", "u", "s", "strike", "del", "code", "a", "span"],
    ...["br", "p", "div", "img", "hr", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"],
  ],
  ALLOWED_ATTR: [
    ...["data-image-id", "data-image-type", "data-timestamp", "data-label", "data-weather"],
    ...["data-favicon", "data-section-type"],
    ...["alt", "width", "height", "href", "target", "rel", "contenteditable"],
  ],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

/**
 * The only way HTML gets onto the page: stored, received or pasted. Pictures are
 * kept only if they are this journal's own, and never with an address: that is
 * set from this device's store.
 */
export function sanitize(html: string): DocumentFragment {
  const clean = DOMPurify.sanitize(html, { ...allowed, RETURN_DOM_FRAGMENT: true });
  for (const image of clean.querySelectorAll("img:not([data-image-id])")) image.remove();
  return clean;
}
