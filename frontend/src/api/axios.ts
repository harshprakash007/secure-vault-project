import axiosProvider, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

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
  owner_id: string;
  original_filename: string;
  s3_object_key: string;
  uploaded_at: string; // Serialized as a string over JSON
  failed_attempts: number;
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
  baseURL: import.meta.env.VITE_API_BASE || 'http://localhost:5000/api',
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

                                          // --- NEW: Add this check to prevent redirecting on public download routes ---
                                          const isPublicDownload =
                                          originalConfig.url?.includes('/ticket/download/') ||
                                          originalConfig.url?.includes('/download/');

                                          if (isPublicDownload) {
                                            return Promise.reject(networkFault); // Just pass the error to the component
                                          }
                                          // ----------------------------------------------------------------------------

                                          if (
                                            networkFault.response?.status === 401 &&
                                            !originalConfig._isRetryAttempt &&
                                            originalConfig.url !== '/identity/renew'
                                          ) {
                                            originalConfig._isRetryAttempt = true;
                                            try {
                                              await networkClient.post('/identity/renew');
                                              return networkClient(originalConfig);
                                            } catch (renewalFault) {
                                              window.location.href = '/auth/identify';
                                              return Promise.reject(renewalFault);
                                            }
                                          }
                                          return Promise.reject(networkFault);
                                        }
);

export default networkClient;
