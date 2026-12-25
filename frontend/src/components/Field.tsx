import React, { forwardRef, useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface FieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  aside?: React.ReactNode;
}

const Field = forwardRef<HTMLInputElement, FieldProps>(
  ({ label, hint, error, aside, type = 'text', className = '', ...rest }, ref) => {
    const id = useId();
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    const isSecret = type === 'password';
    const [isRevealed, setIsRevealed] = useState(false);

    const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;

    return (
      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-4">
          <label htmlFor={id} className="font-medium">{label}</label>
          {aside}
        </div>
        <div className="relative">
          <input
            ref={ref}
            id={id}
            type={isSecret && isRevealed ? 'text' : type}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            // 16px text: anything smaller makes iPhones zoom in on focus
            className={`block min-h-11 w-full rounded-md border bg-surface px-3 py-2 text-base text-ink disabled:opacity-60 ${error ? 'border-danger' : 'border-control'} ${isSecret ? 'pr-12' : ''} ${isSecret && isRevealed ? 'font-mono' : ''} ${className}`}
            {...rest}
          />
          {isSecret && (
            <button
              type="button"
              onClick={() => setIsRevealed(!isRevealed)}
              aria-label={`${isRevealed ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-md text-muted hover:text-ink"
            >
              {isRevealed ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          )}
        </div>
        {error && <p id={errorId} role="alert" className="mt-1.5 text-sm text-danger">{error}</p>}
        {hint && <p id={hintId} className="mt-1.5 text-sm text-muted">{hint}</p>}
      </div>
    );
  }
);
Field.displayName = 'Field';

export default Field;
