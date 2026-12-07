import React, { type ReactNode } from "react";
import { Linking, Text, View } from "react-native";
import { parseTaskDescription, safeDescriptionHref, type DescriptionInline } from "@workspace/task-description";
import { useColors } from "@/hooks/useColors";

function inlineNode(node: DescriptionInline, key: string, muted: string, foreground: string): ReactNode {
  if (node.type === "text") return node.text;
  if (node.type === "break") return "\n";
  if (node.type === "image") return `[Imagem: ${node.alt || "anexada"}]`;
  if (node.type === "link") {
    const href = safeDescriptionHref(node.href);
    return href ? (
      <Text key={key} style={{ color: foreground, textDecorationLine: "underline" }} onPress={() => { void Linking.openURL(href); }}>
        {node.children.map((child, index) => inlineNode(child, `${key}-${index}`, muted, foreground))}
      </Text>
    ) : node.children.map((child, index) => inlineNode(child, `${key}-${index}`, muted, foreground));
  }

  const styles = node.type === "strong"
    ? { fontFamily: "Manrope_700Bold" }
    : node.type === "em"
      ? { fontStyle: "italic" as const }
      : node.type === "underline"
        ? { textDecorationLine: "underline" as const }
        : node.type === "strike"
          ? { textDecorationLine: "line-through" as const }
          : { fontFamily: "monospace" };
  return (
    <Text key={key} style={styles}>
      {node.children.map((child, index) => inlineNode(child, `${key}-${index}`, muted, foreground))}
    </Text>
  );
}

export function TaskDescriptionText({ value, compact = false }: { value: string; compact?: boolean }) {
  const colors = useColors();
  const blocks = parseTaskDescription(value);
  if (!blocks.length) return null;
  const baseFontSize = compact ? 12 : 14;
  return (
    <View style={{ gap: compact ? 4 : 8 }}>
      {blocks.map((block, index) => {
        if (block.type === "rule") {
          return <View key={`rule-${index}`} style={{ borderTopWidth: 1, borderTopColor: colors.border, marginVertical: 2 }} />;
        }
        if (block.type === "list") {
          return (
            <View key={`list-${index}`} style={{ gap: 4 }}>
              {block.items.map((item, itemIndex) => (
                <View key={`item-${itemIndex}`} style={{ flexDirection: "row", gap: 7, paddingLeft: 4 }}>
                  <Text style={{ color: colors.mutedForeground, fontSize: baseFontSize, lineHeight: 21 }}>
                    {block.ordered ? `${itemIndex + 1}.` : "•"}
                  </Text>
                  <Text style={{ flex: 1, color: colors.mutedForeground, fontFamily: "Manrope_400Regular", fontSize: baseFontSize, lineHeight: 21 }}>
                    {item.map((node, nodeIndex) => inlineNode(node, `${index}-${itemIndex}-${nodeIndex}`, colors.mutedForeground, colors.foreground))}
                  </Text>
                </View>
              ))}
            </View>
          );
        }
        const children = block.children.map((node, nodeIndex) => inlineNode(node, `${index}-${nodeIndex}`, colors.mutedForeground, colors.foreground));
        if (block.type === "heading") {
          return (
            <Text key={`heading-${index}`} style={{ color: colors.foreground, fontFamily: "Manrope_700Bold", fontSize: block.level === 1 ? baseFontSize + 3 : baseFontSize + 1, lineHeight: 24 }}>
              {children}
            </Text>
          );
        }
        if (block.type === "quote") {
          return (
            <View key={`quote-${index}`} style={{ borderLeftWidth: 2, borderLeftColor: colors.primary, paddingLeft: 10 }}>
              <Text style={{ color: colors.mutedForeground, fontFamily: "Manrope_400Regular", fontSize: baseFontSize, lineHeight: 22 }}>{children}</Text>
            </View>
          );
        }
        return (
          <Text key={`paragraph-${index}`} style={{ color: colors.mutedForeground, fontFamily: "Manrope_400Regular", fontSize: baseFontSize, lineHeight: 22 }}>
            {children}
          </Text>
        );
      })}
    </View>
  );
}
