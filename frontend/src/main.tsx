import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { SessionProvider } from './context/AuthContext';
import './index.css';

// The '!' tells TypeScript that the root element will never be null
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
  <BrowserRouter>
  <ErrorBoundary>
  <SessionProvider>
  <App />
  <Toaster
    position="top-right"
    toastOptions={{
      duration: 4000,
      style: {
        background: '#1e293b',
        color: '#e2e8f0',
        border: '1px solid rgba(51, 65, 85, 0.5)',
        borderRadius: '12px',
        fontSize: '14px',
        backdropFilter: 'blur(12px)',
      },
      success: {
        iconTheme: { primary: '#34d399', secondary: '#0f172a' },
      },
      error: {
        iconTheme: { primary: '#f87171', secondary: '#0f172a' },
        duration: 5000,
      },
    }}
  />
  </SessionProvider>
  </ErrorBoundary>
  </BrowserRouter>
  </React.StrictMode>
);
