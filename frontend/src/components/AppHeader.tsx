import { Link, NavLink, useLocation } from 'react-router-dom';
import { useSession } from '../context/AuthContext';
import { useUpload } from '../context/UploadContext';
import HeaderBar, { HEADER_ITEM } from './HeaderBar';

const navItem = ({ isActive }: { isActive: boolean }): string => `${HEADER_ITEM} ${isActive ? 'underline' : ''}`;

const AppHeader = () => {
  const { destroySession } = useSession();
  const { current } = useUpload();
  const { pathname } = useLocation();

  return (
    <header className="border-b border-line bg-surface">
      <HeaderBar home="/workspace">
        <NavLink to="/workspace" className={navItem}>Files</NavLink>
        <NavLink to="/account" className={navItem}>Account</NavLink>
        <button type="button" onClick={destroySession} className={HEADER_ITEM}>Sign out</button>
      </HeaderBar>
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
