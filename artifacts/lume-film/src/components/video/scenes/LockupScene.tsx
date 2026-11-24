import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useSceneTimer } from '@/lib/video';
import { EASE, Flame, Words } from '../parts';

const PENDING = ['Lua IA', 'Game', 'Comunidade', 'Google Agenda'];

export function LockupScene() {
  const [phase, setPhase] = useState(0);
  useSceneTimer([{ time: 2400, callback: () => setPhase(1) }]);
  return (
    <motion.div className="absolute inset-0 flex items-center justify-center"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.5 } }}>
      <AnimatePresence mode="wait">
        {phase === 0 ? (
          <motion.div key="road" className="text-center" exit={{ opacity: 0, scale: 0.9, filter: 'blur(8px)', transition: { duration: 0.45 } }}>
            <div className="serif" style={{ fontSize: '6vmin' }}><Words words={['Fundação', 'acesa.', { t: 'O resto,', em: true }, 'em', 'construção.']} delay={0.1} step={0.1} /></div>
            <div className="flex justify-center" style={{ gap: '4vw', marginTop: '5vmin' }}>
              {PENDING.map((p, i) => (
                <motion.div key={p} className="flex flex-col items-center" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7 + i * 0.12, duration: 0.5, ease: EASE }}>
                  <Flame size="5vmin" lit={false} />
                  <div className="serif outlined" style={{ fontSize: '5vmin', marginTop: '1vmin' }}>{p}</div>
                </motion.div>
              ))}
            </div>
            <div className="mono" style={{ fontSize: '1.7vmin', color: 'var(--muted)', marginTop: '4vmin', letterSpacing: '.2em' }}>MÓDULOS PLANEJADOS · AINDA NÃO LIBERADOS</div>
          </motion.div>
        ) : (
          <motion.div key="lock" className="flex flex-col items-center"
            initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.8, ease: EASE }}>
            <div className="absolute rounded-full" style={{ width: '80vmin', height: '80vmin', background: 'radial-gradient(circle, rgba(243,123,32,.2), transparent 60%)', top: '50%', left: '50%', transform: 'translate(-50%,-58%)' }} />
            <Flame size="18vmin" />
            <div className="serif" style={{ fontSize: '16vmin', fontWeight: 300, letterSpacing: '-0.04em', lineHeight: 1, marginTop: '1vmin' }}>LUME</div>
            <div className="serif" style={{ fontSize: '4.4vmin', marginTop: '1.4vmin' }}>
              <Words words={['da', 'intenção', 'à', { t: 'ação.', em: true }]} delay={0.4} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
