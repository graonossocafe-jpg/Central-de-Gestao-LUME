import assert from "node:assert/strict";
import test from "node:test";
import type { LuaDocument } from "@workspace/api-client-react";
import { buildLuaDocumentPdf, luaDocumentFileName, luaDocumentText, pdfSafeText, wrapPdfText } from "./lua-document-pdf.ts";

const doc: LuaDocument = {
  id: "doc-teste",
  titulo: "Pauta: reunião com o time às 9h",
  tipo: "pauta",
  createdAt: "2026-12-21T12:00:00.000Z",
  secoes: [
    { titulo: "Objetivo", texto: "Alinhar a semana e decidir quem cuida da operação do encontro de segunda. ✨", itens: [] },
    { titulo: "O que levar", texto: null, itens: ["Notebook carregado", "Lista de participantes do beta", "Uma pergunta para cada pessoa: o que te ajudou de verdade nesta semana e o que travou você?"] },
  ],
};

test("PDF da Lua sai válido, com acentos e sem quebrar com emoji", async () => {
  const bytes = await buildLuaDocumentPdf(doc);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString("latin1"), "%PDF-");
  assert.ok(bytes.length > 1500);
});

test("muitas seções viram mais de uma página", async () => {
  const long: LuaDocument = { ...doc, secoes: Array.from({ length: 10 }, (_, index) => ({ titulo: `Parte ${index + 1}`, texto: "Texto ".repeat(300).trim(), itens: ["Passo pequeno"] })) };
  const { PDFDocument } = await import("pdf-lib");
  const parsed = await PDFDocument.load(await buildLuaDocumentPdf(long));
  assert.ok(parsed.getPageCount() > 1);
});

test("texto seguro, nome do arquivo e cópia em texto", () => {
  assert.equal(pdfSafeText("Ação “já” 🚀 pronta"), "Ação “já” pronta");
  assert.equal(luaDocumentFileName(doc), "pauta-reuniao-com-o-time-as-9h.pdf");
  assert.match(luaDocumentText(doc), /☐ Notebook carregado/);
  const fake = { widthOfTextAtSize: (text: string) => text.length * 5 };
  assert.deepEqual(wrapPdfText("um dois três", fake, 10, 40), ["um dois", "três"]);
  assert.deepEqual(wrapPdfText("abcdefghijkl", fake, 10, 25), ["abcde", "fghij", "kl"]);
});
