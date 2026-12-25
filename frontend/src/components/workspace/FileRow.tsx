import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { VaultAsset } from '../../api/axios';
import { formatSize, timeLeftFor } from '../../utils/format';
import Button from '../Button';

export const FILE_ROW = 'grid gap-x-6 gap-y-3 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center';

interface FileRowProps {
  file: VaultAsset;
  /** Undefined when this browser does not hold the file's key. */
  name?: string;
  now: number;
  onShare: () => Promise<void>;
  onDownload: () => void;
  onDelete: () => void;
}

const FileRow = ({ file, name, now, onShare, onDownload, onDelete }: FileRowProps) => {
  const [isMakingLink, setIsMakingLink] = useState(false);
  const time = timeLeftFor(file.uploaded_at, now);
  const hasLink = (file._count?.access_tickets ?? 0) > 0;
  const spokenName = name ?? 'file with a hidden name';

  const makeLink = async () => {
    setIsMakingLink(true);
    await onShare();
    setIsMakingLink(false);
  };

  return (
    <article className={FILE_ROW}>
      <div className="min-w-0">
        <h3 className="font-medium [overflow-wrap:anywhere]">{name ?? 'Name hidden'}</h3>
        <ul className="mt-0.5 flex flex-wrap gap-x-4 text-sm tabular-nums text-muted">
          <li className={`min-w-16 ${time.isEndingSoon ? 'font-medium text-warn' : ''}`}>{time.text}</li>
          {file.size_bytes > 0 && <li className="min-w-16">{formatSize(file.size_bytes)}</li>}
          {hasLink && <li>Link created</li>}
          {file.failed_attempts > 0 && (
            <li className="font-medium text-warn">{file.failed_attempts} of 3 wrong tries used</li>
          )}
        </ul>
        {name === undefined && (
          <p className="mt-0.5 text-sm text-muted">Only the browser that uploaded it can show its name and copy a link.</p>
        )}
      </div>

      <div className="-mr-3 flex gap-2">
        {name !== undefined && (
          <Button variant="secondary" onClick={makeLink} isBusy={isMakingLink} aria-label={`Copy link for ${spokenName}`} className="flex-1 whitespace-nowrap md:flex-none">
            Copy link
          </Button>
        )}
        <Button variant="quiet" onClick={onDownload} aria-label={`Download ${spokenName}`} className="flex-1 md:flex-none">
          Download
        </Button>
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${spokenName}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-danger-soft hover:text-danger"
        >
          <Trash2 size={18} aria-hidden="true" />
        </button>
      </div>
    </article>
  );
};

export default FileRow;
