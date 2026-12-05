import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import networkClient, { ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import { useSession } from '../context/AuthContext';

const VerifyOTP: React.FC = () => {
  const [otp, setOtp] = useState<string>('');
  const [error, setError] = useState<string>('');
  const navigate = useNavigate();
  const { establishSession } = useSession();

  const email = sessionStorage.getItem('pending_mfa_claim');

  if (!email) {
    navigate('/auth/identify');
    return null;
  }

  const handleVerify = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      const response = await networkClient.post<{ identity: { identifier: string; claim: string } }>('/identity/finalize', {
        referenceClaim: email,
        challengeResponse: otp
      });
      sessionStorage.removeItem('pending_mfa_claim');
      establishSession({ isAuthenticated: true, ...response.data.identity });
    } catch (err) {
      const axiosError = err as AxiosError<ApiFault>;
      setError(axiosError.response?.data?.fault || 'Invalid verification code');
    }
  };

  return (
    // Radial gradient background
    <div className="flex flex-1 items-center justify-center bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/40 via-slate-950 to-slate-950 p-4 min-h-screen relative overflow-hidden">

    {/* Ambient background glow orbs */}
    <div className="absolute top-1/4 right-1/3 w-96 h-96 bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none"></div>
    <div className="absolute bottom-1/4 left-1/3 w-96 h-96 bg-cyan-600/10 rounded-full blur-[120px] pointer-events-none"></div>

    {/* Glassmorphism Card */}
    <div className="relative p-10 bg-slate-900/60 backdrop-blur-xl rounded-2xl border border-slate-700/50 shadow-[0_0_40px_-10px_rgba(99,102,241,0.15)] w-full max-w-[420px] z-10">

    <div className="mb-8 text-center">
    <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 mb-5 shadow-[0_0_20px_rgba(6,182,212,0.4)]">
    {/* Secure Shield SVG */}
    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"></path>
    </svg>
    </div>
    <h2 className="text-3xl font-bold tracking-tight text-white">ENTER<span className="text-cyan-400">CODE</span></h2>
    <p className="text-sm text-slate-400 mt-2 font-medium tracking-wide">
    Awaiting verification for <br />
    <span className="text-cyan-300 font-mono mt-1 inline-block bg-cyan-950/30 px-2 py-0.5 rounded border border-cyan-900/50">{email}</span>
    </p>
    </div>

    {error && (
      <div className="px-4 py-3 mb-6 text-sm text-red-400 bg-red-950/40 rounded-lg border border-red-900/50 flex items-center gap-3 backdrop-blur-sm">
      <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
      {error}
      </div>
    )}

    <form onSubmit={handleVerify} className="space-y-6">
    <div>
    <input
    type="text"
    maxLength={6}
    placeholder="••••••"
    className="w-full px-4 py-4 text-3xl text-center tracking-[0.75em] bg-slate-950/50 border border-slate-700/50 rounded-xl text-cyan-400 placeholder-slate-700 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 font-mono transition-all shadow-inner"
    value={otp}
    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
    required
    />
    </div>
    <button
    type="submit"
    className="w-full px-4 py-3.5 mt-2 text-white bg-gradient-to-r from-indigo-600 to-cyan-600 rounded-xl hover:from-indigo-500 hover:to-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-semibold tracking-wide transition-all shadow-[0_0_20px_-5px_rgba(6,182,212,0.5)]"
    >
    VERIFY ACCOUNT
    </button>
    </form>
    </div>
    </div>
  );
};

export default VerifyOTP;
