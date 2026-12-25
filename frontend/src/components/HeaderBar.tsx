import React from 'react';
import { Link } from 'react-router-dom';
import Wordmark from './Wordmark';

export const HEADER_ITEM = 'flex min-h-11 items-center rounded-md px-1 font-medium underline-offset-4 hover:underline min-[380px]:px-2 sm:px-3';

interface HeaderBarProps {
  /** Where the name leads. Left out on pages that have nowhere better to go. */
  home?: string;
  children?: React.ReactNode;
}

const HeaderBar = ({ home, children }: HeaderBarProps) => (
  <div className="page-width flex flex-wrap items-center justify-between gap-x-2 py-2">
    {home
      ? <Link to={home} className="flex min-h-11 items-center rounded-md text-accent"><Wordmark /></Link>
      : <p className="flex min-h-11 items-center text-accent"><Wordmark /></p>}
    {children && <nav aria-label="Main" className="-mr-1 flex items-center min-[380px]:-mr-2 sm:-mr-3">{children}</nav>}
  </div>
);

export default HeaderBar;
