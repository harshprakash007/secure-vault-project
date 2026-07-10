import { useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import networkClient from '../api/axios';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Capture Google OAuth failure redirects from the URL
  const oauthError = searchParams.get('error');

  const handleLogin = async (e) => {
    e.preventDefault();
    try {
      await networkClient.post('/identity/initiate', { identityClaim: email, secretKey: password });
      sessionStorage.setItem('pending_mfa_claim', email);
      navigate('/auth/challenge');
    } catch (err) {
      setError(err.response?.data?.fault || 'Login failed. Please check your credentials.');
    }
  };

  const handleGoogleLogin = () => {
    window.location.href = 'http://localhost:5000/api/identity/google';
  };

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-100 p-4 min-h-screen">
    <div className="p-10 bg-white rounded-lg shadow-sm border border-slate-200 w-full max-w-[420px]">
    <h2 className="mb-8 text-2xl font-semibold tracking-tight text-slate-800">Log In</h2>

    {/* Display standard login errors */}
    {error && (
      <div className="px-4 py-3 mb-6 text-sm text-red-700 bg-red-50 rounded-md border border-red-100">
      {error}
      </div>
    )}

    {/* Display OAuth specific errors */}
    {oauthError === 'oauth_failed' && (
      <div className="px-4 py-3 mb-6 text-sm text-red-700 bg-red-50 rounded-md border border-red-100">
      Google authentication failed or was cancelled. Please try again.
      </div>
    )}

    <form onSubmit={handleLogin} className="space-y-5">
    <div>
    <label className="block text-sm font-medium text-slate-600 mb-1">Email Address</label>
    <input
    type="email"
    className="w-full px-4 py-2.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500/50 transition-shadow"
    value={email}
    onChange={(e) => setEmail(e.target.value)}
    required
    />
    </div>
    <div>
    <label className="block text-sm font-medium text-slate-600 mb-1">Password</label>
    <input
    type="password"
    className="w-full px-4 py-2.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500/50 transition-shadow"
    value={password}
    onChange={(e) => setPassword(e.target.value)}
    required
    />
    </div>
    <button
    type="submit"
    className="w-full px-4 py-2.5 mt-2 text-white bg-indigo-600 rounded-md hover:bg-indigo-700 focus:ring-4 focus:ring-indigo-100 font-medium transition-colors"
    >
    Sign In
    </button>
    </form>

    {/* Google OAuth Section */}
    <div className="relative my-6">
    <div className="absolute inset-0 flex items-center">
    <div className="w-full border-t border-slate-200"></div>
    </div>
    <div className="relative flex justify-center text-sm">
    <span className="px-2 text-slate-500 bg-white">Or continue with</span>
    </div>
    </div>

    <button
    type="button"
    onClick={handleGoogleLogin}
    className="flex items-center justify-center w-full px-4 py-2.5 space-x-3 text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-200 transition-colors font-medium"
    >
    <img
    src="https://www.svgrepo.com/show/475656/google-color.svg"
    alt="Google"
    className="w-5 h-5"
    />
    <span>Google</span>
    </button>

    <div className="mt-8 text-sm text-center text-slate-500">
    Don't have an account? <Link to="/auth/provision" className="text-indigo-600 hover:text-indigo-800 font-medium">Sign Up</Link>
    </div>
    </div>
    </div>
  );
};

export default Login;
