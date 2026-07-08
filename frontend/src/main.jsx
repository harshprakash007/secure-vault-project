import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter as RoutingProvider } from 'react-router-dom';
import RootApplication from './App.jsx';
import { SessionProvider } from './context/AuthContext.jsx';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RoutingProvider>
      <SessionProvider>
        <RootApplication />
      </SessionProvider>
    </RoutingProvider>
  </React.StrictMode>
);