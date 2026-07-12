import React, { useState } from "react";
import { useParams } from "react-router-dom";
import {
  Lock,
  Download,
  AlertTriangle,
  CheckCircle,
  Loader2,
  ShieldAlert
} from "lucide-react";
import networkClient from "../api/axios";
import { decryptFileLocally } from "../utils/crypto";

// Define the shape of our status state
type DownloadStatus = "idle" | "downloading" | "success" | "destroyed" | "error";

const DownloadPage: React.FC = () => {
  const { id, ticketId } = useParams<{ id: string; ticketId: string }>();
  const [pin, setPin] = useState<string>("");
  const [status, setStatus] = useState<DownloadStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string>("");

  const handleDownload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (pin.length < 4) {
      setErrorMessage("PIN must be at least 4 characters.");
      return;
    }

    setStatus("downloading");
    setErrorMessage("");

    try {
      const endpoint = ticketId
      ? `/assets/ticket/download/${ticketId}`
      : `/assets/download/${id}`;

      const response = await networkClient.post(
        endpoint,
        { pin }
      );

      const { downloadUrl, crypto_iv: ivHex, crypto_salt: saltHex, original_filename: filename } = response.data;

      // Fetch the binary file directly from S3 using the Presigned URL
      const s3Response = await fetch(downloadUrl);
      if (!s3Response.ok) throw new Error('Failed to fetch file from S3');
      const arrayBuffer = await s3Response.arrayBuffer();

      // Decrypt the file locally using the same Web Crypto pipeline
      const decryptedBuffer = await decryptFileLocally(
        arrayBuffer,
        pin,
        ivHex,
        saltHex
      );

      const blob = new Blob([decryptedBuffer], { type: 'application/octet-stream' });
      const blobUrl = window.URL.createObjectURL(blob);

      const link = document.createElement("a");
      link.href = blobUrl;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      link.remove();

      window.URL.revokeObjectURL(blobUrl);

      setStatus("success");
    } catch (error: any) {
      if (error.response && error.response.data instanceof ArrayBuffer) {
        const decoder = new TextDecoder('utf-8');
        const textError = decoder.decode(error.response.data);
        try {
          const jsonError = JSON.parse(textError);

          if (error.response.status === 401) {
            setStatus("error");
            setErrorMessage(jsonError.fault || "Incorrect PIN.");
          } else if (
            error.response.status === 403 ||
            error.response.status === 404
          ) {
            setStatus("destroyed");
            setErrorMessage(jsonError.fault || "File no longer available.");
          } else {
            setStatus("error");
            setErrorMessage("An unexpected error occurred.");
          }
        } catch {
          setStatus("error");
          setErrorMessage("Failed to decrypt. The file may be corrupted.");
        }
      } else {
        setStatus("error");
        setErrorMessage("Network error connecting to the server.");
      }
    }
  };

  // View 1: Success Screen
  if (status === "success") {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 p-4">
      <div className="w-full max-w-md p-10 text-center bg-slate-900/60 backdrop-blur-xl border shadow-[0_0_40px_-10px_rgba(16,185,129,0.2)] border-emerald-900/50 rounded-2xl relative overflow-hidden">
      <div className="absolute -top-24 -right-24 w-48 h-48 bg-emerald-600/10 rounded-full blur-[60px]"></div>

      <CheckCircle className="mx-auto mb-6 text-emerald-400 drop-shadow-[0_0_15px_rgba(52,211,153,0.5)]" size={56} />
      <h2 className="text-2xl font-bold tracking-tight text-white mb-2">
      DOWNLOAD COMPLETE
      </h2>
      <p className="text-slate-400 font-medium tracking-wide">
      The file has been successfully decrypted and downloaded.
      </p>
      <div className="p-4 mt-8 text-xs font-bold tracking-widest text-emerald-400 uppercase bg-emerald-950/40 border border-emerald-900/50 rounded-xl shadow-inner">
      <span className="flex items-center justify-center gap-2">
      <CheckCircle size={14} />
      File Deleted from Server
      </span>
      </div>
      </div>
      </div>
    );
  }

  // View 2: Destroyed/Locked Screen
  if (status === "destroyed") {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 p-4">
      <div className="w-full max-w-md p-10 text-center bg-slate-900/60 backdrop-blur-xl border shadow-[0_0_40px_-10px_rgba(239,68,68,0.2)] border-red-900/50 rounded-2xl relative overflow-hidden">
      <div className="absolute -top-24 -left-24 w-48 h-48 bg-red-600/10 rounded-full blur-[60px]"></div>

      <ShieldAlert className="mx-auto mb-6 text-red-500 drop-shadow-[0_0_15px_rgba(248,113,113,0.5)]" size={56} />
      <h2 className="text-2xl font-bold tracking-tight text-white mb-2 uppercase">
      ACCESS DENIED
      </h2>
      <p className="text-red-400/80 font-mono text-sm uppercase tracking-wide bg-red-950/30 p-3 rounded-lg border border-red-900/50 mt-4">
      {errorMessage}
      </p>
      </div>
      </div>
    );
  }

  // View 3: Default PIN Entry Screen
  return (
    <div className="flex flex-1 items-center justify-center bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/40 via-slate-950 to-slate-950 p-4 min-h-screen relative overflow-hidden">

    {/* Ambient background glow orbs */}
    <div className="absolute top-1/4 right-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none"></div>
    <div className="absolute bottom-1/4 left-1/4 w-96 h-96 bg-cyan-600/10 rounded-full blur-[120px] pointer-events-none"></div>

    <div className="relative p-10 bg-slate-900/60 backdrop-blur-xl rounded-2xl border border-slate-700/50 shadow-[0_0_40px_-10px_rgba(99,102,241,0.15)] w-full max-w-[420px] z-10">

    <div className="mb-8 text-center">
    <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 mb-5 shadow-[0_0_20px_rgba(6,182,212,0.4)]">
    <Lock size={24} className="text-white" />
    </div>
    <h1 className="text-2xl font-bold tracking-tight text-white uppercase">
    SECURE<span className="text-cyan-400">DOWNLOAD</span>
    </h1>
    <p className="mt-2 text-sm text-slate-400 font-medium tracking-wide">
    This file is encrypted. Please enter the PIN to unlock it.
    </p>
    </div>

    {errorMessage && (
      <div className="px-4 py-3 mb-6 text-sm text-red-400 bg-red-950/40 rounded-lg border border-red-900/50 flex items-center gap-3 backdrop-blur-sm">
      <AlertTriangle className="flex-shrink-0" size={18} />
      <span>{errorMessage}</span>
      </div>
    )}

    <form onSubmit={handleDownload} className="space-y-6">
    <div>
    <input
    type="password"
    value={pin}
    onChange={(e) => setPin(e.target.value)}
    placeholder="••••"
    className="w-full px-4 py-4 text-3xl text-center tracking-[0.75em] font-mono text-cyan-400 bg-slate-950/50 border border-slate-700/50 rounded-xl focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-all shadow-inner"
    disabled={status === "downloading"}
    autoFocus
    />
    </div>

    <button
    type="submit"
    disabled={status === "downloading" || pin.length < 4}
    className="flex items-center justify-center w-full px-4 py-3.5 text-white bg-gradient-to-r from-indigo-600 to-cyan-600 rounded-xl hover:from-indigo-500 hover:to-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-bold tracking-widest uppercase transition-all shadow-[0_0_20px_-5px_rgba(6,182,212,0.5)] disabled:opacity-50 disabled:cursor-not-allowed"
    >
    {status === "downloading" ? (
      <>
      <Loader2 className="mr-3 animate-spin" size={20} />
      DECRYPTING...
      </>
    ) : (
      <>
      <Download className="mr-3" size={20} />
      DOWNLOAD FILE
      </>
    )}
    </button>
    </form>

    <div className="mt-8 pt-6 border-t border-slate-800/50">
    <p className="text-[11px] text-center text-slate-500 uppercase tracking-widest font-bold flex flex-col gap-1 items-center">
    <AlertTriangle size={14} className="text-amber-500/70 mb-1" />
    <span>3 Incorrect attempts will result in</span>
    <span className="text-red-400/80">Permanent File Deletion</span>
    </p>
    </div>
    </div>
    </div>
  );
};

export default DownloadPage;
