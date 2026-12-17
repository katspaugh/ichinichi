// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { NoteEditorView } from "../components/NoteEditor/NoteEditorView";
import React from "react";

describe("NoteEditorView status text", () => {
  const defaultProps = {
    date: "16-01-2026",
    formattedDate: "January 16, 2026",
    isEditable: true,
    autoFocus: true,
    showReadonlyBadge: false,
    placeholderText: "Write your note...",
    editorRef: React.createRef<HTMLDivElement>(),
    onInput: vi.fn(),
    onPaste: vi.fn(),
    onDrop: vi.fn(),
    onDragOver: vi.fn(),
    onClick: vi.fn(),
    onKeyDown: vi.fn(),
    isDraggingImage: false,
  };

  it("should render 'Saving...' when statusText is 'Saving...'", () => {
    render(<NoteEditorView {...defaultProps} statusText="Saving..." />);

    expect(screen.getByText("Saving...")).toBeTruthy();
  });

  it("should render 'Decrypting...' when statusText is 'Decrypting...'", () => {
    render(<NoteEditorView {...defaultProps} statusText="Decrypting..." />);

    expect(screen.getByText("Decrypting...")).toBeTruthy();
  });

  it("should NOT render status text when statusText is null", () => {
    render(<NoteEditorView {...defaultProps} statusText={null} />);

    expect(screen.queryByText("Saving...")).toBeNull();
    expect(screen.queryByText("Decrypting...")).toBeNull();
  });
});
