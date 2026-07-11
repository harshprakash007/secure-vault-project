import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Shield, Loader2, Download } from 'lucide-react';
import networkClient, { ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import { decryptFileLocally } from '../utils/crypto';

const TicketView = () => {
    const { ticketId } = useParams<{ ticketId: string }>();
    const [pin, setPin] = useState('');
    const [isDownloading, setIsDownloading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState(false);

    const handleDownload = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pin.length < 4) return;

        setIsDownloading(true);
        setError(null);

        try {
            const response = await networkClient.post(
                `/assets/ticket/download/${ticketId}`,
                { pin },
                { responseType: 'arraybuffer' }
            );

            const ivHex = response.headers['x-crypto-iv'];
            const saltHex = response.headers['x-crypto-salt'];
            const contentDisposition = response.headers['content-disposition'];

            let filename = 'secure-file';
            if (contentDisposition && contentDisposition.includes('filename=')) {
                const matches = /filename="([^"]+)"/.exec(contentDisposition);
                if (matches && matches[1]) filename = matches[1];
            }

            const decryptedBuffer = await decryptFileLocally(response.data, pin, ivHex, saltHex);

            const blob = new Blob([decryptedBuffer], { type: 'application/octet-stream' });
            const downloadUrl = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = downloadUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(downloadUrl);

            setSuccess(true);
            setPin('');

        } catch (err) {
            const axiosError = err as AxiosError<ApiFault>;
            if (axiosError.response?.data instanceof ArrayBuffer) {
                const decoder = new TextDecoder('utf-8');
                const errorText = decoder.decode(axiosError.response.data);
                try {
                    const parsedError = JSON.parse(errorText);
                    setError(parsedError.fault || 'Decryption failed. Incorrect PIN.');
                } catch {
                    setError('Decryption failed. The file may be corrupted.');
                }
            } else {
                setError('Network error or ticket has expired.');
            }
        } finally {
            setIsDownloading(false);
        }
    };

    if (success) {
        return (
            <div className="flex items-center justify-center min-h-screen bg-slate-950 p-4">
            <div className="text-center p-8 bg-slate-900 border border-emerald-900/50 rounded-2xl max-w-md w-full shadow-[0_0_40px_-10px_rgba(52,211,153,0.15)]">
            <Shield className="text-emerald-400 mx-auto mb-4" size={48} />
            <h2 className="text-2xl font-bold text-white mb-2">File Secured</h2>
            <p className="text-slate-400">The file has been successfully decrypted and saved to your device. It has now been permanently destroyed from the server.</p>
            </div>
            </div>
        );
    }

    return (
        <div className="flex items-center justify-center min-h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/40 via-slate-950 to-slate-950 p-4">
        <div className="p-8 bg-slate-900/80 backdrop-blur-xl border border-slate-700/50 rounded-2xl max-w-md w-full shadow-2xl">
        <div className="flex items-center gap-3 mb-6 justify-center">
        <Shield className="text-cyan-400" size={32} />
        <h2 className="text-2xl font-bold text-white tracking-tight">SECURE <span className="text-indigo-400">TRANSFER</span></h2>
        </div>

        <p className="text-center text-slate-400 text-sm mb-8">
        This file is encrypted. Enter the decryption PIN provided by the sender to unlock it.
        </p>

        {error && (
            <div className="mb-6 p-3 rounded-lg bg-red-950/40 border border-red-900/50 text-red-400 text-sm text-center">
            {error}
            </div>
        )}

        <form onSubmit={handleDownload} className="space-y-6">
        <input
        type="password"
        placeholder="••••"
        value={pin}
        onChange={(e) => setPin(e.target.value)}
        className="w-full py-4 px-4 text-center text-2xl tracking-[0.5em] font-mono text-cyan-400 bg-slate-950/80 border border-slate-700/50 rounded-xl focus:ring-1 focus:ring-cyan-500/50 outline-none transition-all shadow-inner"
        autoFocus
        />
        <button
        type="submit"
        disabled={isDownloading || pin.length < 4}
        className="w-full py-4 text-sm font-bold tracking-widest text-white uppercase transition-all bg-gradient-to-r from-indigo-600 to-cyan-600 rounded-xl shadow-[0_0_20px_-5px_rgba(6,182,212,0.4)] hover:from-indigo-500 hover:to-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center gap-2"
        >
        {isDownloading ? <Loader2 className="animate-spin" size={20} /> : <Download size={20} />}
        {isDownloading ? 'DECRYPTING...' : 'UNLOCK & DOWNLOAD'}
        </button>
        </form>
        </div>
        </div>
    );
};

export default TicketView;
