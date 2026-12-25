import React, { useRef, useState } from 'react';
import { useUpload } from '../../context/UploadContext';
import { MIN_PASSPHRASE_LENGTH } from '../../utils/crypto';
import Button from '../Button';
import Field from '../Field';
import Notice from '../Notice';

// Some phone browsers cannot pick a whole folder.
const CAN_PICK_FOLDERS = 'webkitdirectory' in HTMLInputElement.prototype;

const UploadPanel = () => {
  const { current, message, uploadFiles, uploadFolder, cancel } = useUpload();
  const [passphrase, setPassphrase] = useState('');
  const [passphraseError, setPassphraseError] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const passphraseRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const isUploading = current !== null;
  const percent = Math.round((current?.fraction ?? 0) * 100);
  const hasPassphrase = passphrase.length >= MIN_PASSPHRASE_LENGTH;

  const requirePassphrase = (): boolean => {
    if (hasPassphrase) return true;
    setPassphraseError(`Choose a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters first.`);
    passphraseRef.current?.focus();
    return false;
  };

  const take = async (upload: typeof uploadFiles, files: File[]) => {
    if (isUploading || files.length === 0 || !requirePassphrase()) return;
    if (await upload(files, passphrase)) setPassphrase('');
  };

  const handlePick = (upload: typeof uploadFiles) =>
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = ''; // so that choosing the same file again counts as a change
      void take(upload, files);
    };

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    if (!isUploading) setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent) => {
    // Moving onto something inside the panel also counts as leaving it; ignore that.
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    void take(uploadFiles, Array.from(event.dataTransfer.files));
  };

  return (
    <section
      aria-labelledby="send-a-file"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`rounded-lg border bg-surface p-5 transition-colors sm:p-6 ${isDragging ? 'border-accent bg-accent-soft' : 'border-line'}`}
    >
      <h2 id="send-a-file" className="text-xl font-semibold">Send a file</h2>
      <p className="mt-1 text-muted [text-wrap:pretty]">
        Choose a passphrase, then the files. Give the passphrase to the other person separately from the link.
      </p>

      <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <Field
          ref={passphraseRef}
          label="Passphrase"
          type="password"
          autoComplete="off"
          value={passphrase}
          onChange={(event) => { setPassphrase(event.target.value); setPassphraseError(''); }}
          disabled={isUploading}
          aside={
            <span className={`text-sm ${hasPassphrase ? 'text-accent' : 'text-muted'}`}>
              {hasPassphrase ? 'Long enough' : `At least ${MIN_PASSPHRASE_LENGTH} characters`}
            </span>
          }
          error={passphraseError}
        />
        <div className="flex flex-col gap-3 min-[420px]:flex-row">
          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading || !hasPassphrase}
            className="flex-1 whitespace-nowrap"
          >
            Select files
          </Button>
          {CAN_PICK_FOLDERS && (
            <Button
              variant="secondary"
              onClick={() => folderInputRef.current?.click()}
              disabled={isUploading || !hasPassphrase}
              className="flex-1 whitespace-nowrap"
            >
              Select folder
            </Button>
          )}
        </div>
      </div>

      <input ref={fileInputRef} type="file" multiple hidden onChange={handlePick(uploadFiles)} />
      <input ref={folderInputRef} type="file" webkitdirectory="" directory="" hidden onChange={handlePick(uploadFolder)} />

      <div className="mt-4">
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <p role="status" className={current ? 'font-medium' : 'sr-only'}>
          {current && `${current.label}. Keep this tab open.`}
        </p>
        {current && (
          <div className="mt-2 flex items-center gap-4">
            <div
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 flex-1 overflow-hidden rounded-full bg-line"
            >
              <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
            </div>
            <span aria-hidden="true" className="w-12 text-right tabular-nums">{percent}%</span>
            <Button variant="secondary" onClick={cancel}>Cancel</Button>
          </div>
        )}
        {!current && !message && (
          <p className="text-sm text-muted [@media(pointer:coarse)]:hidden">You can also drop files anywhere in this box.</p>
        )}
      </div>
    </section>
  );
};

export default UploadPanel;
