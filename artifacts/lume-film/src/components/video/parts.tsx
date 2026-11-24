import { motion } from 'framer-motion';
import type { CSSProperties, ReactNode } from 'react';

export const EASE = [0.2, 0.8, 0.2, 1] as const;

export function Flame({ size, style, lit = true }: { size: string; style?: CSSProperties; lit?: boolean }) {
  return (
    <svg viewBox="8 4 48 56" style={{ width: size, height: size, overflow: 'visible', ...style }}>
      <defs>
        <linearGradient id="lf" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#E8641E" />
          <stop offset=".6" stopColor="#F2A23A" />
          <stop offset="1" stopColor="#E9C77B" />
        </linearGradient>
      </defs>
      <g className={lit ? 'flicker' : undefined}>
        <path d="M32 8c3 9 14 15 14 29a14 14 0 0 1-28 0c0-7 4-11 7-14 0 5 2 8 5 9-2-9 0-17 2-24z"
          fill={lit ? 'url(#lf)' : 'none'} stroke={lit ? 'none' : '#F2A23A'} strokeWidth={lit ? 0 : 1.2} />
        {lit && <path d="M32 33c2 4 6 6 6 11a6 6 0 0 1-12 0c0-4 3-6 6-11z" fill="#1a1411" opacity=".55" />}
      </g>
    </svg>
  );
}

/** Word-by-word kinetic serif line. Wrap emphasis words in {em:true}. */
export function Words({ words, delay = 0, step = 0.11, style }: {
  words: Array<string | { t: string; em?: boolean }>; delay?: number; step?: number; style?: CSSProperties;
}) {
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', columnGap: '0.26em', ...style }}>
      {words.map((w, i) => {
        const t = typeof w === 'string' ? w : w.t;
        const em = typeof w !== 'string' && w.em;
        return (
          <span key={i} style={{ overflow: 'hidden', display: 'inline-block', paddingBottom: '0.12em', marginBottom: '-0.12em' }}>
            <motion.span
              style={{ display: 'inline-block', fontStyle: em ? 'italic' : undefined, color: em ? 'var(--amber)' : undefined }}
              initial={{ y: '110%', opacity: 0 }}
              animate={{ y: '0%', opacity: 1 }}
              transition={{ delay: delay + i * step, duration: 0.7, ease: EASE }}
            >{t}</motion.span>
          </span>
        );
      })}
    </span>
  );
}

export function Eyebrow({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: CSSProperties }) {
  return (
    <motion.div className="eyebrow" style={style} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }}
      transition={{ delay, duration: 0.5, ease: EASE }}>{children}</motion.div>
  );
}

export const sceneExit = { opacity: 0, scale: 1.08, filter: 'blur(10px)', transition: { duration: 0.55, ease: EASE } };
