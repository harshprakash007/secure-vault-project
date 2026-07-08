import axiosProvider from 'axios';

const networkClient = axiosProvider.create({
  baseURL: import.meta.env.VITE_API_BASE || 'http://localhost:5000/api',
  withCredentials: true, 
});

networkClient.interceptors.response.use(
  (networkResponse) => networkResponse,
                                        async (networkFault) => {
                                          const originalConfig = networkFault.config;

                                          // --- NEW: Add this check to prevent redirecting on public download routes ---
                                          const isPublicDownload = originalConfig.url.includes('/ticket/download/') ||
                                          originalConfig.url.includes('/assets/download/');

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
