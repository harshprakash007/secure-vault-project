import React, { useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import networkClient from '../api/axios';
import { AxiosError } from 'axios';
import { ApiFault } from '../api/axios'; // Importing the error type we defined earlier

const Login = () => {
  // Explicitly type the state as strings
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [error, setError] = useState<string>('');

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Capture Google OAuth failure redirects from the URL
  const oauthError = searchParams.get('error');

  // Type the form event
  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await networkClient.post('/identity/initiate', { identityClaim: email, secretKey: password });
      sessionStorage.setItem('pending_mfa_claim', email);
      navigate('/auth/challenge');
    } catch (err) {
      // Type-cast the error to AxiosError to access the response data safely
      const axiosError = err as AxiosError<ApiFault>;
      setError(axiosError.response?.data?.fault || 'Authentication failed. Please try again.');
    }
  };

  const handleGoogleLogin = () => {
    const apiBase = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api';
    window.location.href = `${apiBase}/identity/google`;
  };

  return (
    // Radial gradient background
    <div className="flex flex-1 items-center justify-center bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/40 via-slate-950 to-slate-950 p-4 min-h-screen relative overflow-hidden">

    {/* Ambient background glow orbs */}
    <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none"></div>
    <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-cyan-600/10 rounded-full blur-[120px] pointer-events-none"></div>

    {/* Glassmorphism Card */}
    <div className="relative p-10 bg-slate-900/60 backdrop-blur-xl rounded-2xl border border-slate-700/50 shadow-[0_0_40px_-10px_rgba(99,102,241,0.15)] w-full max-w-[420px] z-10">

    <div className="mb-8 text-center">
    <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 mb-5 shadow-[0_0_20px_rgba(6,182,212,0.4)]">
    {/* Simple lock SVG icon */}
    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path>
    </svg>
    </div>
    <h2 className="text-3xl font-bold tracking-tight text-white">SECURE<span className="text-cyan-400">VAULT</span></h2>
    <p className="text-sm text-slate-400 mt-2 font-medium tracking-wide">Sign in to your account</p>
    </div>

    {/* Display standard login errors */}
    {error && (
      <div className="px-4 py-3 mb-6 text-sm text-red-400 bg-red-950/40 rounded-lg border border-red-900/50 flex items-center gap-3 backdrop-blur-sm">
      <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
      {error}
      </div>
    )}

    {/* Display OAuth specific errors */}
    {oauthError === 'oauth_failed' && (
      <div className="px-4 py-3 mb-6 text-sm text-red-400 bg-red-950/40 rounded-lg border border-red-900/50 flex items-center gap-3 backdrop-blur-sm">
      <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
      Google login failed. Please try again.
      </div>
    )}

    <form onSubmit={handleLogin} className="space-y-5">
    <div>
    <label className="block text-[11px] font-bold tracking-widest text-slate-400 uppercase mb-2">Email Address</label>
    <input
    type="email"
    placeholder="name@example.com"
    className="w-full px-4 py-3 bg-slate-950/50 border border-slate-700/50 rounded-xl text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 transition-all shadow-inner"
    value={email}
    onChange={(e) => setEmail(e.target.value)}
    required
    />
    </div>
    <div>
    <div className="flex justify-between items-center mb-2">
      <label className="block text-[11px] font-bold tracking-widest text-slate-400 uppercase">Password</label>
      <Link to="/forgot-password" className="text-[11px] font-bold text-cyan-500 hover:text-cyan-400">Forgot Password?</Link>
    </div>
    <input
    type="password"
    placeholder="••••••••"
    className="w-full px-4 py-3 bg-slate-950/50 border border-slate-700/50 rounded-xl text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 transition-all shadow-inner"
    value={password}
    onChange={(e) => setPassword(e.target.value)}
    required
    />
    </div>
    <button
    type="submit"
    className="w-full px-4 py-3.5 mt-6 text-white bg-gradient-to-r from-indigo-600 to-cyan-600 rounded-xl hover:from-indigo-500 hover:to-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-semibold tracking-wide transition-all shadow-[0_0_20px_-5px_rgba(6,182,212,0.5)]"
    >
    SIGN IN
    </button>
    </form>

    <div className="relative my-8">
    <div className="absolute inset-0 flex items-center">
    <div className="w-full border-t border-slate-800"></div>
    </div>
    <div className="relative flex justify-center text-[11px]">
    <span className="px-4 text-slate-500 bg-slate-900 tracking-widest uppercase font-bold rounded-full border border-slate-800">Or continue with</span>
    </div>
    </div>

    <button
    type="button"
    onClick={handleGoogleLogin}
    className="flex items-center justify-center w-full px-4 py-3 space-x-3 text-slate-300 bg-slate-800/40 border border-slate-700/50 rounded-xl hover:bg-slate-700/60 hover:text-white focus:outline-none focus:ring-2 focus:ring-slate-500 transition-all"
    >
    {/* Inline, so the page loads no image from another site (and the CSP allows only 'self') */}
    <svg viewBox="0 0 48 48" aria-hidden="true" className="w-5 h-5 opacity-90 drop-shadow-md">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
    </svg>
    <span className="font-semibold tracking-wide">Google</span>
    </button>

    <div className="mt-8 text-sm text-center text-slate-500">
    Don't have an account? <Link to="/auth/provision" className="text-cyan-400 hover:text-cyan-300 hover:underline font-semibold transition-colors">Sign Up</Link>
    </div>
    </div>
    </div>
  );
};

export default Login;
