import axiosProvider, {
  AxiosError,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from "axios";

export interface CustomAxiosRequestConfig extends InternalAxiosRequestConfig {
  _isRetryAttempt?: boolean;
}

export interface ApiFault {
  fault: string;
}

export interface VaultAsset {
  id: string;
  encrypted_filename: string;
  filename_iv: string;
  size_bytes: number;
  crypto_salt: string;
  uploaded_at: string;
  failed_attempts: number;
  burn_after: string | null;
  _count?: {
    access_tickets: number;
  };
}

export interface AssetIndexResponse {
  assets: VaultAsset[];
}

export interface TicketGenerationResponse {
  status: string;
  ticket_id: string;
  valid_until: string;
}

let onSessionEnded = (): void => {};

export const setSessionEndedHandler = (handler: () => void): void => {
  onSessionEnded = handler;
};

const networkClient = axiosProvider.create({
  baseURL: import.meta.env.VITE_API_BASE || "http://localhost:5000/api",
  withCredentials: true,
});

networkClient.interceptors.response.use(
  (networkResponse: AxiosResponse) => networkResponse,
  async (networkFault: AxiosError<ApiFault>) => {
    const originalConfig = networkFault.config as CustomAxiosRequestConfig;

    if (!originalConfig) {
      return Promise.reject(networkFault);
    }

    // A 401 from a download means "wrong passphrase", and ticket routes need
    // no session at all, so neither should trigger a session renewal.
    const isDownloadOrTicket =
      originalConfig.url?.includes("/assets/ticket/") ||
      originalConfig.url?.includes("/download/");

    if (isDownloadOrTicket) {
      return Promise.reject(networkFault);
    }

    if (
      networkFault.response?.status === 401 &&
      !originalConfig._isRetryAttempt &&
      originalConfig.url !== "/identity/renew" &&
      originalConfig.url !== "/identity/initiate" &&
      originalConfig.url !== "/identity/finalize"
    ) {
      originalConfig._isRetryAttempt = true;
      try {
        await networkClient.post("/identity/renew");
      } catch (renewalFault) {
        // Only a 401 means "signed out". After a dropped connection or a busy server the
        // session is still good, so the page stays and shows an ordinary error.
        if ((renewalFault as AxiosError).response?.status === 401) {
          onSessionEnded();
        }
        return Promise.reject(renewalFault);
      }
      return networkClient(originalConfig);
    }
    return Promise.reject(networkFault);
  },
);

export default networkClient;
