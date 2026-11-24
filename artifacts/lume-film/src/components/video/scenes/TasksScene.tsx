import { useState } from 'react';
import { motion } from 'framer-motion';
import { useSceneTimer } from '@/lib/video';
import { EASE, Eyebrow, Words } from '../parts';

const COLS = ['A fazer', 'Em andamento', 'Feito'];
const others: Array<[number, string, string]> = [
  [0, 'Ligar para Rafael', 'contato'], [0, 'Enviar material do encontro', 'média'],
  [1, 'Mapear rotina da semana', 'alta'], [2, 'Confirmar matrícula', 'feito'],
];

export function TasksScene() {
  const [col, setCol] = useState(0);
  const [sessions, setSessions] = useState(4);
  useSceneTimer([
    { time: 1500, callback: () => setCol(1) },
    { time: 2700, callback: () => setCol(2) },
    { time: 3300, callback: () => setSessions(5) },
  ]);
  return (
    <motion.div className="absolute inset-0"
      initial={{ x: '30vw', opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: 0.6, ease: EASE }}
      exit={{ scale: 0.15, opacity: 0, transition: { duration: 0.6, ease: [0.7, 0, 0.9, 0.4] } }}>
      <div className="absolute" style={{ left: '6vw', top: '7vh' }}>
        <Eyebrow delay={0.2}>Quadro · contatos · agenda interna</Eyebrow>
        <div className="serif" style={{ fontSize: '6.4vmin', marginTop: '1vmin' }}>
          <Words words={['Tarefas,', 'contatos', 'e', { t: 'encontros.', em: true }]} delay={0.3} />
        </div>
      </div>
      <div className="absolute grid grid-cols-3" style={{ left: '6vw', top: '30vh', width: '60vw', gap: '1.6vw' }}>
        {COLS.map((c, ci) => (
          <motion.div key={c} style={{ border: '1px solid var(--line)', borderRadius: '1.4vmin', padding: '1.6vmin', minHeight: '54vh', background: '#171512' }}
            initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 + ci * 0.1, duration: 0.5, ease: EASE }}>
            <div className="eyebrow" style={{ fontSize: '1.4vmin', marginBottom: '1.4vmin' }}>{c}</div>
            {col === ci && (
              <motion.div layoutId="hero-task" transition={{ type: 'spring', stiffness: 170, damping: 20 }}
                style={{ padding: '1.6vmin', borderRadius: '1vmin', border: '1px solid var(--ember)', background: ci === 2 ? 'rgba(242,162,58,.12)' : '#221d18', marginBottom: '1.2vmin' }}>
                <div style={{ fontSize: '2vmin', fontWeight: 600 }}>Revisar ponto B com Marina</div>
                <div className="mono" style={{ fontSize: '1.3vmin', color: ci === 2 ? 'var(--amber)' : 'var(--ember)', marginTop: '0.6vmin' }}>
                  {ci === 2 ? 'concluída ✓' : 'alta · prazo sex'}
                </div>
              </motion.div>
            )}
            {others.filter(([o]) => o === ci).map(([, t, m]) => (
              <div key={t} style={{ padding: '1.6vmin', borderRadius: '1vmin', border: '1px solid var(--line)', marginBottom: '1.2vmin' }}>
                <div style={{ fontSize: '1.9vmin' }}>{t}</div>
                <div className="mono" style={{ fontSize: '1.3vmin', color: 'var(--muted)', marginTop: '0.6vmin' }}>{m}</div>
              </div>
            ))}
          </motion.div>
        ))}
      </div>
      <motion.div className="panel absolute" style={{ left: '70vw', top: '30vh', width: '24vw', padding: '3vmin' }}
        initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.7, duration: 0.6, ease: EASE }}>
        <div className="mono" style={{ fontSize: '1.6vmin', color: 'var(--amber)' }}>QUI · 14:30</div>
        <div className="serif" style={{ fontSize: '3.2vmin', marginTop: '0.8vmin' }}>Individual com Marina</div>
        <div style={{ fontSize: '1.8vmin', color: 'var(--muted)' }}>50 min · encontro interno</div>
        <div style={{ height: 1, background: 'var(--line)', margin: '2.4vmin 0' }} />
        <div className="eyebrow" style={{ fontSize: '1.3vmin' }}>Individuais realizadas</div>
        <div className="serif flex items-baseline" style={{ fontSize: '9vmin', lineHeight: 1 }}>
          <motion.span key={sessions} initial={{ y: '-40%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.4, ease: EASE }}
            style={{ color: sessions === 5 ? 'var(--amber)' : 'var(--text)' }}>{sessions}</motion.span>
          <span style={{ color: 'var(--muted)', fontSize: '5vmin' }}>/12</span>
        </div>
        <div className="mono" style={{ fontSize: '1.3vmin', color: 'var(--muted)', marginTop: '1vmin' }}>só individual realizado consome crédito</div>
      </motion.div>
    </motion.div>
  );
}
