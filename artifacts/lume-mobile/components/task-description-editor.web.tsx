import React, { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { safeDescriptionHref, taskDescriptionFromHtml, taskDescriptionToHtml } from "@workspace/task-description";
import { useColors } from "@/hooks/useColors";
import type { TaskDescriptionEditorProps } from "./task-description-editor.types";

type ActiveFormats = { bold: boolean; italic: boolean; unordered: boolean; ordered: boolean; heading: boolean };
const EMPTY_FORMATS: ActiveFormats = { bold: false, italic: false, unordered: false, ordered: false, heading: false };

function EditorAction({ label, selected, onPress, compact = false }: { label: string; selected?: boolean; onPress: () => void; compact?: boolean }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        minWidth: compact ? 35 : 42,
        minHeight: 38,
        paddingHorizontal: compact ? 8 : 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.secondary : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: selected ? colors.primary : colors.foreground, fontFamily: "Manrope_700Bold", fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export function TaskDescriptionEditor({ value, onChange, images = [], onSave, saving = false }: TaskDescriptionEditorProps) {
  const colors = useColors();
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const initialized = useRef(false);
  const [formats, setFormats] = useState(EMPTY_FORMATS);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [overLimit, setOverLimit] = useState(false);
  const maxLength = 5000;

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || initialized.current) return;
    editor.innerHTML = taskDescriptionToHtml(value, images, { preserveMissingImages: true });
    initialized.current = true;
  }, [images, value]);

  useEffect(() => {
    const updateSelection = () => {
      const editor = editorRef.current;
      const selection = window.getSelection();
      if (!editor || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!editor.contains(range.commonAncestorContainer)) return;
      savedRange.current = range.cloneRange();
      const block = document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase();
      setFormats({
        bold: document.queryCommandState("bold"),
        italic: document.queryCommandState("italic"),
        unordered: document.queryCommandState("insertUnorderedList"),
        ordered: document.queryCommandState("insertOrderedList"),
        heading: /^h[1-3]$/.test(block),
      });
    };
    document.addEventListener("selectionchange", updateSelection);
    return () => document.removeEventListener("selectionchange", updateSelection);
  }, []);

  const captureSelection = () => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    savedRange.current = range.cloneRange();
    setFormats({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      unordered: document.queryCommandState("insertUnorderedList"),
      ordered: document.queryCommandState("insertOrderedList"),
      heading: /^h[1-3]$/.test(document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase()),
    });
  };

  useEffect(() => {
    document.addEventListener("selectionchange", captureSelection);
    return () => document.removeEventListener("selectionchange", captureSelection);
  }, []);

  const restoreSelection = () => {
    const editor = editorRef.current;
    if (!editor) return false;
    editor.focus();
    const selection = window.getSelection();
    if (selection && savedRange.current && editor.contains(savedRange.current.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current);
      return true;
    }
    return false;
  };

  const sync = () => {
    const html = editorRef.current?.innerHTML ?? "";
    const markdown = taskDescriptionFromHtml(html);
    setOverLimit(markdown.length > maxLength);
    if (markdown.length <= maxLength) onChange(markdown);
    captureSelection();
  };

  const command = (name: string, argument?: string) => {
    restoreSelection();
    document.execCommand(name, false, argument);
    sync();
  };

  const save = () => {
    const markdown = taskDescriptionFromHtml(editorRef.current?.innerHTML ?? "");
    setOverLimit(markdown.length > maxLength);
    if (!saving && markdown.length <= maxLength) onSave?.(markdown);
  };

  const insertLink = () => {
    const href = safeDescriptionHref(linkValue);
    if (!href) return;
    const editor = editorRef.current;
    if (!editor) return;
    restoreSelection();
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      const text = href;
      document.execCommand("insertText", false, text);
      const current = window.getSelection();
      if (current?.rangeCount) {
        const range = current.getRangeAt(0);
        range.setStart(range.startContainer, Math.max(0, range.startOffset - text.length));
        range.setEnd(range.startContainer, Math.max(0, range.endOffset - text.length));
        current.removeAllRanges();
        current.addRange(range);
      }
    }
    document.execCommand("createLink", false, href);
    sync();
    setLinkOpen(false);
    setLinkValue("");
  };

  const saveShortcut = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      save();
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.secondary, borderTopLeftRadius: 12, borderTopRightRadius: 12, padding: 7 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={formats.heading ? "Estilo Título" : "Estilo Normal"}
          onPress={() => command("formatBlock", formats.heading ? "p" : "h2")}
          style={{ minHeight: 38, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border, justifyContent: "center" }}
        >
          <Text style={{ color: colors.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 12 }}>{formats.heading ? "Título" : "Normal"}⌄</Text>
        </Pressable>
        <EditorAction label="B" selected={formats.bold} onPress={() => command("bold")} />
        <EditorAction label="I" selected={formats.italic} onPress={() => command("italic")} />
        <EditorAction label="• Lista" selected={formats.unordered} onPress={() => command("insertUnorderedList")} compact />
        <EditorAction label="1. Lista" selected={formats.ordered} onPress={() => command("insertOrderedList")} compact />
        <EditorAction label="Link" selected={linkOpen} onPress={() => setLinkOpen((open) => !open)} compact />
      </View>

      {linkOpen && (
        <View style={{ flexDirection: "row", gap: 7 }}>
          <TextInput
            accessibilityLabel="Endereço do link"
            value={linkValue}
            onChangeText={setLinkValue}
            onSubmitEditing={insertLink}
            keyboardType="url"
            autoCapitalize="none"
            placeholder="https://…"
            placeholderTextColor={colors.mutedForeground}
            style={{ flex: 1, minHeight: 42, color: colors.foreground, borderColor: colors.input, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10 }}
          />
          <EditorAction label="Inserir" onPress={insertLink} compact />
        </View>
      )}

      <View style={{ overflow: "hidden", minHeight: 175, borderWidth: 1, borderTopWidth: 0, borderColor: colors.border, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, backgroundColor: colors.background, padding: 12 }}>
        {React.createElement("div", {
          ref: editorRef,
          contentEditable: true,
          suppressContentEditableWarning: true,
          role: "textbox",
          "aria-label": "Descrição do cartão",
          "data-placeholder": "Escreva os detalhes do cartão…",
          onInput: sync,
          onKeyUp: captureSelection,
          onMouseUp: captureSelection,
          onKeyDown: saveShortcut,
          onClick: (event: React.MouseEvent<HTMLDivElement>) => { if ((event.target as HTMLElement).closest("a")) event.preventDefault(); },
          style: { minHeight: 145, outline: "none", color: colors.foreground, fontFamily: "Manrope_400Regular, sans-serif", fontSize: 14, lineHeight: 1.65, overflowWrap: "anywhere" },
        } as React.HTMLAttributes<HTMLDivElement>)}
        <style>{`
          [data-placeholder]:empty:before { content: attr(data-placeholder); color: ${colors.mutedForeground}; pointer-events: none; }
          [contenteditable] p { margin: 0 0 .7em; }
          [contenteditable] h1,[contenteditable] h2,[contenteditable] h3 { margin: .6em 0; font-weight: 700; }
          [contenteditable] ul,[contenteditable] ol { padding-left: 1.4rem; margin: .5em 0; }
          [contenteditable] a { color: ${colors.primary}; text-decoration: underline; }
          [contenteditable] img { max-width: 100%; max-height: 260px; object-fit: contain; border-radius: 8px; }
        `}</style>
      </View>
      {overLimit && <Text accessibilityRole="alert" style={{ color: "#ef7777", fontSize: 12 }}>A descrição aceita até 5.000 caracteres.</Text>}
      {onSave && (
        <Pressable accessibilityRole="button" accessibilityLabel="Salvar descrição" disabled={saving || overLimit} onPress={save} style={{ minHeight: 46, borderRadius: 10, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", opacity: saving || overLimit ? 0.5 : 1 }}>
          <Text style={{ color: colors.primaryForeground, fontFamily: "Manrope_700Bold" }}>{saving ? "Salvando…" : "Salvar descrição"}</Text>
        </Pressable>
      )}
      <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>Enter cria uma nova linha · Ctrl/⌘+Enter salva</Text>
    </View>
  );
}
