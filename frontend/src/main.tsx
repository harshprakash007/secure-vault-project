import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { SessionProvider } from './context/AuthContext';
import { UploadProvider } from './context/UploadContext';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
  <BrowserRouter>
  <ErrorBoundary>
  <SessionProvider>
  <UploadProvider>
  <App />
  </UploadProvider>
  <Toaster
    position="bottom-center"
    toastOptions={{
      duration: 5000,
      style: {
        background: 'rgb(var(--surface))',
        color: 'rgb(var(--ink))',
        border: '1px solid rgb(var(--line))',
        borderRadius: '6px',
        overflowWrap: 'anywhere',
      },
      success: {
        iconTheme: { primary: 'rgb(var(--accent))', secondary: 'rgb(var(--accent-ink))' },
      },
      error: {
        iconTheme: { primary: 'rgb(var(--danger))', secondary: 'rgb(var(--danger-ink))' },
        duration: 7000,
      },
    }}
  />
  </SessionProvider>
  </ErrorBoundary>
  </BrowserRouter>
  </React.StrictMode>
);
