import { createContext, useContext } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { format, parseISO, isValid, formatDistanceToNowStrict } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { useToast } from '@/hooks/use-toast';
import type { Viewer } from '@workspace/api-client-react';

export type Mode = { base: '/demo' | '/app'; demo: boolean; publicHome?: boolean };
export const ModeContext = createContext<Mode>({ base: '/demo', demo: true });
export const useMode = () => useContext(ModeContext);

export const STAFF_ROLES = ['admin', 'mentor', 'professional', 'operational'];
export const isStaff = (v?: Viewer) => !!v && STAFF_ROLES.includes(v.role);
export const isAdmin = (v?: Viewer) => v?.role === 'admin';

export const ROLE_LABEL: Record<string, string> = {
  admin: 'Administração', mentor: 'Mentoria', professional: 'Profissional', operational: 'Operação', participant: 'Iluminado',
};
export const PRODUCT_LABEL: Record<string, string> = { jornada: 'Jornada', circulo: 'Círculo', black: 'Black' };
export const PRODUCT_TONE: Record<string, string> = {
  jornada: 'text-amber border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.07)]',
  circulo: 'text-silver border-[hsl(var(--silver)/.35)] bg-[hsl(var(--silver)/.08)]',
  black: 'text-gold border-[hsl(var(--gold)/.45)] bg-[hsl(24_10%_4%)]',
};
export const PARTICIPANT_STATUS: Record<string, string> = { pending: 'Pendente', active: 'Ativo', paused: 'Pausado', ended: 'Encerrado' };
export const TASK_STATUS: Record<string, string> = { later: 'Depois', week: 'Esta semana', progress: 'Em andamento', done: 'Feito', not_done: 'Não feito' };
export const TASK_ORDER = ['later', 'week', 'progress', 'done', 'not_done'] as const;
export const PRIORITY: Record<string, string> = { low: 'Baixa', medium: 'Média', high: 'Alta' };
export const VISIBILITY: Record<string, string> = { private: 'Privada', shared: 'Compartilhada', team: 'Equipe' };
export const MEETING_TYPE: Record<string, string> = { onboarding: 'Onboarding', individual: 'Individual', welcome_individual: 'Boas-vindas individual', group: 'Grupo', black_group: 'Grupo Black', extra: 'Extra' };
export const MEETING_STATUS: Record<string, string> = { scheduled: 'Agendado', completed: 'Realizado', rescheduled: 'Remarcado', cancelled: 'Cancelado', absent: 'Ausência' };
export const CONTACT_TYPE: Record<string, string> = { attempted_call: 'Tentativa de ligação', completed_call: 'Ligação realizada', message: 'Mensagem', followup: 'Acompanhamento' };
export const ENROLL_MODE: Record<string, string> = { initial: 'Inicial', upgrade: 'Upgrade', renewal: 'Renovação', exception: 'Exceção' };

function toDate(v?: string | null) { if (!v) return null; const d = parseISO(v); return isValid(d) ? d : null; }
export const fDate = (v?: string | null, p = "d 'de' MMM yyyy") => { const d = toDate(v); return d ? format(d, p, { locale: ptBR }) : '—'; };
export const fDateTime = (v?: string | null) => fDate(v, "EEE, d MMM '·' HH:mm");
export const fAgo = (v?: string | null) => { const d = toDate(v); return d ? formatDistanceToNowStrict(d, { locale: ptBR, addSuffix: true }) : '—'; };
export const isOverdue = (due?: string | null, status?: string, completed?: boolean) => { const d = toDate(due); if (!d || (completed ?? status === 'done')) return false; const t = new Date(); t.setHours(0, 0, 0, 0); return d < t; };

export function errMsg(e: unknown): string {
  const err = e as { status?: number; data?: { error?: string; message?: string } | null; message?: string };
  return err?.data?.error || err?.data?.message || err?.message || 'Algo não saiu como esperado.';
}
export function uuid() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Invalidates every query after a write and handles 409 conflicts with a refetch prompt. */
export function useMutationFeedback() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return {
    done: (title: string, description?: string) => { qc.invalidateQueries(); toast({ title, description }); },
    fail: (e: unknown) => {
      const status = (e as { status?: number })?.status;
      if (status === 409) {
        qc.invalidateQueries();
        toast({ title: 'Registro alterado em outra sessão', description: 'Carregamos a versão mais recente. Revise e tente de novo.', variant: 'destructive' });
      } else if (status === 403) {
        toast({ title: 'Sem permissão para esta ação', description: 'Seu papel não permite esta operação.', variant: 'destructive' });
      } else toast({ title: 'Não foi possível salvar', description: errMsg(e), variant: 'destructive' });
    },
  };
}
