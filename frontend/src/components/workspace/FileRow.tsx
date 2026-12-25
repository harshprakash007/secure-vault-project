import { Trash2 } from 'lucide-react';
import { VaultAsset } from '../../api/axios';
import { formatSize, plural, timeLeftFor } from '../../utils/format';
import Button from '../Button';

interface FileRowProps {
  file: VaultAsset;
  /** Undefined when this browser does not hold the file's key. */
  name?: string;
  now: number;
  onShare: () => void;
  onDecrypt: () => void;
  onDelete: () => void;
}

const FileRow = ({ file, name, now, onShare, onDecrypt, onDelete }: FileRowProps) => {
  const time = timeLeftFor(file.uploaded_at, now);
  const shareLinks = file._count?.access_tickets ?? 0;
  const spokenName = name ?? 'file with a hidden name';

  return (
    <article className="relative grid gap-x-6 gap-y-3 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0">
        <h3 className="font-semibold [overflow-wrap:anywhere]">{name ?? 'Name hidden'}</h3>
        <ul className="mt-0.5 flex flex-wrap gap-x-4 text-sm tabular-nums text-muted">
          <li className={time.isEndingSoon ? 'font-semibold text-warn' : ''}>{time.text}</li>
          {file.size_bytes > 0 && <li>{formatSize(file.size_bytes)}</li>}
          {shareLinks > 0 && <li>{plural(shareLinks, 'share link')}</li>}
          {file.failed_attempts > 0 && (
            <li className="font-semibold text-warn">{file.failed_attempts} of 3 wrong tries used</li>
          )}
        </ul>
        {name === undefined && (
          <p className="mt-1 max-w-prose text-sm text-muted">
            Uploaded from another browser, which holds its key. Share it from there.
          </p>
        )}
      </div>

      <div className="flex gap-2">
        {name !== undefined && (
          <Button variant="secondary" onClick={onShare} aria-label={`Copy link for ${spokenName}`} className="flex-1 whitespace-nowrap md:flex-none">
            Copy link
          </Button>
        )}
        <Button variant="secondary" onClick={onDecrypt} aria-label={`Download ${spokenName}`} className="flex-1 md:flex-none">
          Download
        </Button>
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${spokenName}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted hover:bg-danger-soft hover:text-danger"
        >
          <Trash2 size={18} aria-hidden="true" />
        </button>
      </div>

      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-line">
        <div
          className={`h-full ${time.isEndingSoon ? 'bg-warn' : 'bg-accent'}`}
          style={{ width: `${time.fraction * 100}%` }}
        />
      </div>
    </article>
  );
};

export default FileRow;
