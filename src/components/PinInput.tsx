import React, { useRef } from 'react';

interface PinInputProps {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  label?: string;
  id?: string;
}

// Four separate boxes for a 4-digit PIN: digits only, auto-advance,
// backspace goes back, and pasting "1234" fills all boxes.
export const PinInput: React.FC<PinInputProps> = ({ value, onChange, autoFocus, disabled, label, id }) => {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 4 }, (_, i) => value[i] || '');

  const setDigit = (index: number, digit: string) => {
    const next = digits.slice();
    next[index] = digit;
    onChange(next.join('').slice(0, 4));
  };

  const handleChange = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      setDigit(index, '');
      return;
    }
    if (clean.length > 1) {
      // Pasted or autofilled several digits
      const merged = (digits.slice(0, index).join('') + clean).slice(0, 4);
      onChange(merged);
      refs.current[Math.min(merged.length, 3)]?.focus();
      return;
    }
    setDigit(index, clean);
    if (index < 3) refs.current[index + 1]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      e.preventDefault();
      setDigit(index - 1, '');
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 3) {
      refs.current[index + 1]?.focus();
    }
  };

  return (
    <div role="group" aria-label={label || 'PIN'} className="flex justify-center gap-3" id={id}>
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={el => { refs.current[i] = el; }}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]*"
          maxLength={4}
          value={digit}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          aria-label={`${label || 'PIN'} digit ${i + 1}`}
          onChange={e => handleChange(i, e.target.value)}
          onKeyDown={e => handleKeyDown(i, e)}
          onFocus={e => e.target.select()}
          className="w-14 h-14 sm:w-[60px] sm:h-[60px] text-center text-2xl font-bold rounded-2xl border-2 border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5 text-navy dark:text-white outline-none transition-all focus:border-[#C6A861] focus:bg-white focus:shadow-[0_0_0_4px_rgba(198,168,97,0.15)] disabled:opacity-50"
        />
      ))}
    </div>
  );
};
