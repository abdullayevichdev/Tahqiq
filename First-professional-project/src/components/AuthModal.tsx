import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, Loader2, ArrowLeft, Phone, ShieldCheck } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';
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

// choose        -> Google / Apple / "sign in with phone"
// apple         -> Apple registration form (name, surname, phone, optional email, PIN)
// googleProfile -> after Google sign-in: same phone + PIN step
// phoneLogin    -> phone number + PIN
type Step = 'choose' | 'apple' | 'googleProfile' | 'phoneLogin';

const GoogleIcon = () => (
  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
);

const AppleIcon = () => (
  <svg className="w-5 h-5 fill-current text-white" viewBox="0 0 24 24">
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 4.17c.66-.81 1.11-1.93.99-3.06-1 .04-2.21.67-2.93 1.49-.62.69-1.16 1.84-1.01 2.96 1.11.09 2.27-.58 2.95-1.39z" />
                  </svg>
);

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
  'w-full px-4 py-3.5 rounded-2xl border-2 border-gray-100 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-navy dark:text-white text-sm outline-none transition-all focus:border-[#C6A861] focus:bg-white dark:focus:bg-white/10 placeholder:text-gray-400 disabled:opacity-60';
const labelClass = 'block text-[10px] font-bold uppercase tracking-[0.2em] text-gray-500 dark:text-gray-400 mb-2';

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onSuccess }) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('choose');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('+998 ');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [profileToken, setProfileToken] = useState<string | null>(null);

  // Prevent background scroll when modal is open; reset the flow when it closes
  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : 'unset';
    if (!isOpen) {
      setStep('choose');
      setError(null);
      setInfo(null);
      setPin('');
      setPinConfirm('');
      setProfileToken(null);
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  const goTo = (next: Step) => {
    setError(null);
    setInfo(null);
    setPin('');
    setPinConfirm('');
    setStep(next);
  };

  const finish = (data: any) => {
    if (data.token) setAuthToken(data.token);
    celebrateWelcome({ name: data.user?.firstName || data.user?.name || '', isNew: !!data.isNew });
    onSuccess(data.user);
    onClose();
  };

  const handleResponse = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    if (data.code === 'PHONE_TAKEN') {
      // Number already has an account: switch to sign-in with the number prefilled
      setStep('phoneLogin');
      setPin('');
      setPinConfirm('');
      setInfo(data.error);
      setError(null);
      return null;
    }
    setError(data.error || 'Something went wrong. Please try again.');
    return null;
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await signInWithGoogle();
      const idToken = await result.user.getIdToken();
      const res = await apiFetch('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken })
      });
      const data = await handleResponse(res);
      if (!data) return;
      if (data.needsProfile) {
        setProfileToken(data.profileToken);
        setFirstName(data.profile?.firstName || '');
        setLastName(data.profile?.lastName || '');
        setEmail(data.profile?.email || '');
        goTo('googleProfile');
        return;
      }
      finish(data);
    } catch (err: any) {
      console.error('Google auth error:', err);
      if (err.code === 'auth/unauthorized-domain') {
        setError("This domain is not authorised for Google sign-in. Add it in Firebase Console → Authentication → Settings → Authorized domains.");
      } else if (err.code === 'auth/popup-blocked') {
        setError("Pop-up blocked. Please allow pop-ups to sign in with Google.");
      } else if (err.code === 'auth/operation-not-allowed') {
        setError("Google sign-in is not enabled in Firebase Authentication.");
      } else if (err.code !== 'auth/popup-closed-by-user' && err.code !== 'auth/cancelled-popup-request') {
        setError(err.message || 'An error occurred during Google sign-in');
      }
    } finally {
      setLoading(false);
    }
  };

  const validateProfile = (): string | null => {
    if (!firstName.trim() || !lastName.trim()) return 'Please enter your first name and last name.';
    if (phone.replace(/\D/g, '').length < 10) return 'Please enter your phone number, e.g. +998 90 123 45 67.';
    if (!/^\d{4}$/.test(pin)) return 'Please create a 4-digit PIN.';
    if (pin !== pinConfirm) return 'The two PINs do not match.';
    return null;
  };

  const submitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateProfile();
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = step === 'googleProfile'
        ? await apiFetch('/api/auth/google/complete', {
            method: 'POST',
            body: JSON.stringify({ profileToken, firstName, lastName, phone, pin })
          })
        : await apiFetch('/api/auth/phone/register', {
            method: 'POST',
            body: JSON.stringify({ firstName, lastName, phone, email, pin })
          });
      const data = await handleResponse(res);
      if (data) finish(data);
    } catch (err) {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const submitPhoneLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Please enter your phone number.');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setError('Please enter your 4-digit PIN.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/phone/login', {
        method: 'POST',
        body: JSON.stringify({ phone, pin })
      });
      const data = await handleResponse(res);
      if (data) finish(data);
      else setPin('');
    } catch (err) {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const titles: Record<Step, { title: string; desc: string }> = {
    choose: {
      title: t('auth.welcome_back') || 'Welcome Back',
      desc: t('auth.sign_in_desc') || 'Sign in to access exclusive content and analysis'
    },
    apple: { title: 'Continue with Apple', desc: 'Tell us a little about yourself to create your account.' },
    googleProfile: { title: 'Almost there', desc: 'Add your phone number and create a PIN. You will use them to sign in.' },
    phoneLogin: { title: 'Sign in', desc: 'Enter the phone number and PIN you registered with.' },
  };

  const profileForm = (
    <form onSubmit={submitProfile} className="space-y-4" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass} htmlFor="auth-first">First name</label>
          <input id="auth-first" className={inputClass} value={firstName} onChange={e => setFirstName(e.target.value)} autoComplete="given-name" placeholder="Ali" maxLength={100} disabled={loading} autoFocus />
        </div>
        <div>
          <label className={labelClass} htmlFor="auth-last">Last name</label>
          <input id="auth-last" className={inputClass} value={lastName} onChange={e => setLastName(e.target.value)} autoComplete="family-name" placeholder="Valiyev" maxLength={100} disabled={loading} />
        </div>
      </div>
      <div>
        <label className={labelClass} htmlFor="auth-phone">Phone number</label>
        <input id="auth-phone" type="tel" inputMode="tel" className={inputClass} value={phone} onChange={e => setPhone(formatPhone(e.target.value))} autoComplete="tel" placeholder="+998 90 123 45 67" disabled={loading} />
      </div>
      {step === 'apple' ? (
        <div>
          <label className={labelClass} htmlFor="auth-email">Google or Apple account <span className="normal-case tracking-normal font-medium text-gray-400">(optional)</span></label>
          <input id="auth-email" type="email" className={inputClass} value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" placeholder="name@icloud.com" maxLength={254} disabled={loading} />
        </div>
      ) : (
        email && (
          <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-100 dark:border-white/10">
            <GoogleIcon />
            <span className="text-sm text-gray-600 dark:text-gray-300 truncate">{email}</span>
          </div>
        )
      )}
      <div className="pt-1">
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
        Remember your PIN. Together with your phone number it is how you sign in next time. Avoid easy PINs like 1111 or 1234.
      </p>
      <button
        type="submit"
        disabled={loading}
        className="w-full py-4 rounded-2xl bg-navy text-white text-xs font-bold uppercase tracking-[0.2em] hover:bg-[#C6A861] hover:text-navy transition-colors disabled:opacity-60 active:scale-[0.98]"
      >
        Create account
      </button>
    </form>
  );

  const phoneLoginForm = (
    <form onSubmit={submitPhoneLogin} className="space-y-5" noValidate>
      <div>
        <label className={labelClass} htmlFor="auth-login-phone">Phone number</label>
        <input id="auth-login-phone" type="tel" inputMode="tel" className={inputClass} value={phone} onChange={e => setPhone(formatPhone(e.target.value))} autoComplete="tel" placeholder="+998 90 123 45 67" disabled={loading} autoFocus />
      </div>
      <div>
        <label className={`${labelClass} text-center`}>PIN</label>
        <PinInput value={pin} onChange={setPin} disabled={loading} label="PIN" />
      </div>
      <button
        type="submit"
        disabled={loading}
        className="w-full py-4 rounded-2xl bg-navy text-white text-xs font-bold uppercase tracking-[0.2em] hover:bg-[#C6A861] hover:text-navy transition-colors disabled:opacity-60 active:scale-[0.98]"
      >
        Sign in
      </button>
      <p className="text-center text-[11px] text-gray-400">
        Forgot your PIN? Google users can continue with Google to set a new one; otherwise{' '}
        <a href="/contact" onClick={onClose} className="text-[#C6A861] font-semibold hover:underline">contact us</a>.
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
              {step !== 'choose' && (
                <button
                  type="button"
                  onClick={() => goTo('choose')}
                  disabled={loading}
                  className="absolute top-6 left-6 p-2 rounded-full text-gray-400 hover:text-navy hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                  aria-label="Back"
                >
                  <ArrowLeft size={18} />
                </button>
              )}

              <div className="text-center mb-7">
                <div className={`inline-flex items-center justify-center w-14 h-14 rounded-2xl mb-4 shadow-xl ${
                  step === 'apple' ? 'bg-black text-white shadow-black/20' : 'bg-[#C6A861] text-navy shadow-[#C6A861]/20 font-serif font-bold text-2xl'
                }`}>
                  {step === 'apple' ? <AppleIcon /> : step === 'phoneLogin' ? <Phone size={24} /> : 'T'}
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
                  {step === 'choose' && (
                    <div className="space-y-4">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={handleGoogleLogin}
                        className="w-full py-4 px-6 bg-white dark:bg-white/5 border-2 border-gray-100 dark:border-white/10 hover:border-gray-200 dark:hover:border-[#C6A861]/40 text-navy dark:text-white font-bold rounded-2xl shadow-sm transition-all flex items-center justify-center gap-3 active:scale-[0.98]"
                      >
                        <GoogleIcon />
                        <span className="uppercase tracking-[0.1em] text-xs font-bold text-gray-700 dark:text-gray-200">
                          {t('auth.continue_google') || 'Continue with Google'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => goTo('apple')}
                        className="w-full py-4 px-6 bg-black dark:bg-[#1C1C1E] hover:bg-neutral-900 dark:hover:bg-[#2C2C2E] text-white font-bold rounded-2xl shadow-sm transition-all flex items-center justify-center gap-3 active:scale-[0.98]"
                      >
                        <AppleIcon />
                        <span className="uppercase tracking-[0.1em] text-xs font-bold">
                          {t('auth.continue_apple') || 'Continue with Apple'}
                        </span>
                      </button>

                      <div className="flex items-center gap-3 py-2">
                        <div className="h-px flex-1 bg-gray-100 dark:bg-white/10" />
                        <span className="text-[10px] uppercase tracking-[0.25em] text-gray-400 font-bold">Already registered?</span>
                        <div className="h-px flex-1 bg-gray-100 dark:bg-white/10" />
                      </div>

                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => goTo('phoneLogin')}
                        className="w-full py-4 px-6 border-2 border-[#C6A861]/40 hover:border-[#C6A861] hover:bg-[#C6A861]/5 text-navy dark:text-white rounded-2xl transition-all flex items-center justify-center gap-3 active:scale-[0.98]"
                      >
                        <Phone size={18} className="text-[#C6A861]" />
                        <span className="uppercase tracking-[0.1em] text-xs font-bold">Sign in with phone number</span>
                      </button>
                    </div>
                  )}
                  {(step === 'apple' || step === 'googleProfile') && profileForm}
                  {step === 'phoneLogin' && phoneLoginForm}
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
