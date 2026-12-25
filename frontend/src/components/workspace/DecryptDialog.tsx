import React, { MutableRefObject, useState } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import networkClient, { ApiFault, VaultAsset } from '../../api/axios';
import { deriveAccess, saveBlobAs, MIN_PASSPHRASE_LENGTH } from '../../utils/crypto';
import { DownloadGrant, DownloadLost, GrantResponse, isStillValid, openGrantedDownload, toGrant } from '../../utils/download';
import { forgetLinkKey, linkKeyFromText, recallLinkKey } from '../../utils/linkKeys';
import Button from '../Button';
import Dialog from '../Dialog';
import Field from '../Field';
import Notice from '../Notice';

export type PendingGrant = { assetId: string; grant: DownloadGrant } | null;

interface DecryptDialogProps {
  asset: VaultAsset;
  name?: string;
  /** Lives in the page, not here, so closing the dialog does not lose a granted download. */
  pendingGrant: MutableRefObject<PendingGrant>;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

const DecryptDialog = ({ asset, name, pendingGrant, onClose, onChanged }: DecryptDialogProps) => {
  const [passphrase, setPassphrase] = useState('');
  const [keyText, setKeyText] = useState('');
  const [problem, setProblem] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [rememberedKey] = useState(() => recallLinkKey(asset.id));

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) return;

    const linkKey = rememberedKey ?? linkKeyFromText(keyText);
    if (!linkKey) {
      setProblem('That is not a share link or a file key. Paste the whole link, including the part after #k=.');
      return;
    }
    setProblem('');
    setIsBusy(true);

    try {
      let grant = pendingGrant.current?.assetId === asset.id ? pendingGrant.current.grant : null;
      if (!isStillValid(grant)) {
        // Refresh the session first, so an expired session is not mistaken for a wrong passphrase.
        await networkClient.get('/assets/index');

        const { key, verifierHex } = await deriveAccess(passphrase, asset.crypto_salt, linkKey);
        const response = await networkClient.post<GrantResponse>(
          `/assets/download/${asset.id}`,
          { access_verifier: verifierHex }
        );
        grant = toGrant(response.data, key, linkKey);
        pendingGrant.current = { assetId: asset.id, grant };
      }

      const { blob, name: savedName } = await openGrantedDownload(grant, {
        onProgress: (fraction) => setPercent(Math.round(fraction * 100)),
      });
      saveBlobAs(blob, savedName);
      pendingGrant.current = null;
      forgetLinkKey(asset.id);
      toast.success(`${savedName} is in your downloads`);
      onClose();
      await onChanged();
    } catch (error) {
      if (error instanceof DownloadLost) {
        pendingGrant.current = null;
        forgetLinkKey(asset.id);
        setProblem(error.message);
        await onChanged();
        return;
      }
      const response = (error as AxiosError<ApiFault>).response;
      const fault = response?.data?.fault;
      if (!fault) {
        setProblem(isStillValid(pendingGrant.current?.grant ?? null)
          ? 'The connection failed. Press the button again to go on from where it stopped.'
          : 'The download failed. Check your connection and try again.');
      } else if (response.status === 403 || response.status === 404 || response.status === 410) {
        toast.error(fault);
        onClose();
        await onChanged();
      } else {
        setProblem(fault);
        await onChanged();
      }
    } finally {
      setIsBusy(false);
      setPercent(null);
    }
  };

  return (
    <Dialog title="Download this file" onClose={onClose}>
      <p className="text-muted [overflow-wrap:anywhere]">
        {name ? <strong className="font-medium text-ink">{name}</strong> : 'This file'} can be downloaded once,
        by you or by someone with its link. After that the stored copy is deleted.
      </p>

      <form onSubmit={handleSubmit} className="mt-5 space-y-5">
        <Field
          label="Passphrase"
          type="password"
          autoComplete="off"
          autoFocus
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          disabled={isBusy}
          hint="Three wrong tries delete the file."
        />
        {!rememberedKey && (
          <Field
            label="Full share link or file key"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="font-mono"
            value={keyText}
            onChange={(event) => setKeyText(event.target.value)}
            disabled={isBusy}
            hint="This browser does not have the file's key. It is the part of a share link after #k=."
          />
        )}
        {problem && <Notice>{problem}</Notice>}
        <div className="flex flex-col-reverse gap-3 min-[420px]:flex-row min-[420px]:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={isBusy}>Cancel</Button>
          <Button type="submit" isBusy={isBusy} disabled={passphrase.length < MIN_PASSPHRASE_LENGTH}>
            {!isBusy ? 'Decrypt and save' : percent !== null && percent < 100 ? `Downloading ${percent}%` : 'Decrypting…'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

export default DecryptDialog;
