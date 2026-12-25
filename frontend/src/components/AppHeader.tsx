import { Link, NavLink, useLocation } from 'react-router-dom';
import { useSession } from '../context/AuthContext';
import { useUpload } from '../context/UploadContext';
import Wordmark from './Wordmark';

const ITEM = 'flex min-h-11 items-center rounded-md px-2 font-medium underline-offset-4 hover:underline sm:px-3';

const AppHeader = () => {
  const { destroySession } = useSession();
  const { current } = useUpload();
  const { pathname } = useLocation();

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-x-2 px-4 py-2 sm:px-6">
        <Link to="/workspace" className="flex min-h-11 items-center rounded-md text-accent">
          <Wordmark />
        </Link>
        <nav aria-label="Account" className="-mr-2 flex items-center sm:-mr-3">
          <NavLink to="/account" className={({ isActive }) => `${ITEM} ${isActive ? 'underline' : ''}`}>Account</NavLink>
          <button type="button" onClick={destroySession} className={ITEM}>Sign out</button>
        </nav>
      </div>
      {current && pathname !== '/workspace' && (
        <p className="border-t border-line bg-accent-soft px-4 text-center">
          <Link to="/workspace" className="text-link inline-flex min-h-11 items-center">
            Upload in progress, {Math.round(current.fraction * 100)}%
          </Link>
        </p>
      )}
    </header>
  );
};

export default AppHeader;
