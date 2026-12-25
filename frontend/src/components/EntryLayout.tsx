import React from 'react';
import { Link } from 'react-router-dom';
import { usePageTitle } from '../hooks/usePageTitle';
import HeaderBar, { HEADER_ITEM } from './HeaderBar';

interface EntryLayoutProps {
  title: string;
  intro?: React.ReactNode;
  /** The other way in, shown in the header. */
  link?: { to: string; label: string };
  children?: React.ReactNode;
}

export const SIGN_IN_LINK = { to: '/auth/identify', label: 'Sign in' };
export const SIGN_UP_LINK = { to: '/auth/provision', label: 'Create an account' };

/** For every page that works without being signed in. */
const EntryLayout = ({ title, intro, link, children }: EntryLayoutProps) => {
  usePageTitle(title);

  return (
    <>
      <header className="border-b border-line bg-surface">
        <HeaderBar>
          {link && <Link to={link.to} className={HEADER_ITEM}>{link.label}</Link>}
        </HeaderBar>
      </header>
      <main className="mx-auto w-full px-4 py-10 sm:max-w-sm sm:px-0 sm:py-20">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {intro && <div className="mt-2 text-muted [overflow-wrap:anywhere]">{intro}</div>}
        {children && <div className="mt-6 space-y-4">{children}</div>}
      </main>
    </>
  );
};

export default EntryLayout;
