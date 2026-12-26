import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { applyTextTransforms } from "../../services/editorTextTransforms";
import { applySectionColors } from "../../services/sectionColors";
import { sanitizeHtml } from "../../utils/sanitize";
import contentStyles from "../../styles/noteContent.module.css";
import { useSectionTransform } from "./useSectionTransform";
import styles from "./LogEntry.module.css";

interface LogEntryProps {
  id: string;
  timestamp: string | null;
  label: string | null;
  html: string;
  onSave: (html: string) => void;
  onDelete?: () => void;
  focusTargetRef?: RefObject<string | null>;
  justSaved?: boolean;
  /** Past days: render entries without editing. */
  readOnly?: boolean;
}

function serializeContent(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  for (const node of clone.querySelectorAll("[class]")) {
    node.removeAttribute("class");
  }
  for (const img of clone.querySelectorAll("img[data-image-id]")) {
    img.removeAttribute("src");
  }
  for (const node of clone.querySelectorAll("[style]")) {
    node.removeAttribute("style");
  }
  return clone.innerHTML;
}

export function LogEntry({
  id,
  label,
  html,
  onSave,
  onDelete,
  focusTargetRef,
  justSaved,
  readOnly = false,
}: LogEntryProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const isEditingRef = useRef(false);
  // While editing, keep showing the text the edit started from, and save against
  // the note as it was then: another device may change this entry meanwhile.
  const [editedHtml, setEditedHtml] = useState<string | null>(null);
  const saveRef = useRef(onSave);

  // Auto-focus when this card is the focus target after a deletion
  useEffect(() => {
    if (focusTargetRef?.current === id && editorRef.current) {
      focusTargetRef.current = null;
      editorRef.current.focus();
      const sel = window.getSelection();
      if (sel) {
        sel.selectAllChildren(editorRef.current);
        sel.collapseToEnd();
      }
    }
  });

  const handleStartEdit = useCallback(() => {
    if (isEditingRef.current) return;
    isEditingRef.current = true;
    saveRef.current = onSave;
    setEditedHtml(html);
  }, [html, onSave]);

  const handleSaveEdit = useCallback(() => {
    if (!isEditingRef.current) return;
    const el = editorRef.current;
    if (!el) return;
    isEditingRef.current = false;
    saveRef.current(serializeContent(el));
    setEditedHtml(null);
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleSaveEdit();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        isEditingRef.current = false;
        setEditedHtml(null);
        editorRef.current?.blur();
      }
      if (e.key === "Backspace" && onDelete) {
        const el = editorRef.current;
        if (!el) return;
        const text = (el.textContent ?? "").trim();
        const hasImages = el.querySelector("img") !== null;
        if (!text && !hasImages) {
          e.preventDefault();
          isEditingRef.current = false;
          setEditedHtml(null);
          onDelete();
        }
      }
    },
    [handleSaveEdit, onDelete],
  );

  const handleBlur = useCallback(() => {
    if (isEditingRef.current) {
      handleSaveEdit();
    }
  }, [handleSaveEdit]);

  const handleInput = useCallback(() => {
    if (editorRef.current) {
      applyTextTransforms(editorRef.current);
      applySectionColors(editorRef.current);
    }
  }, []);

  useSectionTransform(editorRef, handleInput);

  // Note: html is pre-sanitized by the storage layer; sanitizeHtml is applied
  // here as defense-in-depth, consistent with the app's sanitization pattern.
  // Section-hue classes are injected into the HTML string so they survive React
  // reconciliation (DOM mutations from useEffect get overwritten by re-renders).
  // Section-hue classes are injected into the sanitized HTML so they survive
  // React reconciliation (DOM mutations from useEffect get overwritten).
  // Content is already sanitized by sanitizeHtml before being set on the
  // temporary element, so this is safe from XSS.
  // React 19 diffs dangerouslySetInnerHTML by object identity, so the
  // {__html} object must be stable across renders: a fresh object would reset
  // innerHTML on every re-render and drop the blob src that useInlineImageUrls
  // sets on <img data-image-id> elements, leaving them on the loading shimmer.
  const shownHtml = editedHtml ?? html;
  const innerHtml = useMemo(() => {
    const clean = sanitizeHtml(shownHtml);
    const tmp = document.createElement("div");
    tmp.innerHTML = clean; // safe: already sanitized above
    applySectionColors(tmp);
    return { __html: tmp.innerHTML };
  }, [shownHtml]);

  return (
    <div className={styles.card} data-just-saved={justSaved || undefined}>
      {label && <div className={styles.timestamp}>{label}</div>}
      <div
        ref={editorRef}
        className={`${contentStyles.content} ${styles.cardContent}`}
        contentEditable={!readOnly}
        suppressContentEditableWarning
        onClick={readOnly ? undefined : handleStartEdit}
        onKeyDown={readOnly ? undefined : handleKeyDown}
        onBlur={readOnly ? undefined : handleBlur}
        onInput={readOnly ? undefined : handleInput}
        dangerouslySetInnerHTML={innerHtml}
        role="textbox"
        aria-multiline="true"
        aria-readonly={readOnly || undefined}
        data-readonly={readOnly || undefined}
      />
    </div>
  );
}
