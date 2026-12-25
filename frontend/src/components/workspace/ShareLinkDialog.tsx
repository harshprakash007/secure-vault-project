import { useState } from 'react';
import Button from '../Button';
import Dialog, { DialogActions } from '../Dialog';
import Field from '../Field';

const ShareLinkDialog = ({ link, onClose }: { link: string; onClose: () => void }) => {
  const [message, setMessage] = useState('');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setMessage('Copied.');
    } catch {
      setMessage('This browser does not allow it. Select the link and copy it yourself.');
    }
  };

  return (
    <Dialog title="Copy link" onClose={onClose}>
      <p className="mb-4 text-muted">Send the passphrase separately.</p>
      <Field label="Link" type="text" readOnly value={link} className="font-mono" onFocus={(event) => event.target.select()} />
      <p role="status" className="mt-1.5 min-h-5 text-sm text-muted">{message}</p>
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>Close</Button>
        <Button onClick={handleCopy}>Copy link</Button>
      </DialogActions>
    </Dialog>
  );
};

export default ShareLinkDialog;
