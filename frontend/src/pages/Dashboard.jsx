import { useContext, useEffect, useState, useRef } from 'react';
import { SessionContext } from '../context/AuthContext';
import { LogOut, FileText, Loader2, FilePlus, Trash2, Key } from 'lucide-react';
import networkClient from '../api/axios';

const Dashboard = () => {
  const { destroySession } = useContext(SessionContext);
  const [files, setFiles] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadCount, setUploadCount] = useState(0);
  const [pin, setPin] = useState('');
  const fileInputRef = useRef(null);

  const fetchFiles = async () => {
    try {
      const response = await networkClient.get('/assets/index');
      setFiles(response.data.assets);
    } catch (error) {
      console.error('Failed to fetch files:', error);
    }
  };

  useEffect(() => {
    fetchFiles();
  }, []);

  const handleFileSelect = async (e) => {
    if (pin.length < 4) {
      alert('Please enter a PIN of at least 4 characters before uploading.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const selectedFiles = Array.from(e.target.files);
    if (selectedFiles.length === 0) return;

    if (selectedFiles.length > 10) {
      alert('You can only upload up to 10 files at a time.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setIsUploading(true);
    setUploadCount(selectedFiles.length);

    const formData = new FormData();
    formData.append('pin', pin);

    selectedFiles.forEach(file => {
      formData.append('encrypted_payloads', file);
    });

    try {
      await networkClient.post('/assets/ingest', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setPin('');
      await fetchFiles();
    } catch (error) {
      console.error('Upload failed:', error);
      alert(error.response?.data?.fault || 'Failed to upload files. Please check the server logs.');
    } finally {
      setIsUploading(false);
      setUploadCount(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleGenerateTicket = async (assetId) => {
    try {
      const response = await networkClient.post('/assets/ticket/generate', {
        asset_id: assetId,
        valid_hours: 24 // Ticket expires in 24 hours
      });

      const shareUrl = `${window.location.origin}/ticket/${response.data.ticket_id}`;

      // Copy to clipboard
      await navigator.clipboard.writeText(shareUrl);
      alert('Secure Ticket Generated! The link has been copied to your clipboard.');

    } catch (error) {
      console.error('Ticket generation failed:', error);
      alert('Failed to generate sharing ticket.');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to permanently delete this file?')) return;

    try {
      await networkClient.delete(`/assets/remove/${id}`);
      await fetchFiles();
    } catch (error) {
      console.error('Delete failed:', error);
      alert('Failed to delete the file.');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-slate-50">
    <header className="flex items-center justify-between px-8 py-5 bg-white border-b border-slate-200">
    <div className="flex items-center space-x-3 text-indigo-700">
    <FileText size={24} className="text-indigo-600" />
    <h1 className="text-xl font-bold tracking-tight">SecureDrop</h1>
    </div>
    <button
    onClick={destroySession}
    className="flex items-center px-4 py-2 space-x-2 text-sm font-medium transition-colors rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100"
    >
    <LogOut size={16} />
    <span>Log Out</span>
    </button>
    </header>

    <main className="w-full max-w-5xl p-8 mx-auto mt-6">
    <section className="p-8 mb-8 bg-white border shadow-sm rounded-xl border-slate-200">
    <h2 className="mb-2 text-2xl font-semibold tracking-tight text-slate-800">
    Secure Upload
    </h2>
    <p className="mb-6 text-slate-500">Set a one-time PIN and select files to encrypt and upload.</p>

    <div className="flex items-end space-x-4">
    <div className="flex-1 max-w-xs">
    <label className="block mb-2 text-sm font-medium text-slate-700">
    Unlock PIN (Min 4 chars)
    </label>
    <div className="relative">
    <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
    <Key size={16} className="text-slate-400" />
    </div>
    <input
    type="password"
    value={pin}
    onChange={(e) => setPin(e.target.value)}
    placeholder="e.g. 8492"
    className="w-full py-2.5 pl-10 pr-4 text-sm border rounded-md border-slate-300 focus:ring-2 focus:ring-indigo-600 focus:border-transparent outline-none"
    disabled={isUploading}
    />
    </div>
    </div>

    <input
    type="file"
    ref={fileInputRef}
    onChange={handleFileSelect}
    className="hidden"
    multiple
    />

    <button
    onClick={() => fileInputRef.current?.click()}
    disabled={isUploading || pin.length < 4}
    className="flex items-center px-6 py-2.5 space-x-3 text-white transition-all bg-indigo-600 rounded-md shadow-sm hover:bg-indigo-700 focus:ring-4 focus:ring-indigo-100 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
    >
    {isUploading ? <Loader2 className="animate-spin" size={20} /> : <FilePlus size={20} />}
    <span>{isUploading ? `Encrypting ${uploadCount}...` : 'Select & Upload'}</span>
    </button>
    </div>
    </section>

    <section>
    <h3 className="mb-5 text-sm font-semibold tracking-wider uppercase text-slate-500">
    Your Secured Assets ({files.length})
    </h3>
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
    {files.length === 0 ? (
      <p className="text-sm text-slate-400">No files uploaded yet.</p>
    ) : (
      files.map((file) => (
        <article key={file.id} className="relative flex items-start p-5 pr-12 space-x-4 transition-colors bg-white border rounded-lg border-slate-200 hover:border-indigo-300 group">
        <div className="p-2.5 text-indigo-600 bg-indigo-50 rounded-md">
        <FileText size={20} />
        </div>
        <div className="flex-1 min-w-0">
        <p className="font-medium truncate text-slate-800" title={file.original_filename}>
        {file.original_filename}
        </p>
        <div className="flex items-center mt-1 space-x-2 text-xs text-slate-500">
        <span className="inline-flex items-center px-2 py-0.5 rounded text-emerald-700 bg-emerald-50 font-medium">
        PIN Protected
        </span>
        <span>{new Date(file.uploaded_at).toLocaleDateString()}</span>
        </div>

        {/* Share Link Data & Ticket Button */}
        <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
        <div>ID: <span className="font-mono">{file.id.split('-')[0]}...</span></div>
        <button
        onClick={() => handleGenerateTicket(file.id)}
        className="text-emerald-600 hover:text-emerald-800 font-medium px-2 py-1 bg-emerald-50 rounded-md transition-colors"
        >
        Copy Ticket Link
        </button>
        </div>
        </div>

        <button
        onClick={() => handleDelete(file.id)}
        className="absolute p-2 transition-all rounded-md opacity-0 right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600 hover:bg-red-50 group-hover:opacity-100"
        title="Destroy File"
        >
        <Trash2 size={18} />
        </button>
        </article>
      ))
    )}
    </div>
    </section>
    </main>
    </div>
  );
};

export default Dashboard;
