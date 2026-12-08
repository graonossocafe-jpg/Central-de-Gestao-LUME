import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bold, Check, ChevronDown, ImagePlus, Italic, Link2, List, ListOrdered, Paperclip, Plus, Smile, Type,
} from "lucide-react";
import {
  getGetTaskDetailsQueryKey, getListTaskAttachmentsQueryKey, getListTasksQueryKey,
  useCompleteTaskAttachment, useListTaskAttachments, useRequestTaskAttachment,
  useUpdateTask, type Task, type TaskAttachment,
} from "@workspace/api-client-react";
import { safeDescriptionHref, taskDescriptionFromHtml, taskDescriptionToHtml } from "@workspace/task-description";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { putWithProgress } from "@/lib/follow-up";
import { useMutationFeedback } from "@/lib/lume";

const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

type ActiveFormats = { bold: boolean; italic: boolean; unordered: boolean; ordered: boolean; heading: boolean };
const EMPTY_FORMATS: ActiveFormats = { bold: false, italic: false, unordered: false, ordered: false, heading: false };

function DescriptionContent({ value, attachments }: { value: string; attachments: TaskAttachment[] }) {
  const html = useMemo(() => taskDescriptionToHtml(value, attachments), [attachments, value]);
  return (
    <div
      className="task-description-content break-words text-sm"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => event.stopPropagation()}
    />
  );
}

export function TaskDescriptionEditor({ task }: { task: Task }) {
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState(task.description ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [overLimit, setOverLimit] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [formats, setFormats] = useState(EMPTY_FORMATS);
  const editorRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<Range | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const versionRef = useRef(task.version);
  const savedDescriptionRef = useRef(task.description ?? "");
  const savingRef = useRef(false);
  const initializedRef = useRef(false);
  const updateTask = useUpdateTask();
  const requestAttachment = useRequestTaskAttachment();
  const completeAttachment = useCompleteTaskAttachment();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();
  const attachmentQuery = useListTaskAttachments(task.id, {
    query: { enabled: !!task.id, queryKey: getListTaskAttachmentsQueryKey(task.id) },
  });
  const attachments = attachmentQuery.data ?? [];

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
    const editor = editorRef.current;
    if (!editing || !editor || initializedRef.current) return;
    editor.innerHTML = taskDescriptionToHtml(description, attachments, { preserveMissingImages: true });
    initializedRef.current = true;
    editor.focus();
  }, [attachments, description, editing]);

  useEffect(() => {
    if (!editing || !initializedRef.current) return;
    for (const attachment of attachments) {
      if (!attachment.contentType.startsWith("image/")) continue;
      const image = editorRef.current?.querySelector<HTMLImageElement>(`img[data-task-attachment-id="${CSS.escape(attachment.id)}"]`);
      if (image && !image.hasAttribute("src")) image.src = attachment.downloadUrl;
    }
  }, [attachments, editing]);

  useEffect(() => {
    if (!editing) {
      initializedRef.current = false;
      selectionRef.current = null;
      setFormats(EMPTY_FORMATS);
    }
  }, [editing]);

  const captureSelection = () => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    selectionRef.current = range.cloneRange();
    const formatBlock = document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase();
    setFormats({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      unordered: document.queryCommandState("insertUnorderedList"),
      ordered: document.queryCommandState("insertOrderedList"),
      heading: /^h[1-3]$/.test(formatBlock),
    });
  };

  useEffect(() => {
    if (!editing) return;
    document.addEventListener("selectionchange", captureSelection);
    return () => document.removeEventListener("selectionchange", captureSelection);
  }, [editing]);

  const restoreSelection = () => {
    const editor = editorRef.current;
    if (!editor) return false;
    editor.focus();
    const selection = window.getSelection();
    if (selection && selectionRef.current && editor.contains(selectionRef.current.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(selectionRef.current);
      return true;
    }
    return false;
  };

  const readEditorValue = () => taskDescriptionFromHtml(editorRef.current?.innerHTML ?? "");
  const syncEditor = () => {
    const next = readEditorValue();
    const tooLong = next.length > MAX_DESCRIPTION_LENGTH;
    setOverLimit(tooLong);
    if (!tooLong) setDescription(next);
    setSaveError(false);
    captureSelection();
  };

  const save = async (nextDescription = readEditorValue()) => {
    if (savingRef.current) return;
    if (nextDescription.length > MAX_DESCRIPTION_LENGTH) {
      setOverLimit(true);
      return;
    }
    if (nextDescription === savedDescriptionRef.current) {
      setDescription(nextDescription);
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
      queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
        current?.map((item) => item.id === updated.id ? updated : item),
      );
      await Promise.all([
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

  const runCommand = (name: string, value?: string) => {
    restoreSelection();
    document.execCommand(name, false, value);
    syncEditor();
  };

  const insertLink = () => {
    const href = safeDescriptionHref(linkValue);
    if (!href) {
      feedback.fail(new Error("Use um link iniciado por https://, http:// ou mailto:."));
      return;
    }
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
    syncEditor();
    setLinkOpen(false);
    setLinkValue("");
  };

  const insertEmoji = (emoji: string) => {
    restoreSelection();
    document.execCommand("insertText", false, emoji);
    syncEditor();
  };

  const insertImage = (attachment: TaskAttachment) => {
    const editor = editorRef.current;
    if (!editor) return;
    restoreSelection();
    const image = document.createElement("img");
    image.dataset.taskAttachmentId = attachment.id;
    image.src = attachment.downloadUrl;
    image.alt = attachment.name || "Imagem";
    image.loading = "lazy";
    image.decoding = "async";
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : editor.ownerDocument.createRange();
    if (!selection?.rangeCount) {
      editor.appendChild(document.createElement("p"));
      range.selectNodeContents(editor.lastChild as Node);
      range.collapse(false);
    }
    range.insertNode(image);
    range.setStartAfter(image);
    range.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(range);
    selectionRef.current = range.cloneRange();
    syncEditor();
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
      insertImage(attachment);
      feedback.done("Imagem inserida na descrição.");
    } catch (error) {
      feedback.fail(error);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void save();
    }
  };

  return (
    <section className="space-y-2">
      <h2 className="eyebrow">Descrição</h2>
      {editing ? (
        <div className="space-y-2" data-description-editor>
          <div data-description-editor-control className="flex flex-wrap items-center gap-1 rounded-t-md border border-border bg-secondary/35 p-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant={formats.heading ? "secondary" : "ghost"} size="sm" aria-label="Estilo do texto" title="Estilo do texto" className="h-9 gap-1.5 px-2.5" onMouseDown={(event) => event.preventDefault()}>
                  <Type className="h-4 w-4" /><span className="text-xs">{formats.heading ? "Título" : "Normal"}</span><ChevronDown className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => runCommand("formatBlock", "p")}>Texto normal</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => runCommand("formatBlock", "h2")}>Título</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
            <Button type="button" variant={formats.bold ? "secondary" : "ghost"} size="icon" aria-label="Negrito" aria-pressed={formats.bold} title="Negrito" className="h-9 w-9" onMouseDown={(event) => event.preventDefault()} onClick={() => runCommand("bold")}><Bold className="h-4 w-4" /></Button>
            <Button type="button" variant={formats.italic ? "secondary" : "ghost"} size="icon" aria-label="Itálico" aria-pressed={formats.italic} title="Itálico" className="h-9 w-9" onMouseDown={(event) => event.preventDefault()} onClick={() => runCommand("italic")}><Italic className="h-4 w-4" /></Button>
            <Button type="button" variant={formats.unordered ? "secondary" : "ghost"} size="icon" aria-label="Lista com marcadores" aria-pressed={formats.unordered} title="Lista com marcadores" className="h-9 w-9" onMouseDown={(event) => event.preventDefault()} onClick={() => runCommand("insertUnorderedList")}><List className="h-4 w-4" /></Button>
            <Button type="button" variant={formats.ordered ? "secondary" : "ghost"} size="icon" aria-label="Lista numerada" aria-pressed={formats.ordered} title="Lista numerada" className="h-9 w-9" onMouseDown={(event) => event.preventDefault()} onClick={() => runCommand("insertOrderedList")}><ListOrdered className="h-4 w-4" /></Button>
            <Popover open={linkOpen} onOpenChange={(open) => { setLinkOpen(open); if (!open) setLinkValue(""); }}>
              <PopoverTrigger asChild>
                <Button type="button" variant={linkOpen ? "secondary" : "ghost"} size="icon" aria-label="Inserir link" title="Inserir link" className="h-9 w-9" onMouseDown={(event) => event.preventDefault()}><Link2 className="h-4 w-4" /></Button>
              </PopoverTrigger>
              <PopoverContent data-description-editor-control align="start" className="w-72 space-y-3">
                <label className="block space-y-1.5 text-xs font-medium">Endereço do link
                  <Input data-description-editor-control autoFocus value={linkValue} onChange={(event) => setLinkValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); insertLink(); } }} placeholder="https://…" />
                </label>
                <Button type="button" size="sm" className="w-full" onMouseDown={(event) => event.preventDefault()} onClick={insertLink}>Inserir link</Button>
              </PopoverContent>
            </Popover>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Mais opções da descrição" title="Mais opções" className="h-9 w-9" onMouseDown={(event) => event.preventDefault()}><Plus className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem disabled={uploading} onMouseDown={(event) => event.preventDefault()} onSelect={() => imageInputRef.current?.click()}><ImagePlus className="mr-2 h-4 w-4" />{uploading ? `Enviando ${uploadProgress}%` : "Inserir imagem"}</DropdownMenuItem>
                <DropdownMenuItem onMouseDown={(event) => event.preventDefault()} onSelect={() => document.getElementById(`task-attachment-input-${task.id}`)?.click()}><Paperclip className="mr-2 h-4 w-4" />Anexar arquivo</DropdownMenuItem>
                <div className="grid grid-cols-4 gap-1 p-2">
                  {["🙂", "🔥", "✅", "🌱", "🚀", "📌", "💡", "❤️"].map((emoji) => (
                    <button key={emoji} type="button" aria-label={`Inserir ${emoji}`} className="rounded-md p-1 text-lg hover:bg-secondary" onMouseDown={(event) => event.preventDefault()} onClick={() => insertEmoji(emoji)}>{emoji}</button>
                  ))}
                </div>
                <div className="flex items-center gap-1 px-2 pb-2 text-xs text-muted-foreground"><Smile className="h-3.5 w-3.5" /> Emojis</div>
              </DropdownMenuContent>
            </DropdownMenu>
            <input
              ref={imageInputRef}
              data-description-editor-control
              className="sr-only"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void uploadInlineImage(file);
              }}
            />
          </div>
          <div className="rounded-b-md border border-t-0 border-border bg-background/30 px-3 py-2">
            <div
              ref={editorRef}
              data-testid="input-task-inline-description"
              data-description-editor-control
              data-placeholder="Escreva os detalhes do cartão…"
              role="textbox"
              aria-label="Descrição do cartão"
              aria-multiline="true"
              contentEditable={!saving && !uploading}
              suppressContentEditableWarning
              onInput={syncEditor}
              onKeyUp={captureSelection}
              onMouseUp={captureSelection}
              onKeyDown={handleKeyDown}
              onClick={(event) => { if ((event.target as HTMLElement).closest("a")) event.preventDefault(); }}
              onBlur={(event) => {
                if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest("[data-description-editor-control]")) return;
                captureSelection();
              }}
              className="task-description-editor min-h-40 max-h-[55vh] overflow-y-auto break-words text-sm leading-relaxed outline-none focus-visible:ring-0"
            />
          </div>
          {overLimit && <p role="alert" className="text-xs text-destructive">A descrição aceita até 5.000 caracteres.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-[11px] text-muted-foreground">
              {saving ? "Salvando…" : uploading ? `Enviando imagem ${uploadProgress}%…` : saveError ? "Não foi possível salvar. Suas alterações continuam aqui; tente novamente." : "Enter cria uma nova linha · Ctrl/⌘+Enter salva"}
            </p>
            <Button type="button" size="sm" disabled={saving || uploading || overLimit} onMouseDown={(event) => event.preventDefault()} onClick={() => void save()}>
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
          title="Toque ou clique para editar"
          onClick={(event) => { if (!(event.target as HTMLElement).closest("a")) setEditing(true); }}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setEditing(true); } }}
          className="block min-h-16 w-full cursor-text rounded-md border border-border bg-background/30 p-3 text-left transition-colors hover:border-[hsl(var(--amber)/.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {description ? <DescriptionContent value={description} attachments={attachments} /> : <span className="text-sm text-muted-foreground">Toque ou clique aqui para adicionar uma descrição…</span>}
        </div>
      )}
    </section>
  );
}
