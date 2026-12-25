import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import { ApiFault } from '../api/axios';
import { formatSize, plural } from '../utils/format';
import { encryptAndUpload } from '../utils/upload';
import { useSession } from './AuthContext';

const MAX_FILES_AT_ONCE = 50;
/** Packing happens in memory, so a folder has a lower limit than a single file. */
const MAX_FOLDER_SIZE = 500 * 1024 * 1024;

export interface UploadMessage {
  tone: 'error' | 'info';
  text: string;
}

export interface UploadContextValue {
  current: { label: string; fraction: number } | null;
  message: UploadMessage | null;
  /** Goes up each time the stored files may have changed. */
  changes: number;
  /** Resolve to true if everything was stored. */
  uploadFiles: (files: File[], passphrase: string) => Promise<boolean>;
  uploadFolder: (files: File[], passphrase: string) => Promise<boolean>;
  cancel: () => void;
}

const UploadContext = createContext<UploadContextValue | null>(null);

const packFolder = async (files: File[], folderName: string, signal: AbortSignal): Promise<File> => {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const file of files) {
    signal.throwIfAborted();
    zip.file(file.webkitRelativePath || file.name, await file.arrayBuffer());
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return new File([blob], `${folderName}.zip`, { type: 'application/zip' });
};

/** Runs uploads above the pages, so moving to another page of the app does not stop them. */
export const UploadProvider = ({ children }: { children: ReactNode }) => {
  const { status } = useSession();
  const [current, setCurrent] = useState<UploadContextValue['current']>(null);
  const [message, setMessage] = useState<UploadMessage | null>(null);
  const [changes, setChanges] = useState(0);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    if (status !== 'signed-out') return;
    running.current?.abort();
    running.current = null;
    setCurrent(null);
    setMessage(null);
  }, [status]);

  const isUploading = current !== null;
  useEffect(() => {
    if (!isUploading) return;
    const askFirst = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', askFirst);
    return () => window.removeEventListener('beforeunload', askFirst);
  }, [isUploading]);

  const run = async (job: (signal: AbortSignal, show: (label: string, fraction: number) => void) => Promise<UploadMessage | null>) => {
    if (running.current) return false;
    const controller = new AbortController();
    running.current = controller;
    const isCurrent = () => running.current === controller;
    setMessage(null);

    const ending = await job(controller.signal, (label, fraction) => {
      if (isCurrent()) setCurrent({ label, fraction });
    });
    if (!isCurrent()) return false;
    running.current = null;
    setCurrent(null);
    setMessage(ending);
    return ending?.tone !== 'error' && !controller.signal.aborted;
  };

  const sendAll = async (
    files: File[], passphrase: string, signal: AbortSignal, show: (label: string, fraction: number) => void
  ): Promise<UploadMessage | null> => {
    let areKeysSaved = true;
    for (const [index, file] of files.entries()) {
      const label = files.length === 1 ? 'Encrypting and uploading' : `Encrypting and uploading ${index + 1} of ${files.length}`;
      const storedBefore = index === 0 ? '' : ` ${plural(index, 'file')} before it ${index === 1 ? 'is' : 'are'} stored.`;
      show(label, 0);
      try {
        const { isKeySaved } = await encryptAndUpload(file, passphrase, {
          onProgress: (fraction) => show(label, fraction),
          signal,
        });
        areKeysSaved = areKeysSaved && isKeySaved;
        setChanges((count) => count + 1);
      } catch (error) {
        setChanges((count) => count + 1); // the answer may be what got lost, not the file
        if (signal.aborted) {
          return { tone: 'info', text: `Upload cancelled. ${file.name} is not stored.${storedBefore}` };
        }
        console.error('Upload failed:', error);
        const reason = (error as AxiosError<ApiFault>).response?.data?.fault ?? 'Check your connection and try again.';
        return { tone: 'error', text: `${file.name} was not uploaded. ${reason}${storedBefore}` };
      }
    }
    toast.success(`${plural(files.length, 'file')} encrypted and stored`);
    return areKeysSaved ? null : {
      tone: 'info',
      text: 'This browser refuses to store file keys. Copy the share link before you close this page, or nobody can open the file.',
    };
  };

  const refuse = (text: string): boolean => {
    setMessage({ tone: 'error', text });
    return false;
  };

  const uploadFiles = async (files: File[], passphrase: string): Promise<boolean> => {
    if (files.length > MAX_FILES_AT_ONCE) {
      return refuse(`Choose at most ${MAX_FILES_AT_ONCE} files at a time.`);
    }
    return run((signal, show) => sendAll(files, passphrase, signal, show));
  };

  const uploadFolder = async (files: File[], passphrase: string): Promise<boolean> => {
    const folderName = files[0].webkitRelativePath.split('/')[0] || 'folder';
    const size = files.reduce((total, file) => total + file.size, 0);
    if (size > MAX_FOLDER_SIZE) {
      return refuse(`${folderName} is ${formatSize(size)}. A folder can be up to ${formatSize(MAX_FOLDER_SIZE)}. Pack a larger one into a .zip yourself and send that file.`);
    }
    return run(async (signal, show) => {
      show(`Packing ${plural(files.length, 'file')} from ${folderName}`, 0);
      let archive: File;
      try {
        archive = await packFolder(files, folderName, signal);
      } catch (error) {
        if (signal.aborted) return { tone: 'info', text: 'Upload cancelled. Nothing is stored.' };
        console.error('Packing the folder failed:', error);
        return { tone: 'error', text: 'The folder could not be packed. It may be too large for this browser.' };
      }
      return sendAll([archive], passphrase, signal, show);
    });
  };

  return (
    <UploadContext.Provider value={{ current, message, changes, uploadFiles, uploadFolder, cancel: () => running.current?.abort() }}>
      {children}
    </UploadContext.Provider>
  );
};

export const useUpload = (): UploadContextValue => {
  const context = useContext(UploadContext);
  if (!context) {
    throw new Error('useUpload must be used within an UploadProvider');
  }
  return context;
};
