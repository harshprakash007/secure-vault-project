import axiosProvider, {
  AxiosError,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from "axios";

// 1. Extend the default Axios config to allow our custom retry flag
export interface CustomAxiosRequestConfig extends InternalAxiosRequestConfig {
  _isRetryAttempt?: boolean;
}

// 2. Define the shape of your backend error responses
export interface ApiFault {
  fault: string;
}

// 3. Define your core data models
export interface VaultAsset {
  id: string;
  /** The file name, encrypted in the browser. Only someone with the file's link key can read it. */
  encrypted_filename: string;
  filename_iv: string;
  /** Size of the encrypted file in storage. */
  size_bytes: number;
  /** Public salt, needed to turn the passphrase into the key and the verifier. */
  crypto_salt: string;
  uploaded_at: string; // Serialized as a string over JSON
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

const networkClient = axiosProvider.create({
  baseURL: import.meta.env.VITE_API_BASE || "http://localhost:5000/api",
  withCredentials: true,
});

networkClient.interceptors.response.use(
  (networkResponse: AxiosResponse) => networkResponse,
  async (networkFault: AxiosError<ApiFault>) => {
    // Assert the config as our custom type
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
      return Promise.reject(networkFault); // Just pass the error to the component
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
        return networkClient(originalConfig);
      } catch (renewalFault) {
        window.location.href = "/auth/identify";
        return Promise.reject(renewalFault);
      }
    }
    return Promise.reject(networkFault);
  },
);

export default networkClient;
