import { FILE_ROW } from './FileRow';

const FileListSkeleton = () => (
  <div role="status" className="appear-late">
    <span className="sr-only">Loading your files…</span>
    <div aria-hidden="true" className="mt-1 divide-y divide-line">
      {[0, 1, 2].map((row) => (
        <div key={row} className={FILE_ROW}>
          <div className="flex h-[2.875rem] flex-col justify-center gap-3">
            <div className="h-3 w-56 max-w-full rounded bg-line" />
            <div className="h-2.5 w-32 rounded bg-line" />
          </div>
          <div className="h-11 rounded-md bg-line md:w-24" />
        </div>
      ))}
    </div>
  </div>
);

export default FileListSkeleton;
