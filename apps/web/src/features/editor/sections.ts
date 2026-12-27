import { sectionHue } from "../../ui/sections";

const Name = /^\+([a-z][a-z-]*)$/;
const nameIn = (line: Element) => Name.exec((line.textContent ?? "").trim())?.[1];

/**
 * For Enter in a line that says `+name`: makes it the header of a section, with an
 * empty line under it that gets the caret. Returns whether it did.
 */
export function beginSection(element: HTMLElement): boolean {
  const selection = getSelection();
  const at = selection?.anchorNode;
  if (!selection?.isCollapsed || !at || !element.contains(at)) return false;
  const line = (at instanceof Element ? at : at.parentElement)?.closest("div, p");
  if (!line || line === element || !element.contains(line)) return false;
  const name = nameIn(line);
  if (!name) return false;
  line.setAttribute("data-section-type", name);
  line.textContent = `+${name}`;
  const next = document.createElement("div");
  next.append(document.createElement("br"));
  line.after(next);
  selection.collapse(next, 0);
  return true;
}

/** A header follows its text. One that does not say `+name` any more is plain text. */
export function renameSections(element: HTMLElement) {
  for (const header of element.querySelectorAll("[data-section-type]")) {
    const name = nameIn(header);
    if (!name) header.removeAttribute("data-section-type");
    else if (header.getAttribute("data-section-type") !== name) {
      header.setAttribute("data-section-type", name);
    }
  }
}

/** The colours in degrees. The same as those of the dots in the calendar. */
const degrees = (type: string) => sectionHue(type) * 45;
const coloured = new Set<string>();
let sheet: CSSStyleSheet | undefined;

/**
 * Gives every kind of section its colour. It goes into a style sheet and not onto
 * the page, so that it never becomes part of a note.
 */
export function colourSections(element: HTMLElement) {
  for (const header of element.querySelectorAll("[data-section-type]")) {
    const type = header.getAttribute("data-section-type") ?? "";
    // Stored notes may hold anything, and this becomes CSS.
    if (coloured.has(type) || !Name.test(`+${type}`)) continue;
    // Old browsers show sections without a colour.
    if (!("adoptedStyleSheets" in document)) return;
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets.push(sheet);
    }
    const selector = `[data-section-type="${type}"]`;
    sheet.insertRule(`${selector}, ${selector} + * { --section-hue: ${degrees(type)}; }`);
    coloured.add(type);
  }
}
