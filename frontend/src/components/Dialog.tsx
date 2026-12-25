import React, { useEffect, useId, useRef } from 'react';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const DialogActions = ({ children }: { children: React.ReactNode }) => (
  <div className="mt-6 flex flex-col-reverse gap-3 min-[420px]:flex-row min-[420px]:justify-end">{children}</div>
);

const Dialog = ({ title, onClose, children }: DialogProps) => {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Only when it is really closed: React's strict mode closes and reopens it once.
      onClose={() => { if (!ref.current?.open) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg border border-line bg-surface p-6 text-ink"
    >
      <h2 id={titleId} className="mb-2 text-xl font-semibold">{title}</h2>
      {children}
    </dialog>
  );
};

export default Dialog;
