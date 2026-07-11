import React, { useEffect, useState, useRef } from 'react';
import { useSession } from '../context/AuthContext';
import { LogOut, FileText, Loader2, FilePlus, Trash2, Key, Shield, Share2, Download } from 'lucide-react';
import networkClient, { VaultAsset, AssetIndexResponse, TicketGenerationResponse, ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import { encryptFileLocally, decryptFileLocally } from '../utils/crypto';

const Dashboard = () => {
  const { destroySession } = useSession();

  const [files, setFiles] = useState<VaultAsset[]>([]);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadCount, setUploadCount] = useState<number>(0);
  const [pin, setPin] = useState<string>('');

  // Download state variables
  const [downloadAssetId, setDownloadAssetId] = useState<string | null>(null);
  const [downloadPin, setDownloadPin] = useState<string>('');
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchFiles = async () => {
    try {
      const response = await networkClient.get<AssetIndexResponse>('/assets/index');
      setFiles(response.data.assets);
    } catch (error) {
      console.error('Failed to fetch files:', error);
    }
  };

  useEffect(() => {
    fetchFiles();
  }, []);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (pin.length < 4) {
      alert('A PIN of at least 4 characters is required to secure your files.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (!e.target.files) return;

    const selectedFiles = Array.from(e.target.files);
    if (selectedFiles.length === 0) return;

    if (selectedFiles.length > 10) {
      alert('You can only upload a maximum of 10 files at a time.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setIsUploading(true);
    setUploadCount(selectedFiles.length);

    const formData = new FormData();
    formData.append('pin', pin);

    try {
      for (const file of selectedFiles) {
        const { encryptedBlob, ivHex, saltHex } = await encryptFileLocally(file, pin);

        formData.append('encrypted_payloads', encryptedBlob, file.name);
        formData.append('ivs', ivHex);
        formData.append('salts', saltHex);
      }

      await networkClient.post('/assets/ingest', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      setPin('');
      await fetchFiles();
    } catch (error) {
      const axiosError = error as AxiosError<ApiFault>;
      console.error('Upload failed:', axiosError);
      alert(axiosError.response?.data?.fault || 'Upload failed. Please try again.');
    } finally {
      setIsUploading(false);
      setUploadCount(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownload = async () => {
    if (!downloadAssetId || downloadPin.length < 4) return;
    setIsDownloading(true);

    try {
      // responseType 'arraybuffer' prevents Axios from corrupting the binary data
      const response = await networkClient.post(
        `/assets/download/${downloadAssetId}`,
        { pin: downloadPin },
        { responseType: 'arraybuffer' }
      );

      // Axios converts header keys to lowercase
      const ivHex = response.headers['x-crypto-iv'];
      const saltHex = response.headers['x-crypto-salt'];
      const contentDisposition = response.headers['content-disposition'];

      let filename = 'decrypted-vault-file';
      if (contentDisposition && contentDisposition.includes('filename=')) {
        const matches = /filename="([^"]+)"/.exec(contentDisposition);
        if (matches && matches[1]) filename = matches[1];
      }

      // Run browser-side decryption
      const decryptedBuffer = await decryptFileLocally(
        response.data,
        downloadPin,
        ivHex,
        saltHex
      );

      // Trigger the browser to save the file
      const blob = new Blob([decryptedBuffer], { type: 'application/octet-stream' });
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(downloadUrl);

      alert('File decrypted and downloaded successfully!');

      // Reset states and refresh the file list (file is now burned)
      setDownloadAssetId(null);
      setDownloadPin('');
      await fetchFiles();

    } catch (error) {
      const axiosError = error as AxiosError<ApiFault>;
      // Handle binary response errors
      if (axiosError.response?.data instanceof ArrayBuffer) {
        const decoder = new TextDecoder('utf-8');
        const errorText = decoder.decode(axiosError.response.data);
        try {
          const parsedError = JSON.parse(errorText);
          alert(parsedError.fault || 'Decryption failed. Incorrect PIN.');
        } catch {
          alert('Decryption failed. The file may be corrupted.');
        }
      } else {
        alert('Network error during download.');
      }
    } finally {
      setIsDownloading(false);
    }
  };

  const handleGenerateTicket = async (assetId: string) => {
    try {
      const response = await networkClient.post<TicketGenerationResponse>('/assets/ticket/generate', {
        asset_id: assetId,
        valid_hours: 24
      });

      const shareUrl = `${window.location.origin}/ticket/${response.data.ticket_id}`;
      await navigator.clipboard.writeText(shareUrl);
      alert('Secure download link copied to clipboard! (Expires in 24 hours)');
    } catch (error) {
      console.error('Link generation failed:', error);
      alert('Failed to create sharing link.');
    }
  };

  const handleDelete = async (id: string) => {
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
    <div className="flex-1 flex flex-col min-h-screen bg-slate-950 text-slate-200 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 relative overflow-hidden">
    {/* Top Navigation Bar */}
    <header className="relative z-20 flex items-center justify-between px-8 py-5 bg-slate-900/50 backdrop-blur-md border-b border-slate-800/50">
    <div className="flex items-center space-x-3 text-cyan-400">
    <Shield size={24} className="drop-shadow-[0_0_8px_rgba(34,211,238,0.5)]" />
    <h1 className="text-xl font-bold tracking-widest uppercase">
    Secure<span className="text-indigo-400">Vault</span>
    </h1>
    </div>
    <button
    onClick={destroySession}
    className="flex items-center px-4 py-2 space-x-2 text-sm font-semibold tracking-wide uppercase transition-all rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-950/30 border border-transparent hover:border-red-900/50"
    >
    <LogOut size={16} />
    <span>Sign Out</span>
    </button>
    </header>

    {/* Main Content Area */}
    <main className="relative z-10 w-full max-w-6xl p-8 mx-auto mt-6">
    {/* Upload Panel */}
    <section className="p-8 mb-10 bg-slate-900/40 backdrop-blur-xl border border-slate-700/50 shadow-[0_0_40px_-15px_rgba(99,102,241,0.2)] rounded-2xl relative overflow-hidden">
    <div className="absolute -top-24 -right-24 w-64 h-64 bg-indigo-500/10 rounded-full blur-[80px]"></div>

    <h2 className="mb-2 text-2xl font-bold tracking-tight text-white flex items-center gap-3">
    <FilePlus className="text-cyan-400" />
    Upload Files
    </h2>
    <p className="mb-8 text-slate-400 text-sm tracking-wide">
    Files are encrypted locally in your browser. The server never sees your data.
    </p>

    <div className="flex flex-col md:flex-row md:items-end gap-6">
    <div className="flex-1 max-w-sm">
    <label className="block mb-2 text-[11px] font-bold tracking-widest text-slate-400 uppercase">
    Encryption PIN (Min 4 chars)
    </label>
    <div className="relative">
    <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none">
    <Key size={16} className="text-slate-500" />
    </div>
    <input
    type="password"
    value={pin}
    onChange={(e) => setPin(e.target.value)}
    placeholder="••••"
    className="w-full py-3 pl-12 pr-4 text-lg tracking-[0.5em] font-mono text-cyan-400 bg-slate-950/80 border border-slate-700/50 rounded-xl focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none transition-all shadow-inner"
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
    className="flex items-center justify-center px-8 py-3.5 space-x-3 text-white transition-all bg-gradient-to-r from-indigo-600 to-cyan-600 rounded-xl shadow-[0_0_20px_-5px_rgba(6,182,212,0.4)] hover:from-indigo-500 hover:to-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-bold tracking-wide disabled:opacity-50 disabled:cursor-not-allowed md:w-auto w-full"
    >
    {isUploading ? <Loader2 className="animate-spin" size={20} /> : <FilePlus size={20} />}
    <span>{isUploading ? `ENCRYPTING & UPLOADING (${uploadCount})...` : 'SELECT FILES'}</span>
    </button>
    </div>
    </section>

    {/* File Grid */}
    <section>
    <div className="flex items-center justify-between mb-6">
    <h3 className="text-xs font-bold tracking-widest uppercase text-slate-500 flex items-center gap-2">
    <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse"></div>
    Your Files ({files.length})
    </h3>
    </div>

    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
    {files.length === 0 ? (
      <div className="col-span-full p-12 text-center border border-dashed border-slate-700/50 rounded-2xl bg-slate-900/20">
      <p className="text-slate-500 font-medium tracking-wide">Your vault is empty. Upload a file above to get started.</p>
      </div>
    ) : (
      files.map((file) => (
        <article key={file.id} className="relative flex flex-col p-5 transition-all bg-slate-900/60 border rounded-xl border-slate-700/50 hover:border-cyan-500/50 hover:shadow-[0_0_25px_-10px_rgba(34,211,238,0.2)] group backdrop-blur-sm">
        <div className="flex items-start justify-between mb-4">
        <div className="p-3 text-cyan-400 bg-slate-800/80 rounded-lg shadow-inner border border-slate-700/50">
        <FileText size={20} />
        </div>
        <div className="flex gap-2">
        <button
        onClick={() => setDownloadAssetId(file.id)}
        className="flex items-center gap-1.5 text-xs font-bold text-indigo-400 hover:text-indigo-300 transition-colors px-3 py-1.5 bg-indigo-950/30 rounded-lg border border-indigo-900/50 hover:bg-indigo-900/40 opacity-0 group-hover:opacity-100"
        title="Decrypt & Download"
        >
        <Download size={14} />
        DECRYPT
        </button>
        <button
        onClick={() => handleDelete(file.id)}
        className="p-2 transition-all rounded-md text-slate-600 hover:text-red-400 hover:bg-red-950/50 opacity-0 group-hover:opacity-100"
        title="Delete File"
        >
        <Trash2 size={18} />
        </button>
        </div>
        </div>
        <div className="flex-1">
        <p className="font-semibold truncate text-slate-200 mb-1" title={file.original_filename}>
        {file.original_filename}
        </p>
        <div className="flex items-center space-x-2 text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-4">
        <span className="text-emerald-400">E2E ENCRYPTED</span>
        <span>•</span>
        <span>{new Date(file.uploaded_at).toLocaleDateString()}</span>
        </div>
        </div>
        <div className="pt-4 mt-auto border-t border-slate-800/50 flex items-center justify-between">
        <div className="text-[10px] font-mono text-slate-600 uppercase tracking-widest">
        ID: {file.id.split('-')[0]}
        </div>
        <button
        onClick={() => handleGenerateTicket(file.id)}
        className="flex items-center gap-1.5 text-xs font-bold text-cyan-400 hover:text-cyan-300 transition-colors px-3 py-1.5 bg-cyan-950/30 rounded-lg border border-cyan-900/50 hover:bg-cyan-900/40"
        >
        <Share2 size={14} />
        SHARE LINK
        </button>
        </div>
        </article>
      ))
    )}
    </div>
    </section>

    {/* Decryption Modal */}
    {downloadAssetId && (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
      <div className="w-full max-w-sm p-8 border bg-slate-900 border-slate-700/50 rounded-2xl shadow-2xl">
      <h3 className="mb-2 text-xl font-bold tracking-tight text-white flex items-center gap-2">
      <Shield className="text-emerald-400" size={24} />
      DECRYPT FILE
      </h3>
      <p className="mb-6 text-sm text-slate-400 tracking-wide">
      Enter your secure PIN to decrypt this file. It will be permanently destroyed from the server after this download.
      </p>

      <input
      type="password"
      placeholder="••••"
      value={downloadPin}
      onChange={(e) => setDownloadPin(e.target.value)}
      className="w-full py-3 px-4 mb-4 text-lg tracking-[0.5em] font-mono text-emerald-400 bg-slate-950/80 border border-slate-700/50 rounded-xl focus:ring-1 focus:ring-emerald-500/50 outline-none transition-all"
      autoFocus
      />

      <div className="flex gap-3">
      <button
      onClick={() => {
        setDownloadAssetId(null);
        setDownloadPin('');
      }}
      disabled={isDownloading}
      className="flex-1 px-4 py-3 text-sm font-bold tracking-wide text-slate-400 uppercase transition-all bg-slate-800 rounded-xl hover:bg-slate-700"
      >
      Cancel
      </button>
      <button
      onClick={handleDownload}
      disabled={isDownloading || downloadPin.length < 4}
      className="flex-1 px-4 py-3 text-sm font-bold tracking-wide text-white uppercase transition-all bg-emerald-600 rounded-xl hover:bg-emerald-500 disabled:opacity-50 flex justify-center items-center gap-2"
      >
      {isDownloading ? <Loader2 className="animate-spin" size={18} /> : 'DECRYPT'}
      </button>
      </div>
      </div>
      </div>
    )}
    </main>
    </div>
  );
};

export default Dashboard;
