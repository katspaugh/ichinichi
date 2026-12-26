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
 * The only way HTML gets onto the page: stored, received or pasted. Images lose
 * their address, which is set only from this device's own store.
 */
export const sanitize = (html: string): DocumentFragment =>
  DOMPurify.sanitize(html, { ...allowed, RETURN_DOM_FRAGMENT: true });
