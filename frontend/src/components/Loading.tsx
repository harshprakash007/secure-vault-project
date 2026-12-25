import { Loader2 } from 'lucide-react';

const Loading = () => (
  <div role="status" className="appear-late flex min-h-screen items-center justify-center gap-3 text-muted">
    <Loader2 size={18} aria-hidden="true" className="animate-spin" />
    Loading…
  </div>
);

export default Loading;
