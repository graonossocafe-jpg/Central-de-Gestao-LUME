import type { LuaDocument } from '@workspace/api-client-react';
import type { PDFFont, PDFPage, RGB } from 'pdf-lib';

export const LUA_DOCUMENT_LABEL: Record<LuaDocument['tipo'], string> = {
  pauta: 'Pauta',
  lista: 'Checklist',
  roteiro: 'Roteiro',
  mensagem: 'Mensagem',
  resumo: 'Resumo',
  plano: 'Plano',
  outro: 'Documento',
};

/** Types whose items are things to tick off, drawn with an empty box instead of a bullet. */
const CHECKABLE = new Set<LuaDocument['tipo']>(['pauta', 'lista', 'plano', 'roteiro']);

// The standard PDF fonts speak WinAnsi: every Portuguese letter fits; emoji and other scripts are dropped.
const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
export function pdfSafeText(value: string) {
  return Array.from(value.normalize('NFC'))
    .map((char) => char === '\t' ? ' ' : char)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.includes(char) || char === '\n';
    })
    .join('')
    .replace(/[ ]{2,}/g, ' ')
    .trim();
}

export function luaDocumentFileName(doc: Pick<LuaDocument, 'titulo'>) {
  const slug = doc.titulo
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'documento'}.pdf`;
}

/** The same document as plain text, for copying into a message or a note. */
export function luaDocumentText(doc: LuaDocument) {
  const parts = [doc.titulo];
  for (const section of doc.secoes) {
    const lines: string[] = [];
    if (section.titulo) lines.push(section.titulo);
    if (section.texto) lines.push(section.texto);
    for (const item of section.itens) lines.push(`${CHECKABLE.has(doc.tipo) ? '☐' : '•'} ${item}`);
    parts.push(lines.join('\n'));
  }
  return parts.join('\n\n');
}

export function wrapPdfText(text: string, font: Pick<PDFFont, 'widthOfTextAtSize'>, size: number, maxWidth: number) {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ').filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) { line = candidate; continue; }
      if (line) out.push(line);
      // A single word longer than the line is cut where it fits.
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > maxWidth) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > maxWidth) cut -= 1;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

const longDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long', year: 'numeric' });

export async function buildLuaDocumentPdf(doc: LuaDocument): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfSafeText(doc.titulo));
  pdf.setCreator('Central LUME · Lua');
  pdf.setProducer('Central LUME');
  const [serif, sans, sansBold] = await Promise.all([
    pdf.embedFont(StandardFonts.TimesRomanBold),
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
  ]);
  const paper = rgb(0.988, 0.973, 0.949);
  const ink = rgb(0.165, 0.118, 0.086);
  const soft = rgb(0.45, 0.4, 0.36);
  const ember = rgb(0.91, 0.46, 0.2);
  const line = rgb(0.88, 0.84, 0.79);

  const width = 595.28;
  const height = 841.89;
  const margin = 56;
  const contentWidth = width - margin * 2;
  const bottom = 64;
  let page: PDFPage;
  let y = 0;

  const newPage = () => {
    page = pdf.addPage([width, height]);
    page.drawRectangle({ x: 0, y: 0, width, height, color: paper });
    page.drawRectangle({ x: 0, y: height - 6, width, height: 6, color: ember });
    y = height - margin;
  };
  const ensure = (space: number) => { if (y - space < bottom) newPage(); };
  const write = (text: string, font: PDFFont, size: number, color: RGB, options: { indent?: number; leading?: number } = {}) => {
    const indent = options.indent ?? 0;
    const leading = options.leading ?? size * 1.45;
    for (const row of wrapPdfText(pdfSafeText(text), font, size, contentWidth - indent)) {
      ensure(leading);
      y -= leading;
      page.drawText(row, { x: margin + indent, y, size, font, color });
    }
  };

  newPage();
  page!.drawText(pdfSafeText(LUA_DOCUMENT_LABEL[doc.tipo].toUpperCase()), { x: margin, y: y - 4, size: 9, font: sansBold, color: ember });
  y -= 14;
  write(doc.titulo, serif, 26, ink, { leading: 32 });
  y -= 4;
  write(`Preparado com a Lua em ${longDate.format(new Date(doc.createdAt))}`, sans, 10, soft);
  y -= 14;
  page!.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.8, color: line });
  y -= 10;

  const checkable = CHECKABLE.has(doc.tipo);
  for (const section of doc.secoes) {
    y -= 12;
    if (section.titulo) {
      ensure(40);
      write(section.titulo, sansBold, 13, ink, { leading: 19 });
      y -= 2;
    }
    if (section.texto) write(section.texto, sans, 11, ink, { leading: 16.5 });
    for (const item of section.itens) {
      const rows = wrapPdfText(pdfSafeText(item), sans, 11, contentWidth - 22);
      ensure(Math.min(rows.length, 2) * 16.5 + 4);
      y -= 4;
      rows.forEach((row, index) => {
        ensure(16.5);
        y -= 16.5;
        if (index === 0) {
          if (checkable) page.drawRectangle({ x: margin + 1, y: y - 1, width: 9.5, height: 9.5, borderColor: ember, borderWidth: 1 });
          else page.drawCircle({ x: margin + 5, y: y + 3.6, size: 2.2, color: ember });
        }
        page.drawText(row, { x: margin + 22, y, size: 11, font: sans, color: ink });
      });
    }
  }

  const pages = pdf.getPages();
  pages.forEach((each, index) => {
    each.drawText('Central LUME · feito com a Lua', { x: margin, y: 32, size: 8, font: sans, color: soft });
    if (pages.length > 1) {
      const label = `${index + 1} de ${pages.length}`;
      each.drawText(label, { x: width - margin - sans.widthOfTextAtSize(label, 8), y: 32, size: 8, font: sans, color: soft });
    }
  });
  return pdf.save();
}

export async function downloadLuaDocumentPdf(doc: LuaDocument) {
  const bytes = await buildLuaDocumentPdf(doc);
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = luaDocumentFileName(doc);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
