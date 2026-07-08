import { useState, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import networkClient from '../api/axios';
import { SessionContext } from '../context/AuthContext';

const VerifyOTP = () => {
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const { establishSession } = useContext(SessionContext);

  const email = sessionStorage.getItem('pending_mfa_claim');

  if (!email) {
    navigate('/auth/identify');
    return null;
  }

  const handleVerify = async (e) => {
    e.preventDefault();
    try {
      const response = await networkClient.post('/identity/finalize', {
        referenceClaim: email,
        challengeResponse: otp
      });
      sessionStorage.removeItem('pending_mfa_claim');
      establishSession(response.data.identity);
    } catch (err) {
      setError(err.response?.data?.fault || 'Invalid verification code');
    }
  };

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-100 p-4">
    <div className="p-10 bg-white rounded-lg shadow-sm border border-slate-200 w-full max-w-[420px]">
    <h2 className="mb-2 text-2xl font-semibold tracking-tight text-slate-800">Enter Code</h2>
    <p className="mb-8 text-sm text-slate-500">
    We sent a 6-digit verification code to <span className="font-medium text-slate-700">{email}</span>
    </p>

    {error && (
      <div className="px-4 py-3 mb-6 text-sm text-red-700 bg-red-50 rounded-md border border-red-100">
      {error}
      </div>
    )}

    <form onSubmit={handleVerify} className="space-y-6">
    <div>
    <input
    type="text"
    maxLength="6"
    placeholder="••••••"
    className="w-full px-4 py-3 text-2xl text-center tracking-[0.5em] border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500/50 font-mono transition-shadow"
    value={otp}
    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
    required
    />
    </div>
    <button
    type="submit"
    className="w-full px-4 py-2.5 text-white bg-slate-800 rounded-md hover:bg-slate-900 focus:ring-4 focus:ring-slate-200 font-medium transition-colors"
    >
    Verify & Log In
    </button>
    </form>
    </div>
    </div>
  );
};

export default VerifyOTP;
