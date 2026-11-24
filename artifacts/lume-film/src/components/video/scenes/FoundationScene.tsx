import { motion } from 'framer-motion';
import { EASE, Eyebrow, Flame } from '../parts';

const stats = [['Iluminados ativos', '14'], ['Encontros na semana', '6'], ['Tarefas abertas', '23'], ['Pedem contato', '3']];

function Line({ d, delay }: { d: string; delay: number }) {
  return (
    <motion.path d={d} fill="none" stroke="var(--amber)" strokeWidth={0.25} strokeDasharray="0.8 0.6"
      initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }} transition={{ delay, duration: 0.9, ease: EASE }} />
  );
}

export function FoundationScene() {
  return (
    <motion.div className="absolute inset-0"
      initial={{ y: '100%' }} animate={{ y: 0 }} transition={{ duration: 0.7, ease: [0.7, 0, 0.3, 1] }}
      exit={{ scale: 1.6, x: '22vw', opacity: 0, filter: 'blur(10px)', transition: { duration: 0.6, ease: [0.7, 0, 0.9, 0.4] } }}
      style={{ background: 'var(--graphite)' }}>
      <div className="absolute" style={{ left: '6vw', top: '7vh' }}>
        <Eyebrow delay={0.5}>Fundação compartilhada</Eyebrow>
        <motion.div className="serif" style={{ fontSize: '6vmin', marginTop: '1vmin' }} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6, duration: 0.7, ease: EASE }}>
          Uma base. <span style={{ fontStyle: 'italic', color: 'var(--amber)' }}>Duas telas.</span>
        </motion.div>
      </div>

      <svg className="absolute inset-0" viewBox="0 0 100 56.25" preserveAspectRatio="none" style={{ width: '100%', height: '100%' }}>
        <Line d="M52 33 C58 33 60 34 64.5 34" delay={1.4} />
        <Line d="M72 34 C76 34 78 34 81 34" delay={1.6} />
      </svg>

      {/* web browser */}
      <motion.div className="panel absolute overflow-hidden" style={{ left: '6vw', top: '28vh', width: '46vw', height: '58vh' }}
        initial={{ opacity: 0, x: '-6vw', rotateY: 12 }} animate={{ opacity: 1, x: 0, rotateY: 0 }} transition={{ delay: 0.5, duration: 0.9, ease: EASE }}>
        <div className="flex items-center" style={{ gap: '0.8vmin', padding: '1.4vmin 2vmin', borderBottom: '1px solid var(--line)' }}>
          {[0, 1, 2].map((i) => <span key={i} className="rounded-full" style={{ width: '1.1vmin', height: '1.1vmin', background: '#3a352f' }} />)}
          <span className="mono" style={{ fontSize: '1.5vmin', color: 'var(--muted)', marginLeft: '2vmin' }}>central lume · web</span>
        </div>
        <div style={{ padding: '3vmin' }}>
          <div className="eyebrow" style={{ fontSize: '1.4vmin' }}>Visão da equipe</div>
          <div className="serif" style={{ fontSize: '4.6vmin', marginTop: '0.6vmin' }}>Bom dia, <i style={{ color: 'var(--amber)' }}>Marina</i>.</div>
          <div className="grid grid-cols-2" style={{ gap: '1.4vmin', marginTop: '2.4vmin' }}>
            {stats.map(([l, v], i) => (
              <motion.div key={l} style={{ border: '1px solid var(--line)', borderRadius: '1.2vmin', padding: '1.6vmin 2vmin', background: '#151311' }}
                initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.0 + i * 0.12, duration: 0.5, ease: EASE }}>
                <div className="eyebrow" style={{ fontSize: '1.3vmin' }}>{l}</div>
                <div className="serif" style={{ fontSize: '5vmin', color: i === 3 ? 'var(--ember)' : 'var(--text)' }}>{v}</div>
              </motion.div>
            ))}
          </div>
        </div>
      </motion.div>

      {/* API node */}
      <motion.div className="absolute flex flex-col items-center" style={{ left: '64.5vw', top: '48vh', width: '7.5vw' }}
        initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 1.2, type: 'spring', stiffness: 200, damping: 15 }}>
        <motion.div className="rounded-full flex items-center justify-center" style={{ width: '9vmin', height: '9vmin', border: '1px solid var(--amber)', background: 'rgba(243,123,32,.12)' }}
          animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 0.71 * 2 }}>
          <Flame size="5vmin" />
        </motion.div>
        <div className="mono" style={{ fontSize: '1.5vmin', color: 'var(--amber)', marginTop: '1vmin', letterSpacing: '.1em' }}>API ÚNICA</div>
      </motion.div>

      {/* phone */}
      <motion.div className="absolute overflow-hidden" style={{ left: '81vw', top: '20vh', width: '14vw', height: '64vh', borderRadius: '3vmin', border: '0.5vmin solid #2a2622', background: '#161412', padding: '2.4vmin 1.8vmin' }}
        initial={{ opacity: 0, y: '10vh' }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.8, duration: 0.9, ease: EASE }}>
        <div className="eyebrow" style={{ fontSize: '1.2vmin' }}>Hoje com a Lua</div>
        <div className="serif" style={{ fontSize: '3vmin', lineHeight: 1.1, marginTop: '0.8vmin' }}>Um passo de cada vez.</div>
        {['Revisar ponto B', 'Ligar para Rafael', 'Preparar encontro'].map((t, i) => (
          <motion.div key={t} className="flex items-center" style={{ gap: '1vmin', marginTop: '1.4vmin', padding: '1.2vmin', border: '1px solid var(--line)', borderRadius: '1vmin' }}
            initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 1.6 + i * 0.15, duration: 0.5 }}>
            <span className="rounded-full" style={{ width: '1.6vmin', height: '1.6vmin', border: '1.5px solid var(--ember)', flexShrink: 0 }} />
            <span style={{ fontSize: '1.6vmin' }}>{t}</span>
          </motion.div>
        ))}
      </motion.div>

      <motion.div className="absolute mono flex" style={{ left: '6vw', bottom: '5vh', gap: '3vw', fontSize: '2vmin', color: 'var(--text)' }}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 2.2, duration: 0.6 }}>
        {['mesma identidade', 'mesma API', 'mesmos dados'].map((t, i) => (
          <motion.span key={t} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2.2 + i * 0.2 }}>
            <span style={{ color: 'var(--ember)' }}>● </span>{t}
          </motion.span>
        ))}
        <motion.span style={{ color: 'var(--muted)' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 2.9 }}>— o app traz uma interface menor que a web</motion.span>
      </motion.div>
    </motion.div>
  );
}
