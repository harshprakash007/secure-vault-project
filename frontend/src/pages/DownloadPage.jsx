import { useState } from "react";
import { useParams } from "react-router-dom";
import {
  Lock,
  Download,
  AlertTriangle,
  CheckCircle,
  Loader2,
} from "lucide-react";
import networkClient from "../api/axios";

const DownloadPage = () => {
  const { id, ticketId } = useParams();
  const [pin, setPin] = useState("");
  const [status, setStatus] = useState("idle"); // idle, downloading, success, error, destroyed
  const [errorMessage, setErrorMessage] = useState("");

  const handleDownload = async (e) => {
    e.preventDefault();

    if (pin.length < 4) {
      setErrorMessage("PIN must be at least 4 characters.");
      return;
    }

    setStatus("downloading");
    setErrorMessage("");

    try {
      // responseType: 'blob' prevents React from mangling the binary file data
      const endpoint = ticketId
      ? `/assets/ticket/download/${ticketId}`
      : `/assets/download/${id}`;

      const response = await networkClient.post(
        endpoint,
        { pin },
        {
          responseType: "blob",
        },
      );

      // 1. Extract the original filename from the backend headers
      const disposition = response.headers["content-disposition"];
      let filename = "secure-file";
      if (disposition && disposition.includes("filename=")) {
        const matches = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/.exec(
          disposition,
        );
        if (matches != null && matches[1]) {
          filename = matches[1].replace(/['"]/g, "");
        }
      }

      // 2. Create a temporary URL in the browser's memory for the decrypted binary data
      const blobUrl = window.URL.createObjectURL(new Blob([response.data]));

      // 3. Create a hidden HTML link, click it to trigger the OS download, then destroy it
      const link = document.createElement("a");
      link.href = blobUrl;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      link.remove();

      // Clean up the memory
      window.URL.revokeObjectURL(blobUrl);

      setStatus("success");
    } catch (error) {
      // Axios returns the error JSON as a binary blob too, so we convert it back to text
      if (error.response && error.response.data instanceof Blob) {
        const textError = await error.response.data.text();
        const jsonError = JSON.parse(textError);

        if (error.response.status === 401) {
          setStatus("error");
          setErrorMessage(jsonError.fault);
        } else if (
          error.response.status === 403 ||
          error.response.status === 404
        ) {
          setStatus("destroyed");
          setErrorMessage(jsonError.fault);
        } else {
          setStatus("error");
          setErrorMessage("An unexpected error occurred.");
        }
      } else {
        setStatus("error");
        setErrorMessage("Network error connecting to the vault.");
      }
    }
  };

  // View 1: Success Screen
  if (status === "success") {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50">
        <div className="w-full max-w-md p-8 text-center bg-white border shadow-xl border-emerald-100 rounded-2xl">
          <CheckCircle className="mx-auto mb-4 text-emerald-500" size={48} />
          <h2 className="text-2xl font-bold text-slate-800">
            Transfer Complete
          </h2>
          <p className="mt-2 text-slate-600">
            The file has been successfully decrypted and downloaded to your
            device.
          </p>
          <p className="px-4 py-3 mt-6 text-sm font-medium text-emerald-800 bg-emerald-50 rounded-lg">
            The encrypted payload has been permanently destroyed from our
            servers.
          </p>
        </div>
      </div>
    );
  }

  // View 2: Destroyed/Locked Screen
  if (status === "destroyed") {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50">
        <div className="w-full max-w-md p-8 text-center bg-white border shadow-xl border-red-100 rounded-2xl">
          <AlertTriangle className="mx-auto mb-4 text-red-500" size={48} />
          <h2 className="text-2xl font-bold text-slate-800">Access Denied</h2>
          <p className="mt-2 text-slate-600">{errorMessage}</p>
        </div>
      </div>
    );
  }

  // View 3: Default PIN Entry Screen
  return (
    <div className="flex items-center justify-center min-h-screen px-4 bg-slate-50">
      <div className="w-full max-w-md p-8 bg-white border shadow-xl border-slate-200 rounded-2xl">
        <div className="flex justify-center mb-6">
          <div className="p-3 text-indigo-600 rounded-full bg-indigo-50">
            <Lock size={32} />
          </div>
        </div>

        <h1 className="mb-2 text-2xl font-bold text-center text-slate-800">
          Secure Payload Delivery
        </h1>
        <p className="mb-6 text-sm text-center text-slate-500">
          This file is encrypted. Enter the PIN provided by the sender to begin
          the decryption stream.
        </p>

        {errorMessage && (
          <div className="flex items-center p-3 mb-6 space-x-2 text-sm text-red-700 rounded-lg bg-red-50">
            <AlertTriangle size={16} />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleDownload} className="space-y-4">
          <div>
            <label className="block mb-2 text-sm font-medium text-slate-700">
              Decryption PIN
            </label>
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="Enter PIN"
              className="w-full px-4 py-3 text-lg text-center tracking-[0.5em] border rounded-lg border-slate-300 focus:ring-2 focus:ring-indigo-600 focus:border-transparent outline-none"
              disabled={status === "downloading"}
              autoFocus
            />
          </div>

          <button
            type="submit"
            disabled={status === "downloading" || pin.length < 4}
            className="flex items-center justify-center w-full px-4 py-3 text-sm font-medium text-white transition-colors border border-transparent rounded-lg shadow-sm bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {status === "downloading" ? (
              <>
                <Loader2 className="mr-2 animate-spin" size={18} />
                Decrypting & Streaming...
              </>
            ) : (
              <>
                <Download className="mr-2" size={18} />
                Authenticate & Download
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-xs text-center text-slate-400">
          <strong>Warning:</strong> Three incorrect attempts will trigger a
          permanent destruction protocol.
        </p>
      </div>
    </div>
  );
};

export default DownloadPage;
