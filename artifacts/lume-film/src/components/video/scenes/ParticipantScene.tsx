import { motion } from 'framer-motion';
import { EASE, Eyebrow, Words } from '../parts';

export function ParticipantScene() {
  return (
    <motion.div className="absolute inset-0"
      initial={{ scale: 0.8, opacity: 0, x: '-10vw' }} animate={{ scale: 1, opacity: 1, x: 0 }} transition={{ duration: 0.7, ease: EASE }}
      exit={{ x: '-30vw', opacity: 0, transition: { duration: 0.6, ease: [0.7, 0, 0.3, 1] } }}>
      <div className="absolute" style={{ left: '6vw', top: '14vh', width: '34vw' }}>
        <Eyebrow delay={0.3}>Iluminados</Eyebrow>
        <div className="serif" style={{ fontSize: '7vmin', lineHeight: 1.05, marginTop: '1.4vmin' }}>
          <Words words={['Pessoas,', 'contratos', 'e']} delay={0.4} />
          <Words words={[{ t: 'histórico.', em: true }]} delay={0.75} />
        </div>
        <motion.p style={{ fontSize: '2.3vmin', color: 'var(--muted)', marginTop: '3vmin', lineHeight: 1.45 }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2, duration: 0.6 }}>
          Ficha, objetivo, ponto A e ponto B. Cada matrícula guarda o snapshot da oferta contratada.
        </motion.p>
        <div className="mono" style={{ fontSize: '1.5vmin', color: 'var(--muted)', marginTop: '3vmin' }}>pessoas e registros fictícios de demonstração</div>
      </div>

      {/* participant card */}
      <motion.div className="panel absolute" style={{ left: '46vw', top: '11vh', width: '48vw', padding: '3.4vmin' }}
        initial={{ opacity: 0, y: '6vh' }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25, duration: 0.8, ease: EASE }}>
        <div className="flex items-center" style={{ gap: '2vmin' }}>
          <div className="serif flex items-center justify-center rounded-full" style={{ width: '8vmin', height: '8vmin', background: '#2a2520', color: 'var(--gold)', fontSize: '3.4vmin' }}>MC</div>
          <div>
            <div className="serif" style={{ fontSize: '4vmin' }}>Marina Coutinho</div>
            <div className="mono" style={{ fontSize: '1.5vmin', color: 'var(--muted)' }}>ficha #0214 · ativa</div>
          </div>
          <span className="mono" style={{ marginLeft: 'auto', fontSize: '1.6vmin', padding: '0.6vmin 1.6vmin', borderRadius: 99, border: '1px solid var(--silver)', color: 'var(--silver)' }}>CÍRCULO</span>
        </div>
        <div className="flex items-stretch" style={{ gap: '2vmin', marginTop: '3vmin' }}>
          <div style={{ flex: 1, border: '1px solid var(--line)', borderRadius: '1.2vmin', padding: '2vmin' }}>
            <div className="eyebrow" style={{ fontSize: '1.3vmin' }}>Ponto A · hoje</div>
            <div style={{ fontSize: '2.1vmin', marginTop: '0.8vmin' }}>Agenda caótica, vendas sem processo.</div>
          </div>
          <svg viewBox="0 0 40 20" style={{ width: '6vmin', alignSelf: 'center' }}>
            <motion.path d="M2 10 H34 M28 4 L35 10 L28 16" fill="none" stroke="var(--ember)" strokeWidth={2.2} strokeLinecap="round"
              initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 1.1, duration: 0.7, ease: EASE }} />
          </svg>
          <motion.div style={{ flex: 1, border: '1px solid rgba(242,162,58,.45)', borderRadius: '1.2vmin', padding: '2vmin', background: 'rgba(242,162,58,.06)' }}
            initial={{ opacity: 0.2 }} animate={{ opacity: 1 }} transition={{ delay: 1.6, duration: 0.5 }}>
            <div className="eyebrow" style={{ fontSize: '1.3vmin', color: 'var(--amber)' }}>Ponto B · destino</div>
            <div style={{ fontSize: '2.1vmin', marginTop: '0.8vmin' }}>Rotina clara e um funil que ela entende.</div>
          </motion.div>
        </div>
      </motion.div>

      {/* catalog -> snapshot */}
      <div className="absolute flex items-center" style={{ left: '46vw', top: '62vh', gap: '2vmin' }}>
        <motion.div className="panel mono" style={{ padding: '2vmin 2.6vmin', fontSize: '1.9vmin' }}
          initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2.0, duration: 0.5, ease: EASE }}>
          <div style={{ color: 'var(--muted)', fontSize: '1.4vmin' }}>CATÁLOGO</div>Círculo · descrição v3
        </motion.div>
        <motion.div style={{ height: 2, width: '6vw', background: 'var(--amber)', transformOrigin: 'left' }}
          initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 2.4, duration: 0.5, ease: EASE }} />
        <motion.div className="panel mono" style={{ padding: '2vmin 2.6vmin', fontSize: '1.9vmin', borderColor: 'var(--amber)' }}
          initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 2.8, type: 'spring', stiffness: 220, damping: 16 }}>
          <div style={{ color: 'var(--amber)', fontSize: '1.4vmin' }}>SNAPSHOT DA MATRÍCULA · TRAVADO</div>12 semanas · 12 individuais
        </motion.div>
      </div>
      <motion.div className="serif" style={{ position: 'absolute', left: '46vw', top: '80vh', fontSize: '2.6vmin', fontStyle: 'italic', color: 'var(--gold)' }}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 3.3, duration: 0.6 }}>
        Editar o catálogo não reescreve o contrato.
      </motion.div>
    </motion.div>
  );
}
