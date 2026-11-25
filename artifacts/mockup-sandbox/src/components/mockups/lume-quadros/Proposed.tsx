import './_group.css';
import { useMemo, useState, type CSSProperties } from 'react';
import {
  ArrowLeft, ArrowDown, ArrowUp, Check, ChevronDown, Flame, GripVertical,
  LayoutGrid, MoreHorizontal, Pencil, Plus, Search, Settings2, Sparkles,
  Trash2, X,
} from 'lucide-react';

type Card = { id: string; title: string; note: string; due?: string; owner?: string };
type Session = { id: string; name: string; cards: Card[] };
type Board = { id: string; name: string; fire: string; sessions: Session[] };
type Room = { id: string; name: string; boards: Board[] };
type Modal =
  | { type: 'room'; roomId?: string }
  | { type: 'board'; roomId: string; boardId?: string }
  | { type: 'card'; roomId: string; boardId: string; sessionId: string; cardId?: string }
  | null;

const fireColors = [
  { name: 'Brasa', color: '#e47a45', ink: '#28170f' },
  { name: 'Âmbar', color: '#d9a63c', ink: '#241b0d' },
  { name: 'Rosa', color: '#d77e83', ink: '#291417' },
  { name: 'Sálvia', color: '#9aaf83', ink: '#172018' },
  { name: 'Índigo', color: '#9299c8', ink: '#171927' },
];
const makeCard = (id: string, title: string, note: string, due?: string, owner?: string): Card => ({ id, title, note, due, owner });
const initialRooms: Room[] = [
  {
    id: 'geral', name: 'Geral', boards: [{
      id: 'atual', name: 'Quadro atual', fire: fireColors[0].color,
      sessions: [
        { id: 'depois', name: 'Depois', cards: [makeCard('boas-vindas', 'Revisar a sequência de boas-vindas', 'Ajustar o primeiro contato para ficar mais próximo.', '29 nov', 'Gean')] },
        { id: 'semana', name: 'Esta semana', cards: [
          makeCard('lucas', 'Conferir pacote e vigência de Lucas', 'Fechar os detalhes antes do próximo encontro.', '25 nov', 'Gean'),
          makeCard('camila', 'Confirmar dados do kit de Camila', 'Checar o que ainda falta para começar.', '26 nov', 'Gean'),
          makeCard('rafael', 'Revisar próximos passos do negócio', 'Levar duas opções para a conversa.', '26 nov', 'Gean'),
        ] },
        { id: 'andamento', name: 'Em andamento', cards: [
          makeCard('marina', 'Preparar encontro com Marina', 'Retomar a intenção definida no último encontro.', '25 nov', 'Gean'),
          makeCard('beatriz', 'Registrar retorno combinado com Beatriz', 'Mandar uma nota curta e combinar o próximo passo.', '24 nov', 'Gean'),
        ] },
        { id: 'feito', name: 'Feito', cards: [makeCard('checkin', 'Enviar check-in de segunda', 'Pequenos passos, com presença.', '22 nov', 'Gean')] },
      ],
    }],
  },
  {
    id: 'vida', name: 'Vida pessoal', boards: [
      { id: 'ritmo', name: 'Ritmo que me faz bem', fire: fireColors[2].color, sessions: [
        { id: 'intencao', name: 'Intenção', cards: [makeCard('caminhada', 'Voltar às caminhadas de manhã', 'Começar com duas voltas no parque, sem pressa.', 'dom, 8h', 'Eu')] },
        { id: 'pequenos-passos', name: 'Pequenos passos', cards: [makeCard('garrafa', 'Deixar a garrafa pronta à noite', 'Um lembrete simples para cuidar de mim.', 'esta semana', 'Eu')] },
        { id: 'celebrar', name: 'Celebrar', cards: [] },
      ] },
      { id: 'casa', name: 'Casa com mais respiro', fire: fireColors[1].color, sessions: [
        { id: 'ideias', name: 'Ideias', cards: [makeCard('estante', 'Escolher o canto da leitura', 'Imaginar um lugar pequeno, mas gostoso.', 'quando der', 'Eu')] },
        { id: 'em-curso', name: 'Em curso', cards: [] },
      ] },
    ],
  },
  {
    id: 'trabalho', name: 'Trabalho', boards: [
      { id: 'projeto', name: 'Projeto de portfólio', fire: fireColors[3].color, sessions: [
        { id: 'rascunho', name: 'Rascunho', cards: [makeCard('historia', 'Escolher três histórias para contar', 'Priorizar impacto e aprendizados, não só entregas.', 'sexta', 'Eu')] },
        { id: 'construindo', name: 'Construindo', cards: [makeCard('cases', 'Organizar os estudos de caso', 'Separar material que já existe.', 'esta semana', 'Eu')] },
        { id: 'pronto', name: 'Pronto para mostrar', cards: [] },
      ] },
      { id: 'equipe', name: 'Conversas da equipe', fire: fireColors[4].color, sessions: [
        { id: 'a-combinar', name: 'A combinar', cards: [makeCard('feedback', 'Pedir feedback sobre a proposta', 'Levar uma pergunta específica para a conversa.', 'quarta', 'Eu')] },
        { id: 'combinado', name: 'Combinado', cards: [] },
      ] },
    ],
  },
];

function uid() { return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; }
function boardTotal(rooms: Room[]) { return rooms.reduce((sum, room) => sum + room.boards.length, 0); }

export function Proposed() {
  const [rooms, setRooms] = useState<Room[]>(initialRooms);
  const [active, setActive] = useState<{ roomId: string; boardId: string } | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [query, setQuery] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  const activeRoom = active ? rooms.find((room) => room.id === active.roomId) : undefined;
  const activeBoard = activeRoom?.boards.find((board) => board.id === active?.boardId);
  const filteredRooms = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('pt-BR');
    if (!needle) return rooms;
    return rooms.map((room) => ({
      ...room,
      boards: room.boards.filter((board) => `${room.name} ${board.name}`.toLocaleLowerCase('pt-BR').includes(needle)),
    })).filter((room) => room.name.toLocaleLowerCase('pt-BR').includes(needle) || room.boards.length);
  }, [rooms, query]);

  const updateRoom = (roomId: string, update: (room: Room) => Room) => setRooms((prev) => prev.map((room) => room.id === roomId ? update(room) : room));
  const updateBoard = (roomId: string, boardId: string, update: (board: Board) => Board) => updateRoom(roomId, (room) => ({ ...room, boards: room.boards.map((board) => board.id === boardId ? update(board) : board) }));
  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(''), 2200); };
  const openBoard = (roomId: string, boardId: string) => { setActive({ roomId, boardId }); setQuery(''); };
  const moveRoom = (roomId: string, delta: number) => setRooms((prev) => {
    const from = prev.findIndex((room) => room.id === roomId);
    const to = Math.max(0, Math.min(prev.length - 1, from + delta));
    const next = [...prev]; [next[from], next[to]] = [next[to], next[from]]; return next;
  });
  const moveBoard = (roomId: string, boardId: string, delta: number) => updateRoom(roomId, (room) => {
    const from = room.boards.findIndex((board) => board.id === boardId);
    const to = Math.max(0, Math.min(room.boards.length - 1, from + delta));
    const boards = [...room.boards]; [boards[from], boards[to]] = [boards[to], boards[from]]; return { ...room, boards };
  });
  const moveCard = (cardId: string, targetSessionId: string) => {
    if (!active || !activeBoard) return;
    let moved: Card | undefined;
    const nextBoard = { ...activeBoard, sessions: activeBoard.sessions.map((session) => {
      const found = session.cards.find((card) => card.id === cardId);
      if (found) moved = found;
      return { ...session, cards: session.cards.filter((card) => card.id !== cardId) };
    }) };
    if (moved) {
      nextBoard.sessions = nextBoard.sessions.map((session) => session.id === targetSessionId ? { ...session, cards: [...session.cards, moved!] } : session);
      updateBoard(active.roomId, active.boardId, () => nextBoard);
      notify('Cartão movido');
    }
    setDragging(null);
  };

  return (
    <main className="lume-boards dark min-h-[100dvh]">
      <header className="lume-topbar">
        <div className="lume-brand"><span className="lume-mark"><Flame size={19} strokeWidth={2.2} /></span><span>LUME</span><i>Central</i></div>
        <div className="lume-top-right"><span className="lume-demo"><span /> ambiente de demonstração · dados fictícios</span><span className="lume-avatar">G</span></div>
      </header>

      {!active || !activeBoard || !activeRoom ? (
        <section className="lume-shell">
          <div className="lume-heading">
            <div>
              <div className="eyebrow">Intenção em movimento</div>
              <h1 className="font-display">Quadros</h1>
              <p>Um lugar para organizar o que importa — e dar o próximo passo.</p>
            </div>
            <button className="lume-primary" onClick={() => setModal({ type: 'room' })} disabled={rooms.length >= 4} title={rooms.length >= 4 ? 'Limite de quatro salas' : undefined}><Plus size={16} /> Nova sala</button>
          </div>
          <div className="lume-toolbar">
            <div className="lume-search"><Search size={16} /><input aria-label="Buscar salas e quadros" placeholder="Buscar sala ou quadro" value={query} onChange={(event) => setQuery(event.target.value)} /><kbd>⌘ K</kbd></div>
            <div className="lume-usage"><LayoutGrid size={14} /><span>{boardTotal(rooms)} quadros</span><span className="lume-dotsep">·</span><span>{rooms.length}/4 salas</span></div>
          </div>
          <div className="lume-room-list">
            {filteredRooms.map((room) => (
              <section className="lume-room" key={room.id}>
                <header className="lume-room-head">
                  <div className="lume-room-title">
                    <span className="lume-room-glyph"><Sparkles size={15} /></span>
                    <h2>{room.name}</h2><span className="lume-count">{room.boards.length}</span>
                  </div>
                  <div className="lume-room-actions">
                    <button className="lume-icon-button" aria-label={`Mover ${room.name} para cima`} onClick={() => moveRoom(room.id, -1)}><ArrowUp size={14} /></button>
                    <button className="lume-icon-button" aria-label={`Mover ${room.name} para baixo`} onClick={() => moveRoom(room.id, 1)}><ArrowDown size={14} /></button>
                    <button className="lume-text-button" onClick={() => setModal({ type: 'room', roomId: room.id })}><Pencil size={13} /> Renomear</button>
                    <button className="lume-text-button" disabled={room.boards.length >= 10} onClick={() => setModal({ type: 'board', roomId: room.id })}><Plus size={14} /> Quadro</button>
                  </div>
                </header>
                <div className="lume-board-grid">
                  {room.boards.map((board, index) => {
                    const total = board.sessions.reduce((sum, session) => sum + session.cards.length, 0);
                    const color = fireColors.find((item) => item.color === board.fire) ?? fireColors[0];
                    return (
                      <article className="lume-board-tile" key={board.id} style={{ '--fire': board.fire, '--fire-ink': color.ink } as CSSProperties}>
                        <button className="lume-board-open" onClick={() => openBoard(room.id, board.id)} aria-label={`Abrir ${board.name}`}>
                          <div className="lume-tile-top"><span className="lume-flame"><Flame size={16} fill="currentColor" /></span><span className="lume-tile-cardcount">{total} {total === 1 ? 'compromisso' : 'compromissos'}</span></div>
                          <h3>{board.name}</h3>
                          <div className="lume-session-preview">{board.sessions.slice(0, 4).map((session) => <span key={session.id}>{session.name}</span>)}{board.sessions.length > 4 && <span>+{board.sessions.length - 4}</span>}</div>
                          <div className="lume-tile-foot"><span>{board.sessions.length} sessões</span><span className="lume-open-arrow">Abrir quadro <span>↗</span></span></div>
                        </button>
                        <div className="lume-tile-controls">
                          <button className="lume-icon-button" aria-label="Mover quadro para cima" onClick={() => moveBoard(room.id, board.id, -1)} disabled={index === 0}><ArrowUp size={13} /></button>
                          <button className="lume-icon-button" aria-label="Mover quadro para baixo" onClick={() => moveBoard(room.id, board.id, 1)} disabled={index === room.boards.length - 1}><ArrowDown size={13} /></button>
                          <button className="lume-icon-button" aria-label="Editar quadro" onClick={() => setModal({ type: 'board', roomId: room.id, boardId: board.id })}><Settings2 size={14} /></button>
                        </div>
                      </article>
                    );
                  })}
                  {room.boards.length === 0 && <div className="lume-empty-inline">Um quadro pode ser o começo de um plano.<button onClick={() => setModal({ type: 'board', roomId: room.id })}>Criar quadro <Plus size={13} /></button></div>}
                </div>
              </section>
            ))}
            {filteredRooms.length === 0 && <div className="lume-empty"><Search size={18} /><strong>Nenhum quadro por aqui</strong><span>Tente outro termo de busca.</span></div>}
          </div>
          <footer className="lume-note"><Flame size={14} /><span>Até 4 salas · 10 quadros por sala · 10 sessões por quadro</span><span className="lume-note-right">Cada passo conta.</span></footer>
        </section>
      ) : (
        <section className="lume-kanban-shell" style={{ '--fire': activeBoard.fire, '--fire-ink': (fireColors.find((item) => item.color === activeBoard.fire) ?? fireColors[0]).ink } as CSSProperties}>
          <div className="lume-board-nav">
            <button className="lume-back" onClick={() => setActive(null)}><ArrowLeft size={16} /> <span>Todos os quadros</span></button>
            <span className="lume-crumb">/</span><span>{activeRoom.name}</span><ChevronDown size={13} />
            <div className="lume-nav-spacer" />
            <button className="lume-text-button" onClick={() => setModal({ type: 'board', roomId: activeRoom.id, boardId: activeBoard.id })}><Settings2 size={14} /> Editar quadro</button>
          </div>
          <div className="lume-board-heading">
            <div className="lume-board-title">
              <span className="lume-board-flame"><Flame size={19} fill="currentColor" /></span>
              <div><div className="eyebrow">{activeRoom.name}</div><h1 className="font-display">{activeBoard.name}</h1></div>
            </div>
            <div className="lume-board-summary"><span>{activeBoard.sessions.length} sessões</span><span>·</span><span>{activeBoard.sessions.reduce((sum, session) => sum + session.cards.length, 0)} compromissos</span></div>
          </div>
          <div className="lume-kanban" role="list" aria-label="Sessões do quadro">
            {activeBoard.sessions.map((session, index) => (
              <section className="lume-lane" key={session.id} onDragOver={(event) => event.preventDefault()} onDrop={() => dragging && moveCard(dragging, session.id)}>
                <header className="lume-lane-head">
                  <span className={`lume-lane-dot lane-dot-${index % 4}`} />
                  <h2>{session.name}</h2><span className="lume-count">{session.cards.length}</span>
                  <button className="lume-icon-button lane-menu" aria-label={`Editar sessão ${session.name}`} onClick={() => {
                    const next = window.prompt('Nome da sessão', session.name);
                    if (next?.trim()) updateBoard(activeRoom.id, activeBoard.id, (board) => ({ ...board, sessions: board.sessions.map((item) => item.id === session.id ? { ...item, name: next.trim() } : item) }));
                  }}><MoreHorizontal size={16} /></button>
                </header>
                <div className="lume-lane-cards">
                  {session.cards.map((card) => (
                    <article className={`lume-task ${dragging === card.id ? 'is-dragging' : ''}`} key={card.id} draggable onDragStart={() => setDragging(card.id)} onDragEnd={() => setDragging(null)}>
                      <div className="lume-task-top"><span className="lume-task-grip"><GripVertical size={14} /></span><span className="lume-task-tag">{card.owner ?? 'Pessoal'}</span>
                        <button className="lume-icon-button" aria-label={`Editar ${card.title}`} onClick={() => setModal({ type: 'card', roomId: activeRoom.id, boardId: activeBoard.id, sessionId: session.id, cardId: card.id })}><MoreHorizontal size={15} /></button>
                      </div>
                      <button className="lume-task-title" onClick={() => setModal({ type: 'card', roomId: activeRoom.id, boardId: activeBoard.id, sessionId: session.id, cardId: card.id })}>{card.title}</button>
                      {card.note && <p>{card.note}</p>}
                      {(card.due || card.owner) && <div className="lume-task-meta">{card.due && <span><span className="lume-meta-dot" />{card.due}</span>}{card.owner && <span className="lume-owner">{card.owner.slice(0, 1)}</span>}</div>}
                      <div className="lume-move-select"><label htmlFor={`move-${card.id}`}>Mover para</label><select id={`move-${card.id}`} value={session.id} onChange={(event) => moveCard(card.id, event.target.value)} aria-label={`Mover ${card.title} para outra sessão`}><option value={session.id}>{session.name}</option>{activeBoard.sessions.filter((item) => item.id !== session.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
                    </article>
                  ))}
                  {session.cards.length === 0 && <div className="lume-lane-empty">Ainda sem cartões.<br /><span>Um espaço para o próximo passo.</span></div>}
                  <button className="lume-add-task" onClick={() => setModal({ type: 'card', roomId: activeRoom.id, boardId: activeBoard.id, sessionId: session.id })}><Plus size={14} /> Adicionar cartão</button>
                </div>
              </section>
            ))}
            {activeBoard.sessions.length < 10 && <button className="lume-add-lane" onClick={() => {
              const name = window.prompt('Nome da nova sessão');
              if (name?.trim()) updateBoard(activeRoom.id, activeBoard.id, (board) => board.sessions.length < 10 ? { ...board, sessions: [...board.sessions, { id: uid(), name: name.trim(), cards: [] }] } : board);
            }}><Plus size={16} /> Nova sessão</button>}
          </div>
          <div className="lume-board-foot"><span><GripVertical size={14} /> Arraste cartões entre sessões ou use o menu “Mover para”.</span><span>Seus passos, no seu ritmo.</span></div>
        </section>
      )}

      {modal && <EditorModal modal={modal} rooms={rooms} onClose={() => setModal(null)} onSave={(value) => {
        if (modal.type === 'room') {
          if (modal.roomId) updateRoom(modal.roomId, (room) => ({ ...room, name: value.name }));
          else if (rooms.length < 4) setRooms((prev) => [...prev, { id: uid(), name: value.name, boards: [] }]);
        }
        if (modal.type === 'board') {
          if (modal.boardId) updateBoard(modal.roomId, modal.boardId, (board) => ({ ...board, name: value.name, fire: value.fire, sessions: value.sessions ?? board.sessions }));
          else updateRoom(modal.roomId, (room) => room.boards.length < 10 ? { ...room, boards: [...room.boards, { id: uid(), name: value.name, fire: value.fire, sessions: [{ id: uid(), name: 'A fazer', cards: [] }, { id: uid(), name: 'Em andamento', cards: [] }, { id: uid(), name: 'Feito', cards: [] }] }] } : room);
        }
        if (modal.type === 'card') {
          if (modal.cardId) updateBoard(modal.roomId, modal.boardId, (board) => ({ ...board, sessions: board.sessions.map((session) => ({ ...session, cards: session.cards.map((card) => card.id === modal.cardId ? { ...card, title: value.name, note: value.note, due: value.due, owner: value.owner } : card) })) }));
          else updateBoard(modal.roomId, modal.boardId, (board) => ({ ...board, sessions: board.sessions.map((session) => session.id === modal.sessionId ? { ...session, cards: [...session.cards, { id: uid(), title: value.name, note: value.note, due: value.due, owner: value.owner }] } : session) }));
        }
        setModal(null); notify(modal.type === 'card' ? 'Cartão salvo' : 'Alterações salvas');
      }} onDelete={(kind, id) => {
        if (kind === 'board' && modal.type === 'board' && modal.boardId) {
          updateRoom(modal.roomId, (room) => ({ ...room, boards: room.boards.filter((board) => board.id !== id) }));
          if (active?.boardId === id) setActive(null);
        }
        if (kind === 'card' && modal.type === 'card' && modal.cardId) updateBoard(modal.roomId, modal.boardId, (board) => ({ ...board, sessions: board.sessions.map((session) => ({ ...session, cards: session.cards.filter((card) => card.id !== id) })) }));
        setModal(null); notify(kind === 'card' ? 'Cartão removido' : 'Quadro removido');
      }} />}
      {toast && <div className="lume-toast"><Check size={15} />{toast}</div>}
      <style>{`
        .lume-boards { --lume-ink: hsl(var(--foreground)); --lume-dim: hsl(var(--muted-foreground)); --lume-line: hsl(var(--border)); --lume-surface: hsl(var(--card)); --lume-fire: hsl(var(--ember)); background: radial-gradient(ellipse at 80% -15%, hsl(24 75% 32% / .13), transparent 42%), radial-gradient(ellipse at 0% 60%, hsl(38 65% 27% / .06), transparent 38%), hsl(var(--background)); color: var(--lume-ink); font-family: var(--app-font-sans); }
        .lume-boards * { box-sizing: border-box; }
        .lume-topbar { height: 62px; display:flex; align-items:center; justify-content:space-between; padding:0 clamp(18px,4vw,58px); border-bottom:1px solid hsl(var(--border)/.76); background:hsl(var(--background)/.86); }
        .lume-brand { display:flex; align-items:center; gap:9px; font-size:13px; font-weight:800; letter-spacing:.14em; }
        .lume-brand i { font-style:normal; font-weight:500; color:var(--lume-dim); letter-spacing:0; margin-left:2px; }
        .lume-mark { height:30px; width:30px; display:grid; place-items:center; border-radius:10px; color:hsl(var(--primary)); background:hsl(var(--primary)/.12); }
        .lume-top-right { display:flex; align-items:center; gap:17px; }
        .lume-demo { font-size:10px; letter-spacing:.03em; color:var(--lume-dim); display:flex; align-items:center; gap:7px; }
        .lume-demo > span { height:6px; width:6px; border-radius:50%; background:#a6aa73; box-shadow:0 0 0 3px hsl(70 30% 55% / .1); }
        .lume-avatar { height:28px; width:28px; display:grid; place-items:center; border:1px solid hsl(var(--primary)/.32); border-radius:50%; color:hsl(var(--accent-foreground)); background:hsl(var(--accent)); font-size:11px; font-weight:700; }
        .lume-shell { max-width:1190px; margin:0 auto; padding:46px 34px 38px; }
        .lume-heading { display:flex; align-items:flex-end; justify-content:space-between; gap:22px; margin-bottom:29px; }
        .lume-heading h1,.lume-board-heading h1 { margin:6px 0 0; font-size:clamp(36px,5vw,48px); line-height:1; font-weight:400; }
        .lume-heading p { margin:11px 0 0; color:var(--lume-dim); font-size:13px; }
        .lume-primary,.lume-secondary,.lume-delete-button { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:38px; padding:0 15px; border:1px solid transparent; border-radius:10px; font:600 12px var(--app-font-sans); transition:transform .18s,background .18s,border-color .18s; cursor:pointer; }
        .lume-primary { color:hsl(var(--primary-foreground)); background:hsl(var(--primary)); box-shadow:0 4px 14px hsl(var(--primary)/.13); }
        .lume-primary:hover { transform:translateY(-1px); background:hsl(var(--primary)/.91); }
        .lume-primary:disabled { opacity:.42; cursor:not-allowed; transform:none; }
        .lume-secondary { color:var(--lume-ink); border-color:var(--lume-line); background:hsl(var(--card)); }
        .lume-secondary:hover { background:hsl(var(--secondary)); }
        .lume-toolbar { display:flex; align-items:center; justify-content:space-between; gap:18px; padding:15px 0 16px; border-top:1px solid hsl(var(--border)/.73); border-bottom:1px solid hsl(var(--border)/.73); }
        .lume-search { display:flex; align-items:center; gap:10px; width:min(360px,100%); height:38px; padding:0 11px; color:var(--lume-dim); border:1px solid hsl(var(--border)); border-radius:10px; background:hsl(var(--card)/.7); }
        .lume-search input { width:100%; min-width:0; color:var(--lume-ink); background:transparent; border:0; outline:0; font:12px var(--app-font-sans); }
        .lume-search input::placeholder { color:hsl(var(--muted-foreground)/.8); }
        .lume-search kbd { white-space:nowrap; padding:3px 5px; border:1px solid hsl(var(--border)); border-radius:5px; color:var(--lume-dim); font:10px var(--app-font-mono); }
        .lume-usage { display:flex; align-items:center; gap:8px; color:var(--lume-dim); font-size:11px; }
        .lume-usage svg { color:hsl(var(--primary)); }
        .lume-dotsep { color:hsl(var(--primary)); }
        .lume-room-list { display:grid; gap:29px; padding:27px 0 0; }
        .lume-room { min-width:0; }
        .lume-room-head { display:flex; align-items:center; justify-content:space-between; gap:15px; margin-bottom:13px; }
        .lume-room-title { display:flex; align-items:center; gap:9px; min-width:0; }
        .lume-room-title h2 { margin:0; font-size:14px; line-height:1.2; font-weight:700; }
        .lume-room-glyph { display:grid; place-items:center; width:25px; height:25px; border-radius:8px; color:hsl(var(--amber)); background:hsl(var(--amber)/.1); }
        .lume-count { min-width:20px; height:20px; display:grid; place-items:center; border:1px solid hsl(var(--border)); border-radius:6px; padding:0 5px; color:var(--lume-dim); background:hsl(var(--card)/.7); font:10px var(--app-font-mono); }
        .lume-room-actions { display:flex; align-items:center; gap:5px; }
        .lume-icon-button { display:inline-grid; place-items:center; flex:0 0 auto; width:28px; height:28px; padding:0; color:var(--lume-dim); border:1px solid transparent; border-radius:7px; background:transparent; cursor:pointer; transition:color .18s,background .18s,border-color .18s; }
        .lume-icon-button:hover:not(:disabled) { color:var(--lume-ink); border-color:hsl(var(--border)); background:hsl(var(--secondary)); }
        .lume-icon-button:disabled { opacity:.28; cursor:not-allowed; }
        .lume-text-button { display:inline-flex; align-items:center; gap:6px; min-height:29px; padding:0 8px; color:var(--lume-dim); border:1px solid transparent; border-radius:7px; background:transparent; font:500 11px var(--app-font-sans); cursor:pointer; }
        .lume-text-button:hover:not(:disabled) { color:var(--lume-ink); background:hsl(var(--secondary)); }
        .lume-text-button:disabled { opacity:.35; cursor:not-allowed; }
        .lume-board-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:11px; }
        .lume-board-tile { position:relative; min-width:0; border:1px solid hsl(var(--border)); border-radius:13px; background:linear-gradient(145deg,hsl(var(--card)/.86),hsl(var(--card)/.54)); transition:transform .22s,border-color .22s,background .22s; overflow:hidden; }
        .lume-board-tile:hover { transform:translateY(-2px); border-color:color-mix(in srgb,var(--fire),transparent 48%); background:linear-gradient(145deg,hsl(var(--card)),hsl(var(--card)/.72)); }
        .lume-board-tile:before { content:''; position:absolute; left:0; top:18px; bottom:18px; width:2px; border-radius:0 3px 3px 0; background:var(--fire); opacity:.76; }
        .lume-board-open { display:block; width:100%; min-height:156px; padding:16px 17px 13px 20px; color:inherit; text-align:left; border:0; background:transparent; cursor:pointer; }
        .lume-tile-top { display:flex; align-items:center; justify-content:space-between; }
        .lume-flame { display:grid; place-items:center; width:27px; height:27px; border-radius:9px; background:color-mix(in srgb,var(--fire),transparent 86%); color:var(--fire); }
        .lume-tile-cardcount { color:var(--lume-dim); font-size:10px; }
        .lume-board-tile h3 { overflow:hidden; margin:12px 0 10px; color:var(--lume-ink); font-size:14px; font-weight:700; line-height:1.3; text-overflow:ellipsis; white-space:nowrap; }
        .lume-session-preview { display:flex; flex-wrap:wrap; gap:5px; min-height:21px; }
        .lume-session-preview span { max-width:130px; overflow:hidden; padding:3px 7px; border:1px solid hsl(var(--border)/.82); border-radius:5px; color:var(--lume-dim); background:hsl(var(--background)/.32); font-size:9px; text-overflow:ellipsis; white-space:nowrap; }
        .lume-tile-foot { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:13px; padding-top:10px; border-top:1px solid hsl(var(--border)/.7); color:var(--lume-dim); font-size:10px; }
        .lume-open-arrow { color:color-mix(in srgb,var(--fire),hsl(var(--foreground)) 14%); opacity:.9; }
        .lume-open-arrow span { margin-left:3px; }
        .lume-tile-controls { position:absolute; top:11px; right:10px; display:flex; gap:1px; padding:2px; border:1px solid hsl(var(--border)/.75); border-radius:8px; background:hsl(var(--background)/.92); opacity:0; transition:opacity .18s; }
        .lume-board-tile:hover .lume-tile-controls,.lume-board-tile:focus-within .lume-tile-controls { opacity:1; }
        .lume-tile-controls .lume-icon-button { width:23px; height:23px; }
        .lume-empty-inline { grid-column:1/-1; display:flex; align-items:center; justify-content:space-between; padding:18px 20px; border:1px dashed hsl(var(--border)); border-radius:12px; color:var(--lume-dim); font-size:12px; }
        .lume-empty-inline button { display:flex; align-items:center; gap:5px; border:0; color:hsl(var(--primary)); background:transparent; font:600 11px var(--app-font-sans); cursor:pointer; }
        .lume-empty { display:grid; justify-items:center; gap:7px; padding:44px 20px; color:var(--lume-dim); border:1px dashed hsl(var(--border)); border-radius:13px; font-size:12px; }
        .lume-empty strong { color:var(--lume-ink); font-size:14px; }
        .lume-note { display:flex; align-items:center; gap:8px; margin-top:29px; padding-top:16px; border-top:1px solid hsl(var(--border)/.7); color:var(--lume-dim); font-size:10px; }
        .lume-note svg { color:hsl(var(--primary)); }
        .lume-note-right { margin-left:auto; color:hsl(var(--foreground)/.68); font-family:var(--app-font-serif); font-style:italic; font-size:13px; }
        .lume-kanban-shell { min-height:calc(100dvh - 62px); padding:20px clamp(18px,3vw,42px) 22px; overflow:hidden; }
        .lume-board-nav { display:flex; align-items:center; gap:9px; min-height:31px; color:var(--lume-dim); font-size:11px; }
        .lume-back { display:inline-flex; align-items:center; gap:7px; padding:5px 7px 5px 0; border:0; color:var(--lume-ink); background:transparent; font:600 11px var(--app-font-sans); cursor:pointer; }
        .lume-back:hover { color:hsl(var(--primary)); }
        .lume-crumb { color:hsl(var(--border)); }
        .lume-nav-spacer { flex:1; }
        .lume-board-heading { display:flex; align-items:flex-end; justify-content:space-between; gap:18px; margin:29px 0 23px; }
        .lume-board-title { display:flex; align-items:center; gap:13px; min-width:0; }
        .lume-board-flame { display:grid; place-items:center; width:43px; height:43px; flex:0 0 auto; border-radius:14px; background:color-mix(in srgb,var(--fire),transparent 86%); color:var(--fire); }
        .lume-board-heading .eyebrow { font-size:9px; }
        .lume-board-heading h1 { margin-top:4px; font-size:clamp(27px,4vw,38px); }
        .lume-board-summary { display:flex; gap:8px; padding-bottom:4px; color:var(--lume-dim); font-size:11px; }
        .lume-kanban { display:flex; align-items:flex-start; gap:12px; min-height:calc(100dvh - 260px); overflow-x:auto; padding:2px 2px 18px; scrollbar-color:hsl(var(--border)) transparent; scrollbar-width:thin; }
        .lume-lane { flex:0 0 266px; width:266px; min-height:220px; padding:10px; border:1px solid hsl(var(--border)/.82); border-radius:13px; background:hsl(var(--card)/.52); transition:border-color .18s,background .18s; }
        .lume-lane:has(.is-dragging) { border-color:color-mix(in srgb,var(--fire),transparent 38%); }
        .lume-lane-head { display:flex; align-items:center; gap:8px; padding:2px 1px 10px; }
        .lume-lane-head h2 { flex:1; margin:0; color:var(--lume-ink); font-size:11px; font-weight:700; }
        .lume-lane-dot { width:7px; height:7px; flex:0 0 auto; border-radius:50%; background:#d49d56; }
        .lane-dot-1 { background:var(--fire); }.lane-dot-2 { background:#899c79; }.lane-dot-3 { background:#8e9dc0; }
        .lane-menu { width:24px; height:24px; }
        .lume-lane-cards { display:grid; gap:8px; }
        .lume-task { padding:11px 11px 9px; border:1px solid hsl(var(--border)); border-radius:10px; background:linear-gradient(160deg,hsl(var(--card)),hsl(var(--card)/.87)); cursor:grab; transition:transform .2s,border-color .2s,opacity .2s; }
        .lume-task:hover { transform:translateY(-1px); border-color:hsl(var(--border)/.92); }
        .lume-task.is-dragging { opacity:.4; transform:rotate(-1deg); }
        .lume-task-top { display:flex; align-items:center; gap:6px; margin-bottom:7px; }
        .lume-task-grip { color:hsl(var(--muted-foreground)/.65); display:flex; }
        .lume-task-tag { padding:3px 6px; border-radius:5px; color:color-mix(in srgb,var(--fire),hsl(var(--foreground)) 23%); background:color-mix(in srgb,var(--fire),transparent 90%); font-size:9px; }
        .lume-task-top .lume-icon-button { width:23px; height:23px; margin-left:auto; }
        .lume-task-title { display:block; width:100%; padding:0; border:0; color:var(--lume-ink); background:transparent; text-align:left; font:600 12px/1.45 var(--app-font-sans); cursor:pointer; }
        .lume-task-title:hover { color:color-mix(in srgb,var(--fire),hsl(var(--foreground)) 13%); }
        .lume-task p { margin:6px 0 0; color:var(--lume-dim); font-size:10px; line-height:1.5; }
        .lume-task-meta { display:flex; align-items:center; gap:8px; margin-top:10px; color:var(--lume-dim); font-size:9px; }
        .lume-task-meta > span:first-child { display:flex; align-items:center; gap:5px; }
        .lume-meta-dot { width:5px; height:5px; border-radius:50%; background:var(--fire); opacity:.8; }
        .lume-owner { display:grid; place-items:center; width:19px; height:19px; margin-left:auto; border-radius:50%; color:hsl(var(--accent-foreground)); background:hsl(var(--accent)); font-size:9px; font-weight:700; }
        .lume-move-select { display:flex; align-items:center; gap:6px; margin-top:9px; padding-top:7px; border-top:1px solid hsl(var(--border)/.56); }
        .lume-move-select label { white-space:nowrap; color:hsl(var(--muted-foreground)/.82); font-size:9px; }
        .lume-move-select select { width:100%; min-width:0; padding:3px 4px; color:var(--lume-dim); border:0; border-radius:4px; outline:0; background:transparent; font:9px var(--app-font-sans); cursor:pointer; }
        .lume-lane-empty { padding:19px 6px 14px; color:var(--lume-dim); text-align:center; font-size:10px; line-height:1.7; }
        .lume-lane-empty span { color:hsl(var(--muted-foreground)/.75); }
        .lume-add-task { display:flex; align-items:center; gap:7px; width:100%; padding:8px 7px; border:1px dashed transparent; border-radius:8px; color:var(--lume-dim); background:transparent; text-align:left; font:500 10px var(--app-font-sans); cursor:pointer; }
        .lume-add-task:hover { color:var(--lume-ink); border-color:hsl(var(--border)); background:hsl(var(--background)/.4); }
        .lume-add-lane { flex:0 0 180px; display:flex; align-items:center; justify-content:center; gap:7px; height:45px; border:1px dashed hsl(var(--border)); border-radius:12px; color:var(--lume-dim); background:hsl(var(--card)/.25); font:500 11px var(--app-font-sans); cursor:pointer; }
        .lume-add-lane:hover { border-color:color-mix(in srgb,var(--fire),transparent 38%); color:var(--lume-ink); }
        .lume-board-foot { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:13px 2px 0; border-top:1px solid hsl(var(--border)/.55); color:var(--lume-dim); font-size:10px; }
        .lume-board-foot > span:first-child { display:flex; align-items:center; gap:6px; }
        .lume-board-foot > span:last-child { font-family:var(--app-font-serif); font-size:13px; font-style:italic; color:hsl(var(--foreground)/.7); }
        .lume-modal-scrim { position:fixed; z-index:50; inset:0; display:grid; place-items:center; padding:20px; background:hsl(24 9% 4% / .72); backdrop-filter:blur(5px); }
        .lume-modal { width:min(100%,500px); max-height:min(90dvh,760px); overflow:auto; padding:23px; border:1px solid hsl(var(--border)); border-radius:17px; background:linear-gradient(150deg,hsl(24 7% 12%),hsl(var(--background))); box-shadow:0 25px 90px hsl(0 0% 0% / .45); }
        .lume-modal-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:23px; }
        .lume-modal-head h2 { margin:5px 0 0; font-size:26px; font-weight:400; }
        .close-modal { width:32px; height:32px; border-color:hsl(var(--border)); }
        .lume-field { display:grid; gap:8px; margin:0 0 17px; color:var(--lume-ink); font-size:11px; font-weight:600; }
        .lume-field > span,.lume-field-row > span { display:flex; align-items:baseline; gap:6px; }
        .lume-field small { color:var(--lume-dim); font-size:10px; font-weight:400; line-height:1.5; }
        .lume-field input,.lume-field textarea,.lume-session-edit-row input { width:100%; min-width:0; padding:10px 11px; border:1px solid hsl(var(--border)); border-radius:8px; outline:none; color:var(--lume-ink); background:hsl(var(--background)/.68); font:12px var(--app-font-sans); }
        .lume-field input:focus,.lume-field textarea:focus,.lume-session-edit-row input:focus { border-color:hsl(var(--primary)/.72); box-shadow:0 0 0 3px hsl(var(--primary)/.1); }
        .lume-field textarea { resize:vertical; line-height:1.5; }
        .lume-field input::placeholder,.lume-field textarea::placeholder { color:hsl(var(--muted-foreground)/.68); }
        .lume-color-options { display:flex; flex-wrap:wrap; gap:9px; }
        .lume-color-option { display:grid; justify-items:center; gap:6px; min-width:54px; padding:7px 8px; border:1px solid transparent; border-radius:9px; background:transparent; cursor:pointer; }
        .lume-color-option.selected { border-color:hsl(var(--border)); background:hsl(var(--secondary)/.62); }
        .lume-color-option > span { display:grid; place-items:center; width:28px; height:28px; border-radius:9px; }
        .lume-color-option small { color:var(--lume-dim); font-size:9px; }
        .lume-field-row { display:flex; align-items:center; justify-content:space-between; }
        .lume-session-editor { display:grid; gap:6px; }
        .lume-session-edit-row { display:flex; align-items:center; gap:7px; }
        .lume-session-edit-row input { padding:7px 9px; font-size:11px; }
        .lume-session-number { width:19px; color:var(--lume-dim); font:9px var(--app-font-mono); }
        .lume-session-edit-row .lume-icon-button { width:27px; height:27px; }
        .lume-field-pair { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
        .lume-modal-footer { display:flex; align-items:center; gap:8px; margin-top:24px; padding-top:14px; border-top:1px solid hsl(var(--border)/.7); }
        .lume-modal-spacer { flex:1; }
        .lume-delete-button { min-height:34px; padding:0 9px; color:hsl(var(--destructive)); background:transparent; }
        .lume-delete-button:hover { background:hsl(var(--destructive)/.1); }
        .lume-toast { position:fixed; z-index:60; right:24px; bottom:23px; display:flex; align-items:center; gap:8px; padding:11px 15px; border:1px solid hsl(var(--border)); border-radius:10px; color:var(--lume-ink); background:hsl(var(--popover)); box-shadow:0 12px 40px hsl(0 0% 0% / .22); font-size:11px; animation:lume-toast-in .2s ease-out both; }
        @keyframes lume-toast-in { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:translateY(0); } }
        @media (max-width:850px) { .lume-board-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } .lume-shell { padding-inline:24px; } }
        @media (max-width:600px) {
          .lume-topbar { height:55px; padding-inline:16px; }.lume-demo { max-width:128px; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:9px; }.lume-top-right { min-width:0; gap:9px; }
          .lume-shell { padding:31px 16px 25px; }.lume-heading { align-items:flex-start; flex-direction:column; margin-bottom:22px; gap:17px; }.lume-heading h1 { font-size:39px; }.lume-heading p { max-width:300px; line-height:1.55; }.lume-heading > .lume-primary { align-self:stretch; }
          .lume-toolbar { align-items:stretch; flex-direction:column; gap:11px; }.lume-search { width:100%; }.lume-usage { font-size:10px; }
          .lume-room-list { gap:24px; padding-top:21px; }.lume-room-head { align-items:flex-start; flex-direction:column; gap:8px; }.lume-room-actions { width:100%; justify-content:flex-end; }.lume-room-actions .lume-icon-button { width:24px; }.lume-board-grid { grid-template-columns:1fr; gap:8px; }.lume-board-open { min-height:142px; padding:14px 14px 12px 18px; }.lume-tile-controls { opacity:1; }.lume-tile-controls .lume-icon-button { width:26px; height:26px; }.lume-note { align-items:flex-start; font-size:9px; }.lume-note-right { white-space:nowrap; }
          .lume-kanban-shell { min-height:calc(100dvh - 55px); padding:15px 14px 20px; }.lume-board-nav { gap:6px; font-size:10px; }.lume-board-nav > .lume-text-button { padding-inline:5px; font-size:10px; }.lume-back span { max-width:98px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }.lume-board-heading { align-items:flex-start; flex-direction:column; gap:10px; margin:24px 0 17px; }.lume-board-heading h1 { font-size:31px; }.lume-board-summary { padding-left:56px; font-size:10px; }.lume-kanban { min-height:calc(100dvh - 240px); margin-right:-14px; padding-right:14px; }.lume-lane { flex-basis:82vw; width:82vw; max-width:330px; }.lume-add-lane { flex-basis:155px; }.lume-board-foot { align-items:flex-start; flex-direction:column; }.lume-board-foot > span:last-child { display:none; }
          .lume-modal { padding:19px; }.lume-modal-head h2 { font-size:23px; }.lume-field-pair { gap:8px; }.lume-field-pair .lume-field input { padding-inline:8px; }
        }
        @media (prefers-reduced-motion: reduce) { .lume-boards *, .lume-boards *:before, .lume-boards *:after { animation-duration:.01ms !important; transition-duration:.01ms !important; scroll-behavior:auto !important; } }
      `}</style>
    </main>
  );
}

type EditorValue = { name: string; note: string; due: string; owner: string; fire: string; sessions?: Session[] };
function EditorModal({ modal, rooms, onClose, onSave, onDelete }: {
  modal: Exclude<Modal, null>; rooms: Room[]; onClose: () => void;
  onSave: (value: EditorValue) => void; onDelete: (kind: 'board' | 'card', id: string) => void;
}) {
  const room = rooms.find((item) => item.id === modal.roomId);
  const board = room?.boards.find((item) => item.id === ('boardId' in modal ? modal.boardId : undefined));
  const card = modal.type === 'card' ? board?.sessions.find((session) => session.id === modal.sessionId)?.cards.find((item) => item.id === modal.cardId) : undefined;
  const [name, setName] = useState(modal.type === 'room' ? (modal.roomId ? room?.name ?? '' : '') : modal.type === 'board' ? board?.name ?? '' : card?.title ?? '');
  const [note, setNote] = useState(card?.note ?? '');
  const [due, setDue] = useState(card?.due ?? '');
  const [owner, setOwner] = useState(card?.owner ?? '');
  const [fire, setFire] = useState(board?.fire ?? fireColors[0].color);
  const [sessions, setSessions] = useState<Session[]>(board?.sessions ?? []);
  const isBoard = modal.type === 'board';
  const isCard = modal.type === 'card';
  const canAddSession = sessions.length < 10;
  const editSession = (id: string, value: string) => setSessions((prev) => prev.map((session) => session.id === id ? { ...session, name: value } : session));
  return (
    <div className="lume-modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="lume-modal" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onSave({ name: name.trim(), note: note.trim(), due: due.trim(), owner: owner.trim(), fire, sessions }); }}>
        <header className="lume-modal-head"><div><div className="eyebrow">{modal.type === 'room' ? 'Organização' : isBoard ? (board ? 'Personalizar quadro' : 'Novo quadro') : (card ? 'Compromisso' : 'Novo compromisso')}</div><h2 className="font-display">{modal.type === 'room' ? (modal.roomId ? 'Editar sala' : 'Nova sala') : isBoard ? (board ? 'A chama do quadro' : 'Dar forma ao quadro') : (card ? 'Editar cartão' : 'Novo cartão')}</h2></div><button type="button" className="lume-icon-button close-modal" onClick={onClose} aria-label="Fechar"><X size={17} /></button></header>
        {modal.type === 'room' && <label className="lume-field"><span>Nome da sala</span><input autoFocus maxLength={36} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Estudos" required /><small>Um nome para reunir quadros que caminham juntos.</small></label>}
        {isBoard && <>
          <label className="lume-field"><span>Nome do quadro</span><input autoFocus maxLength={50} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Próximos passos" required /></label>
          <div className="lume-field"><span>Cor da chama</span><div className="lume-color-options">{fireColors.map((item) => <button type="button" key={item.name} className={`lume-color-option ${fire === item.color ? 'selected' : ''}`} onClick={() => setFire(item.color)} aria-pressed={fire === item.color} aria-label={`Chama ${item.name}`}><span style={{ background: item.color, color: item.ink }}><Flame size={14} fill="currentColor" /></span><small>{item.name}</small></button>)}</div><small>A chama identifica o quadro. O texto mantém contraste em qualquer cor.</small></div>
          {board && <div className="lume-field"><div className="lume-field-row"><span>Sessões <small>({sessions.length}/10)</small></span>{canAddSession && <button type="button" className="lume-text-button" onClick={() => setSessions((prev) => [...prev, { id: uid(), name: `Nova sessão ${prev.length + 1}`, cards: [] }])}><Plus size={13} /> Adicionar</button>}</div>
            <div className="lume-session-editor">{sessions.map((session, index) => <div className="lume-session-edit-row" key={session.id}><span className="lume-session-number">{String(index + 1).padStart(2, '0')}</span><input aria-label={`Nome da sessão ${index + 1}`} value={session.name} maxLength={32} onChange={(event) => editSession(session.id, event.target.value)} /><button type="button" className="lume-icon-button" aria-label={`Remover sessão ${session.name}`} title={session.cards.length ? 'Mova os cartões antes de remover esta sessão' : undefined} disabled={sessions.length <= 1 || session.cards.length > 0} onClick={() => setSessions((prev) => prev.filter((item) => item.id !== session.id))}><Trash2 size={14} /></button></div>)}</div>
            <small>Até 10 sessões. Para remover uma sessão, mova os cartões antes.</small>
          </div>}
        </>}
        {isCard && <>
          <label className="lume-field"><span>O que você quer fazer?</span><input autoFocus maxLength={90} value={name} onChange={(event) => setName(event.target.value)} placeholder="Escreva um próximo passo" required /></label>
          <label className="lume-field"><span>Uma nota para lembrar <small>opcional</small></span><textarea maxLength={160} rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Contexto, ideia ou intenção..." /></label>
          <div className="lume-field-pair"><label className="lume-field"><span>Quando</span><input value={due} onChange={(event) => setDue(event.target.value)} placeholder="Ex.: sexta" /></label><label className="lume-field"><span>Com quem</span><input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="Ex.: Eu" /></label></div>
        </>}
        <footer className="lume-modal-footer">
          {(modal.type === 'board' && board || modal.type === 'card' && card) && <button type="button" className="lume-delete-button" onClick={() => onDelete(isCard ? 'card' : 'board', isCard ? card!.id : board!.id)}><Trash2 size={14} /> Remover</button>}
          <span className="lume-modal-spacer" /><button type="button" className="lume-secondary" onClick={onClose}>Cancelar</button><button type="submit" className="lume-primary"><Check size={15} /> Salvar</button>
        </footer>
      </form>
    </div>
  );
}
