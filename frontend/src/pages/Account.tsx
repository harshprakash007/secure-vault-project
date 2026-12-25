import React, { useEffect, useState } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import networkClient, { ApiFault, AssetIndexResponse } from '../api/axios';
import AppHeader from '../components/AppHeader';
import Button from '../components/Button';
import Field from '../components/Field';
import Notice from '../components/Notice';
import { useSession } from '../context/AuthContext';
import { usePageTitle } from '../hooks/usePageTitle';
import { forgetLinkKey } from '../utils/linkKeys';

interface AccountDetails {
  email: string;
  has_password: boolean;
}

const Account: React.FC = () => {
  usePageTitle('Account');
  const { forgetSession } = useSession();
  const [details, setDetails] = useState<AccountDetails | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState('');

  const loadDetails = async () => {
    setProblem('');
    try {
      setDetails((await networkClient.get<AccountDetails>('/identity/account')).data);
    } catch (error) {
      console.error('Loading the account failed:', error);
      setProblem('Your account could not be loaded. Check your connection and try again.');
    }
  };

  useEffect(() => {
    void loadDetails();
  }, []);

  const handleDeleteAccount = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!details || confirmText !== 'DELETE') return;

    setProblem('');
    setIsDeleting(true);
    try {
      const { data: { assets } } = await networkClient.get<AssetIndexResponse>('/assets/index');
      await networkClient.delete('/identity/account', { data: details.has_password ? { secretKey: password } : {} });
      assets.forEach((asset) => forgetLinkKey(asset.id));
      toast.success('Your account is deleted.');
      forgetSession();
    } catch (error) {
      console.error(error);
      setProblem((error as AxiosError<ApiFault>).response?.data?.fault
        || 'Could not delete the account. Check your connection and try again.');
      setIsDeleting(false);
    }
  };

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-3xl font-semibold">Account</h1>
        {details && <p className="mt-2 text-muted [overflow-wrap:anywhere]">Signed in as <strong className="font-medium text-ink">{details.email}</strong></p>}
        {!details && problem && (
          <div className="mt-4 max-w-lg space-y-4">
            <Notice>{problem}</Notice>
            <Button variant="secondary" onClick={loadDetails}>Try again</Button>
          </div>
        )}

        {details && (
          <section aria-labelledby="delete-account" className="mt-8 max-w-lg border-t border-line pt-6">
            <h2 id="delete-account" className="text-xl font-semibold">Delete your account</h2>
            <p className="mt-2 text-muted">
              This deletes your account, every file you have stored and every share link, right away. It cannot be undone.
            </p>
            <form onSubmit={handleDeleteAccount} className="mt-6 space-y-5">
              {details.has_password && (
                <Field
                  label="Your password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              )}
              <Field
                label="Type DELETE to confirm"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="font-mono"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
              />
              {problem && <Notice>{problem}</Notice>}
              <Button type="submit" variant="danger" isBusy={isDeleting} disabled={confirmText !== 'DELETE'} className="w-full sm:w-auto">
                Delete account
              </Button>
            </form>
          </section>
        )}
      </main>
    </>
  );
};

export default Account;
