import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles, Check } from 'lucide-react';

export interface WelcomeDetail {
  name: string;
  isNew: boolean;
}

const EVENT = 'tahqiq:welcome';

// Call after a successful sign-in to show the welcome celebration
export const celebrateWelcome = (detail: WelcomeDetail) => {
  window.dispatchEvent(new CustomEvent<WelcomeDetail>(EVENT, { detail }));
};

const COLORS = ['#C6A861', '#E9D9A6', '#0f172a', '#ffffff', '#8C7335', '#F5E6B8'];

const Confetti: React.FC = () => {
  const pieces = useMemo(
    () =>
      Array.from({ length: 90 }, (_, i) => ({
        id: i,
        left: Math.random() * 100,
        delay: Math.random() * 0.6,
        duration: 2.6 + Math.random() * 1.8,
        drift: (Math.random() - 0.5) * 220,
        rotate: (Math.random() - 0.5) * 1080,
        size: 6 + Math.random() * 8,
        color: COLORS[i % COLORS.length],
        round: Math.random() > 0.6,
      })),
    []
  );
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
      {pieces.map(p => (
        <motion.span
          key={p.id}
          initial={{ y: '-10vh', x: 0, rotate: 0, opacity: 1 }}
          animate={{ y: '110vh', x: p.drift, rotate: p.rotate, opacity: [1, 1, 0.9, 0] }}
          transition={{ duration: p.duration, delay: p.delay, ease: 'easeIn' }}
          style={{
            position: 'absolute',
            left: `${p.left}%`,
            width: p.size,
            height: p.round ? p.size : p.size * 0.45,
            backgroundColor: p.color,
            borderRadius: p.round ? '9999px' : '2px',
            boxShadow: p.color === '#ffffff' ? '0 0 0 1px rgba(15,23,42,0.08)' : undefined,
          }}
        />
      ))}
    </div>
  );
};

// Full-screen "welcome" moment shown once after registration or sign-in
export const WelcomeCelebration: React.FC = () => {
  const [detail, setDetail] = useState<WelcomeDetail | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      const d = (e as CustomEvent<WelcomeDetail>).detail;
      if (d) setDetail(d);
    };
    window.addEventListener(EVENT, handler);
    setReduceMotion(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    return () => window.removeEventListener(EVENT, handler);
  }, []);

  useEffect(() => {
    if (!detail) return;
    const timer = setTimeout(() => setDetail(null), detail.isNew ? 5500 : 3500);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDetail(null);
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [detail]);

  const firstName = (detail?.name || '').trim().split(/\s+/)[0] || '';

  const content = (
    <AnimatePresence>
      {detail && (
        <motion.div
          key="welcome"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[11000] flex items-center justify-center p-4 bg-[#0f172a]/70 backdrop-blur-md cursor-pointer"
          onClick={() => setDetail(null)}
          role="dialog"
          aria-live="polite"
          aria-label="Welcome"
        >
          {!reduceMotion && <Confetti />}
          <motion.div
            initial={{ scale: 0.8, y: 40, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ type: 'spring', damping: 18, stiffness: 220, delay: 0.1 }}
            className="relative w-full max-w-sm rounded-[2rem] bg-white dark:bg-[#0A0A0B] p-10 text-center shadow-[0_40px_80px_-20px_rgba(0,0,0,0.6)] border border-[#C6A861]/30 cursor-default"
            onClick={e => e.stopPropagation()}
          >
            <div className="absolute inset-0 rounded-[2rem] bg-[radial-gradient(circle_at_50%_0%,rgba(198,168,97,0.18),transparent_60%)] pointer-events-none" />
            <motion.div
              initial={{ scale: 0, rotate: -45 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', damping: 12, stiffness: 200, delay: 0.35 }}
              className="relative mx-auto mb-6 w-20 h-20 rounded-full bg-gradient-to-br from-[#E9D9A6] via-[#C6A861] to-[#8C7335] flex items-center justify-center shadow-xl shadow-[#C6A861]/40"
            >
              <motion.span
                className="absolute inset-0 rounded-full border-2 border-[#C6A861]"
                initial={{ scale: 1, opacity: 0.8 }}
                animate={{ scale: 1.8, opacity: 0 }}
                transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
              />
              <Check className="text-white" size={38} strokeWidth={3} />
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.55 }}
              className="relative"
            >
              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.35em] text-[#C6A861] mb-3">
                <Sparkles size={12} /> {detail.isNew ? 'Account created' : 'Signed in'}
              </div>
              <h2 className="text-3xl font-serif font-bold text-navy dark:text-white leading-tight mb-3">
                {detail.isNew ? 'Welcome to Tahqiq' : 'Welcome back'}{firstName ? `, ${firstName}` : ''}!
              </h2>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-8">
                {detail.isNew
                  ? 'Your account is ready. Next time just sign in with your phone number and PIN.'
                  : 'Good to see you again. Enjoy the latest analysis.'}
              </p>
              <button
                onClick={() => setDetail(null)}
                className="w-full py-4 rounded-2xl bg-navy text-white text-xs font-bold uppercase tracking-[0.2em] hover:bg-[#C6A861] hover:text-navy transition-colors"
              >
                Start reading
              </button>
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : null;
};
