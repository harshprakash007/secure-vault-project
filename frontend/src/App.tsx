import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';

import Login from './pages/Login';
import VerifyOTP from './pages/VerifyOTP';
import Register from './pages/Register';
import ProtectedRoute from './components/ProtectedRoute';
import DownloadPage from './pages/DownloadPage';
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Loading from './components/Loading';

// Loaded only after signing in, so someone opening a share link does not download them.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Account = lazy(() => import('./pages/Account'));

const App: React.FC = () => {
  return (
    <Suspense fallback={<Loading />}>
    <Routes>
    <Route path="/" element={<Navigate to="/workspace" replace />} />

    <Route path="/dashboard" element={<Navigate to="/workspace" replace />} />

    <Route path="/auth/identify" element={<Login />} />
    <Route path="/auth/provision" element={<Register />} />
    <Route path="/auth/challenge" element={<VerifyOTP />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/ticket/:ticketId" element={<DownloadPage />} />
    <Route path="/verify" element={<VerifyEmail />} />

    <Route
    path="/workspace"
    element={
      <ProtectedRoute>
      <Dashboard />
      </ProtectedRoute>
    }
    />
    <Route
    path="/account"
    element={
      <ProtectedRoute>
      <Account />
      </ProtectedRoute>
    }
    />

    <Route path="*" element={<Navigate to="/workspace" replace />} />
    </Routes>
    </Suspense>
  );
};

export default App;
