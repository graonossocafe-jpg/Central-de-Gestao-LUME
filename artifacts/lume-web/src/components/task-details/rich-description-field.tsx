import { useEffect, useRef, useState } from "react";
import { Bold, Italic, Link2, List, ListOrdered, Type } from "lucide-react";
import { safeDescriptionHref, taskDescriptionFromHtml, taskDescriptionToHtml } from "@workspace/task-description";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type ActiveFormats = { bold: boolean; italic: boolean; unordered: boolean; ordered: boolean; heading: boolean };
const EMPTY_FORMATS: ActiveFormats = { bold: false, italic: false, unordered: false, ordered: false, heading: false };

export function RichDescriptionField({ value, onChange, testId }: { value: string; onChange: (value: string) => void; testId: string }) {
  const editorRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<Range | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [formats, setFormats] = useState(EMPTY_FORMATS);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [tooLong, setTooLong] = useState(false);

  useEffect(() => {
    if (!editorRef.current || initialized) return;
    editorRef.current.innerHTML = taskDescriptionToHtml(value, [], { preserveMissingImages: true });
    setInitialized(true);
  }, [initialized, value]);

  const captureSelection = () => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    rangeRef.current = range.cloneRange();
    const block = document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase();
    setFormats({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      unordered: document.queryCommandState("insertUnorderedList"),
      ordered: document.queryCommandState("insertOrderedList"),
      heading: /^h[1-3]$/.test(block),
    });
  };

  useEffect(() => {
    document.addEventListener("selectionchange", captureSelection);
    return () => document.removeEventListener("selectionchange", captureSelection);
  }, []);

  const restoreSelection = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    if (selection && rangeRef.current && editor.contains(rangeRef.current.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(rangeRef.current);
    }
  };

  const sync = () => {
    const markdown = taskDescriptionFromHtml(editorRef.current?.innerHTML ?? "");
    const invalid = markdown.length > 5000;
    setTooLong(invalid);
    if (!invalid) onChange(markdown);
    captureSelection();
  };

  const command = (name: string, argument?: string) => {
    restoreSelection();
    document.execCommand(name, false, argument);
    sync();
  };

  const insertLink = () => {
    const href = safeDescriptionHref(linkValue);
    if (!href) return;
    restoreSelection();
    const selection = window.getSelection();
    if (selection?.isCollapsed) {
      document.execCommand("insertText", false, href);
      const current = window.getSelection();
      if (current?.rangeCount) {
        const range = current.getRangeAt(0);
        const end = range.endOffset;
        range.setStart(range.endContainer, Math.max(0, end - href.length));
        range.setEnd(range.endContainer, end);
        current.removeAllRanges();
        current.addRange(range);
      }
    }
    document.execCommand("createLink", false, href);
    sync();
    setLinkValue("");
    setLinkOpen(false);
  };

  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium">Descrição</label>
      <div className="flex flex-wrap items-center gap-1 rounded-t-md border border-border bg-secondary/35 p-1.5">
        <Button type="button" size="sm" variant={formats.heading ? "secondary" : "ghost"} aria-label="Estilo do texto" onMouseDown={(event) => event.preventDefault()} onClick={() => command("formatBlock", formats.heading ? "p" : "h2")} className="h-9 gap-1.5 px-2.5">
          <Type className="h-4 w-4" /><span className="text-xs">{formats.heading ? "Título" : "Normal"}</span>
        </Button>
        <Button type="button" size="icon" variant={formats.bold ? "secondary" : "ghost"} aria-label="Negrito" aria-pressed={formats.bold} onMouseDown={(event) => event.preventDefault()} onClick={() => command("bold")} className="h-9 w-9"><Bold className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant={formats.italic ? "secondary" : "ghost"} aria-label="Itálico" aria-pressed={formats.italic} onMouseDown={(event) => event.preventDefault()} onClick={() => command("italic")} className="h-9 w-9"><Italic className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant={formats.unordered ? "secondary" : "ghost"} aria-label="Lista com marcadores" aria-pressed={formats.unordered} onMouseDown={(event) => event.preventDefault()} onClick={() => command("insertUnorderedList")} className="h-9 w-9"><List className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant={formats.ordered ? "secondary" : "ghost"} aria-label="Lista numerada" aria-pressed={formats.ordered} onMouseDown={(event) => event.preventDefault()} onClick={() => command("insertOrderedList")} className="h-9 w-9"><ListOrdered className="h-4 w-4" /></Button>
        <Popover open={linkOpen} onOpenChange={setLinkOpen}>
          <PopoverTrigger asChild><Button type="button" size="icon" variant={linkOpen ? "secondary" : "ghost"} aria-label="Inserir link" onMouseDown={(event) => event.preventDefault()} className="h-9 w-9"><Link2 className="h-4 w-4" /></Button></PopoverTrigger>
          <PopoverContent align="start" className="w-72 space-y-3">
            <label className="block space-y-1.5 text-xs font-medium">Endereço do link
              <Input autoFocus value={linkValue} onChange={(event) => setLinkValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); insertLink(); } }} placeholder="https://…" />
            </label>
            <Button type="button" size="sm" className="w-full" onMouseDown={(event) => event.preventDefault()} onClick={insertLink}>Inserir link</Button>
          </PopoverContent>
        </Popover>
      </div>
      <div className="rounded-b-md border border-t-0 border-border bg-background/30 px-3 py-2">
        <div
          ref={editorRef}
          data-testid={testId}
          data-placeholder="Escreva os detalhes do cartão…"
          role="textbox"
          aria-label="Descrição do cartão"
          aria-multiline="true"
          contentEditable
          suppressContentEditableWarning
          onInput={sync}
          onKeyUp={captureSelection}
          onMouseUp={captureSelection}
          onClick={(event) => { if ((event.target as HTMLElement).closest("a")) event.preventDefault(); }}
          className="task-description-editor min-h-28 max-h-[45vh] overflow-y-auto break-words text-sm leading-relaxed outline-none"
        />
      </div>
      {tooLong && <p role="alert" className="text-xs text-destructive">A descrição aceita até 5.000 caracteres.</p>}
      <p className="text-[11px] text-muted-foreground">Enter cria uma nova linha. Use os botões para formatar.</p>
    </div>
  );
}
