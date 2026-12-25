import { useCallback, useEffect, useRef, useState } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import networkClient, { ApiFault, AssetIndexResponse, TicketGenerationResponse, VaultAsset } from '../api/axios';
import AppHeader from '../components/AppHeader';
import Button from '../components/Button';
import Notice from '../components/Notice';
import DecryptDialog, { PendingGrant } from '../components/workspace/DecryptDialog';
import DeleteDialog from '../components/workspace/DeleteDialog';
import FileRow from '../components/workspace/FileRow';
import ShareLinkDialog from '../components/workspace/ShareLinkDialog';
import UploadPanel from '../components/workspace/UploadPanel';
import { useUpload } from '../context/UploadContext';
import { useNow } from '../hooks/useNow';
import { usePageTitle } from '../hooks/usePageTitle';
import { decryptFileName } from '../utils/crypto';
import { recallLinkKey, shareLinkFor } from '../utils/linkKeys';

type OpenDialog =
  | { kind: 'decrypt' | 'delete'; asset: VaultAsset }
  | { kind: 'link'; link: string }
  | null;

const Dashboard = () => {
  usePageTitle('Your files');
  const now = useNow();
  const { changes } = useUpload();

  const [files, setFiles] = useState<VaultAsset[]>([]);
  const [fileNames, setFileNames] = useState<Record<string, string>>({});
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const pendingGrant = useRef<PendingGrant>(null);

  const fetchFiles = useCallback(async () => {
    try {
      const response = await networkClient.get<AssetIndexResponse>('/assets/index');

      const names: Record<string, string> = {};
      for (const asset of response.data.assets) {
        const linkKey = recallLinkKey(asset.id);
        if (!linkKey) continue;
        try {
          names[asset.id] = await decryptFileName(asset.encrypted_filename, asset.filename_iv, linkKey);
        } catch {
          // A key that does not fit this file: leave the name hidden.
        }
      }
      setFileNames(names);
      setFiles(response.data.assets);
      setListState('ready');
    } catch (error) {
      console.error('Failed to fetch files:', error);
      setListState('failed');
    }
  }, []);

  useEffect(() => {
    void fetchFiles();
  }, [fetchFiles, changes]);

  const closeDialog = useCallback(() => setDialog(null), []);

  const handleShare = async (assetId: string) => {
    const linkKey = recallLinkKey(assetId);
    if (!linkKey) {
      toast.error('This browser no longer has the file\'s key, so it cannot make a share link.');
      return;
    }
    try {
      const response = await networkClient.post<TicketGenerationResponse>('/assets/ticket', {
        asset_id: assetId,
        valid_hours: 24
      });

      const link = shareLinkFor(response.data.ticket_id, linkKey);
      try {
        await navigator.clipboard.writeText(link);
        toast.success('Link copied. Send the passphrase separately.');
      } catch {
        // The browser refused access to the clipboard. The link exists, so show it instead.
        setDialog({ kind: 'link', link });
      }
      await fetchFiles();
    } catch (error) {
      console.error('Link generation failed:', error);
      toast.error((error as AxiosError<ApiFault>).response?.data?.fault || 'Could not make a share link. Please try again.');
    }
  };

  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
        <h1 className="sr-only">Your files</h1>
        <UploadPanel />

        <section aria-labelledby="stored-files" className="mt-8 sm:mt-12">
          <h2 id="stored-files" className="text-xl font-semibold">Stored files</h2>

          {listState === 'failed' && (
            <div className="mt-4 space-y-4">
              <Notice>Your files could not be loaded. They are still stored.</Notice>
              <Button variant="secondary" onClick={fetchFiles}>Try again</Button>
            </div>
          )}
          {listState === 'loading' && <p role="status" className="mt-4 text-muted">Loading your files…</p>}
          {listState === 'ready' && files.length === 0 && (
            <p className="mt-2 max-w-prose text-muted">
              Nothing stored. A file you upload stays here until someone downloads it, or for 24 hours.
            </p>
          )}

          {files.length > 0 && (
            <ul className="mt-2">
              {files.map((file) => (
                <li key={file.id}>
                  <FileRow
                    file={file}
                    name={fileNames[file.id]}
                    now={now}
                    onShare={() => handleShare(file.id)}
                    onDecrypt={() => setDialog({ kind: 'decrypt', asset: file })}
                    onDelete={() => setDialog({ kind: 'delete', asset: file })}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      {dialog?.kind === 'decrypt' && (
        <DecryptDialog
          asset={dialog.asset}
          name={fileNames[dialog.asset.id]}
          pendingGrant={pendingGrant}
          onClose={closeDialog}
          onChanged={fetchFiles}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteDialog
          asset={dialog.asset}
          name={fileNames[dialog.asset.id]}
          onClose={closeDialog}
          onChanged={fetchFiles}
        />
      )}
      {dialog?.kind === 'link' && <ShareLinkDialog link={dialog.link} onClose={closeDialog} />}
    </>
  );
};

export default Dashboard;
