import { forwardRef, useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/shared/ui/input';
import { useI18n } from '@/i18n';

export const PasswordInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>((props, ref) => {
  const [show, setShow] = useState(false);
  const { t } = useI18n();
  return (
    <div className="relative">
      <Input ref={ref} type={show ? 'text' : 'password'} className="pr-12" {...props} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-pressed={show}
        className="absolute right-0.5 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-sm text-ink-muted hover:text-ink"
      >
        {show ? <EyeOff className="size-[18px]" aria-hidden /> : <Eye className="size-[18px]" aria-hidden />}
        <span className="sr-only">{show ? t('auth.hidePassword') : t('auth.showPassword')}</span>
      </button>
    </div>
  );
});
PasswordInput.displayName = 'PasswordInput';
