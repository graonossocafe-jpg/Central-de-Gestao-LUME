import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { ImagePlus, MessageSquare, X } from "lucide-react";
import {
  getGetTaskDetailsQueryKey,
  useCompleteTaskAttachment,
  useCreateTaskComment,
  useRequestTaskAttachment,
  type TaskComment,
  type TaskAttachmentInputContentType,
} from "@workspace/api-client-react";
import { Form, FormControl, FormField, FormItem, FormMessage } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { fSize, putWithProgress } from "@/lib/follow-up";
import { useMutationFeedback, uuid } from "@/lib/lume";

const schema = z.object({ body: z.string().max(5000) });
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
const when = (v: string) => { try { return format(parseISO(v), "d 'de' MMM yyyy 'às' HH:mm", { locale: ptBR }); } catch { return v; } };
const imageTypes = new Set<TaskAttachmentInputContentType>(["image/png", "image/jpeg", "image/webp"]);
const imageMimeByExtension: Record<string, TaskAttachmentInputContentType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const maxImages = 5;
const maxImageBytes = 20 * 1024 * 1024;

type DraftImage = { key: string; file: File; attachmentId?: string; uploadUrl?: string };

function imageType(file: File): TaskAttachmentInputContentType | null {
  if (imageTypes.has(file.type as TaskAttachmentInputContentType)) return file.type as TaskAttachmentInputContentType;
  return imageMimeByExtension[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

export function TaskComments({ taskId, comments, hideHeading = false }: { taskId: string; comments: TaskComment[]; hideHeading?: boolean }) {
  const fb = useMutationFeedback();
  const queryClient = useQueryClient();
  const create = useCreateTaskComment();
  const requestUpload = useRequestTaskAttachment();
  const completeUpload = useCompleteTaskAttachment();
  const submission = useRef({ requestId: uuid(), fingerprint: "" });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [images, setImages] = useState<DraftImage[]>([]);
  const [imageError, setImageError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const previews = useMemo(() => images.map((item) => ({ ...item, previewUrl: URL.createObjectURL(item.file) })), [images]);
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { body: "" } });
  const sorted = [...comments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  useEffect(() => () => previews.forEach((item) => URL.revokeObjectURL(item.previewUrl)), [previews]);

  const addImages = (files: File[]) => {
    if (uploading || create.isPending || !files.length) return;
    const available = Math.max(0, maxImages - images.length);
    const next: DraftImage[] = [];
    let error = "";
    for (const original of files) {
      const contentType = imageType(original);
      if (!contentType) {
        error = "Use imagens PNG, JPEG ou WebP.";
        continue;
      }
      if (original.size < 1) {
        error = "A imagem está vazia.";
        continue;
      }
      if (original.size > maxImageBytes) {
        error = "Cada imagem pode ter até 20 MB.";
        continue;
      }
      if (next.length >= available) {
        error = `Adicione no máximo ${maxImages} imagens por comentário.`;
        continue;
      }
      const file = original.type === contentType
        ? original
        : new File([original], original.name || `imagem.${contentType.split("/")[1]}`, { type: contentType });
      next.push({ key: uuid(), file });
    }
    if (next.length) {
      setImages((current) => [...current, ...next]);
      setImageError("");
      form.clearErrors("body");
    }
    if (error) setImageError(error);
  };

  const onChooseImages = (event: ChangeEvent<HTMLInputElement>) => {
    addImages(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedImages = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => !!file);
    if (!pastedImages.length) return;
    event.preventDefault();
    addImages(pastedImages);
  };

  const onDragEnter = (event: DragEvent<HTMLFormElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepth.current += 1;
    setIsDragging(true);
  };

  const onDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setIsDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLFormElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    addImages(Array.from(event.dataTransfer.files));
  };

  const send = async (rawBody: string) => {
    if (uploading || create.isPending) return;
    const body = rawBody.trim();
    if (!body && !images.length) {
      form.setError("body", { type: "manual", message: "Escreva um comentário ou adicione uma imagem." });
      return;
    }
    const fingerprint = `${body}\u0000${images.map((image) => image.key).join(",")}`;
    if (submission.current.fingerprint !== fingerprint) {
      submission.current = { requestId: uuid(), fingerprint };
    }

    setUploading(true);
    setImageError("");
    try {
      const attachmentIds: string[] = [];
      for (let index = 0; index < images.length; index++) {
        const image = images[index]!;
        let attachmentId = image.attachmentId;
        let uploadUrl = image.uploadUrl;
        if (!attachmentId) {
          const upload = await requestUpload.mutateAsync({
            id: taskId,
            data: { name: image.file.name.slice(0, 240) || "imagem", size: image.file.size, contentType: imageType(image.file)! },
          });
          attachmentId = upload.id;
          uploadUrl = upload.uploadUrl;
          setImages((current) => current.map((item) => item.key === image.key ? { ...item, attachmentId, uploadUrl } : item));
        }
        if (uploadUrl) {
          await putWithProgress(uploadUrl, image.file, setProgress);
          await completeUpload.mutateAsync({ taskId, attachmentId });
          setImages((current) => current.map((item) => item.key === image.key ? { ...item, attachmentId, uploadUrl: undefined } : item));
        }
        attachmentIds.push(attachmentId);
        setProgress(Math.round(((index + 1) / images.length) * 100));
      }

      await create.mutateAsync({
        id: taskId,
        data: { body, requestId: submission.current.requestId, ...(attachmentIds.length ? { attachmentIds } : {}) },
      });
      submission.current = { requestId: uuid(), fingerprint: "" };
      setImages([]);
      form.reset({ body: "" });
      await queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(taskId) });
      fb.done("Comentário registrado");
    } catch (error) {
      fb.fail(error);
    } finally {
      setUploading(false);
      setProgress(0);
    }
  };

  const submit = form.handleSubmit(({ body }) => { void send(body); });
  const isBusy = uploading || create.isPending;

  return (
    <section className="min-w-0 space-y-3" data-testid="section-task-comments">
      {!hideHeading && <h2 className="eyebrow flex items-center gap-2"><MessageSquare className="h-3.5 w-3.5" />Comentários <span className="text-foreground/60">{comments.length}</span></h2>}
      <Form {...form}>
        <form
          onSubmit={submit}
          onDragEnter={onDragEnter}
          onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) event.preventDefault(); }}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={`relative space-y-2 rounded-xl transition-colors ${isDragging ? "ring-2 ring-[hsl(var(--amber))] ring-offset-2 ring-offset-background" : ""}`}
          data-testid="form-task-comment"
        >
          <FormField control={form.control} name="body" render={({ field }) => (
            <FormItem><FormControl><Textarea
              data-testid="input-task-comment"
              aria-label="Comentário na tarefa"
              disabled={isBusy}
              rows={2}
              maxLength={5000}
              placeholder="Escreva um comentário ou cole uma imagem…"
              className="bg-background/60"
              onPaste={onPaste}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }}
              {...field}
            /></FormControl><FormMessage /></FormItem>
          )} />

          {images.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Imagens anexadas ao comentário">
              {previews.map((image) => (
                <li key={image.key} className="relative h-20 w-20 overflow-hidden rounded-lg border border-border bg-background/60">
                  <img src={image.previewUrl} alt={image.file.name || "Imagem para enviar"} className="h-full w-full object-cover" />
                  <span className="absolute bottom-0 left-0 right-0 truncate bg-black/70 px-1 text-[10px] text-white">{fSize(image.file.size)}</span>
                  <button
                    type="button"
                    aria-label={`Remover ${image.file.name || "imagem"}`}
                    disabled={isBusy}
                    onClick={() => setImages((current) => current.filter((item) => item.key !== image.key))}
                    className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/75 text-white hover:bg-black"
                  ><X className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={fileInputRef}
            className="sr-only"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            disabled={isBusy || images.length >= maxImages}
            onChange={onChooseImages}
            aria-label="Selecionar imagens para o comentário"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBusy || images.length >= maxImages}
                onClick={() => fileInputRef.current?.click()}
                data-testid="button-add-comment-image"
              ><ImagePlus className="mr-1.5 h-4 w-4" />Imagem</Button>
              <span className="text-[11px] text-muted-foreground">Cole, arraste ou escolha · PNG, JPEG ou WebP · até 20 MB</span>
            </div>
            <Button type="submit" size="sm" data-testid="button-send-task-comment" disabled={isBusy}>
              {isBusy ? (uploading ? `Enviando ${progress}%…` : "Enviando…") : "Comentar"}
            </Button>
          </div>
          {imageError && <p role="alert" className="text-xs text-destructive">{imageError}</p>}
          {isDragging && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl border-2 border-dashed border-[hsl(var(--amber))] bg-background/90 text-sm font-medium text-foreground">Solte as imagens para anexar</div>}
        </form>
      </Form>
      {sorted.length === 0 ? (
        <p data-testid="text-comments-empty" className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">Nenhum comentário ainda. Registre um combinado ou um passo dado.</p>
      ) : (
        <ol className="space-y-3">
          {sorted.map((comment) => (
            <li key={comment.id} data-testid={`comment-${comment.id}`} className="tdx-in flex gap-3">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[hsl(var(--amber)/.3)] bg-[hsl(var(--amber)/.08)] font-mono text-[11px] text-amber">{initials(comment.authorName)}</span>
              <div className="min-w-0 flex-1 rounded-lg border border-border bg-background/40 px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span data-testid={`text-comment-author-${comment.id}`} className="text-sm font-semibold">{comment.authorName}</span>
                  <time data-testid={`text-comment-date-${comment.id}`} dateTime={comment.createdAt} className="font-mono text-[11px] text-muted-foreground">{when(comment.createdAt)}</time>
                </div>
                {comment.body && <p data-testid={`text-comment-body-${comment.id}`} className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{comment.body}</p>}
                {comment.attachments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {comment.attachments.map((image) => (
                      <a
                        key={image.id}
                        href={image.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-lg border border-border bg-background/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={`Abrir imagem ${image.name}`}
                      >
                        <img src={image.downloadUrl} alt={`Imagem anexada por ${comment.authorName}`} loading="lazy" className="max-h-64 max-w-full object-contain sm:max-w-sm" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
