import React, { useEffect, useState, useRef } from 'react';
import { useSession } from '../context/AuthContext';
import { Link } from 'react-router-dom';
import { LogOut, FileText, Loader2, FilePlus, Trash2, Key, Shield, Share2, Download, Upload, UserX, FolderUp } from 'lucide-react';
import networkClient, { VaultAsset, AssetIndexResponse, TicketGenerationResponse, ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import { decryptFile, decryptFileName, deriveAccess, saveBlobAs, MIN_PASSPHRASE_LENGTH } from '../utils/crypto';
import { forgetLinkKey, linkKeyFromText, recallLinkKey, rememberLinkKey, shareLinkFor } from '../utils/linkKeys';
import { encryptAndUpload } from '../utils/upload';
import JSZip from 'jszip';
import toast from 'react-hot-toast';

const Dashboard = () => {
  const { destroySession } = useSession();

  const [files, setFiles] = useState<VaultAsset[]>([]);
  // File names, decrypted in this browser for the files whose key it holds.
  const [fileNames, setFileNames] = useState<Record<string, string>>({});
  // A file key pasted by the owner, when this browser does not hold it.
  const [downloadKeyText, setDownloadKeyText] = useState<string>('');
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadCount, setUploadCount] = useState<number>(0);
  const [passphrase, setPassphrase] = useState<string>('');

  // Download state variables
  const [downloadAssetId, setDownloadAssetId] = useState<string | null>(null);
  const [downloadPassphrase, setDownloadPassphrase] = useState<string>('');
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  const [isDragging, setIsDragging] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const fetchFiles = async () => {
    try {
      const response = await networkClient.get<AssetIndexResponse>('/assets/index');
      setFiles(response.data.assets);

      // The server only has encrypted names. Decrypt the ones this browser has the key for.
      const names: Record<string, string> = {};
      for (const asset of response.data.assets) {
        const linkKey = recallLinkKey(asset.id);
        if (!linkKey) continue;
        try {
          names[asset.id] = await decryptFileName(asset.encrypted_filename, asset.filename_iv, linkKey);
        } catch {
          // A key that does not fit this file: leave the name hidden.
        }
      }
      setFileNames(names);
    } catch (error) {
      console.error('Failed to fetch files:', error);
    }
  };

  useEffect(() => {
    fetchFiles();
  }, []);

  const processFiles = async (selectedFiles: File[]) => {
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      toast.error(`A passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters is required to secure your files.`);
      return;
    }

    if (selectedFiles.length === 0) return;

    if (selectedFiles.length > 50) {
      toast.error('You can only upload a maximum of 50 files at a time.');
      return;
    }

    setIsUploading(true);
    setUploadCount(selectedFiles.length);

    try {
      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        setUploadCount(i + 1);

        // Encrypt in the browser and send straight to storage. The passphrase, the
        // file's random key and the file name never reach the server in readable form.
        const { asset, linkKey } = await encryptAndUpload(file, passphrase);
        rememberLinkKey(asset.id, linkKey);
      }

      setPassphrase('');
      toast.success(`${selectedFiles.length} file${selectedFiles.length > 1 ? 's' : ''} encrypted and stored.`);
      await fetchFiles();
    } catch (error) {
      const axiosError = error as AxiosError<ApiFault>;
      console.error('Upload failed:', axiosError);
      toast.error(axiosError.response?.data?.fault || 'Upload failed. Please try again.');
    } finally {
      setIsUploading(false);
      setUploadCount(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    await processFiles(Array.from(e.target.files));
  };

  const handleFolderSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      toast.error(`A passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters is required.`);
      return;
    }

    setIsUploading(true);
    const folderFiles = Array.from(e.target.files);

    try {
      // Determine the folder name from the relative path
      const firstPath = (folderFiles[0] as any).webkitRelativePath || folderFiles[0].name;
      const folderName = firstPath.split('/')[0] || 'folder';

      toast.loading(`Zipping ${folderFiles.length} files from "${folderName}"...`, { id: 'zip-progress' });

      // Zip all files in-browser using JSZip
      const zip = new JSZip();
      for (const file of folderFiles) {
        const relativePath = (file as any).webkitRelativePath || file.name;
        const arrayBuffer = await file.arrayBuffer();
        zip.file(relativePath, arrayBuffer);
      }

      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const zipFile = new File([zipBlob], `${folderName}.zip`, { type: 'application/zip' });

      toast.dismiss('zip-progress');
      toast.loading(`Encrypting & uploading ${folderName}.zip...`, { id: 'folder-upload' });

      // Use the same S3 presigned URL flow
      await processFiles([zipFile]);

      toast.dismiss('folder-upload');
    } catch (error) {
      console.error('Folder upload failed:', error);
      toast.dismiss('zip-progress');
      toast.dismiss('folder-upload');
      toast.error('Failed to zip and upload folder.');
    } finally {
      setIsUploading(false);
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isUploading) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (isUploading) return;
    const droppedFiles = Array.from(e.dataTransfer.files);
    if (droppedFiles.length > 0) {
      await processFiles(droppedFiles);
    }
  };

  const handleDownload = async () => {
    const asset = files.find((file) => file.id === downloadAssetId);
    if (!asset || downloadPassphrase.length < MIN_PASSPHRASE_LENGTH) return;

    const linkKey = recallLinkKey(asset.id) ?? linkKeyFromText(downloadKeyText);
    if (!linkKey) {
      toast.error('Paste this file\'s key, or its share link. This browser does not have it.');
      return;
    }
    setIsDownloading(true);

    try {
      // Refresh the session first, so an expired session is not mistaken for a wrong passphrase.
      await networkClient.get('/assets/index');

      // Turn the passphrase and the file key into the encryption key (kept here)
      // and the verifier (sent to the server).
      const { key, verifierHex } = await deriveAccess(downloadPassphrase, asset.crypto_salt, linkKey);

      const response = await networkClient.post(
        `/assets/download/${asset.id}`,
        { access_verifier: verifierHex }
      );
      const { downloadUrl, crypto_iv: ivHex, encrypted_filename, filename_iv } = response.data;

      // Fetch the encrypted file straight from storage, then decrypt it in the browser.
      const storageResponse = await fetch(downloadUrl);
      if (!storageResponse.ok) throw new Error('Failed to fetch file from storage');
      const decryptedBlob = await decryptFile(await storageResponse.blob(), key, ivHex);

      saveBlobAs(decryptedBlob, await decryptFileName(encrypted_filename, filename_iv, linkKey));
      toast.success('File decrypted and downloaded successfully!');

      // Reset states and refresh the file list (file is now burned)
      forgetLinkKey(asset.id);
      setDownloadAssetId(null);
      setDownloadPassphrase('');
      setDownloadKeyText('');
      await fetchFiles();

    } catch (error) {
      const axiosError = error as AxiosError<ApiFault>;
      if (axiosError.response?.data?.fault) {
        toast.error(axiosError.response.data.fault);
        if (axiosError.response.status !== 401) {
          // The file is gone (destroyed, expired or already downloaded).
          setDownloadAssetId(null);
          setDownloadPassphrase('');
          setDownloadKeyText('');
        }
        await fetchFiles();
      } else {
        toast.error('Download or decryption failed. Please try again within 5 minutes.');
      }
    } finally {
      setIsDownloading(false);
    }
  };

  const handleGenerateTicket = async (assetId: string) => {
    const linkKey = recallLinkKey(assetId);
    if (!linkKey) {
      toast.error('This browser does not hold this file\'s key, so it cannot build a share link. Use the browser you uploaded from.');
      return;
    }
    try {
      const response = await networkClient.post<TicketGenerationResponse>('/assets/ticket', {
        asset_id: assetId,
        valid_hours: 24
      });

      // The key goes after "#", which browsers never send to any server.
      await navigator.clipboard.writeText(shareLinkFor(response.data.ticket_id, linkKey));
      toast.success('Share link copied. Send the passphrase separately. (Expires in 24 hours)');
      await fetchFiles();
    } catch (error) {
      console.error('Link generation failed:', error);
      toast.error('Failed to create sharing link.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Are you sure you want to permanently delete this file?')) return;

    try {
      await networkClient.delete(`/assets/${id}`);
      forgetLinkKey(id);
      await fetchFiles();
    } catch (error) {
      console.error('Delete failed:', error);
      toast.error('Failed to delete the file.');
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
    <div className="flex items-center space-x-2">
    <Link
    to="/account"
    className="flex items-center px-4 py-2 space-x-2 text-sm font-semibold tracking-wide uppercase transition-all rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-cyan-950/30 border border-transparent hover:border-cyan-900/50"
    >
    <UserX size={16} className="text-slate-500" />
    <span>Account</span>
    </Link>
    <button
    onClick={destroySession}
    className="flex items-center px-4 py-2 space-x-2 text-sm font-semibold tracking-wide uppercase transition-all rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-950/30 border border-transparent hover:border-red-900/50"
    >
    <LogOut size={16} />
    <span>Sign Out</span>
    </button>
    </div>
    </header>

    {/* Main Content Area */}
    <main className="relative z-10 w-full max-w-6xl p-8 mx-auto mt-6">
    {/* Upload Panel */}
    <section
    className={`p-8 mb-10 bg-slate-900/40 backdrop-blur-xl border shadow-[0_0_40px_-15px_rgba(99,102,241,0.2)] rounded-2xl relative overflow-hidden transition-all duration-300 ${
      isDragging
        ? 'border-cyan-400 bg-cyan-950/20 shadow-[0_0_60px_-10px_rgba(34,211,238,0.3)]'
        : 'border-slate-700/50'
    }`}
    onDragOver={handleDragOver}
    onDragLeave={handleDragLeave}
    onDrop={handleDrop}
    >
    <div className="absolute -top-24 -right-24 w-64 h-64 bg-indigo-500/10 rounded-full blur-[80px]"></div>

    {/* Drag overlay */}
    {isDragging && (
      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950/60 backdrop-blur-sm rounded-2xl border-2 border-dashed border-cyan-400/50">
      <Upload size={48} className="text-cyan-400 mb-3 animate-bounce" />
      <p className="text-cyan-400 font-bold tracking-widest uppercase text-sm">Drop files to encrypt & upload</p>
      </div>
    )}

    <h2 className="mb-2 text-2xl font-bold tracking-tight text-white flex items-center gap-3">
    <FilePlus className="text-cyan-400" />
    Upload Files
    </h2>
    <p className="mb-8 text-slate-400 text-sm tracking-wide">
    Files and their names are encrypted in your browser. The passphrase and the keys never leave it, so the server cannot read your files.
    </p>

    <div className="flex flex-col md:flex-row md:items-end gap-6">
    <div className="flex-1 max-w-sm">
    <label className="block mb-2 text-[11px] font-bold tracking-widest text-slate-400 uppercase">
    Encryption passphrase (min {MIN_PASSPHRASE_LENGTH} characters)
    </label>
    <div className="relative">
    <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none">
    <Key size={16} className="text-slate-500" />
    </div>
    <input
    type="password"
    value={passphrase}
    onChange={(e) => setPassphrase(e.target.value)}
    placeholder="At least 12 characters"
    className="w-full py-3 pl-12 pr-4 text-lg font-mono text-cyan-400 bg-slate-950/80 border border-slate-700/50 rounded-xl focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 outline-none transition-all shadow-inner"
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

    <input
    type="file"
    ref={folderInputRef}
    onChange={handleFolderSelect}
    className="hidden"
    {...({ webkitdirectory: '', directory: '' } as any)}
    />

    <button
    onClick={() => fileInputRef.current?.click()}
    disabled={isUploading || passphrase.length < MIN_PASSPHRASE_LENGTH}
    className="flex items-center justify-center px-8 py-3.5 space-x-3 text-white transition-all bg-gradient-to-r from-indigo-600 to-cyan-600 rounded-xl shadow-[0_0_20px_-5px_rgba(6,182,212,0.4)] hover:from-indigo-500 hover:to-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-bold tracking-wide disabled:opacity-50 disabled:cursor-not-allowed md:w-auto w-full"
    >
    {isUploading ? <Loader2 className="animate-spin" size={20} /> : <FilePlus size={20} />}
    <span>{isUploading ? `ENCRYPTING & UPLOADING (${uploadCount})...` : 'SELECT FILES'}</span>
    </button>

    <button
    onClick={() => folderInputRef.current?.click()}
    disabled={isUploading || passphrase.length < MIN_PASSPHRASE_LENGTH}
    className="flex items-center justify-center px-8 py-3.5 space-x-3 text-white transition-all bg-gradient-to-r from-violet-600 to-fuchsia-600 rounded-xl shadow-[0_0_20px_-5px_rgba(168,85,247,0.4)] hover:from-violet-500 hover:to-fuchsia-500 focus:outline-none focus:ring-2 focus:ring-violet-500/50 font-bold tracking-wide disabled:opacity-50 disabled:cursor-not-allowed md:w-auto w-full"
    >
    {isUploading ? <Loader2 className="animate-spin" size={20} /> : <FolderUp size={20} />}
    <span>{isUploading ? 'PROCESSING...' : 'UPLOAD FOLDER'}</span>
    </button>
    </div>

    {/* Drop zone hint */}
    {!isUploading && (
      <p className="mt-4 text-[11px] text-slate-500 tracking-widest uppercase text-center font-bold">
      Or drag and drop files here
      </p>
    )}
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
        <p className="font-semibold truncate text-slate-200 mb-1" title={fileNames[file.id] ?? 'The name is encrypted. This browser does not hold this file\'s key.'}>
        {fileNames[file.id] ?? 'Encrypted file'}
        </p>
        
        {/* Metadata Row 1 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] uppercase tracking-widest font-bold mb-2">
        <span className="text-emerald-400 bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-900/50">E2E ENCRYPTED</span>
        {file.size_bytes > 0 && (
            <span className="text-slate-400">{(file.size_bytes / 1024 / 1024).toFixed(2)} MB</span>
        )}
        </div>

        {/* Metadata Row 2 */}
        <div className="flex flex-col gap-1 text-[10px] uppercase tracking-widest font-bold text-slate-500 mb-4">
        <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-500"></span>
            Expires in: {Math.max(0, 24 - Math.floor((Date.now() - new Date(file.uploaded_at).getTime()) / (1000 * 60 * 60)))} hours
        </div>
        {(file._count?.access_tickets ?? 0) > 0 && (
            <div className="flex items-center gap-1.5 text-indigo-400">
                <Share2 size={10} />
                {file._count?.access_tickets} Active Share Link{(file._count?.access_tickets !== 1) ? 's' : ''}
            </div>
        )}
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
      Enter the passphrase to decrypt this file. It can be downloaded once, and is destroyed on the server 5 minutes later.
      </p>

      <input
      type="password"
      placeholder="Passphrase"
      value={downloadPassphrase}
      onChange={(e) => setDownloadPassphrase(e.target.value)}
      className="w-full py-3 px-4 mb-4 text-lg font-mono text-emerald-400 bg-slate-950/80 border border-slate-700/50 rounded-xl focus:ring-1 focus:ring-emerald-500/50 outline-none transition-all"
      autoFocus
      />

      {!recallLinkKey(downloadAssetId) && (
        <input
        type="text"
        placeholder="File key or share link"
        value={downloadKeyText}
        onChange={(e) => setDownloadKeyText(e.target.value)}
        className="w-full py-3 px-4 mb-4 text-sm font-mono text-emerald-400 bg-slate-950/80 border border-slate-700/50 rounded-xl focus:ring-1 focus:ring-emerald-500/50 outline-none transition-all"
        />
      )}

      <div className="flex gap-3">
      <button
      onClick={() => {
        setDownloadAssetId(null);
        setDownloadPassphrase('');
        setDownloadKeyText('');
      }}
      disabled={isDownloading}
      className="flex-1 px-4 py-3 text-sm font-bold tracking-wide text-slate-400 uppercase transition-all bg-slate-800 rounded-xl hover:bg-slate-700"
      >
      Cancel
      </button>
      <button
      onClick={handleDownload}
      disabled={isDownloading || downloadPassphrase.length < MIN_PASSPHRASE_LENGTH}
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
