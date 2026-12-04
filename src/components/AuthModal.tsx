import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Loader2, ArrowLeft, Phone, ShieldCheck, KeyRound } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useTranslation } from 'react-i18next';
import { PinInput } from './PinInput';
import { celebrateWelcome } from './WelcomeCelebration';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (user: any) => void;
  initialMode?: 'login' | 'register';
}

// phone     -> enter the phone number
// createPin -> number not registered yet: choose a 4-digit PIN (twice)
// enterPin  -> number registered: enter its PIN
type Step = 'phone' | 'createPin' | 'enterPin';

// "901234567" -> "+998 90 123 45 67" while typing (only for Uzbek numbers)
const formatPhone = (raw: string) => {
  let digits = raw.replace(/\D/g, '');
  if (!raw.trim().startsWith('+') && digits.length > 0 && !digits.startsWith('998') && digits.length <= 9) {
    digits = '998' + digits;
  }
  if (!digits.startsWith('998')) return raw.startsWith('+') ? '+' + digits : digits;
  const d = digits.slice(0, 12);
  const parts = [d.slice(0, 3), d.slice(3, 5), d.slice(5, 8), d.slice(8, 10), d.slice(10, 12)].filter(Boolean);
  return '+' + parts.join(' ');
};

const inputClass =
  'w-full px-4 py-3.5 rounded-2xl border-2 border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-navy dark:text-white text-base tracking-wide outline-none transition-all focus:border-[#C6A861] focus:bg-white dark:focus:bg-white/10 placeholder:text-gray-400 disabled:opacity-60';
const labelClass = 'block text-[10px] font-bold uppercase tracking-[0.2em] text-gray-500 dark:text-gray-400 mb-2';
const buttonClass =
  'w-full py-4 rounded-2xl bg-navy text-white text-xs font-bold uppercase tracking-[0.2em] hover:bg-[#C6A861] hover:text-navy transition-colors disabled:opacity-60 active:scale-[0.98]';

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onSuccess }) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('phone');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [phone, setPhone] = useState('+998 ');
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');

  // Prevent background scroll when modal is open; reset the flow when it closes
  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : 'unset';
    if (!isOpen) {
      setStep('phone');
      setError(null);
      setInfo(null);
      setPin('');
      setPinConfirm('');
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  const goTo = (next: Step, message: string | null = null) => {
    setError(null);
    setInfo(message);
    setPin('');
    setPinConfirm('');
    setStep(next);
  };

  const finish = (data: any) => {
    if (data.token) setAuthToken(data.token);
    celebrateWelcome({ name: data.user?.firstName || '', isNew: !!data.isNew });
    onSuccess(data.user);
    onClose();
  };

  const post = async (url: string, body: object) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        setError("The server cannot reach its database right now, so signing in is not possible. Please try again a little later.");
        return null;
      }
      return { ok: res.ok, data };
    } catch {
      setError('Network error. Please check your connection and try again.');
      return null;
    } finally {
      setLoading(false);
    }
  };

  const submitPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (phone.replace(/\D/g, '').length < 12 && phone.trim().startsWith('+998')) {
      setError('Please enter your full phone number, e.g. +998 90 123 45 67.');
      return;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Please enter your phone number.');
      return;
    }
    const r = await post('/api/auth/phone/check', { phone });
    if (!r) return;
    if (!r.ok) {
      setError(r.data.error || 'Something went wrong. Please try again.');
      return;
    }
    goTo(r.data.exists ? 'enterPin' : 'createPin');
  };

  const submitCreatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pin)) return setError('Please choose a 4-digit PIN.');
    if (pin !== pinConfirm) return setError('The two PINs do not match.');
    const r = await post('/api/auth/phone/register', { phone, pin });
    if (!r) return;
    if (r.ok) return finish(r.data);
    if (r.data.code === 'PHONE_TAKEN') return goTo('enterPin', r.data.error);
    setError(r.data.error || 'Something went wrong. Please try again.');
  };

  const submitEnterPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pin)) return setError('Please enter your 4-digit PIN.');
    const r = await post('/api/auth/phone/login', { phone, pin });
    if (!r) return;
    if (r.ok) return finish(r.data);
    setPin('');
    setError(r.data.error || 'Something went wrong. Please try again.');
  };

  const titles: Record<Step, { title: string; desc: string }> = {
    phone: {
      title: 'Welcome to Tahqiq',
      desc: 'Enter your phone number to sign in or create an account.'
    },
    createPin: { title: 'Create your PIN', desc: 'This number is new to Tahqiq. Choose a 4-digit PIN: you will use it with your phone number to sign in.' },
    enterPin: { title: 'Enter your PIN', desc: 'Welcome back! Enter the 4-digit PIN you created for this number.' },
  };

  const phoneChip = (
    <button
      type="button"
      onClick={() => goTo('phone')}
      disabled={loading}
      className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10 text-left"
    >
      <span className="flex items-center gap-3 text-navy dark:text-white font-medium tracking-wide">
        <Phone size={16} className="text-[#C6A861]" />
        {phone}
      </span>
      <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#C6A861]">Change</span>
    </button>
  );

  const phoneForm = (
    <form onSubmit={submitPhone} className="space-y-5" noValidate>
      <div>
        <label className={labelClass} htmlFor="auth-phone">Phone number</label>
        <input id="auth-phone" type="tel" inputMode="tel" className={inputClass} value={phone} onChange={e => setPhone(formatPhone(e.target.value))} autoComplete="tel" placeholder="+998 90 123 45 67" disabled={loading} autoFocus />
      </div>
      <button type="submit" disabled={loading} className={buttonClass}>Continue</button>
    </form>
  );

  const createPinForm = (
    <form onSubmit={submitCreatePin} className="space-y-5" noValidate>
      {phoneChip}
      <div>
        <label className={`${labelClass} text-center`}>Create a 4-digit PIN</label>
        <PinInput value={pin} onChange={setPin} disabled={loading} label="PIN" />
      </div>
      <div>
        <label className={`${labelClass} text-center`}>Repeat PIN</label>
        <PinInput value={pinConfirm} onChange={setPinConfirm} disabled={loading} label="Repeat PIN" />
        {pinConfirm.length === 4 && pin !== pinConfirm && (
          <p className="text-center text-xs text-red-500 mt-2">PINs do not match</p>
        )}
      </div>
      <p className="flex items-start gap-2 text-[11px] text-gray-400 leading-relaxed">
        <ShieldCheck size={14} className="shrink-0 mt-0.5 text-[#C6A861]" />
        Remember your PIN. Avoid easy PINs like 1111 or 1234.
      </p>
      <button type="submit" disabled={loading} className={buttonClass}>Create account</button>
    </form>
  );

  const enterPinForm = (
    <form onSubmit={submitEnterPin} className="space-y-5" noValidate>
      {phoneChip}
      <div>
        <label className={`${labelClass} text-center`}>PIN</label>
        <PinInput value={pin} onChange={setPin} disabled={loading} label="PIN" />
      </div>
      <button type="submit" disabled={loading} className={buttonClass}>Sign in</button>
      <p className="text-center text-[11px] text-gray-400">
        Forgot your PIN?{' '}
        <a href="/contact" onClick={onClose} className="text-[#C6A861] font-semibold hover:underline">Contact us</a>.
      </p>
    </form>
  );

  const modalContent = (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[10000] overflow-y-auto flex flex-col custom-scrollbar">
          {/* Full-screen Blurred Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0f172a]/80 backdrop-blur-[12px] pointer-events-auto"
            onClick={onClose}
          />

          <div className="relative min-h-full w-full flex px-4 pt-16 pb-4 sm:p-8 pointer-events-none">
            <button
              onClick={onClose}
              aria-label="Close"
              className="fixed top-4 right-4 md:top-6 md:right-6 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white backdrop-blur-md transition-all z-[10010] pointer-events-auto"
            >
              <X size={20} />
            </button>

            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 30 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 30 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              className="relative bg-white dark:bg-[#0A0A0B] w-full max-w-[420px] rounded-[2rem] shadow-[0_32px_64px_-16px_rgba(0,0,0,0.6)] border border-white/10 z-10 m-auto p-7 sm:p-10 pointer-events-auto"
            >
              {step !== 'phone' && (
                <button
                  type="button"
                  onClick={() => goTo('phone')}
                  disabled={loading}
                  className="absolute top-6 left-6 p-2 rounded-full text-gray-400 hover:text-navy hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                  aria-label="Back"
                >
                  <ArrowLeft size={18} />
                </button>
              )}

              <div className="text-center mb-7">
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl mb-4 shadow-xl bg-[#C6A861] text-navy shadow-[#C6A861]/20">
                  {step === 'phone' ? <Phone size={24} /> : <KeyRound size={24} />}
                </div>
                <h2 className="text-2xl font-serif font-bold text-navy dark:text-white mb-2 leading-tight">{titles[step].title}</h2>
                <p className="text-gray-500 dark:text-gray-400 text-xs font-serif leading-normal px-2">{titles[step].desc}</p>
              </div>

              {info && (
                <div className="mb-5 p-4 bg-amber-50 border border-amber-200 rounded-2xl text-amber-800 text-xs font-medium text-center leading-normal">
                  {info}
                </div>
              )}
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  className="mb-5 p-4 bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-900/30 rounded-2xl text-red-600 dark:text-red-400 text-xs font-medium text-center leading-normal"
                >
                  {error}
                </motion.div>
              )}

              {loading && (
                <div className="absolute inset-0 bg-white/60 dark:bg-black/60 backdrop-blur-sm z-[10015] flex items-center justify-center rounded-[2rem]">
                  <div className="text-center font-serif text-[#C6A861] flex flex-col items-center gap-3">
                    <Loader2 className="animate-spin text-[#C6A861]" size={40} strokeWidth={1.5} />
                    <span className="text-sm font-semibold tracking-wider uppercase text-navy dark:text-gray-200">Connecting...</span>
                  </div>
                </div>
              )}

              <AnimatePresence mode="wait">
                <motion.div
                  key={step}
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={{ duration: 0.2 }}
                >
                  {step === 'phone' && phoneForm}
                  {step === 'createPin' && createPinForm}
                  {step === 'enterPin' && enterPinForm}
                </motion.div>
              </AnimatePresence>

              <div className="mt-7 text-center text-[10px] text-gray-400 dark:text-gray-500 font-serif px-2 leading-relaxed">
                {t('auth.terms_agree') || 'By continuing, you agree to our Terms of Service and Privacy Policy.'}
              </div>
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : null;
};
