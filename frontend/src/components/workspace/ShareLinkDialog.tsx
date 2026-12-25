import { useState } from 'react';
import Button from '../Button';
import Dialog from '../Dialog';
import Field from '../Field';

const ShareLinkDialog = ({ link, onClose }: { link: string; onClose: () => void }) => {
  const [message, setMessage] = useState('');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setMessage('Copied.');
    } catch {
      setMessage('This browser does not allow copying. Select the link above and copy it yourself.');
    }
  };

  return (
    <Dialog title="Your share link" onClose={onClose}>
      <p className="mb-5 text-muted">It works for as long as the file exists. Send the passphrase separately.</p>
      <Field label="Link" type="text" readOnly value={link} className="font-mono" onFocus={(event) => event.target.select()} />
      <p role="status" className="mt-2 min-h-6 text-sm text-muted">{message}</p>
      <div className="mt-3 flex flex-col-reverse gap-3 min-[420px]:flex-row min-[420px]:justify-end">
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button onClick={handleCopy}>Copy link</Button>
      </div>
    </Dialog>
  );
};

export default ShareLinkDialog;
