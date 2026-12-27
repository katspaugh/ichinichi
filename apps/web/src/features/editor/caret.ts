/** How many characters of `a` come before a place in it. */
export function charactersBefore(a: Node, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(a, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** The place after so many characters of `a`. */
export function placeAfter(a: Node, characters: number): readonly [Node, number] {
  const texts = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
  let left = characters;
  let last: readonly [Node, number] = [a, 0];
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (left <= text.length) return [text, left];
    left -= text.length;
    last = [text, text.length];
  }
  return last;
}
