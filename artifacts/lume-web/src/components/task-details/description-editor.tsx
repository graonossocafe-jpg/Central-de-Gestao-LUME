import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bold, Check, ChevronDown, CircleHelp, Code2, Eye, ImagePlus, Italic, Link2,
  List, ListOrdered, Paperclip, Plus, Quote, Smile, Type,
} from "lucide-react";
import {
  getGetTaskDetailsQueryKey, getListTaskAttachmentsQueryKey, getListTasksQueryKey,
  useCompleteTaskAttachment, useListTaskAttachments, useRequestTaskAttachment,
  useUpdateTask, type Task, type TaskAttachment,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { putWithProgress } from "@/lib/follow-up";
import { useMutationFeedback } from "@/lib/lume";

type Selection = { start: number; end: number };

const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const INLINE_MARKDOWN = /(!?\[([^\]]+)\]\(([^)]+)\)|~~([^~]+)~~|__([^_]+)__|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/g;

function safeHref(value: string) {
  const href = value.trim();
  return /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(href) ? href : null;
}

function renderInline(text: string, attachments: Map<string, TaskAttachment>, keyPrefix: string): ReactNode[] {
  const result: ReactNode[] = [];
  let cursor = 0;
  INLINE_MARKDOWN.lastIndex = 0;
  for (const match of text.matchAll(INLINE_MARKDOWN)) {
    const index = match.index ?? 0;
    if (index > cursor) result.push(text.slice(cursor, index));
    const token = match[0];
    const label = match[2] ?? "";
    const destination = match[3] ?? "";
    if (token.startsWith("![")) {
      const attachmentId = destination.startsWith("attachment://") ? destination.slice("attachment://".length) : "";
      const attachment = attachments.get(attachmentId);
      if (attachment?.contentType.startsWith("image/")) {
        result.push(<img key={`${keyPrefix}-${index}`} src={attachment.downloadUrl} alt={label || attachment.name} loading="lazy" decoding="async" className="my-2 max-h-80 max-w-full rounded-lg border border-border object-contain" />);
      } else {
        result.push(<span key={`${keyPrefix}-${index}`} className="text-xs text-muted-foreground">[Imagem indisponível: {label || "anexo"}]</span>);
      }
    } else if (token.startsWith("[")) {
      const href = safeHref(destination);
      result.push(href
        ? <a key={`${keyPrefix}-${index}`} href={href} target="_blank" rel="noreferrer" className="text-amber underline underline-offset-2">{label}</a>
        : <span key={`${keyPrefix}-${index}`}>{label}</span>);
    } else if (match[4] !== undefined) {
      result.push(<s key={`${keyPrefix}-${index}`}>{match[4]}</s>);
    } else if (match[5] !== undefined) {
      result.push(<u key={`${keyPrefix}-${index}`}>{match[5]}</u>);
    } else if (match[6] !== undefined) {
      result.push(<strong key={`${keyPrefix}-${index}`} className="font-semibold">{match[6]}</strong>);
    } else if (match[7] !== undefined) {
      result.push(<em key={`${keyPrefix}-${index}`}>{match[7]}</em>);
    } else if (match[8] !== undefined) {
      result.push(<code key={`${keyPrefix}-${index}`} className="rounded bg-secondary px-1 py-0.5 font-mono text-[.9em]">{match[8]}</code>);
    }
    cursor = index + token.length;
  }
  if (cursor < text.length) result.push(text.slice(cursor));
  return result;
}

function DescriptionPreview({ value, attachments }: { value: string; attachments: Map<string, TaskAttachment> }) {
  const lines = value.split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) {
      index += 1;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index] ?? "")) {
        const content = (lines[index] ?? "").replace(/^\s*[-*]\s+/, "");
        items.push(<li key={`bullet-${index}`}>{renderInline(content, attachments, `bullet-${index}`)}</li>);
        index += 1;
      }
      blocks.push(<ul key={`list-${index}`} className="my-2 list-disc space-y-1 pl-5">{items}</ul>);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index] ?? "")) {
        const content = (lines[index] ?? "").replace(/^\s*\d+\.\s+/, "");
        items.push(<li key={`number-${index}`}>{renderInline(content, attachments, `number-${index}`)}</li>);
        index += 1;
      }
      blocks.push(<ol key={`ordered-${index}`} className="my-2 list-decimal space-y-1 pl-5">{items}</ol>);
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const level = heading[1]?.length ?? 2;
      const content = renderInline(heading[2] ?? "", attachments, `heading-${index}`);
      blocks.push(level === 1
        ? <h3 key={`heading-${index}`} className="my-2 text-lg font-semibold">{content}</h3>
        : level === 2
          ? <h4 key={`heading-${index}`} className="my-2 text-base font-semibold">{content}</h4>
          : <h5 key={`heading-${index}`} className="my-2 text-sm font-semibold">{content}</h5>);
      index += 1;
      continue;
    }
    if (line.startsWith("> ")) {
      blocks.push(<blockquote key={`quote-${index}`} className="my-2 border-l-2 border-amber/60 pl-3 text-muted-foreground">{renderInline(line.slice(2), attachments, `quote-${index}`)}</blockquote>);
      index += 1;
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={`rule-${index}`} className="my-3 border-border" />);
      index += 1;
      continue;
    }
    const paragraph: string[] = [];
    const paragraphStart = index;
    while (index < lines.length && (lines[index] ?? "").trim() &&
      !/^\s*[-*]\s+/.test(lines[index] ?? "") &&
      !/^\s*\d+\.\s+/.test(lines[index] ?? "") &&
      !/^#{1,3}\s+/.test(lines[index] ?? "") &&
      !(lines[index] ?? "").startsWith("> ") &&
      !/^---+$/.test((lines[index] ?? "").trim())) {
      paragraph.push(lines[index] ?? "");
      index += 1;
    }
    blocks.push(<p key={`paragraph-${paragraphStart}`} className="my-1.5 leading-relaxed">{paragraph.map((part, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br />}{renderInline(part, attachments, `paragraph-${paragraphStart}-${lineIndex}`)}</span>)}</p>);
  }
  return <div className="break-words text-sm">{blocks}</div>;
}

export function TaskDescriptionEditor({ task }: { task: Task }) {
  const [editing, setEditing] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [description, setDescription] = useState(task.description ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const selectionRef = useRef<Selection>({ start: 0, end: 0 });
  const versionRef = useRef(task.version);
  const savedDescriptionRef = useRef(task.description ?? "");
  const savingRef = useRef(false);
  const updateTask = useUpdateTask();
  const requestAttachment = useRequestTaskAttachment();
  const completeAttachment = useCompleteTaskAttachment();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();
  const attachmentQuery = useListTaskAttachments(task.id, {
    query: { enabled: !!task.id, queryKey: getListTaskAttachmentsQueryKey(task.id) },
  });
  const attachments = useMemo(() => new Map((attachmentQuery.data ?? []).map((file) => [file.id, file])), [attachmentQuery.data]);

  useEffect(() => {
    if (task.version !== versionRef.current) {
      versionRef.current = task.version;
      if (!editing && !savingRef.current) {
        savedDescriptionRef.current = task.description ?? "";
        setDescription(task.description ?? "");
      }
    }
  }, [editing, task.description, task.version]);

  useEffect(() => {
    if (editing && !previewMode) textareaRef.current?.focus();
  }, [editing, previewMode]);

  const save = async (nextDescription = description) => {
    if (savingRef.current) return;
    if (nextDescription === savedDescriptionRef.current) {
      setEditing(false);
      setSaveError(false);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      const updated = await updateTask.mutateAsync({
        id: task.id,
        data: { version: versionRef.current, description: nextDescription },
      });
      versionRef.current = updated.version;
      savedDescriptionRef.current = nextDescription;
      setDescription(nextDescription);
      setEditing(false);
      setPreviewMode(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
      ]);
    } catch (error) {
      setSaveError(true);
      feedback.fail(error);
      void queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const insertAtSelection = (before: string, after = "", fallback = "texto") => {
    const current = description;
    const start = Math.min(selectionRef.current.start, current.length);
    const end = Math.min(selectionRef.current.end, current.length);
    const selected = current.slice(start, end) || fallback;
    const next = `${current.slice(0, start)}${before}${selected}${after}${current.slice(end)}`;
    if (next.length > MAX_DESCRIPTION_LENGTH) {
      feedback.fail(new Error("A descrição aceita até 5.000 caracteres."));
      return;
    }
    const selection = { start: start + before.length, end: start + before.length + selected.length };
    selectionRef.current = selection;
    setDescription(next);
    setSaveError(false);
    requestAnimationFrame(() => {
      const input = textareaRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(selection.start, selection.end);
    });
  };

  const replaceSelectionWith = (value: string) => {
    const start = Math.min(selectionRef.current.start, description.length);
    const end = Math.min(selectionRef.current.end, description.length);
    const next = `${description.slice(0, start)}${value}${description.slice(end)}`;
    if (next.length > MAX_DESCRIPTION_LENGTH) {
      feedback.fail(new Error("A descrição aceita até 5.000 caracteres."));
      return;
    }
    const cursor = start + value.length;
    selectionRef.current = { start: cursor, end: cursor };
    setDescription(next);
    setSaveError(false);
    requestAnimationFrame(() => {
      const input = textareaRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(cursor, cursor);
    });
  };

  const prefixSelectedLines = (prefix: string) => {
    const start = Math.min(selectionRef.current.start, description.length);
    const end = Math.min(selectionRef.current.end, description.length);
    const lineStart = description.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const lineEndIndex = description.indexOf("\n", end);
    const lineEnd = lineEndIndex === -1 ? description.length : lineEndIndex;
    const target = description.slice(lineStart, lineEnd);
    const formatted = target.split("\n").map((line) => `${prefix}${line.replace(/^(?:#{1,3}\s+|>\s*|[-*]\s+|\d+\.\s+)/, "")}`).join("\n");
    const next = `${description.slice(0, lineStart)}${formatted}${description.slice(lineEnd)}`;
    if (next.length > MAX_DESCRIPTION_LENGTH) {
      feedback.fail(new Error("A descrição aceita até 5.000 caracteres."));
      return;
    }
    const selection = { start: lineStart, end: lineStart + formatted.length };
    selectionRef.current = selection;
    setDescription(next);
    requestAnimationFrame(() => {
      const input = textareaRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(selection.start, selection.end);
    });
  };

  const insertLink = () => {
    const href = safeHref(linkValue);
    if (!href) {
      feedback.fail(new Error("Use um link iniciado por https://, http:// ou mailto:."));
      return;
    }
    insertAtSelection("[", `](${href})`, "link");
    setLinkOpen(false);
    setLinkValue("");
  };

  const uploadInlineImage = async (file: File) => {
    if (!IMAGE_TYPES.has(file.type)) {
      feedback.fail(new Error("Escolha uma imagem PNG, JPEG ou WebP."));
      return;
    }
    if (file.size < 1 || file.size > MAX_IMAGE_SIZE) {
      feedback.fail(new Error("A imagem deve ter até 20 MB."));
      return;
    }
    setUploading(true);
    try {
      const upload = await requestAttachment.mutateAsync({
        id: task.id,
        data: { name: file.name.slice(0, 240), size: file.size, contentType: file.type as "image/png" | "image/jpeg" | "image/webp" },
      });
      await putWithProgress(upload.uploadUrl, file, setUploadProgress);
      const attachment = await completeAttachment.mutateAsync({ taskId: task.id, attachmentId: upload.id });
      await queryClient.invalidateQueries({ queryKey: getListTaskAttachmentsQueryKey(task.id) });
      const alt = attachment.name.replace(/[\]\n\r]/g, " ").trim() || "Imagem";
      const token = `![${alt}](attachment://${attachment.id})`;
      const start = Math.min(selectionRef.current.start, description.length);
      const end = Math.min(selectionRef.current.end, description.length);
      const next = `${description.slice(0, start)}${token}${description.slice(end)}`;
      if (next.length > MAX_DESCRIPTION_LENGTH) {
        feedback.fail(new Error("A imagem foi anexada, mas não coube na descrição. Remova parte do texto e tente inseri-la novamente."));
      } else {
        selectionRef.current = { start: start + token.length, end: start + token.length };
        setDescription(next);
        setSaveError(false);
        setPreviewMode(true);
        feedback.done("Imagem inserida na descrição.");
      }
    } catch (error) {
      feedback.fail(error);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  return (
    <section className="space-y-2">
      <h2 className="eyebrow">Descrição</h2>
      {editing ? (
        <div className="space-y-2" data-description-editor>
          <div data-description-editor-control className="flex flex-wrap items-center gap-1 rounded-t-md border border-border bg-secondary/35 p-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" aria-label="Estilo do texto" title="Estilo do texto" className="h-8 gap-1 px-2" onMouseDown={(event) => event.preventDefault()}>
                  <Type className="h-4 w-4" /><ChevronDown className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => prefixSelectedLines("## ")}>Título</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => prefixSelectedLines("### ")}>Subtítulo</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => prefixSelectedLines("")}>Texto normal</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            <Button type="button" variant="ghost" size="icon" aria-label="Negrito" title="Negrito" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()} onClick={() => insertAtSelection("**", "**")}><Bold className="h-4 w-4" /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Itálico" title="Itálico" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()} onClick={() => insertAtSelection("*", "*")}><Italic className="h-4 w-4" /></Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Mais estilos de texto" title="Mais estilos de texto" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()}><ChevronDown className="h-3 w-3" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => insertAtSelection("__", "__")}>Sublinhado</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => insertAtSelection("~~", "~~")}>Tachado</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Listas" title="Listas" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()}><List className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => prefixSelectedLines("- ")}><List className="mr-2 h-4 w-4" />Lista com marcadores</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => prefixSelectedLines("1. ")}><ListOrdered className="mr-2 h-4 w-4" />Lista numerada</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Popover open={linkOpen} onOpenChange={(open) => { setLinkOpen(open); if (!open) setLinkValue(""); }}>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Inserir link" title="Inserir link" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()} onClick={() => setLinkValue("")}><Link2 className="h-4 w-4" /></Button>
              </PopoverTrigger>
              <PopoverContent data-description-editor-control align="start" className="w-72 space-y-3">
                <label className="block space-y-1.5 text-xs font-medium">Endereço do link
                  <Input data-description-editor-control autoFocus value={linkValue} onChange={(event) => setLinkValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); insertLink(); } }} placeholder="https://…" />
                </label>
                <Button type="button" size="sm" className="w-full" onMouseDown={(event) => event.preventDefault()} onClick={insertLink}>Inserir link</Button>
              </PopoverContent>
            </Popover>
            <Button type="button" variant="ghost" size="icon" aria-label="Inserir imagem" title={uploading ? `Enviando ${uploadProgress}%` : "Inserir imagem"} className="h-8 w-8" disabled={uploading} onMouseDown={(event) => event.preventDefault()} onClick={() => imageInputRef.current?.click()}>
              {uploading ? <span className="text-[10px]">{uploadProgress}%</span> : <ImagePlus className="h-4 w-4" />}
            </Button>
            <input
              ref={imageInputRef}
              data-description-editor-control
              className="sr-only"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void uploadInlineImage(file);
              }}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" aria-label="Mais opções" title="Mais opções" className="h-8 gap-1 px-2" onMouseDown={(event) => event.preventDefault()}><Plus className="h-4 w-4" /><ChevronDown className="h-3 w-3" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => prefixSelectedLines("> ")}><Quote className="mr-2 h-4 w-4" />Citação</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => insertAtSelection("`", "`")}><Code2 className="mr-2 h-4 w-4" />Código em linha</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => replaceSelectionWith("\n---\n")}>Linha divisória</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Inserir emoji" title="Inserir emoji" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()}><Smile className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="grid grid-cols-4 gap-1 p-2">
                {["🙂", "🔥", "✅", "🌱", "🚀", "📌", "💡", "❤️"].map((emoji) => <DropdownMenuItem key={emoji} aria-label={`Inserir ${emoji}`} className="justify-center px-2 text-lg" onMouseDown={(event) => event.preventDefault()} onSelect={() => replaceSelectionWith(emoji)}>{emoji}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            <Button type="button" variant="ghost" size="sm" aria-label="Anexar arquivo" title="Anexar arquivo" className="h-8 gap-1 px-2" onMouseDown={(event) => event.preventDefault()} onClick={() => document.getElementById(`task-attachment-input-${task.id}`)?.click()}><Paperclip className="h-4 w-4" /></Button>
            <Button type="button" variant={previewMode ? "secondary" : "ghost"} size="sm" aria-label={previewMode ? "Editar Markdown" : "Pré-visualizar Markdown"} title={previewMode ? "Editar Markdown" : "Pré-visualizar Markdown"} className="h-8 gap-1 px-2" onMouseDown={(event) => event.preventDefault()} onClick={() => setPreviewMode((value) => !value)}>{previewMode ? <Code2 className="h-4 w-4" /> : <Eye className="h-4 w-4" />}<span className="text-xs">M↓</span></Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Ajuda da descrição" title="Ajuda da descrição" className="h-8 w-8" onMouseDown={(event) => event.preventDefault()}><CircleHelp className="h-4 w-4" /></Button>
              </PopoverTrigger>
              <PopoverContent data-description-editor-control align="end" className="max-w-72 space-y-2 text-xs">
                <strong className="text-sm">Formatação da descrição</strong>
                <p>Selecione um trecho e use os botões. Também pode usar Markdown: **negrito**, *itálico*, __sublinhado__, - lista e [link](https://…).</p>
                <p>Imagens inseridas ficam protegidas como anexos desta tarefa.</p>
              </PopoverContent>
            </Popover>
          </div>
          {previewMode ? (
            <div data-testid="preview-task-description-markdown" className="min-h-28 rounded-b-md border border-t-0 border-border bg-background/30 px-3 py-2">
              {description ? <DescriptionPreview value={description} attachments={attachments} /> : <span className="text-sm text-muted-foreground">A prévia aparecerá aqui.</span>}
            </div>
          ) : (
            <Textarea
              ref={textareaRef}
              data-testid="input-task-inline-description"
              data-description-editor-control
              aria-label="Descrição do cartão"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                setSaveError(false);
                selectionRef.current = { start: event.target.selectionStart, end: event.target.selectionEnd };
              }}
              onSelect={(event) => { selectionRef.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }; }}
              onBlur={(event) => {
                if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest("[data-description-editor-control]")) return;
                void save(description);
              }}
              onKeyDown={(event) => {
                selectionRef.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void save(description);
                }
              }}
              rows={5}
              maxLength={MAX_DESCRIPTION_LENGTH}
              disabled={uploading}
              className="min-h-28 resize-y rounded-t-none bg-background/30 text-sm leading-relaxed"
              placeholder="Escreva os detalhes do cartão…"
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-[11px] text-muted-foreground">
              {saving ? "Salvando…" : uploading ? "A imagem será inserida quando o envio terminar…" : saveError ? "Não foi possível salvar. Suas anotações continuam aqui; edite e tente novamente." : "Enter salva · Shift+Enter cria uma nova linha"}
            </p>
            <Button type="button" size="sm" disabled={saving || uploading} onMouseDown={(event) => event.preventDefault()} onClick={() => void save(description)}>
              {saving ? "Salvando…" : <><Check className="mr-1.5 h-3.5 w-3.5" />Salvar descrição</>}
            </Button>
          </div>
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          data-testid="text-task-detail-description"
          aria-label={description ? "Editar descrição" : "Adicionar descrição"}
          title="Clique para escrever ou editar"
          onClick={(event) => { if (!(event.target as HTMLElement).closest("a")) setEditing(true); }}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setEditing(true); } }}
          className="block min-h-16 w-full cursor-text rounded-md border border-border bg-background/30 p-3 text-left transition-colors hover:border-[hsl(var(--amber)/.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {description ? <DescriptionPreview value={description} attachments={attachments} /> : <span className="text-sm text-muted-foreground">Clique aqui para adicionar uma descrição…</span>}
        </div>
      )}
    </section>
  );
}
