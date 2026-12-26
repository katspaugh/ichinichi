// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { LogEntry } from "../components/NoteLog/LogEntry";

const entry = (html: string, onSave: (html: string) => void) => (
  <LogEntry id="1" timestamp={null} label={null} html={html} onSave={onSave} />
);

it("keeps typing in an entry that another device changes, and saves it against the old text", () => {
  const [before, after] = [vi.fn(), vi.fn()];
  const view = render(entry("one", before));
  const editor = view.getByRole("textbox");
  fireEvent.click(editor);
  editor.textContent = "one, mine";

  view.rerender(entry("one, theirs", after));
  expect(editor.textContent).toBe("one, mine");
  fireEvent.blur(editor);

  // `before` belongs to the note as it was when the edit started
  expect(before).toHaveBeenCalledWith("one, mine");
  expect(after).not.toHaveBeenCalled();
  expect(editor.textContent).toBe("one, theirs");
});
