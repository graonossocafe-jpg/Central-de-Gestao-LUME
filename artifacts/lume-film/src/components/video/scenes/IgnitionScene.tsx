import { motion } from 'framer-motion';
import { EASE, Flame, Words } from '../parts';

export function IgnitionScene() {
  return (
    <motion.div className="absolute inset-0 flex flex-col items-center justify-center"
      initial={{ opacity: 1 }} animate={{ opacity: 1 }}
      exit={{ scale: 3.2, opacity: 0, filter: 'blur(14px)', transition: { duration: 0.7, ease: [0.7, 0, 0.9, 0.4] } }}
      style={{ transformOrigin: '50% 38%' }}>
      {/* ember rising */}
      <motion.div className="absolute rounded-full"
        style={{ width: '1.4vmin', height: '1.4vmin', background: 'var(--amber)', left: 'calc(50% - 0.7vmin)', top: '38%' }}
        initial={{ y: '40vmin', opacity: 0, scale: 0.6 }}
        animate={{ y: ['40vmin', '0vmin', '0vmin'], opacity: [0, 1, 0], scale: [0.6, 1, 3] }}
        transition={{ duration: 1.7, times: [0, 0.75, 1], ease: 'easeOut', delay: 0.2 }} />
      {/* glow */}
      <motion.div className="absolute rounded-full"
        style={{ width: '70vmin', height: '70vmin', top: '3%', background: 'radial-gradient(circle, rgba(243,123,32,.28), transparent 62%)' }}
        initial={{ opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 1.4, duration: 1.6, ease: EASE }} />
      <motion.div initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 1.6, type: 'spring', stiffness: 160, damping: 14 }} style={{ transformOrigin: '50% 90%', marginTop: '-6vmin' }}>
        <Flame size="22vmin" />
      </motion.div>
      <div className="serif text-center" style={{ fontSize: '7.2vmin', lineHeight: 1.1, marginTop: '4vmin' }}>
        <div><Words words={['Toda', 'jornada']} delay={2.2} /></div>
        <div><Words words={['começa', 'com', 'uma', { t: 'intenção.', em: true }]} delay={2.9} /></div>
      </div>
    </motion.div>
  );
}
