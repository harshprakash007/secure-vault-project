import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useSession } from '../context/AuthContext';
import { ArrowLeft, UserX, AlertTriangle, Shield, LogOut } from 'lucide-react';
import networkClient from '../api/axios';
import toast from 'react-hot-toast';

const Account: React.FC = () => {
  const navigate = useNavigate();
  const { destroySession } = useSession();
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  const handleDeleteAccount = async () => {
    if (confirmText !== 'DELETE') {
      toast.error('Please type DELETE to confirm.');
      return;
    }

    setIsDeleting(true);
    try {
      await networkClient.delete('/identity/account');
      toast.success('Account permanently deleted.');
      destroySession();
      navigate('/auth/identify');
    } catch (error) {
      console.error(error);
      toast.error('Failed to delete account.');
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-slate-950 text-slate-200 relative overflow-hidden">
      {/* Top Navigation Bar */}
      <header className="relative z-20 flex items-center justify-between px-8 py-5 bg-slate-900/50 backdrop-blur-md border-b border-slate-800/50">
        <Link to="/workspace" className="flex items-center space-x-3 text-cyan-400 hover:text-cyan-300 transition-colors">
          <ArrowLeft size={24} />
          <h1 className="text-xl font-bold tracking-widest uppercase">
            Back to <span className="text-indigo-400">Vault</span>
          </h1>
        </Link>
        <button
          onClick={destroySession}
          className="flex items-center px-4 py-2 space-x-2 text-sm font-semibold tracking-wide uppercase transition-all rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-950/30 border border-transparent hover:border-red-900/50"
        >
          <LogOut size={16} />
          <span>Sign Out</span>
        </button>
      </header>

      {/* Main Content Area */}
      <main className="relative z-10 w-full max-w-2xl p-8 mx-auto mt-10">
        <div className="p-10 bg-slate-900/60 backdrop-blur-xl border border-red-900/30 shadow-[0_0_40px_-10px_rgba(239,68,68,0.1)] rounded-2xl relative overflow-hidden">
          
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-red-500/50 to-orange-500/50"></div>

          <div className="flex items-center gap-4 mb-6">
            <div className="p-3 bg-red-950/50 text-red-400 rounded-xl border border-red-900/50">
              <UserX size={28} />
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-white uppercase">
                Danger <span className="text-red-400">Zone</span>
              </h2>
              <p className="text-sm font-medium tracking-wide text-slate-400">
                Permanently delete your account and all associated data.
              </p>
            </div>
          </div>

          <div className="p-4 mb-8 bg-red-950/30 border border-red-900/50 rounded-xl">
            <div className="flex gap-3 text-red-200">
              <AlertTriangle className="flex-shrink-0 text-red-400" />
              <div className="text-sm font-medium">
                <p className="mb-2 font-bold uppercase tracking-widest text-red-400">Warning</p>
                <p className="opacity-90">Deleting your account is irreversible. All your encrypted files, access tickets, and settings will be permanently wiped from our servers.</p>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <label className="block text-xs font-bold tracking-widest uppercase text-slate-400">
              Type <span className="text-red-400 font-mono">DELETE</span> to confirm
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="DELETE"
              className="w-full px-4 py-3 bg-slate-950/50 border border-slate-700/50 rounded-xl text-slate-200 focus:outline-none focus:border-red-500/50 focus:ring-1 focus:ring-red-500/50 transition-all font-mono"
            />
            
            <button
              onClick={handleDeleteAccount}
              disabled={isDeleting || confirmText !== 'DELETE'}
              className="w-full py-3.5 mt-2 flex items-center justify-center gap-2 font-bold tracking-widest uppercase rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed bg-red-950/80 hover:bg-red-900 border border-red-900/50 text-red-400 hover:text-white"
            >
              <UserX size={18} />
              {isDeleting ? 'Deleting...' : 'Delete My Account'}
            </button>
          </div>

        </div>
      </main>
    </div>
  );
};

export default Account;
