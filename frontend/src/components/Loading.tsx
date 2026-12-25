import { Loader2 } from 'lucide-react';

const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <div role="status" className="flex min-h-screen items-center justify-center gap-3 text-muted">
    <Loader2 size={20} aria-hidden="true" className="animate-spin" />
    {label}
  </div>
);

export default Loading;
