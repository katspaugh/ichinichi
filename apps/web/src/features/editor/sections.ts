import { sectionHue } from "../../ui/sections";
import { charactersBefore } from "./caret";

const Name = /^\+([a-z][a-z-]*)$/;

/** The name, if the line says nothing else: no picture, and no second line in it. */
function nameIn(line: Element): string | undefined {
  const text = line.textContent ?? "";
  const isDivided = [...line.querySelectorAll("br")].some(
    // Browsers put a break at the end of a line, which does not count.
    (br) => charactersBefore(line, br, 0) < text.length,
  );
  return isDivided || line.querySelector("img") ? undefined : Name.exec(text.trim())?.[1];
}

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
  // By the browser, so that the user can undo it. It gives a new line the looks and the
  // attributes of the one before, so this one becomes a header only afterwards.
  line.removeAttribute("data-section-type");
  selection.selectAllChildren(line);
  selection.collapseToEnd();
  document.execCommand("insertParagraph");
  line.setAttribute("data-section-type", name);
  return true;
}

/** What the headers on the page said when the user last changed something. */
const said = new WeakMap<Element, string | null>();

/**
 * A header follows its text. One that does not say `+name` any more is plain text.
 * Those that the user did not change stay, since other apps may have written them.
 */
export function renameSections(element: HTMLElement) {
  for (const header of element.querySelectorAll("[data-section-type]")) {
    if (said.get(header) === header.textContent) continue;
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
 * Gives every kind of section on the page its colour, and notes what the headers say.
 * The colour goes into a style sheet and not onto the page, so that it never becomes
 * part of a note.
 */
export function colourSections(element: HTMLElement) {
  for (const header of element.querySelectorAll("[data-section-type]")) {
    said.set(header, header.textContent);
    const type = header.getAttribute("data-section-type") ?? "";
    // Stored notes may hold anything, and this becomes CSS.
    if (coloured.has(type) || !Name.test(`+${type}`)) continue;
    // Every browser that the app is built for has it. The unit tests do not.
    if (!("adoptedStyleSheets" in document)) continue;
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    const selector = `[data-section-type="${type}"]`;
    const next = `${selector} + :not([data-section-type])`;
    sheet.insertRule(`${selector}, ${next} { --section-hue: ${degrees(type)}; }`);
    coloured.add(type);
  }
}
