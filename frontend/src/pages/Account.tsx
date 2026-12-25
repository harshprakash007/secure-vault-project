import React, { useEffect, useState } from 'react';
import networkClient from '../api/axios';
import AppHeader from '../components/AppHeader';
import Button from '../components/Button';
import DeleteAccountDialog from '../components/DeleteAccountDialog';
import Notice from '../components/Notice';
import { usePageTitle } from '../hooks/usePageTitle';

interface AccountDetails {
  email: string;
  has_password: boolean;
}

const Account: React.FC = () => {
  usePageTitle('Account');
  const [details, setDetails] = useState<AccountDetails | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  const loadDetails = async () => {
    setHasFailed(false);
    try {
      setDetails((await networkClient.get<AccountDetails>('/identity/account')).data);
    } catch (error) {
      console.error('Loading the account failed:', error);
      setHasFailed(true);
    }
  };

  useEffect(() => {
    void loadDetails();
  }, []);

  return (
    <>
      <AppHeader />
      <main className="page-width py-6 sm:py-8">
        <h1 className="text-2xl font-semibold">Account</h1>
        {hasFailed && (
          <div className="mt-4 space-y-4">
            <Notice>Your account could not be loaded. Check your connection and try again.</Notice>
            <Button variant="secondary" onClick={loadDetails}>Try again</Button>
          </div>
        )}
        {!details && !hasFailed && <p role="status" className="appear-late mt-2 text-muted">Loading…</p>}
        {details && (
          <>
            <p className="mt-2 text-muted [overflow-wrap:anywhere]">Signed in as <strong className="font-medium text-ink">{details.email}</strong></p>
            <Button variant="secondary" onClick={() => setIsDeleteOpen(true)} className="mt-6">Delete account</Button>
          </>
        )}
      </main>
      {details && isDeleteOpen && (
        <DeleteAccountDialog hasPassword={details.has_password} onClose={() => setIsDeleteOpen(false)} />
      )}
    </>
  );
};

export default Account;
