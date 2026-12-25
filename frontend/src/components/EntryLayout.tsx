import React from 'react';
import { usePageTitle } from '../hooks/usePageTitle';
import Wordmark from './Wordmark';

const RULES = [
  ['Encrypted here', 'Your browser encrypts the file and its name. The passphrase never leaves it.'],
  ['One download', 'After that, the stored copy is deleted.'],
  ['24 hours', 'A file nobody downloads is deleted after a day.'],
  ['3 wrong tries', 'The third wrong passphrase deletes the file.'],
];

interface EntryLayoutProps {
  title: string;
  intro?: React.ReactNode;
  children?: React.ReactNode;
}

const EntryLayout = ({ title, intro, children }: EntryLayoutProps) => {
  usePageTitle(title);

  return (
    <div className="flex min-h-screen flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      <div className="flex flex-1 flex-col px-5 py-5 sm:px-10 sm:py-8">
        <header className="text-accent"><Wordmark /></header>
        <main className="mx-auto w-full max-w-sm flex-1 py-10 sm:py-14 lg:flex lg:flex-col lg:justify-center">
          <h1 className="text-3xl font-semibold">{title}</h1>
          {intro && <div className="mt-2 text-muted [overflow-wrap:anywhere]">{intro}</div>}
          {children && <div className="mt-8 space-y-6">{children}</div>}
        </main>
      </div>

      <aside aria-labelledby="rules" className="bg-[#0b4a37] px-5 py-8 text-[#eaf4ef] sm:px-10 lg:flex lg:flex-col lg:justify-center lg:py-12">
        <div className="mx-auto w-full max-w-sm lg:mx-0 lg:max-w-md">
          <h2 id="rules" className="text-xl font-semibold lg:text-3xl">What happens to a file here</h2>
          <dl className="mt-5 lg:mt-8">
            {RULES.map(([name, meaning]) => (
              <div key={name} className="grid gap-x-6 border-t border-white/20 py-3 sm:grid-cols-[8.5rem_1fr] lg:py-4">
                <dt className="font-semibold">{name}</dt>
                <dd className="[text-wrap:pretty] text-[#c6ddd3]">{meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      </aside>
    </div>
  );
};

export default EntryLayout;
