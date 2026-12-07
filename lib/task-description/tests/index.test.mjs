import assert from "node:assert/strict";
import test from "node:test";
import { parseTaskDescription, taskDescriptionFromHtml, taskDescriptionToHtml } from "../src/index.ts";

test("renders legacy plain text without losing line breaks", () => {
  const blocks = parseTaskDescription("First line\nsecond line\n\nAnother paragraph");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.type, "paragraph");
  assert.deepEqual(blocks[0]?.children.map((node) => node.type), ["text", "break", "text"]);
  assert.match(taskDescriptionToHtml("First line\nsecond line"), /First line<br>second line/);
});

test("renders formatting, headings, lists, and safe links visually", () => {
  const html = taskDescriptionToHtml("## Plan\n**bold** and *italic*\n\n- First\n- Second\n\n[site](https://example.com)");
  assert.match(html, /<h2>Plan<\/h2>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<ul><li>First<\/li><li>Second<\/li><\/ul>/);
  assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noreferrer">site<\/a>/);
  assert.doesNotMatch(html, /\*\*bold\*\*/);
});

test("does not activate links with unsafe protocols", () => {
  const html = taskDescriptionToHtml("[unsafe](javascript:alert(1))");
  assert.doesNotMatch(html, /<a\b/);
  assert.match(html, /unsafe/);
});

test("keeps literal Markdown punctuation readable in old descriptions", () => {
  const blocks = parseTaskDescription("\\# not a heading\n\\- not a list\n1\\. not a numbered list");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]?.type, "paragraph");
  assert.equal(blocks[0]?.children.map((node) => node.type === "break" ? "\n" : node.text).join(""), "# not a heading\n- not a list\n1. not a numbered list");
});

test("serializes visual editor blocks back to the saved Markdown format", () => {
  const text = (textContent) => ({ nodeType: 3, textContent, nodeValue: textContent });
  const element = (tagName, children = [], attributes = {}) => ({
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    childNodes: children,
    children: children.filter((child) => child.nodeType === 1),
    dataset: attributes.dataset ?? {},
    alt: attributes.alt ?? "",
    getAttribute: (name) => attributes[name] ?? null,
  });
  const root = element("div", [
    element("h2", [text("Plan")]),
    element("p", [text("A "), element("strong", [text("bold")]), element("br"), element("em", [text("line")]), text(" "), element("img", [], { dataset: { taskAttachmentId: "fixture-image" }, alt: "Diagram" })]),
    element("ul", [element("li", [text("one")]), element("li", [text("two")])]),
  ]);

  const previousParser = globalThis.DOMParser;
  const previousNode = globalThis.Node;
  globalThis.DOMParser = class {
    parseFromString() { return { body: { firstElementChild: root } }; }
  };
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  try {
    const saved = taskDescriptionFromHtml("<div>fictional task description</div>");
    assert.equal(saved, "## Plan\n\nA **bold**\n*line* ![Diagram](attachment://fixture-image)\n\n- one\n- two");
    const reopened = taskDescriptionToHtml(saved, [{
      id: "fixture-image",
      name: "diagram.png",
      contentType: "image/png",
      downloadUrl: "https://example.com/diagram.png",
    }]);
    assert.match(reopened, /<h2>Plan<\/h2>/);
    assert.match(reopened, /<strong>bold<\/strong>/);
    assert.match(reopened, /<em>line<\/em>/);
    assert.match(reopened, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
    assert.match(reopened, /data-task-attachment-id="fixture-image"/);
    assert.doesNotMatch(reopened, /\*\*bold\*\*/);
  } finally {
    if (previousParser) globalThis.DOMParser = previousParser;
    else delete globalThis.DOMParser;
    if (previousNode) globalThis.Node = previousNode;
    else delete globalThis.Node;
  }
});
