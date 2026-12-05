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
import { AxiosError } from "axios";
import networkClient, { ApiFault, AssetIndexResponse } from "../api/axios";
import { decryptFile, decryptFileName, deriveAccess, saveBlobAs, MIN_PASSPHRASE_LENGTH } from "../utils/crypto";
import { forgetLinkKey, linkKeyFromLocation, linkKeyFromText, recallLinkKey } from "../utils/linkKeys";

// Define the shape of our status state
type DownloadStatus = "idle" | "downloading" | "success" | "destroyed" | "error";

const DownloadPage: React.FC = () => {
  const { id, ticketId } = useParams<{ id: string; ticketId: string }>();
  const [passphrase, setPassphrase] = useState<string>("");
  // The file key normally arrives in the link, after "#". It is never sent to the server.
  const knownLinkKey = linkKeyFromLocation() ?? (id ? recallLinkKey(id) : null);
  const [keyText, setKeyText] = useState<string>("");
  const [status, setStatus] = useState<DownloadStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string>("");

  const handleDownload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      setErrorMessage(`The passphrase has at least ${MIN_PASSPHRASE_LENGTH} characters.`);
      return;
    }

    const linkKey = knownLinkKey ?? linkKeyFromText(keyText);
    if (!linkKey) {
      setErrorMessage("This link is missing the file key (the part after #k=). Paste the full share link below.");
      return;
    }

    setStatus("downloading");
    setErrorMessage("");

    try {
      // 1. Get the file's public salt: from the ticket, or from the owner's own file list.
      let saltHex: string;
      if (ticketId) {
        const params = await networkClient.get(`/assets/ticket/${ticketId}`);
        saltHex = params.data.crypto_salt;
      } else {
        const index = await networkClient.get<AssetIndexResponse>("/assets/index");
        const asset = index.data.assets.find((candidate) => candidate.id === id);
        if (!asset) {
          setStatus("destroyed");
          setErrorMessage("File not found. It may have already been downloaded and destroyed.");
          return;
        }
        saltHex = asset.crypto_salt;
      }

      // 2. Turn the passphrase into the key (kept here) and the verifier (sent to the server).
      const { key, verifierHex } = await deriveAccess(passphrase, saltHex, linkKey);

      const endpoint = ticketId
      ? `/assets/ticket/download/${ticketId}`
      : `/assets/download/${id}`;
      const response = await networkClient.post(endpoint, { access_verifier: verifierHex });
      const { downloadUrl, crypto_iv: ivHex, encrypted_filename, filename_iv } = response.data;

      // 3. Fetch the encrypted file straight from storage and decrypt it in the browser.
      const storageResponse = await fetch(downloadUrl);
      if (!storageResponse.ok) throw new Error("Failed to fetch file from storage");
      const decryptedBlob = await decryptFile(await storageResponse.blob(), key, ivHex);

      saveBlobAs(decryptedBlob, await decryptFileName(encrypted_filename, filename_iv, linkKey));
      if (id) forgetLinkKey(id);
      setStatus("success");
    } catch (error) {
      const response = (error as AxiosError<ApiFault>).response;
      const httpStatus: number | undefined = response?.status;
      const fault: string | undefined = response?.data?.fault;

      if (httpStatus === 401 || httpStatus === 400) {
        setStatus("error");
        setErrorMessage(fault || "Incorrect passphrase.");
      } else if (httpStatus === 403 || httpStatus === 404 || httpStatus === 410) {
        setStatus("destroyed");
        setErrorMessage(fault || "File no longer available.");
      } else if (httpStatus) {
        setStatus("error");
        setErrorMessage(fault || "An unexpected error occurred.");
      } else {
        setStatus("error");
        setErrorMessage("Download or decryption failed. Please try again within 5 minutes.");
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
      Destroyed on the server within 5 minutes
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

  // View 3: Default passphrase entry screen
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
    This file is encrypted. Enter the passphrase to unlock it.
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
    value={passphrase}
    onChange={(e) => setPassphrase(e.target.value)}
    placeholder="Passphrase"
    className="w-full px-4 py-4 text-xl text-center font-mono text-cyan-400 bg-slate-950/50 border border-slate-700/50 rounded-xl focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-all shadow-inner"
    disabled={status === "downloading"}
    autoFocus
    />
    </div>

    {!knownLinkKey && (
      <div>
      <input
      type="text"
      value={keyText}
      onChange={(e) => setKeyText(e.target.value)}
      placeholder="Full share link or file key"
      className="w-full px-4 py-3 text-sm text-center font-mono text-cyan-400 bg-slate-950/50 border border-slate-700/50 rounded-xl focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-all shadow-inner"
      disabled={status === "downloading"}
      />
      </div>
    )}

    <button
    type="submit"
    disabled={status === "downloading" || passphrase.length < MIN_PASSPHRASE_LENGTH}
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
