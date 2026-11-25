import { useCallback, useRef, useState } from 'react';
import { useRequestParticipantUpload, useCompleteParticipantUpload, type ParticipantFile, type ParticipantUploadInputChannel, type ParticipantUploadInputContentType } from '@workspace/api-client-react';
import { errMsg, uuid } from '@/lib/lume';
import { putWithProgress } from '@/lib/follow-up';

export type Staged = { key: string; file: File; testName?: string; progress: number; status: 'uploading' | 'done' | 'error'; error?: string; uploaded?: ParticipantFile };

/** Request -> direct PUT -> complete. Each staged item is bound to one participant + channel. */
export function useStagedUploads(participantId: string, channel: ParticipantUploadInputChannel) {
  const [items, setItems] = useState<Staged[]>([]);
  const request = useRequestParticipantUpload();
  const complete = useCompleteParticipantUpload();
  const reqRef = useRef(request.mutateAsync); reqRef.current = request.mutateAsync;
  const compRef = useRef(complete.mutateAsync); compRef.current = complete.mutateAsync;
  const patch = (key: string, p: Partial<Staged>) => setItems((s) => s.map((i) => (i.key === key ? { ...i, ...p } : i)));

  const run = useCallback(async (key: string, file: File, testName?: string): Promise<ParticipantFile | null> => {
    patch(key, { status: 'uploading', progress: 0, error: undefined });
    try {
      const r = await reqRef.current({ id: participantId, data: { channel, name: file.name.slice(0, 180), size: file.size, contentType: file.type as ParticipantUploadInputContentType, ...(testName ? { testName } : {}) } });
      await putWithProgress(r.uploadUrl, file, (progress) => patch(key, { progress }));
      const done = await compRef.current({ id: r.id });
      patch(key, { status: 'done', progress: 100, uploaded: done });
      return done;
    } catch (e) {
      patch(key, { status: 'error', error: errMsg(e) });
      return null;
    }
  }, [participantId, channel]);

  const add = (file: File, testName?: string) => {
    const key = uuid();
    setItems((s) => [...s, { key, file, testName, progress: 0, status: 'uploading' }]);
    return run(key, file, testName);
  };
  const retry = (key: string) => { const it = items.find((i) => i.key === key); return it ? run(key, it.file, it.testName) : Promise.resolve(null); };
  const remove = (key: string) => setItems((s) => s.filter((i) => i.key !== key));
  const clear = () => setItems([]);
  return { items, add, retry, remove, clear };
}
