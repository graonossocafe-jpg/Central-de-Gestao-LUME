export type DescriptionInline =
  | { type: "text"; text: string }
  | { type: "break" }
  | { type: "strong" | "em" | "underline" | "strike" | "code"; children: DescriptionInline[] }
  | { type: "link"; href: string; children: DescriptionInline[] }
  | { type: "image"; alt: string; attachmentId: string };

export type DescriptionBlock =
  | { type: "paragraph" | "quote"; children: DescriptionInline[] }
  | { type: "heading"; level: number; children: DescriptionInline[] }
  | { type: "list"; ordered: boolean; items: DescriptionInline[][] }
  | { type: "rule" };

export type DescriptionImage = {
  id: string;
  name: string;
  contentType: string;
  downloadUrl: string;
};

const INLINE_PATTERN =
  /\\([\\`*_{}\[\]()#+.!~>-])|!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|\*\*\*([\s\S]+?)\*\*\*|~~([\s\S]+?)~~|__([\s\S]+?)__|\*\*([\s\S]+?)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/g;

export function safeDescriptionHref(value: string) {
  const href = value.trim();
  return /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(href) ? href : null;
}

function parseInline(value: string): DescriptionInline[] {
  const nodes: DescriptionInline[] = [];
  let cursor = 0;
  INLINE_PATTERN.lastIndex = 0;
  for (const match of value.matchAll(INLINE_PATTERN)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push({ type: "text", text: value.slice(cursor, start) });
    if (match[1] !== undefined) {
      nodes.push({ type: "text", text: match[1] });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const target = match[3];
      if (target.startsWith("attachment://")) {
        nodes.push({ type: "image", alt: match[2] || "Imagem", attachmentId: target.slice("attachment://".length) });
      } else {
        nodes.push({ type: "text", text: match[2] || "Imagem" });
      }
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const href = safeDescriptionHref(match[5]);
      nodes.push(href
        ? { type: "link", href, children: parseInline(match[4]) }
        : { type: "text", text: match[4] });
    } else if (match[6] !== undefined) {
      nodes.push({ type: "strong", children: [{ type: "em", children: parseInline(match[6]) }] });
    } else if (match[7] !== undefined) {
      nodes.push({ type: "strike", children: parseInline(match[7]) });
    } else if (match[8] !== undefined) {
      nodes.push({ type: "underline", children: parseInline(match[8]) });
    } else if (match[9] !== undefined) {
      nodes.push({ type: "strong", children: parseInline(match[9]) });
    } else if (match[10] !== undefined) {
      nodes.push({ type: "em", children: parseInline(match[10]) });
    } else if (match[11] !== undefined) {
      nodes.push({ type: "code", children: [{ type: "text", text: match[11] }] });
    }
    cursor = start + match[0].length;
  }
  if (cursor < value.length) nodes.push({ type: "text", text: value.slice(cursor) });
  return nodes;
}

export function parseTaskDescription(markdown: string): DescriptionBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: DescriptionBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1]?.length ?? 2, children: parseInline(heading[2] ?? "") });
      index += 1;
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: DescriptionInline[][] = [];
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index] ?? "")) {
        items.push(parseInline((lines[index] ?? "").replace(/^\s*[-*]\s+/, "")));
        index += 1;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: DescriptionInline[][] = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index] ?? "")) {
        items.push(parseInline((lines[index] ?? "").replace(/^\s*\d+\.\s+/, "")));
        index += 1;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }
    if (line.startsWith("> ")) {
      const quoted: string[] = [];
      while (index < lines.length && (lines[index] ?? "").startsWith("> ")) {
        quoted.push((lines[index] ?? "").slice(2));
        index += 1;
      }
      blocks.push({ type: "quote", children: quoted.flatMap((part, lineIndex) => lineIndex ? [{ type: "break" as const }, ...parseInline(part)] : parseInline(part)) });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && (lines[index] ?? "").trim() &&
      !/^#{1,3}\s+/.test(lines[index] ?? "") &&
      !/^---+$/.test((lines[index] ?? "").trim()) &&
      !/^\s*[-*]\s+/.test(lines[index] ?? "") &&
      !/^\s*\d+\.\s+/.test(lines[index] ?? "") &&
      !(lines[index] ?? "").startsWith("> ")) {
      paragraph.push(lines[index] ?? "");
      index += 1;
    }
    blocks.push({
      type: "paragraph",
      children: paragraph.flatMap((part, lineIndex) => lineIndex ? [{ type: "break" as const }, ...parseInline(part)] : parseInline(part)),
    });
  }
  return blocks;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderInlineHtml(nodes: DescriptionInline[], images: Map<string, DescriptionImage>, preserveMissingImages: boolean): string {
  return nodes.map((node) => {
    if (node.type === "text") return escapeHtml(node.text);
    if (node.type === "break") return "<br>";
    if (node.type === "image") {
      const image = images.get(node.attachmentId);
      if (image?.contentType.startsWith("image/") && /^https:\/\//i.test(image.downloadUrl)) {
        return `<img data-task-attachment-id="${escapeHtml(image.id)}" src="${escapeHtml(image.downloadUrl)}" alt="${escapeHtml(node.alt || image.name)}" loading="lazy" decoding="async">`;
      }
      return preserveMissingImages
        ? `<img data-task-attachment-id="${escapeHtml(node.attachmentId)}" alt="${escapeHtml(node.alt || "Imagem")}">`
        : `<span class="task-description-image-missing">[Imagem indisponível: ${escapeHtml(node.alt || "anexo")}]</span>`;
    }
    if (node.type === "link") return `<a href="${escapeHtml(node.href)}" target="_blank" rel="noreferrer">${renderInlineHtml(node.children, images, preserveMissingImages)}</a>`;
    const tag = node.type === "strong" ? "strong" : node.type === "em" ? "em" : node.type === "underline" ? "u" : node.type === "strike" ? "s" : "code";
    return `<${tag}>${renderInlineHtml(node.children, images, preserveMissingImages)}</${tag}>`;
  }).join("");
}

export function taskDescriptionToHtml(markdown: string, images: DescriptionImage[] = [], options: { preserveMissingImages?: boolean } = {}) {
  const imageMap = new Map(images.map((image) => [image.id, image]));
  const preserveMissingImages = !!options.preserveMissingImages;
  return parseTaskDescription(markdown).map((block) => {
    if (block.type === "rule") return "<hr>";
    if (block.type === "heading") return `<h${block.level}>${renderInlineHtml(block.children, imageMap, preserveMissingImages)}</h${block.level}>`;
    if (block.type === "list") {
      const tag = block.ordered ? "ol" : "ul";
      return `<${tag}>${block.items.map((item) => `<li>${renderInlineHtml(item, imageMap, preserveMissingImages)}</li>`).join("")}</${tag}>`;
    }
    const tag = block.type === "quote" ? "blockquote" : "p";
    return `<${tag}>${renderInlineHtml(block.children, imageMap, preserveMissingImages)}</${tag}>`;
  }).join("");
}

function escapeMarkdownText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/([*_`[\]#>.-])/g, "\\$1").replace(/\u00a0/g, " ");
}

function nodeText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeMarkdownText(node.textContent ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as HTMLElement;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") return "\n";
  if (tag === "img") {
    const id = element.dataset.taskAttachmentId;
    const image = element as HTMLImageElement;
    return id ? `![${escapeMarkdownText(image.alt || "Imagem")}](attachment://${id})` : escapeMarkdownText(image.alt || "");
  }
  const children = Array.from(element.childNodes).map(nodeText).join("");
  if (tag === "strong" || tag === "b") return `**${children}**`;
  if (tag === "em" || tag === "i") return `*${children}*`;
  if (tag === "u") return `__${children}__`;
  if (tag === "s" || tag === "del" || tag === "strike") return `~~${children}~~`;
  if (tag === "code") return `\`${children}\``;
  if (tag === "a") {
    const href = safeDescriptionHref(element.getAttribute("href") ?? "");
    return href ? `[${children}](${href})` : children;
  }
  return children;
}

function nodeBlock(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeMarkdownText(node.textContent ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as HTMLElement;
  const tag = element.tagName.toLowerCase();
  if (tag === "br") return "\n";
  if (tag === "hr") return "\n---\n";
  if (tag === "ul" || tag === "ol") {
    const ordered = tag === "ol";
    return Array.from(element.children).filter((child) => child.tagName.toLowerCase() === "li")
      .map((child, index) => `${ordered ? `${index + 1}.` : "-"} ${nodeText(child).trim()}`).join("\n") + "\n\n";
  }
  if (/^h[1-3]$/.test(tag)) {
    const level = Number(tag.slice(1));
    return `${"#".repeat(level)} ${nodeText(element).trim()}\n\n`;
  }
  if (tag === "blockquote") return `${nodeText(element).split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
  if (tag === "p" || tag === "div" || tag === "pre") return `${nodeText(element)}\n\n`;
  return nodeText(element);
}

export function taskDescriptionFromHtml(html: string) {
  const documentRoot = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html").body.firstElementChild;
  if (!documentRoot) return "";
  return Array.from(documentRoot.childNodes).map(nodeBlock).join("").replace(/^\n+|\n+$/g, "");
}
