import { useRef, useState, type CSSProperties } from 'react';
import { playLuaChime } from '@/lib/lua-sound';
import { cn } from '@/lib/utils';

const sparks = [
  { x: '22%', y: '70%', size: 4, dx: '-18px', delay: '0s' },
  { x: '74%', y: '66%', size: 3, dx: '14px', delay: '1.1s' },
  { x: '48%', y: '82%', size: 5, dx: '4px', delay: '2.2s' },
  { x: '32%', y: '58%', size: 3, dx: '-10px', delay: '3.1s' },
  { x: '64%', y: '78%', size: 4, dx: '20px', delay: '3.9s' },
  { x: '56%', y: '60%', size: 3, dx: '-6px', delay: '4.6s' },
];

/**
 * The live Lua orb: breathes, turns and lets sparks rise. `energy` (0 to 3, the floor items done today)
 * makes the glow stronger, so each small win is visible. `listening` makes it pulse faster.
 */
export function LiveOrb({ energy = 0, size = 200, listening = false, calm = false, onClick, label = 'Falar com a Lua', className }: {
  energy?: number;
  size?: number;
  listening?: boolean;
  calm?: boolean;
  onClick?: () => void;
  label?: string;
  className?: string;
}) {
  const level = Math.max(0, Math.min(3, energy));
  const [tapped, setTapped] = useState(false);
  const tapTimer = useRef<number | null>(null);
  const tap = () => {
    playLuaChime('open');
    setTapped(false);
    window.requestAnimationFrame(() => setTapped(true));
    if (tapTimer.current) window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => setTapped(false), 700);
    onClick?.();
  };
  const style = {
    width: size,
    height: size,
    '--orb-aura': (0.35 + level * 0.2).toFixed(2),
    '--orb-glow': `${40 + level * 22}px`,
  } as CSSProperties;
  const content = (
    <>
      <span className="live-orb-aura" aria-hidden="true" />
      {!calm && sparks.map((spark, index) => (
        <span key={index} className="live-orb-spark" aria-hidden="true" style={{
          left: spark.x, top: spark.y, width: spark.size, height: spark.size,
          animationDelay: spark.delay, '--dx': spark.dx,
        } as CSSProperties} />
      ))}
      <span className="live-orb-halo" aria-hidden="true" />
      <span className="live-orb-halo live-orb-halo-late" aria-hidden="true" />
      <span className="live-orb-core" aria-hidden="true"><span className="live-orb-swirl" /></span>
    </>
  );
  const classes = cn('live-orb', listening && 'live-orb-listening', calm && 'live-orb-calm', tapped && 'live-orb-tap', className);
  if (!onClick) return <span className={classes} style={style} aria-hidden="true">{content}</span>;
  return (
    <button type="button" className={classes} style={style} onClick={tap} aria-label={label} data-testid="button-live-orb">
      {content}
    </button>
  );
}
