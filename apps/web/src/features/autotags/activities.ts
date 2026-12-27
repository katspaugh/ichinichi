/** Chosen in the current app. A result is only as good as this very revision. */
export const ACTIVITY_MODEL = {
  name: "MoritzLaurer/deberta-v3-xsmall-zeroshot-v1.1-all-33",
  revision: "262ae02f29173eec1c250f90804dc7edc677dcff",
  hypothesis: "I {}.",
} as const;

const THRESHOLD = 0.85;
/** Longer text would be cut off by the model without a word. */
const PASSAGE = 100;

export interface Candidate {
  /** The section type that it becomes. */
  readonly type: string;
  /** What the model is asked about: "I went for a run." */
  readonly label: string;
}

const activities: ReadonlyArray<Candidate> = [
  { type: "trumpet", label: "played the trumpet" },
  { type: "trumpet", label: "practiced the trumpet" },
  { type: "trombone", label: "played the trombone" },
  { type: "trombone", label: "practiced the trombone" },
  { type: "piano", label: "played the piano" },
  { type: "piano", label: "practiced the piano" },
  { type: "guitar", label: "played the guitar" },
  { type: "guitar", label: "practiced the guitar" },
  { type: "meditation", label: "meditated" },
  { type: "run", label: "went for a run" },
  { type: "singing", label: "sang" },
  { type: "singing", label: "practiced singing" },
  { type: "yoga", label: "practiced yoga" },
  { type: "swimming", label: "went swimming" },
  { type: "cycling", label: "went cycling" },
  { type: "reading", label: "read a book" },
  { type: "dream", label: "recalled a dream" },
];
const known = new Set(activities.map(({ type }) => type));

/** Whether a section type is the user's own, not one of the known activities. */
export const isOwnType = (type: string) => !known.has(type);

export const candidatesFor = (own: ReadonlyArray<string>): ReadonlyArray<Candidate> => [
  ...activities,
  ...own.map((type) => ({ type, label: `did ${type.replaceAll("-", " ")}` })),
];

/** The types of which the model is sure enough. */
export function tagsFrom(
  result: { readonly labels: ReadonlyArray<string>; readonly scores: ReadonlyArray<number> },
  candidates: ReadonlyArray<Candidate>,
): string[] {
  const types = new Map(candidates.map(({ type, label }) => [label, type]));
  const tags = result.labels.flatMap((label, place) => {
    const type = types.get(label);
    return type && result.scores[place] >= THRESHOLD ? [type] : [];
  });
  return [...new Set(tags)];
}

/** The text of a note, a line for each block. */
export function entryText(blocks: ReadonlyArray<string>): string {
  const page = new DOMParser().parseFromString(blocks.join(""), "text/html");
  for (const element of page.querySelectorAll("script, style")) element.remove();
  for (const element of page.querySelectorAll("p, div, section, li, br")) element.append("\n");
  return (page.body.textContent ?? "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

/** Cuts text between sentences, or inside one that is too long. */
export function passagesOf(text: string): string[] {
  const passages: string[] = [];
  let passage: string[] = [];
  const finish = () => {
    if (passage.length > 0) passages.push(passage.join(" "));
    passage = [];
  };
  for (const sentence of text.split(/\n+|(?<=[.!?])\s+/)) {
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    if (passage.length + words.length > PASSAGE) finish();
    for (const word of words) {
      if (passage.length === PASSAGE) finish();
      passage.push(word);
    }
  }
  finish();
  return passages;
}
