import React from 'react';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'danger';

const LOOKS: Record<Variant, string> = {
  primary: 'border-transparent bg-accent text-accent-ink hover:bg-accent-strong',
  secondary: 'border-control bg-surface text-ink hover:border-ink',
  danger: 'border-transparent bg-danger text-danger-ink hover:bg-danger-strong focus-visible:outline-danger',
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  isBusy?: boolean;
}

const Button = ({
  variant = 'primary', isBusy = false, type = 'button', disabled, className = '', children, ...rest
}: ButtonProps) => (
  <button
    type={type}
    disabled={disabled || isBusy}
    aria-busy={isBusy || undefined}
    className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-4 py-2 text-center font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55 ${LOOKS[variant]} ${className}`}
    {...rest}
  >
    {isBusy && <Loader2 size={18} aria-hidden="true" className="shrink-0 animate-spin" />}
    {children}
  </button>
);

export default Button;
