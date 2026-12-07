import React, { useMemo, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { safeDescriptionHref, taskDescriptionToHtml } from "@workspace/task-description";
import { useColors } from "@/hooks/useColors";
import type { TaskDescriptionEditorProps } from "./task-description-editor.types";

type ActiveFormats = { bold: boolean; italic: boolean; unordered: boolean; ordered: boolean; heading: boolean };
type EditorMessage =
  | { type: "change"; markdown: string }
  | { type: "save"; markdown: string }
  | { type: "formats"; formats: ActiveFormats };

const EMPTY_FORMATS: ActiveFormats = { bold: false, italic: false, unordered: false, ordered: false, heading: false };

function editorDocument(initialHtml: string) {
  const safeInitial = JSON.stringify(initialHtml).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; color: #eeeae2; font-family: -apple-system, BlinkMacSystemFont, "Manrope", sans-serif; font-size: 15px; line-height: 1.6; }
  #editor { min-height: 175px; padding: 1px; outline: none; overflow-wrap: anywhere; -webkit-user-select: text; user-select: text; }
  #editor:empty:before { content: attr(data-placeholder); color: #9b968c; pointer-events: none; }
  #editor p { margin: 0 0 .7em; }
  #editor h1, #editor h2, #editor h3 { margin: .6em 0; font-size: 1.1em; font-weight: 700; }
  #editor ul, #editor ol { margin: .5em 0; padding-left: 1.4rem; }
  #editor blockquote { margin: .5em 0; border-left: 2px solid #d8883b; padding-left: .7rem; color: #bdb5a8; }
  #editor a { color: #ffbd62; text-decoration: underline; }
  #editor img { display: block; max-width: 100%; max-height: 260px; object-fit: contain; border-radius: 8px; }
</style></head>
<body><div id="editor" contenteditable="true" role="textbox" aria-label="Descrição do cartão" data-placeholder="Escreva os detalhes do cartão…"></div>
<script>
(function() {
  var editor = document.getElementById("editor");
  editor.innerHTML = ${safeInitial};
  var savedRange = null;
  function safeHref(value) { return /^(https?:\\/\\/|mailto:|\\/(?!\\/)|#)/i.test((value || "").trim()); }
  function escapeText(value) {
    var tick = String.fromCharCode(96);
    return String(value || "").replace(/\\\\/g, "\\\\\\\\").replace(/([*_\\[\\]#>.-])/g, "\\\\$1").split(tick).join("\\\\" + tick).replace(/\\u00a0/g, " ");
  }
  function inline(node) {
    if (node.nodeType === 3) return escapeText(node.nodeValue);
    if (node.nodeType !== 1) return "";
    var tag = node.tagName.toLowerCase();
    if (tag === "br") return "\\n";
    if (tag === "img") {
      var id = node.getAttribute("data-task-attachment-id");
      var alt = escapeText(node.getAttribute("alt") || "Imagem");
      return id ? "![" + alt + "](attachment://" + id + ")" : alt;
    }
    var children = Array.from(node.childNodes).map(inline).join("");
    if (tag === "strong" || tag === "b") return "**" + children + "**";
    if (tag === "em" || tag === "i") return "*" + children + "*";
    if (tag === "u") return "__" + children + "__";
    if (tag === "s" || tag === "del" || tag === "strike") return "~~" + children + "~~";
    if (tag === "code") return String.fromCharCode(96) + children + String.fromCharCode(96);
    if (tag === "a") {
      var href = node.getAttribute("href") || "";
      return safeHref(href) ? "[" + children + "](" + href.trim() + ")" : children;
    }
    return children;
  }
  function block(node) {
    if (node.nodeType === 3) return escapeText(node.nodeValue);
    if (node.nodeType !== 1) return "";
    var tag = node.tagName.toLowerCase();
    if (tag === "br") return "\\n";
    if (tag === "hr") return "\\n---\\n";
    if (tag === "ul" || tag === "ol") {
      var ordered = tag === "ol";
      return Array.from(node.children).filter(function(item) { return item.tagName.toLowerCase() === "li"; })
        .map(function(item, index) { return (ordered ? (index + 1) + "." : "-") + " " + inline(item).trim(); }).join("\\n") + "\\n\\n";
    }
    if (/^h[1-3]$/.test(tag)) return "#".repeat(Number(tag.slice(1))) + " " + inline(node).trim() + "\\n\\n";
    if (tag === "blockquote") return inline(node).split("\\n").map(function(line) { return "> " + line; }).join("\\n") + "\\n\\n";
    if (tag === "p" || tag === "div" || tag === "pre") return inline(node) + "\\n\\n";
    return inline(node);
  }
  function markdown() { return Array.from(editor.childNodes).map(block).join("").replace(/^\\n+|\\n+$/g, ""); }
  function send(value) { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(value)); }
  function capture() {
    var selection = window.getSelection();
    if (selection && selection.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) savedRange = selection.getRangeAt(0).cloneRange();
    var formatBlock = document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase();
    send({ type: "formats", formats: {
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      unordered: document.queryCommandState("insertUnorderedList"),
      ordered: document.queryCommandState("insertOrderedList"),
      heading: /^h[1-3]$/.test(formatBlock)
    }});
  }
  function restore() {
    var selection = window.getSelection();
    if (!selection || !savedRange || !editor.contains(savedRange.commonAncestorContainer)) return false;
    editor.focus();
    selection.removeAllRanges();
    selection.addRange(savedRange);
    return true;
  }
  window.applyDescriptionCommand = function(command, value) {
    restore();
    if (command === "createLink") {
      var currentSelection = window.getSelection();
      if (!currentSelection || currentSelection.isCollapsed) {
        document.execCommand("insertText", false, value || "");
        currentSelection = window.getSelection();
        if (currentSelection && currentSelection.rangeCount) {
          var linkRange = currentSelection.getRangeAt(0);
          linkRange.setStart(linkRange.startContainer, Math.max(0, linkRange.startOffset - String(value || "").length));
          linkRange.setEnd(linkRange.startContainer, Math.max(0, linkRange.endOffset - String(value || "").length));
          currentSelection.removeAllRanges();
          currentSelection.addRange(linkRange);
        }
      }
    }
    document.execCommand(command, false, value || null);
    capture();
    send({ type: "change", markdown: markdown() });
  };
  window.updateTaskImages = function(images) {
    images.forEach(function(image) {
      var target = editor.querySelector('img[data-task-attachment-id="' + image.id + '"]');
      if (target) target.setAttribute("src", image.url);
    });
  };
  window.requestDescriptionSave = function() { send({ type: "save", markdown: markdown() }); };
  editor.addEventListener("input", function() { send({ type: "change", markdown: markdown() }); capture(); });
  document.addEventListener("selectionchange", capture);
  document.addEventListener("keydown", function(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      send({ type: "save", markdown: markdown() });
    }
  });
  document.addEventListener("click", function(event) {
    if (event.target && event.target.closest && event.target.closest("a")) event.preventDefault();
  });
  window.setTimeout(capture, 50);
})();
</script></body></html>`;
}

function ToolbarButton({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 39,
        minWidth: 38,
        paddingHorizontal: 8,
        borderWidth: 1,
        borderColor: active ? colors.primary : colors.border,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: active ? colors.secondary : "transparent",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: active ? colors.primary : colors.foreground, fontFamily: "Manrope_700Bold", fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

export function TaskDescriptionEditor({ value, onChange, images = [], onSave, saving = false }: TaskDescriptionEditorProps) {
  const colors = useColors();
  const webViewRef = useRef<any>(null);
  const [formats, setFormats] = useState(EMPTY_FORMATS);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [overLimit, setOverLimit] = useState(false);
  const documentHtml = useMemo(() => editorDocument(taskDescriptionToHtml(value, images, { preserveMissingImages: true })), []);
  const NativeWebView = WebView as unknown as React.ComponentType<any>;
  const maxLength = 5000;

  React.useEffect(() => {
    if (!images.length) return;
    const sourceMap = JSON.stringify(images.map((image) => ({ id: image.id, url: image.downloadUrl })));
    webViewRef.current?.injectJavaScript(`window.updateTaskImages && window.updateTaskImages(${sourceMap});true;`);
  }, [images]);

  const command = (name: string, argument = "") => {
    const script = `window.applyDescriptionCommand(${JSON.stringify(name)},${JSON.stringify(argument)});true;`;
    webViewRef.current?.injectJavaScript(script);
  };

  const updateImages = () => {
    if (!images.length) return;
    const sourceMap = JSON.stringify(images.map((image) => ({ id: image.id, url: image.downloadUrl })));
    webViewRef.current?.injectJavaScript(`window.updateTaskImages && window.updateTaskImages(${sourceMap});true;`);
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    let message: EditorMessage;
    try {
      message = JSON.parse(event.nativeEvent.data) as EditorMessage;
    } catch {
      return;
    }
    if (message.type === "formats") {
      setFormats(message.formats);
      return;
    }
    const markdown = message.markdown;
    const tooLong = markdown.length > maxLength;
    setOverLimit(tooLong);
    if (!tooLong) onChange(markdown);
    if (message.type === "save" && !tooLong && !saving) onSave?.(markdown);
  };

  const insertLink = () => {
    const href = safeDescriptionHref(linkValue);
    if (!href) return;
    command("createLink", href);
    setLinkOpen(false);
    setLinkValue("");
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.secondary, borderTopLeftRadius: 12, borderTopRightRadius: 12, padding: 7 }}>
        <ToolbarButton label={formats.heading ? "Título" : "Normal"} active={formats.heading} onPress={() => command("formatBlock", formats.heading ? "p" : "h2")} />
        <ToolbarButton label="B" active={formats.bold} onPress={() => command("bold")} />
        <ToolbarButton label="I" active={formats.italic} onPress={() => command("italic")} />
        <ToolbarButton label="• Lista" active={formats.unordered} onPress={() => command("insertUnorderedList")} />
        <ToolbarButton label="1. Lista" active={formats.ordered} onPress={() => command("insertOrderedList")} />
        <ToolbarButton label="Link" active={linkOpen} onPress={() => setLinkOpen((open) => !open)} />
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
          <ToolbarButton label="Inserir" onPress={insertLink} />
        </View>
      )}

      <View style={{ height: 230, overflow: "hidden", borderWidth: 1, borderTopWidth: 0, borderColor: colors.border, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, backgroundColor: colors.background }}>
        <NativeWebView
          ref={webViewRef}
          source={{ html: documentHtml }}
          originWhitelist={["*"]}
          javaScriptEnabled
          domStorageEnabled={false}
          scrollEnabled
          keyboardDisplayRequiresUserAction={false}
          onMessage={handleMessage}
          onShouldStartLoadWithRequest={(request: { url: string }) => request.url === "about:blank"}
          onLoadEnd={updateImages}
          accessibilityLabel="Descrição do cartão"
          style={{ backgroundColor: "transparent" }}
        />
      </View>
      {overLimit && <Text accessibilityRole="alert" style={{ color: "#ef7777", fontSize: 12 }}>A descrição aceita até 5.000 caracteres.</Text>}
      {onSave && (
        <Pressable accessibilityRole="button" accessibilityLabel="Salvar descrição" disabled={saving || overLimit} onPress={() => webViewRef.current?.injectJavaScript("window.requestDescriptionSave && window.requestDescriptionSave();true;")} style={{ minHeight: 46, borderRadius: 10, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", opacity: saving || overLimit ? 0.5 : 1 }}>
          <Text style={{ color: colors.primaryForeground, fontFamily: "Manrope_700Bold" }}>{saving ? "Salvando…" : "Salvar descrição"}</Text>
        </Pressable>
      )}
      <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>Enter cria uma nova linha · Ctrl/⌘+Enter salva</Text>
    </View>
  );
}
