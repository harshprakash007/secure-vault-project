import { useState } from 'react';
import { AxiosError } from 'axios';
import networkClient, { ApiFault, VaultAsset } from '../../api/axios';
import { forgetLinkKey } from '../../utils/linkKeys';
import Button from '../Button';
import Dialog from '../Dialog';
import Notice from '../Notice';

interface DeleteDialogProps {
  asset: VaultAsset;
  name?: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

const DeleteDialog = ({ asset, name, onClose, onChanged }: DeleteDialogProps) => {
  const [problem, setProblem] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const handleDelete = async () => {
    setProblem('');
    setIsBusy(true);
    try {
      await networkClient.delete(`/assets/${asset.id}`);
      forgetLinkKey(asset.id);
      onClose();
      await onChanged();
    } catch (error) {
      console.error('Delete failed:', error);
      setProblem((error as AxiosError<ApiFault>).response?.data?.fault
        || 'The file could not be deleted. Check your connection and try again.');
      setIsBusy(false);
    }
  };

  return (
    <Dialog title="Delete this file?" onClose={onClose}>
      <p className="text-muted [overflow-wrap:anywhere]">
        {name ? <strong className="font-medium text-ink">{name}</strong> : 'This file'} is deleted right away,
        and its share links stop working.
      </p>
      {problem && <div className="mt-4"><Notice>{problem}</Notice></div>}
      <div className="mt-6 flex flex-col-reverse gap-3 min-[420px]:flex-row min-[420px]:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={isBusy}>Keep it</Button>
        <Button variant="danger" onClick={handleDelete} isBusy={isBusy}>Delete file</Button>
      </div>
    </Dialog>
  );
};

export default DeleteDialog;
