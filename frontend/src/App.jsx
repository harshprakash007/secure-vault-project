import { Routes, Route, Navigate } from 'react-router-dom';
import CredentialGateway from './pages/Login';
import MfaChallengeRoute from './pages/VerifyOTP';
import WorkspaceEnclave from './pages/Dashboard';
import OnboardingFlow from './pages/Register';
import SecureGuard from './components/ProtectedRoute';
import DownloadPage from './pages/DownloadPage';
import VerifyEmail from './pages/VerifyEmail';

function RootApplication() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans flex flex-col selection:bg-cyan-500/30 selection:text-cyan-50">
    <Routes>
    <Route path="/" element={<Navigate to="/workspace" replace />} />

    {/* Added: Redirect /dashboard to /workspace to fix the mismatch */}
    <Route path="/dashboard" element={<Navigate to="/workspace" replace />} />

    <Route path="/auth/identify" element={<CredentialGateway />} />
    <Route path="/auth/provision" element={<OnboardingFlow />} />
    <Route path="/auth/challenge" element={<MfaChallengeRoute />} />
    <Route path="/download/:id" element={<DownloadPage />} />
    <Route path="/ticket/:ticketId" element={<DownloadPage />} />
    <Route path="/verify/:token" element={<VerifyEmail />} />

    <Route
    path="/workspace"
    element={
      <SecureGuard>
      <WorkspaceEnclave />
      </SecureGuard>
    }
    />
    </Routes>
    </div>
  );
}

export default RootApplication;
