import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  const startRef = useRef({ onSave, onDelete, html: "" });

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
    const el = editorRef.current;
    if (isEditingRef.current || !el) return;
    isEditingRef.current = true;
    startRef.current = { onSave, onDelete, html: serializeContent(el) };
    setEditedHtml(html);
  }, [html, onSave, onDelete]);

  const handleSaveEdit = useCallback(() => {
    if (!isEditingRef.current) return;
    const el = editorRef.current;
    if (!el) return;
    isEditingRef.current = false;
    startRef.current.onSave(serializeContent(el));
    setEditedHtml(null);
  }, []);

  // The entry goes away while it is edited, for example because another device
  // deleted it. A layout effect runs before useNoteRepository saves on closing.
  useLayoutEffect(() => {
    const el = editorRef.current;
    return () => {
      if (!isEditingRef.current || !el) return;
      isEditingRef.current = false;
      const edited = serializeContent(el);
      if (edited !== startRef.current.html) startRef.current.onSave(edited);
    };
  }, []);

  // Also save when the page is closed or goes to the background
  const isEditing = editedHtml !== null;
  useEffect(() => {
    if (!isEditing) return;
    const saveIfHidden = () => {
      if (document.visibilityState === "hidden") handleSaveEdit();
    };
    document.addEventListener("visibilitychange", saveIfHidden);
    window.addEventListener("pagehide", handleSaveEdit);
    return () => {
      document.removeEventListener("visibilitychange", saveIfHidden);
      window.removeEventListener("pagehide", handleSaveEdit);
    };
  }, [isEditing, handleSaveEdit]);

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
          const deleteEntry = isEditingRef.current ? startRef.current.onDelete : onDelete;
          isEditingRef.current = false;
          setEditedHtml(null);
          deleteEntry?.();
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
    // The entry can have the focus without a click, for example after Tab
    if (!isEditingRef.current) {
      handleStartEdit();
      startRef.current.html = html;
    }
    if (editorRef.current) {
      applyTextTransforms(editorRef.current);
      applySectionColors(editorRef.current);
    }
  }, [handleStartEdit, html]);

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
