import { motion } from 'framer-motion';
import { EASE, Eyebrow, Flame, Words } from '../parts';

export function NameScene() {
  return (
    <motion.div className="absolute inset-0 flex items-center" style={{ paddingInline: '9vw' }}
      initial={{ opacity: 0, scale: 1.25, filter: 'blur(12px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
      transition={{ duration: 0.9, ease: EASE }}
      exit={{ y: '-100%', opacity: 0.2, transition: { duration: 0.7, ease: [0.7, 0, 0.3, 1] } }}>
      <div className="absolute rounded-full" style={{ width: '90vmin', height: '90vmin', right: '-20vmin', top: '-30vmin', background: 'radial-gradient(circle, rgba(243,123,32,.16), transparent 60%)' }} />
      <div>
        <Eyebrow delay={0.4}>Central LUME · desenvolvimento e mentoria</Eyebrow>
        <div className="flex items-end" style={{ gap: '3vmin', marginTop: '2vmin' }}>
          <motion.div initial={{ opacity: 0, y: '6vmin' }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15, duration: 0.8, ease: EASE }}>
            <Flame size="20vmin" />
          </motion.div>
          <div className="serif" style={{ fontSize: '27vmin', lineHeight: 0.82, fontWeight: 300, letterSpacing: '-0.04em', display: 'flex' }}>
            {'LUME'.split('').map((c, i) => (
              <span key={i} style={{ overflow: 'hidden', display: 'inline-block' }}>
                <motion.span style={{ display: 'inline-block' }} initial={{ y: '100%' }} animate={{ y: 0 }}
                  transition={{ delay: 0.25 + i * 0.09, duration: 0.9, ease: EASE }}>{c}</motion.span>
              </span>
            ))}
          </div>
        </div>
        <motion.div style={{ height: 2, marginTop: '3.4vmin', width: '74vw', transformOrigin: 'left', background: 'linear-gradient(90deg, var(--ember), var(--amber), transparent)' }}
          initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.9, duration: 1.3, ease: EASE }} />
        <div className="serif" style={{ fontSize: '5.6vmin', marginTop: '3vmin' }}>
          <Words words={['cada', 'iluminado', 'sai', 'da', 'intenção', 'para', 'a', { t: 'ação.', em: true }]} delay={1.5} step={0.12} />
        </div>
      </div>
    </motion.div>
  );
}
