import React from 'react';
import { Link, LinkProps } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger';

const BASE = 'relative inline-flex min-h-11 items-center justify-center rounded-md border px-4 py-2 text-center font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55';

const LOOKS: Record<Variant, string> = {
  primary: 'border-transparent bg-accent text-accent-ink hover:bg-accent-strong',
  secondary: 'border-control bg-surface text-ink hover:border-ink',
  quiet: 'border-transparent text-accent hover:bg-accent-soft',
  danger: 'border-transparent bg-danger text-danger-ink hover:bg-danger-strong focus-visible:outline-danger',
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  isBusy?: boolean;
  /** Shown while busy, in place of the spinner. */
  busyLabel?: string;
}

const Button = ({
  variant = 'primary', isBusy = false, busyLabel, type = 'button', disabled, className = '', children, ...rest
}: ButtonProps) => {
  const hasSpinner = isBusy && !busyLabel;
  return (
    <button
      type={type}
      disabled={disabled || isBusy}
      aria-busy={isBusy || undefined}
      className={`${BASE} ${LOOKS[variant]} ${className}`}
      {...rest}
    >
      {hasSpinner && <Loader2 size={18} aria-hidden="true" className="absolute animate-spin" />}
      {/* Still there under the spinner, so the button keeps its width and its name. */}
      <span className={`inline-flex items-center gap-2 ${hasSpinner ? 'opacity-0' : ''}`}>
        {isBusy && busyLabel ? busyLabel : children}
      </span>
    </button>
  );
};

export const ButtonLink = ({ className = '', ...rest }: LinkProps) => (
  <Link className={`${BASE} ${LOOKS.primary} ${className}`} {...rest} />
);

export default Button;
