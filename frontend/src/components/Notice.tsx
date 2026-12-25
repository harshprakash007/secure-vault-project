import React from 'react';

const Notice = ({ tone = 'error', children }: { tone?: 'error' | 'info'; children: React.ReactNode }) => (
  <div
    role={tone === 'error' ? 'alert' : 'status'}
    className={`rounded-md px-4 py-3 ${tone === 'error' ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-ink'}`}
  >
    {children}
  </div>
);

export default Notice;
