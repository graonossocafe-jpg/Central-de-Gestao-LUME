import { useState } from 'react';
import { Check, Copy, Download, FileText, LoaderCircle } from 'lucide-react';
import type { LuaDocument } from '@workspace/api-client-react';
import { LUA_DOCUMENT_LABEL, downloadLuaDocumentPdf, luaDocumentText } from '@/lib/lua-document-pdf';

/** A document the Lua prepared, ready to take along: a short preview, the PDF and a copy of the text. */
export function LuaDocumentCard({ document: doc }: { document: LuaDocument }) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [copied, setCopied] = useState(false);
  const preview = doc.secoes
    .flatMap((section) => [section.titulo, ...section.itens].filter((value): value is string => !!value))
    .slice(0, 4);
  const download = async () => {
    setState('saving');
    try {
      await downloadLuaDocumentPdf(doc);
      setState('saved');
    } catch {
      setState('failed');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(luaDocumentText(doc));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };
  return <div className="lua-document" data-testid={`lua-document-${doc.id}`}>
    <div className="lua-document-head">
      <span className="lua-document-icon"><FileText className="h-4 w-4" aria-hidden="true" /></span>
      <span className="min-w-0">
        <span className="lua-document-kind">{LUA_DOCUMENT_LABEL[doc.tipo]} · pronta pra usar</span>
        <span className="lua-document-title">{doc.titulo}</span>
      </span>
    </div>
    {preview.length > 0 && <ul className="lua-document-preview">
      {preview.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
    </ul>}
    <div className="lua-document-actions">
      <button type="button" className="lua-document-download" onClick={() => { void download(); }} disabled={state === 'saving'} data-testid="button-lua-document-pdf">
        {state === 'saving' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : state === 'saved' ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
        {state === 'saved' ? 'PDF baixado' : 'Baixar PDF'}
      </button>
      <button type="button" className="lua-document-copy" onClick={() => { void copy(); }} data-testid="button-lua-document-copy">
        {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
        {copied ? 'Copiado' : 'Copiar texto'}
      </button>
    </div>
    {state === 'failed' && <p className="lua-document-error" role="status">Não consegui gerar o PDF agora. Tenta de novo, ou copia o texto.</p>}
  </div>;
}
