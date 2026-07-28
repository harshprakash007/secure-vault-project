import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';

// Importing default exports using clean, standard terminology
import Login from './pages/Login';
import VerifyOTP from './pages/VerifyOTP';
import Dashboard from './pages/Dashboard';
import Register from './pages/Register';
import ProtectedRoute from './components/ProtectedRoute';
import DownloadPage from './pages/DownloadPage';
import VerifyEmail from './pages/VerifyEmail';
import Account from './pages/Account';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';

const App: React.FC = () => {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans flex flex-col selection:bg-cyan-500/30 selection:text-cyan-50">
    <Routes>
    <Route path="/" element={<Navigate to="/workspace" replace />} />

    {/* Redirect /dashboard to /workspace to fix the mismatch */}
    <Route path="/dashboard" element={<Navigate to="/workspace" replace />} />

    <Route path="/auth/identify" element={<Login />} />
    <Route path="/auth/provision" element={<Register />} />
    <Route path="/auth/challenge" element={<VerifyOTP />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/reset-password/:token" element={<ResetPassword />} />
    <Route path="/download/:id" element={<DownloadPage />} />
    <Route path="/ticket/:ticketId" element={<DownloadPage />} />
    <Route path="/verify/:token" element={<VerifyEmail />} />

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
    </Routes>
    </div>
  );
};

export default App;
