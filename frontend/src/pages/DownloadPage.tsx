import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { AxiosError } from "axios";
import networkClient, { ApiFault } from "../api/axios";
import { deriveAccess, saveBlobAs, MIN_PASSPHRASE_LENGTH } from "../utils/crypto";
import { DownloadGrant, DownloadLost, GrantResponse, isStillValid, openGrantedDownload, toGrant } from "../utils/download";
import Button from "../components/Button";
import EntryLayout from "../components/EntryLayout";
import Field from "../components/Field";
import Notice from "../components/Notice";
import { downloadProgress } from "../utils/format";
import { linkKeyFromLocation, linkKeyFromText } from "../utils/linkKeys";

type DownloadStatus = "idle" | "downloading" | "success" | "destroyed" | "error";

const DownloadPage: React.FC = () => {
  const { ticketId } = useParams<{ ticketId: string }>();
  const [passphrase, setPassphrase] = useState<string>("");
  const knownLinkKey = linkKeyFromLocation();
  const [keyText, setKeyText] = useState<string>("");
  const [status, setStatus] = useState<DownloadStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [passphraseError, setPassphraseError] = useState<string>("");
  const [linkError, setLinkError] = useState<string>("");
  const [percent, setPercent] = useState<number | null>(null);
  const [savedName, setSavedName] = useState<string>("");
  // The server grants a file once. The grant is kept here until the file is saved, so a dropped
  // connection can be tried again without asking the server for a second grant.
  const pendingGrant = useRef<DownloadGrant | null>(null);

  // A dead link should say so before anyone looks for the passphrase.
  useEffect(() => {
    const checkLink = async () => {
      try {
        await networkClient.get(`/assets/ticket/${ticketId}`);
      } catch (error) {
        const response = (error as AxiosError<ApiFault>).response;
        if (response?.status === 404 || response?.status === 410) {
          setStatus("destroyed");
          setErrorMessage(response.data?.fault || "File no longer available.");
        }
        // Anything else may pass. The form asks again when it is sent.
      }
    };
    void checkLink();
  }, [ticketId]);

  const saveGranted = async (grant: DownloadGrant) => {
    const { blob, name } = await openGrantedDownload(grant, {
      onProgress: (fraction) => setPercent(Math.round(fraction * 100)),
    });
    saveBlobAs(blob, name);
    setSavedName(name);
    pendingGrant.current = null;
    setStatus("success");
  };

  const handleDownload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const linkKey = knownLinkKey ?? linkKeyFromText(keyText);
    setLinkError(linkKey ? "" : "Paste the whole link.");
    const isTooShort = passphrase.length < MIN_PASSPHRASE_LENGTH;
    setPassphraseError(isTooShort ? `The passphrase has at least ${MIN_PASSPHRASE_LENGTH} characters.` : "");
    if (!linkKey || isTooShort) return;

    setStatus("downloading");
    setErrorMessage("");

    try {
      if (isStillValid(pendingGrant.current)) {
        await saveGranted(pendingGrant.current);
        return;
      }

      const params = await networkClient.get<{ crypto_salt: string }>(`/assets/ticket/${ticketId}`);

      const { key, verifierHex } = await deriveAccess(passphrase, params.data.crypto_salt, linkKey);

      const response = await networkClient.post<GrantResponse>(
        `/assets/ticket/download/${ticketId}`,
        { access_verifier: verifierHex }
      );
      pendingGrant.current = toGrant(response.data, key, linkKey);

      await saveGranted(pendingGrant.current);
    } catch (error) {
      if (error instanceof DownloadLost) {
        pendingGrant.current = null;
        setStatus("destroyed");
        setErrorMessage(error.message);
        return;
      }
      const response = (error as AxiosError<ApiFault>).response;
      const httpStatus: number | undefined = response?.status;
      const fault: string | undefined = response?.data?.fault;

      if (httpStatus === 401 || httpStatus === 400) {
        setStatus("error");
        setPassphraseError(fault || "Wrong passphrase.");
      } else if (httpStatus === 403 || httpStatus === 404 || httpStatus === 410) {
        setStatus("destroyed");
        setErrorMessage(fault || "File no longer available.");
      } else if (httpStatus) {
        setStatus("error");
        setErrorMessage(fault || "An unexpected error occurred.");
      } else {
        setStatus("error");
        setErrorMessage(isStillValid(pendingGrant.current)
          ? "The connection failed. Press the button again to go on from where it stopped."
          : "The download failed. Please check your connection and try again.");
      }
    } finally {
      setPercent(null);
    }
  };

  if (status === "success") {
    return (
      <EntryLayout
        title="File downloaded"
        intro={<p role="status"><strong className="font-medium text-ink">{savedName}</strong> is in your downloads. The link no longer works.</p>}
      />
    );
  }

  if (status === "destroyed") {
    return (
      <EntryLayout
        title="This file is gone"
        intro={<p role="alert">{errorMessage} If you still need it, ask the sender to send it again.</p>}
      />
    );
  }

  const isBusy = status === "downloading";

  return (
    <EntryLayout title="Someone sent you a file" intro="You can download it once, with the passphrase they gave you.">
      <form onSubmit={handleDownload} className="space-y-4">
        {!knownLinkKey && (
          <Field
            label="Whole link"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="font-mono"
            value={keyText}
            onChange={(e) => setKeyText(e.target.value)}
            disabled={isBusy}
            error={linkError}
            hint="Part of the link is missing. Copy all of it from the message and paste it here."
          />
        )}
        <Field
          label="Passphrase"
          type="password"
          autoComplete="off"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          disabled={isBusy}
          error={passphraseError}
          hint={passphraseError ? undefined : "Three wrong tries delete the file."}
        />
        {errorMessage && <Notice>{errorMessage}</Notice>}
        <Button type="submit" isBusy={isBusy} busyLabel={downloadProgress(percent)} className="w-full tabular-nums">
          Download file
        </Button>
      </form>
    </EntryLayout>
  );
};

export default DownloadPage;
