import { useEffect, useRef, type ComponentType } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { VideoCanvas, VideoPausedContext, type VideoAspectRatio, useVideoPlayer } from '@/lib/video';
import { IgnitionScene } from './scenes/IgnitionScene';
import { NameScene } from './scenes/NameScene';
import { FoundationScene } from './scenes/FoundationScene';
import { ParticipantScene } from './scenes/ParticipantScene';
import { TasksScene } from './scenes/TasksScene';
import { LockupScene } from './scenes/LockupScene';

export const SCENE_DURATIONS = {
  ignition: 5750,
  name: 4300,
  foundation: 4250,
  participant: 5000,
  tasks: 5600,
  lockup: 5100,
};

const VIDEO_ASPECT_RATIO: VideoAspectRatio = '16:9';

const SCENE_COMPONENTS: Record<string, ComponentType> = {
  ignition: IgnitionScene,
  name: NameScene,
  foundation: FoundationScene,
  participant: ParticipantScene,
  tasks: TasksScene,
  lockup: LockupScene,
};

const SCENE_START_SEC: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let ms = 0;
  for (const [k, d] of Object.entries(SCENE_DURATIONS)) { out[k] = ms / 1000; ms += d; }
  return out;
})();

// Persistent ember-glow position per scene index (owned only here).
const GLOW = [
  { x: '50%', y: '40%', o: 0.5 }, { x: '78%', y: '20%', o: 0.7 }, { x: '68%', y: '55%', o: 0.45 },
  { x: '25%', y: '70%', o: 0.4 }, { x: '85%', y: '40%', o: 0.4 }, { x: '50%', y: '45%', o: 0.8 },
];

const AUDIO_SEEK_EPSILON_SEC = 0.18;

export default function VideoTemplate({
  durations = SCENE_DURATIONS,
  loop = true,
  paused = false,
  muted = false,
  onSceneChange,
}: {
  durations?: Record<string, number>;
  loop?: boolean;
  paused?: boolean;
  muted?: boolean;
  onSceneChange?: (sceneKey: string) => void;
} = {}) {
  const { currentSceneKey } = useVideoPlayer({ durations, loop, paused });
  useEffect(() => { onSceneChange?.(currentSceneKey); }, [currentSceneKey, onSceneChange]);
  const baseSceneKey = currentSceneKey.replace(/_r[12]$/, '');
  const sceneIndex = Math.max(0, Object.keys(SCENE_DURATIONS).indexOf(baseSceneKey));
  const SceneComponent = SCENE_COMPONENTS[baseSceneKey];
  const glow = GLOW[sceneIndex];

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lastSceneKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 0.5;
    if (paused) { audio.pause(); return; }
    if (lastSceneKeyRef.current !== currentSceneKey) {
      lastSceneKeyRef.current = currentSceneKey;
      const t = SCENE_START_SEC[baseSceneKey] ?? 0;
      if (Math.abs(audio.currentTime - t) > AUDIO_SEEK_EPSILON_SEC) audio.currentTime = t;
    }
    audio.play().catch(() => {});
  }, [currentSceneKey, baseSceneKey, muted, paused]);

  return (
    <VideoPausedContext.Provider value={paused}>
      <VideoCanvas aspectRatio={VIDEO_ASPECT_RATIO} className="grain" style={{ backgroundColor: 'var(--graphite)', color: 'var(--text)' }}>
        <motion.div className="absolute rounded-full pointer-events-none"
          style={{ width: '110vmin', height: '110vmin', marginLeft: '-55vmin', marginTop: '-55vmin', background: 'radial-gradient(circle, rgba(243,123,32,.13), transparent 60%)' }}
          animate={{ left: glow.x, top: glow.y, opacity: glow.o }} transition={{ duration: 1.6, ease: [0.2, 0.8, 0.2, 1] }} />
        <AnimatePresence mode="popLayout">
          {SceneComponent && <SceneComponent key={currentSceneKey} />}
        </AnimatePresence>
        <audio ref={audioRef} src={`${import.meta.env.BASE_URL}audio/bg_music.mp3`} preload="auto" autoPlay muted={muted} />
      </VideoCanvas>
    </VideoPausedContext.Provider>
  );
}
