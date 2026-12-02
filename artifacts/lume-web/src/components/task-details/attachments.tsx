import { useState, type ChangeEvent } from "react";
import { Download, Paperclip, Trash2, Upload } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListTaskAttachmentsQueryKey,
  useCompleteTaskAttachment,
  useDeleteTaskAttachment,
  useListTaskAttachments,
  useRequestTaskAttachment,
  type TaskAttachmentInputContentType,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useMutationFeedback } from "@/lib/lume";
import { fSize, putWithProgress } from "@/lib/follow-up";

const MIME_BY_EXTENSION: Record<string, TaskAttachmentInputContentType> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const ALLOWED_MIME_TYPES = new Set(Object.values(MIME_BY_EXTENSION));
const MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024;

export function TaskAttachments({ taskId }: { taskId: string }) {
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const list = useListTaskAttachments(taskId, { query: { enabled: !!taskId, queryKey: getListTaskAttachmentsQueryKey(taskId) } });
  const request = useRequestTaskAttachment();
  const complete = useCompleteTaskAttachment();
  const remove = useDeleteTaskAttachment();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const onChoose = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setUploading(true);
    try {
      for (const file of files) {
        const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
        const contentType = ALLOWED_MIME_TYPES.has(file.type as TaskAttachmentInputContentType)
          ? file.type as TaskAttachmentInputContentType
          : MIME_BY_EXTENSION[extension];
        if (!contentType) throw new Error("Use PNG, JPEG, WebP, PDF, TXT, CSV, Word, Excel ou PowerPoint.");
        if (file.size < 1) throw new Error("O arquivo está vazio.");
        if (file.size > MAX_ATTACHMENT_SIZE) throw new Error("O arquivo passa de 20 MB.");
        const upload = await request.mutateAsync({
          id: taskId,
          data: { name: file.name.slice(0, 240), size: file.size, contentType },
        });
        await putWithProgress(upload.uploadUrl, file, setProgress);
        await complete.mutateAsync({ taskId, attachmentId: upload.id });
        await queryClient.invalidateQueries({ queryKey: getListTaskAttachmentsQueryKey(taskId) });
        setProgress(0);
      }
      feedback.done(files.length === 1 ? "Anexo enviado." : "Anexos enviados.");
    } catch (error) {
      feedback.fail(error);
    } finally {
      setUploading(false);
      setProgress(0);
    }
  };

  return (
    <section className="space-y-3" aria-labelledby={`task-files-heading-${taskId}`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 id={`task-files-heading-${taskId}`} className="eyebrow flex items-center gap-2"><Paperclip className="h-3.5 w-3.5" />Anexos</h3>
          <p className="mt-1 text-xs text-muted-foreground">Arquivos privados, visíveis somente a quem pode acessar esta tarefa.</p>
        </div>
        <label className="inline-flex">
          <input id={`task-attachment-input-${taskId}`} className="sr-only" type="file" multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv,.docx,.xlsx,.pptx,image/png,image/jpeg,image/webp,application/pdf,text/plain,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation" disabled={uploading} onChange={onChoose} />
          <span className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm font-medium transition hover:bg-secondary ${uploading ? "pointer-events-none opacity-60" : ""}`}>
            <Upload className="h-4 w-4" />{uploading ? `Enviando ${progress}%` : "Adicionar"}
          </span>
        </label>
      </div>
      {list.isLoading ? <p className="text-sm text-muted-foreground">Carregando anexos…</p> : list.isError ? (
        <p role="status" className="text-sm text-destructive">Não foi possível carregar os anexos. <button type="button" className="underline" onClick={() => list.refetch()}>Tentar novamente</button></p>
      ) : list.data?.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {list.data.map((file) => <li key={file.id} className="flex items-center gap-3 px-3 py-2.5">
            <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1"><a className="block truncate text-sm hover:text-amber" href={file.downloadUrl} target="_blank" rel="noreferrer">{file.name}</a><span className="text-xs text-muted-foreground">{fSize(file.size)}</span></div>
            <a className="rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground" href={file.downloadUrl} aria-label={`Baixar ${file.name}`} download><Download className="h-4 w-4" /></a>
            {file.canDelete && <Button type="button" size="icon" variant="ghost" aria-label={`Remover ${file.name}`} disabled={remove.isPending} onClick={() => remove.mutate({ taskId, attachmentId: file.id }, { onSuccess: () => { void queryClient.invalidateQueries({ queryKey: getListTaskAttachmentsQueryKey(taskId) }); feedback.done("Anexo removido."); }, onError: feedback.fail })}><Trash2 className="h-4 w-4" /></Button>}
          </li>)}
        </ul>
      ) : <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhum anexo nesta tarefa.</p>}
    </section>
  );
}
