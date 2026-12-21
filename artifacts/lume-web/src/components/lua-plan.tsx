import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Footprints, Pause, Play, Timer } from 'lucide-react';
import { getListLuaEpisodesQueryKey, useUpdateLuaEpisode, type LuaEpisodeState, type LuaPlan } from '@workspace/api-client-react';
import { playLuaChime } from '@/lib/lua-sound';

/** The Lua's words with light formatting (bold, lists, line breaks). No raw HTML, no images, no links. */
export function LuaText({ text }: { text: string }) {
  return <div className="lua-markdown">
    <Markdown skipHtml allowedElements={['p', 'strong', 'em', 'ul', 'ol', 'li', 'br', 'blockquote']} unwrapDisallowed>{text}</Markdown>
  </div>;
}

/** Answers the person can tap instead of typing. */
export function LuaChoices({ choices, onPick, disabled }: { choices: string[]; onPick: (value: string) => void; disabled?: boolean }) {
  if (!choices.length) return null;
  return <div className="lua-choices" role="group" aria-label="Respostas rápidas">
    {choices.map((choice) => <button key={choice} type="button" className="lua-choice" disabled={disabled} onClick={() => onPick(choice)} data-testid="lua-choice">{choice}</button>)}
  </div>;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

type Outcome = 'realizada' | 'parcial' | 'nao_realizada';
const OUTCOME_LABEL: Record<Outcome, string> = {
  realizada: 'Terminei',
  parcial: 'Avancei uma parte',
  nao_realizada: 'Não rolou',
};
const OUTCOME_REPLY: Record<Outcome, string> = {
  realizada: 'Boa! Isso fica guardado como conquista no seu jeito que funciona.',
  parcial: 'Uma parte já é movimento. Fica anotado de onde continuar.',
  nao_realizada: 'Tudo bem. Não rolar hoje também ensina. Quando quiser, a gente tenta de outro jeito.',
};

/**
 * Small steps the person taps as Feito, and "Começar 15 min comigo": a block timed together.
 * Starting counts as starting (that is what "funcionou" means in the method); finishing every step counts as done.
 */
export function LuaPlanCard({ plan }: { plan: LuaPlan }) {
  const qc = useQueryClient();
  const updateEpisode = useUpdateLuaEpisode();
  const [done, setDone] = useState<boolean[]>(() => plan.passos.map(() => false));
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const reported = useRef<Set<LuaEpisodeState>>(new Set());

  const report = (state: LuaEpisodeState) => {
    if (!plan.episodioId || reported.current.has(state)) return;
    reported.current.add(state);
    void updateEpisode.mutateAsync({ id: plan.episodioId, data: { state } })
      .then(() => qc.invalidateQueries({ queryKey: getListLuaEpisodesQueryKey() }))
      .catch(() => { reported.current.delete(state); });
  };

  useEffect(() => {
    if (!running || secondsLeft === null) return;
    if (secondsLeft <= 0) {
      setRunning(false);
      setAsking(true);
      playLuaChime('open');
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft((value) => (value ?? 1) - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [running, secondsLeft]);

  const toggle = (index: number) => {
    const next = done.map((value, position) => position === index ? !value : value);
    setDone(next);
    if (next.some(Boolean)) report('iniciada');
    if (next.every(Boolean) && !outcome) {
      setOutcome('realizada');
      setRunning(false);
      setAsking(false);
      report('realizada');
    }
  };

  const start = (minutes: number) => {
    setSecondsLeft(minutes * 60);
    setRunning(true);
    setAsking(false);
    report('iniciada');
  };

  const finish = (value: Outcome) => {
    setOutcome(value);
    setAsking(false);
    setRunning(false);
    report(value);
  };

  const count = done.filter(Boolean).length;
  return <div className="lua-plan" data-testid={`lua-plan-${plan.id}`}>
    <div className="lua-document-head">
      <span className="lua-document-icon"><Footprints className="h-4 w-4" aria-hidden="true" /></span>
      <span className="min-w-0">
        <span className="lua-document-kind">Passos · {count}/{plan.passos.length}</span>
        <span className="lua-document-title">{plan.titulo}</span>
      </span>
    </div>
    <ol className="lua-plan-steps">
      {plan.passos.map((step, index) => <li key={`${index}-${step}`}>
        <button type="button" className={`lua-plan-step ${done[index] ? 'is-done' : ''}`} aria-pressed={done[index]} onClick={() => toggle(index)} data-testid="lua-plan-step">
          <span className="lua-plan-check" aria-hidden="true">{done[index] && <Check className="h-3 w-3" />}</span>
          <span className="min-w-0 flex-1 text-left">{step}</span>
          <span className="lua-plan-feito">{done[index] ? 'Feito' : 'Fiz'}</span>
        </button>
      </li>)}
    </ol>

    {plan.fazerJunto && !outcome && secondsLeft === null && <div className="lua-plan-together">
      <button type="button" className="lua-document-download" onClick={() => start(15)} data-testid="button-lua-together-15"><Timer className="h-3.5 w-3.5" aria-hidden="true" />Começar 15 min comigo</button>
      <button type="button" className="lua-text-button" onClick={() => start(5)}>ou só 5 min</button>
    </div>}

    {secondsLeft !== null && !outcome && !asking && <div className="lua-plan-timer" role="timer" aria-live="off">
      <span className="lua-plan-clock">{clock(Math.max(0, secondsLeft))}</span>
      <span className="text-xs text-muted-foreground">{running ? 'Tô aqui com você. Só o próximo passo.' : 'Pausado.'}</span>
      <span className="ml-auto flex items-center gap-1">
        <button type="button" className="lua-icon-button" aria-label={running ? 'Pausar' : 'Continuar'} onClick={() => setRunning((value) => !value)}>{running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</button>
        <button type="button" className="lua-text-button" onClick={() => { setRunning(false); setAsking(true); }}>Parar</button>
      </span>
    </div>}

    {asking && !outcome && <div className="lua-plan-ask">
      <p className="text-sm font-medium">Como foi?</p>
      <div className="lua-choices">
        {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((value) => <button key={value} type="button" className="lua-choice" onClick={() => finish(value)}>{OUTCOME_LABEL[value]}</button>)}
      </div>
    </div>}

    {outcome && <p className="lua-plan-done" role="status">{OUTCOME_REPLY[outcome]}</p>}
  </div>;
}
