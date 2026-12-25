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

  const requirePassphrase = (): boolean => {
    if (passphrase.length >= MIN_PASSPHRASE_LENGTH) return true;
    setPassphraseError(`Choose a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters first.`);
    passphraseRef.current?.focus();
    return false;
  };

  const pick = (input: React.RefObject<HTMLInputElement>) => {
    if (requirePassphrase()) input.current?.click();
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
      <h1 id="send-a-file" className="text-2xl font-semibold">Send a file</h1>

      <p role="status" className={current ? 'mt-4 font-medium' : 'sr-only'}>
        {current && `${current.label}. Keep this tab open.`}
      </p>
      {current ? (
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
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
          <Field
            ref={passphraseRef}
            label="Passphrase"
            type="password"
            autoComplete="off"
            value={passphrase}
            onChange={(event) => { setPassphrase(event.target.value); setPassphraseError(''); }}
            error={passphraseError}
            hint={passphraseError ? undefined : `At least ${MIN_PASSPHRASE_LENGTH} characters. The other person needs it to open the file.`}
          />
          {/* The padding is the height of the label, so the buttons line up with the input. */}
          <div className="md:pt-[1.875rem]">
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => pick(fileInputRef)} className="flex-1 whitespace-nowrap">Upload files</Button>
              {CAN_PICK_FOLDERS && (
                <Button variant="secondary" onClick={() => pick(folderInputRef)} className="flex-1 whitespace-nowrap">
                  Upload folder
                </Button>
              )}
            </div>
            <p className="mt-1.5 text-sm text-muted [@media(pointer:coarse)]:hidden">Or drop files here.</p>
          </div>
        </div>
      )}
      {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}

      <input ref={fileInputRef} type="file" multiple hidden onChange={handlePick(uploadFiles)} />
      <input ref={folderInputRef} type="file" webkitdirectory="" directory="" hidden onChange={handlePick(uploadFolder)} />
    </section>
  );
};

export default UploadPanel;
