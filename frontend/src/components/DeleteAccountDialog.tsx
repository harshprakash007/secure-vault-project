import React, { useState } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import networkClient, { ApiFault, AssetIndexResponse } from '../api/axios';
import { useSession } from '../context/AuthContext';
import { forgetLinkKey } from '../utils/linkKeys';
import Button from './Button';
import Dialog, { DialogActions } from './Dialog';
import Field from './Field';
import Notice from './Notice';

const DeleteAccountDialog = ({ hasPassword, onClose }: { hasPassword: boolean; onClose: () => void }) => {
  const { forgetSession } = useSession();
  const [password, setPassword] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [problem, setProblem] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (confirmText !== 'DELETE') return;

    setProblem('');
    setIsDeleting(true);
    try {
      const { data: { assets } } = await networkClient.get<AssetIndexResponse>('/assets/index');
      await networkClient.delete('/identity/account', { data: hasPassword ? { secretKey: password } : {} });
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
    <Dialog title="Delete account" onClose={onClose}>
      <p className="text-muted">Your files and their links are deleted too. This cannot be undone.</p>
      <form onSubmit={handleDelete} className="mt-4 space-y-4">
        {hasPassword && (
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
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
        />
        {problem && <Notice>{problem}</Notice>}
        <DialogActions>
          <Button variant="secondary" onClick={onClose} disabled={isDeleting}>Cancel</Button>
          <Button type="submit" variant="danger" isBusy={isDeleting} disabled={confirmText !== 'DELETE'}>Delete account</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
};

export default DeleteAccountDialog;
