import React, { MutableRefObject, useState } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import networkClient, { ApiFault, VaultAsset } from '../../api/axios';
import { deriveAccess, saveBlobAs, MIN_PASSPHRASE_LENGTH } from '../../utils/crypto';
import { DownloadGrant, DownloadLost, GrantResponse, isStillValid, openGrantedDownload, toGrant } from '../../utils/download';
import { downloadProgress } from '../../utils/format';
import { forgetLinkKey, linkKeyFromText, recallLinkKey } from '../../utils/linkKeys';
import Button from '../Button';
import Dialog, { DialogActions } from '../Dialog';
import Field from '../Field';
import Notice from '../Notice';

export type PendingGrant = { assetId: string; grant: DownloadGrant } | null;

interface DownloadDialogProps {
  asset: VaultAsset;
  name?: string;
  /** Lives in the page, not here, so closing the dialog does not lose a granted download. */
  pendingGrant: MutableRefObject<PendingGrant>;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

const DownloadDialog = ({ asset, name, pendingGrant, onClose, onChanged }: DownloadDialogProps) => {
  const [passphrase, setPassphrase] = useState('');
  const [keyText, setKeyText] = useState('');
  const [problem, setProblem] = useState('');
  const [passphraseError, setPassphraseError] = useState('');
  const [linkError, setLinkError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [rememberedKey] = useState(() => recallLinkKey(asset.id));

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const linkKey = rememberedKey ?? linkKeyFromText(keyText);
    setLinkError(linkKey ? '' : 'Paste the whole link.');
    const isTooShort = passphrase.length < MIN_PASSPHRASE_LENGTH;
    setPassphraseError(isTooShort ? `The passphrase has at least ${MIN_PASSPHRASE_LENGTH} characters.` : '');
    if (!linkKey || isTooShort) return;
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
        if (response.status === 401) setPassphraseError(fault);
        else setProblem(fault);
        await onChanged();
      }
    } finally {
      setIsBusy(false);
      setPercent(null);
    }
  };

  return (
    <Dialog title="Download file" onClose={onClose}>
      <p className="text-muted [overflow-wrap:anywhere]">
        After you download {name ? <strong className="font-medium text-ink">{name}</strong> : 'this file'}, it is deleted and nobody else can get it.
      </p>

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        {!rememberedKey && (
          <Field
            label="Link to this file"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            className="font-mono"
            value={keyText}
            onChange={(event) => setKeyText(event.target.value)}
            disabled={isBusy}
            error={linkError}
            hint="Needed because the file was uploaded in another browser."
          />
        )}
        <Field
          label="Passphrase"
          type="password"
          autoComplete="off"
          autoFocus={Boolean(rememberedKey)}
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          disabled={isBusy}
          error={passphraseError}
          hint={passphraseError ? undefined : 'Three wrong tries delete the file.'}
        />
        {problem && <Notice>{problem}</Notice>}
        <DialogActions>
          <Button variant="secondary" onClick={onClose} disabled={isBusy}>Cancel</Button>
          <Button type="submit" isBusy={isBusy} busyLabel={downloadProgress(percent)} className="min-w-48 tabular-nums">
            Download file
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
};

export default DownloadDialog;
