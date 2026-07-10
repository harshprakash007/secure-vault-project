import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import networkClient from '../api/axios';

const Register = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const handleSignUp = async (e) => {
    e.preventDefault();
    try {
      await networkClient.post('/identity/provision', { identityClaim: email, secretKey: password });
      navigate('/auth/identify');
    } catch (err) {
      setError(err.response?.data?.fault || 'Registration failed. Please try again.');
    }
  };

  return (
    // Radial gradient background
    <div className="flex flex-1 items-center justify-center bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/40 via-slate-950 to-slate-950 p-4 min-h-screen relative overflow-hidden">

    {/* Ambient background glow orbs */}
    <div className="absolute top-1/4 right-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none"></div>
    <div className="absolute bottom-1/4 left-1/4 w-96 h-96 bg-cyan-600/10 rounded-full blur-[120px] pointer-events-none"></div>

    {/* Glassmorphism Card */}
    <div className="relative p-10 bg-slate-900/60 backdrop-blur-xl rounded-2xl border border-slate-700/50 shadow-[0_0_40px_-10px_rgba(99,102,241,0.15)] w-full max-w-[420px] z-10">

    <div className="mb-8 text-center">
    <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 mb-5 shadow-[0_0_20px_rgba(6,182,212,0.4)]">
    {/* Node / Server SVG icon */}
    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z"></path>
    </svg>
    </div>
    <h2 className="text-3xl font-bold tracking-tight text-white">PROVISION<span className="text-cyan-400">NODE</span></h2>
    <p className="text-sm text-slate-400 mt-2 font-medium tracking-wide">Register your identity claim</p>
    </div>

    {error && (
      <div className="px-4 py-3 mb-6 text-sm text-red-400 bg-red-950/40 rounded-lg border border-red-900/50 flex items-center gap-3 backdrop-blur-sm">
      <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
      {error}
      </div>
    )}

    <form onSubmit={handleSignUp} className="space-y-5">
    <div>
    <label className="block text-[11px] font-bold tracking-widest text-slate-400 uppercase mb-2">Identity Claim (Email)</label>
    <input
    type="email"
    placeholder="user@domain.com"
    className="w-full px-4 py-3 bg-slate-950/50 border border-slate-700/50 rounded-xl text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/50 transition-all shadow-inner"
    value={email}
    onChange={(e) => setEmail(e.target.value)}
    required
    />
    </div>
    <div>
    <label className="block text-[11px] font-bold tracking-widest text-slate-400 uppercase mb-2">Passkey</label>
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
    REGISTER NODE
    </button>
    </form>

    <div className="mt-8 text-sm text-center text-slate-500">
    Already registered? <Link to="/auth/identify" className="text-cyan-400 hover:text-cyan-300 hover:underline font-semibold transition-colors">Initialize Session</Link>
    </div>
    </div>
    </div>
  );
};

export default Register;
