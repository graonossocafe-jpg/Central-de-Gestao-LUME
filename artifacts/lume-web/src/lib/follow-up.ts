import type { Viewer } from '@workspace/api-client-react';

export type Channel = 'shared' | 'mentors';

export const CHANNEL_TAB: Record<Channel, string> = {
  shared: 'Conversa com o mentorado',
  mentors: 'Somente mentores — privado',
};

export const CHANNEL_AUDIENCE: Record<Channel | 'mindset', string> = {
  shared: 'Visível para o mentorado, seus mentores e a administração.',
  mentors: 'Privado: só mentores e administração veem. O mentorado nunca vê.',
  mindset: 'Resultados de mindset: visíveis ao mentorado, seus mentores e a administração.',
};

/** Who may read/write the mentoring conversation and mindset for this participant. Server still enforces assignment. */
export const canFollowUp = (me: Viewer | undefined, participantId: string) =>
  !!me && (me.role === 'admin' || me.role === 'mentor' || (me.role === 'participant' && me.participantId === participantId));
export const canSeeMentorChannel = (me?: Viewer) => me?.role === 'admin' || me?.role === 'mentor';

export const MAX_FILE = 10 * 1024 * 1024;
export const CHAT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain'] as const;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type AllowedType = (typeof CHAT_TYPES)[number];

export function checkFile(f: File, imagesOnly: boolean): string | null {
  const list: readonly string[] = imagesOnly ? IMAGE_TYPES : CHAT_TYPES;
  if (!list.includes(f.type)) return imagesOnly ? 'Use PNG, JPEG ou WebP.' : 'Use PNG, JPEG, WebP, PDF ou TXT.';
  if (f.size > MAX_FILE) return 'O arquivo passa de 10 MB.';
  if (f.size < 1) return 'Arquivo vazio.';
  return null;
}

export const fSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Direct PUT to the signed storage URL with progress. */
export function putWithProgress(url: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Envio recusado (${xhr.status}).`)));
    xhr.onerror = () => reject(new Error('Falha de rede no envio.'));
    xhr.send(file);
  });
}

/** Split text into plain segments and safe http(s) links. */
export function linkSegments(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  const re = /https?:\/\/[^\s<>"']+/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let raw = m[0].replace(/[.,;:!?)]+$/, '');
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    try {
      const u = new URL(raw);
      if (u.protocol === 'http:' || u.protocol === 'https:') out.push({ text: raw, href: u.href });
      else out.push({ text: raw });
    } catch { out.push({ text: raw }); raw = raw || m[0]; }
    last = m.index + raw.length;
    re.lastIndex = last;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export const SESSION_STATUS: Record<string, string> = {
  current: 'Matrícula atual', future: 'Matrícula futura', historical: 'Matrícula encerrada', none: 'Sem matrícula',
};
