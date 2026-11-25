import { useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown,
  CircleDot, Flame, GripVertical, MoveRight, Send, Sparkles,
} from 'lucide-react';

type Card = { id: string; title: string; note: string; due?: string; owner?: string };
type Session = { id: string; name: string; cards: Card[] };

const initialSessions: Session[] = [
  {
    id: 'depois',
    name: 'Depois',
    cards: [
      { id: 'welcome', title: 'Revisar a sequência de boas-vindas', note: 'Ajustar o primeiro contato para ficar mais próximo.', due: '29 nov', owner: 'Gean' },
    ],
  },
  {
    id: 'semana',
    name: 'Esta semana',
    cards: [
      { id: 'lucas', title: 'Conferir pacote e vigência de Lucas', note: 'Fechar os detalhes antes do próximo encontro.', due: '25 nov', owner: 'Gean' },
      { id: 'camila', title: 'Confirmar dados do kit de Camila', note: 'Checar o que ainda falta para começar.', due: '26 nov', owner: 'Gean' },
      { id: 'rafael', title: 'Revisar próximos passos do negócio', note: 'Levar duas opções para a conversa.', due: '26 nov', owner: 'Gean' },
    ],
  },
  {
    id: 'andamento',
    name: 'Em andamento',
    cards: [
      { id: 'marina', title: 'Preparar encontro com Marina', note: 'Retomar a intenção definida no último encontro.', due: '25 nov', owner: 'Gean' },
      { id: 'beatriz', title: 'Registrar retorno combinado com Beatriz', note: 'Mandar uma nota curta e combinar o próximo passo.', due: '24 nov', owner: 'Gean' },
    ],
  },
  {
    id: 'feito',
    name: 'Feito',
    cards: [
      { id: 'checkin', title: 'Enviar check-in de segunda', note: 'Pequenos passos, com presença.', due: '22 nov', owner: 'Gean' },
    ],
  },
];

export function MoveBoard() {
  const [sessions, setSessions] = useState(initialSessions);
  const [destinations, setDestinations] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  const announce = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2100);
  };

  const moveCard = (cardId: string, targetId: string) => {
    const origin = sessions.find((session) => session.cards.some((card) => card.id === cardId));
    if (!origin || origin.id === targetId) return;
    const card = origin.cards.find((item) => item.id === cardId);
    if (!card) return;
    setSessions((current) => current.map((session) => {
      if (session.id === origin.id) return { ...session, cards: session.cards.filter((item) => item.id !== cardId) };
      if (session.id === targetId) return { ...session, cards: [...session.cards, card] };
      return session;
    }));
    setDestinations((current) => ({ ...current, [cardId]: targetId }));
    const target = sessions.find((session) => session.id === targetId);
    announce(`Movido para ${target?.name ?? 'outra sessão'}`);
    setDragging(null);
  };

  const moveOneStep = (cardId: string, delta: number) => {
    const currentIndex = sessions.findIndex((session) => session.cards.some((card) => card.id === cardId));
    const targetIndex = currentIndex + delta;
    if (targetIndex >= 0 && targetIndex < sessions.length) moveCard(cardId, sessions[targetIndex].id);
  };

  const totalCards = sessions.reduce((sum, session) => sum + session.cards.length, 0);

  return (
    <main className="move-board">
      <style>{`
        .move-board {
          --mb-ink: #f4eee4; --mb-muted: #a99f91; --mb-line: #39352f; --mb-panel: #24221e;
          --mb-ground: #1b1a17; --mb-amber: #dfa85a; --mb-amber-soft: #382d1e;
          min-height: 100dvh; color: var(--mb-ink); background:
            radial-gradient(ellipse at 76% -14%, rgba(204,137,64,.14), transparent 38%),
            var(--mb-ground); font-family: var(--app-font-sans, 'DM Sans', sans-serif);
          box-sizing: border-box;
        }
        .move-board * { box-sizing: border-box; }
        .mb-topbar { display:flex; height:60px; align-items:center; justify-content:space-between; padding:0 clamp(18px,4vw,54px); border-bottom:1px solid rgba(235,221,198,.1); background:rgba(27,26,23,.88); }
        .mb-brand { display:flex; align-items:center; gap:9px; font-size:12px; font-weight:800; letter-spacing:.15em; }
        .mb-brand-mark { display:grid; width:29px; height:29px; place-items:center; border-radius:9px; color:#1e1a14; background:var(--mb-amber); }
        .mb-brand em { margin-left:2px; color:var(--mb-muted); font-style:normal; font-weight:500; letter-spacing:0; }
        .mb-topnote { display:flex; align-items:center; gap:8px; color:var(--mb-muted); font-size:10px; }
        .mb-live-dot { width:6px; height:6px; border-radius:50%; background:#a8b284; box-shadow:0 0 0 3px rgba(168,178,132,.12); }
        .mb-main { max-width:1440px; margin:auto; padding:20px clamp(18px,3.4vw,48px) 28px; }
        .mb-nav { display:flex; align-items:center; gap:10px; min-height:30px; color:var(--mb-muted); font-size:11px; }
        .mb-back { display:flex; align-items:center; gap:7px; padding:5px 9px 5px 0; color:var(--mb-ink); border:0; background:none; font:600 11px inherit; cursor:pointer; }
        .mb-back:hover { color:var(--mb-amber); }
        .mb-crumb { color:#62584b; }
        .mb-room { display:flex; align-items:center; gap:5px; }
        .mb-room svg { color:var(--mb-amber); }
        .mb-spacer { flex:1; }
        .mb-profile { display:grid; width:28px; height:28px; place-items:center; border:1px solid rgba(223,168,90,.35); border-radius:50%; color:#f3d8ae; background:#383024; font-size:10px; font-weight:700; }
        .mb-heading { display:flex; align-items:flex-end; justify-content:space-between; gap:20px; margin:30px 0 21px; }
        .mb-title-wrap { display:flex; align-items:center; gap:14px; }
        .mb-flame { display:grid; width:45px; height:45px; place-items:center; border:1px solid rgba(223,168,90,.22); border-radius:14px; color:var(--mb-amber); background:var(--mb-amber-soft); }
        .mb-eyebrow { color:#c79b62; font-size:9px; font-weight:700; letter-spacing:.13em; text-transform:uppercase; }
        .mb-heading h1 { margin:5px 0 0; font-family:var(--app-font-serif, Georgia, serif); font-size:clamp(29px,4vw,39px); line-height:1.04; font-weight:400; letter-spacing:-.025em; }
        .mb-summary { display:flex; gap:9px; align-items:center; padding-bottom:5px; color:var(--mb-muted); font-size:11px; }
        .mb-summary strong { color:var(--mb-ink); font-family:var(--app-font-mono, monospace); font-size:11px; font-weight:500; }
        .mb-guidance { display:flex; align-items:center; gap:11px; margin-bottom:17px; padding:11px 14px; border:1px solid rgba(223,168,90,.17); border-radius:10px; color:#d8c5a8; background:linear-gradient(90deg,rgba(223,168,90,.09),rgba(223,168,90,.025)); font-size:11px; }
        .mb-guidance svg { flex:0 0 auto; color:var(--mb-amber); }
        .mb-guidance strong { color:#f4e4c7; font-weight:650; }
        .mb-lanes { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); align-items:start; gap:11px; }
        .mb-lane { min-width:0; min-height:320px; padding:10px; border:1px solid var(--mb-line); border-radius:13px; background:rgba(36,34,30,.73); transition:border-color .18s,background .18s; }
        .mb-lane.is-target { border-color:rgba(223,168,90,.62); background:rgba(57,46,30,.48); }
        .mb-lane-head { display:flex; align-items:center; gap:8px; padding:2px 2px 11px; border-bottom:1px solid rgba(235,221,198,.08); }
        .mb-lane-mark { color:#c18c4f; display:flex; }
        .mb-lane:nth-child(2) .mb-lane-mark { color:#d89a54; }
        .mb-lane:nth-child(3) .mb-lane-mark { color:#9ca77e; }
        .mb-lane:nth-child(4) .mb-lane-mark { color:#8e9e91; }
        .mb-lane-head h2 { overflow:hidden; flex:1; margin:0; font-size:11px; font-weight:700; text-overflow:ellipsis; white-space:nowrap; }
        .mb-count { display:grid; min-width:22px; height:21px; place-items:center; padding:0 5px; border:1px solid rgba(235,221,198,.11); border-radius:6px; color:#c9b99e; background:rgba(15,14,12,.2); font:10px var(--app-font-mono, monospace); }
        .mb-lane-hint { min-height:22px; margin:8px 2px 9px; color:#82796d; font-size:9px; letter-spacing:.02em; }
        .mb-cards { display:grid; gap:9px; }
        .mb-card { padding:11px 11px 9px; border:1px solid #3c3933; border-radius:10px; background:linear-gradient(148deg,#2b2924,#25231f); cursor:grab; transition:opacity .18s,transform .18s,border-color .18s; }
        .mb-card:hover { transform:translateY(-1px); border-color:#51483b; }
        .mb-card.is-dragging { opacity:.38; transform:rotate(-1deg); }
        .mb-card-top { display:flex; align-items:center; gap:6px; margin-bottom:7px; color:#8e8579; }
        .mb-card-top svg { flex:0 0 auto; }
        .mb-card-tag { color:#d8b986; font-size:9px; }
        .mb-owner { display:grid; width:20px; height:20px; place-items:center; margin-left:auto; border:1px solid rgba(223,168,90,.23); border-radius:50%; color:#ecd1a9; background:#3e3325; font-size:9px; font-weight:700; }
        .mb-card h3 { margin:0; color:#f1ece3; font-size:11px; line-height:1.45; font-weight:650; }
        .mb-card p { margin:6px 0 0; color:#a69d90; font-size:9px; line-height:1.55; }
        .mb-card-meta { display:flex; align-items:center; gap:6px; margin-top:10px; color:#b0a18b; font-size:9px; }
        .mb-date-dot { width:5px; height:5px; border-radius:50%; background:var(--mb-amber); }
        .mb-move-box { margin-top:11px; padding-top:9px; border-top:1px solid rgba(235,221,198,.09); }
        .mb-move-label { display:flex; align-items:center; gap:5px; margin-bottom:6px; color:#b7a990; font-size:9px; font-weight:600; }
        .mb-move-controls { display:flex; gap:5px; }
        .mb-select-wrap { position:relative; flex:1; min-width:0; }
        .mb-select-wrap select { width:100%; height:31px; padding:0 26px 0 8px; appearance:none; border:1px solid #454037; border-radius:7px; outline:none; color:#e6dac7; background:#201f1b; font:10px var(--app-font-sans, sans-serif); cursor:pointer; }
        .mb-select-wrap select:focus { border-color:#b8874a; box-shadow:0 0 0 2px rgba(223,168,90,.13); }
        .mb-select-wrap svg { position:absolute; top:9px; right:8px; pointer-events:none; color:#aa9b84; }
        .mb-move-submit { display:flex; align-items:center; justify-content:center; gap:5px; min-width:68px; padding:0 8px; border:1px solid #7c5f37; border-radius:7px; color:#f4e4c8; background:#51402a; font:600 9px var(--app-font-sans, sans-serif); cursor:pointer; transition:background .18s,transform .18s; }
        .mb-move-submit:hover:not(:disabled) { transform:translateY(-1px); background:#664d2e; }
        .mb-move-submit:disabled { opacity:.42; cursor:not-allowed; }
        .mb-step-controls { display:flex; gap:6px; margin-top:7px; }
        .mb-step { display:flex; align-items:center; gap:4px; padding:4px 0; border:0; color:#938979; background:none; font:9px var(--app-font-sans, sans-serif); cursor:pointer; }
        .mb-step:hover:not(:disabled) { color:#ecc991; }
        .mb-step:disabled { opacity:.33; cursor:not-allowed; }
        .mb-step.next { margin-left:auto; }
        .mb-empty { display:grid; justify-items:center; gap:7px; min-height:96px; place-content:center; border:1px dashed rgba(235,221,198,.12); border-radius:9px; color:#8f877b; text-align:center; font-size:10px; line-height:1.5; }
        .mb-empty svg { color:#9c8058; }
        .mb-board-foot { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-top:14px; padding:12px 2px 0; border-top:1px solid rgba(235,221,198,.09); color:#92897d; font-size:9px; }
        .mb-board-foot span:first-child { display:flex; align-items:center; gap:6px; }
        .mb-board-foot em { color:#d6c6ac; font-family:var(--app-font-serif, Georgia, serif); font-size:13px; }
        .mb-toast { position:fixed; z-index:5; right:22px; bottom:20px; display:flex; align-items:center; gap:8px; padding:11px 14px; border:1px solid #514733; border-radius:9px; color:#f1e4ce; background:#302b22; box-shadow:0 12px 35px rgba(0,0,0,.27); font-size:11px; animation:mb-toast-in .18s ease-out both; }
        @keyframes mb-toast-in { from { opacity:0; transform:translateY(7px); } to { opacity:1; transform:translateY(0); } }
        @media (max-width:980px) { .mb-lanes { grid-template-columns:repeat(2,minmax(0,1fr)); } }
        @media (max-width:600px) {
          .mb-topbar { height:55px; padding-inline:15px; }.mb-topnote { max-width:145px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:9px; }
          .mb-main { padding:15px 14px 22px; }.mb-nav { gap:6px; font-size:10px; }.mb-heading { align-items:flex-start; flex-direction:column; gap:11px; margin:24px 0 17px; }.mb-heading h1 { font-size:32px; }.mb-summary { padding-left:58px; }
          .mb-guidance { align-items:flex-start; font-size:10px; line-height:1.5; }.mb-lanes { grid-template-columns:1fr; gap:9px; }.mb-lane { min-height:0; }.mb-lane-hint { margin-bottom:7px; }.mb-card { padding:12px; }.mb-board-foot { align-items:flex-start; flex-direction:column; }.mb-board-foot em { display:none; }
        }
        @media (prefers-reduced-motion: reduce) { .move-board *, .move-board *::before, .move-board *::after { animation-duration:.01ms !important; transition-duration:.01ms !important; } }
      `}</style>

      <header className="mb-topbar">
        <div className="mb-brand"><span className="mb-brand-mark"><Flame size={17} fill="currentColor" /></span><span>LUME</span><em>Central</em></div>
        <div className="mb-topnote"><span className="mb-live-dot" /> ambiente de demonstração · dados fictícios <span className="mb-profile">G</span></div>
      </header>

      <section className="mb-main">
        <nav className="mb-nav" aria-label="Navegação do quadro">
          <button className="mb-back" onClick={() => announce('Você está no quadro de demonstração')}><ArrowLeft size={15} /> Todos os quadros</button>
          <span className="mb-crumb">/</span><span className="mb-room"><Sparkles size={13} /> Geral</span>
          <ChevronDown size={12} /><span className="mb-crumb">/</span><span>Quadro atual</span>
          <span className="mb-spacer" /><span className="mb-count">{sessions.length} sessões</span>
        </nav>

        <header className="mb-heading">
          <div className="mb-title-wrap">
            <span className="mb-flame"><Flame size={20} fill="currentColor" /></span>
            <div><div className="mb-eyebrow">Geral · quadro de intenção</div><h1>Quadro atual</h1></div>
          </div>
          <div className="mb-summary"><strong>{totalCards}</strong> cartões <span>·</span><span>atualizado agora</span></div>
        </header>

        <div className="mb-guidance"><MoveRight size={16} /><span><strong>Escolha o próximo lugar do cartão.</strong> Use o seletor para mover direto ou avance uma sessão por vez.</span></div>

        <div className="mb-lanes" role="list" aria-label="Sessões do quadro">
          {sessions.map((session, sessionIndex) => (
            <section
              className={`mb-lane ${dragging && !session.cards.some((card) => card.id === dragging) ? 'is-target' : ''}`}
              key={session.id}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => dragging && moveCard(dragging, session.id)}
            >
              <header className="mb-lane-head">
                <span className="mb-lane-mark"><CircleDot size={14} /></span>
                <h2>{session.name}</h2><span className="mb-count">{session.cards.length}</span>
              </header>
              <div className="mb-lane-hint">{sessionIndex === 0 ? 'Ideias que podem esperar' : sessionIndex === sessions.length - 1 ? 'Passos que já aconteceram' : 'O que está no seu foco'}</div>
              <div className="mb-cards">
                {session.cards.map((card) => {
                  const destination = destinations[card.id] ?? session.id;
                  const canSubmit = destination !== session.id;
                  return (
                    <article
                      className={`mb-card ${dragging === card.id ? 'is-dragging' : ''}`}
                      key={card.id}
                      draggable
                      onDragStart={() => setDragging(card.id)}
                      onDragEnd={() => setDragging(null)}
                    >
                      <div className="mb-card-top"><GripVertical size={14} /><span className="mb-card-tag">{card.owner ?? 'Pessoal'}</span><span className="mb-owner">{(card.owner ?? 'P')[0]}</span></div>
                      <h3>{card.title}</h3>
                      {card.note && <p>{card.note}</p>}
                      {card.due && <div className="mb-card-meta"><span className="mb-date-dot" />{card.due}</div>}
                      <div className="mb-move-box">
                        <div className="mb-move-label"><MoveRight size={12} /> Mover para</div>
                        <div className="mb-move-controls">
                          <div className="mb-select-wrap">
                            <select
                              aria-label={`Escolher sessão de destino para ${card.title}`}
                              value={destination}
                              onChange={(event) => setDestinations((current) => ({ ...current, [card.id]: event.target.value }))}
                            >
                              {sessions.filter((item) => item.id !== session.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                              <option value={session.id}>Manter nesta sessão</option>
                            </select>
                            <ChevronDown size={13} />
                          </div>
                          <button className="mb-move-submit" disabled={!canSubmit} onClick={() => moveCard(card.id, destination)}><Send size={12} /> Mover</button>
                        </div>
                        <div className="mb-step-controls">
                          <button className="mb-step" disabled={sessionIndex === 0} onClick={() => moveOneStep(card.id, -1)} aria-label={`Mover ${card.title} para a sessão anterior`}><ArrowUp size={12} /> Sessão anterior</button>
                          <button className="mb-step next" disabled={sessionIndex === sessions.length - 1} onClick={() => moveOneStep(card.id, 1)} aria-label={`Mover ${card.title} para a próxima sessão`}>Próxima sessão <ArrowDown size={12} /></button>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {session.cards.length === 0 && <div className="mb-empty"><Sparkles size={15} /><span>Sem cartões por enquanto.<br />Um espaço para o próximo passo.</span></div>}
              </div>
            </section>
          ))}
        </div>

        <footer className="mb-board-foot"><span><GripVertical size={13} /> Também dá para arrastar cartões entre sessões.</span><em>Cada passo conta.</em></footer>
      </section>

      {toast && <div className="mb-toast" role="status"><Check size={14} />{toast}</div>}
    </main>
  );
}

export default MoveBoard;
