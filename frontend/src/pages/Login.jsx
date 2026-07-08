import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import networkClient from '../api/axios';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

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

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-100 p-4">
    <div className="p-10 bg-white rounded-lg shadow-sm border border-slate-200 w-full max-w-[420px]">
    <h2 className="mb-8 text-2xl font-semibold tracking-tight text-slate-800">Log In</h2>

    {error && (
      <div className="px-4 py-3 mb-6 text-sm text-red-700 bg-red-50 rounded-md border border-red-100">
      {error}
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

    <div className="mt-6 text-sm text-center text-slate-500">
    Don't have an account? <Link to="/auth/provision" className="text-indigo-600 hover:text-indigo-800 font-medium">Sign Up</Link>
    </div>
    </div>
    </div>
  );
};

export default Login;
