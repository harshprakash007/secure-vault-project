import React, { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { AxiosError } from 'axios';
import { Loader2, CheckCircle, AlertTriangle, ShieldCheck } from 'lucide-react';
import networkClient, { ApiFault } from '../api/axios';

type VerificationStatus = 'loading' | 'success' | 'error';

const VerifyEmail: React.FC = () => {
    const { token } = useParams<{ token: string }>();
    const navigate = useNavigate();

    const [statusText, setStatusText] = useState<string>('Verifying your email... Please wait.');
    const [statusType, setStatusType] = useState<VerificationStatus>('loading');

    // This ref prevents React Strict Mode from verifying the token twice
    const hasFetched = useRef(false);

    useEffect(() => {
        // If we already fired the request, exit immediately
        if (hasFetched.current) return;
        hasFetched.current = true;

        const verifyAccount = async () => {
            try {
                const response = await networkClient.get(`/identity/verify/${token}`);

                setStatusType('success');
                setStatusText(response.data.status || 'Email verified successfully.');

                // Redirect to your login route after 3 seconds
                setTimeout(() => navigate('/auth/identify'), 3000);
            } catch (error) {
                const axiosError = error as AxiosError<ApiFault>;
                setStatusType('error');
                setStatusText(axiosError.response?.data?.fault || 'Verification failed. The link may have expired.');
            }
        };

        verifyAccount();
    }, [token, navigate]);

    return (
        <div className="flex flex-1 items-center justify-center bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/40 via-slate-950 to-slate-950 p-4 min-h-screen relative overflow-hidden">

        {/* Ambient background glow orbs */}
        <div className="absolute top-1/4 right-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none"></div>
        <div className="absolute bottom-1/4 left-1/4 w-96 h-96 bg-cyan-600/10 rounded-full blur-[120px] pointer-events-none"></div>

        {/* Glassmorphism Card */}
        <div className="relative p-10 text-center bg-slate-900/60 backdrop-blur-xl rounded-2xl border border-slate-700/50 shadow-[0_0_40px_-10px_rgba(99,102,241,0.15)] w-full max-w-[420px] z-10">

        <div className="mb-6 flex justify-center">
        {/* Dynamic Icon based on state */}
        {statusType === 'loading' && (
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-slate-800/80 border border-slate-700/50 shadow-inner">
            <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
            </div>
        )}
        {statusType === 'success' && (
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-emerald-950/40 border border-emerald-900/50 shadow-[0_0_20px_rgba(52,211,153,0.2)]">
            <CheckCircle className="w-8 h-8 text-emerald-400" />
            </div>
        )}
        {statusType === 'error' && (
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-red-950/40 border border-red-900/50 shadow-[0_0_20px_rgba(248,113,113,0.2)]">
            <AlertTriangle className="w-8 h-8 text-red-400" />
            </div>
        )}
        </div>

        <h2 className="text-2xl font-bold tracking-tight text-white uppercase mb-2">
        EMAIL <span className="text-cyan-400">VERIFICATION</span>
        </h2>

        {/* Dynamic Status Text Box */}
        <div className={`mt-6 p-4 rounded-xl border backdrop-blur-sm shadow-inner transition-colors ${
            statusType === 'loading' ? 'bg-slate-950/50 border-slate-800/50 text-slate-300' :
            statusType === 'success' ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-300' :
            'bg-red-950/30 border-red-900/50 text-red-300'
        }`}>
        <p className="text-sm font-medium tracking-wide">
        {statusText}
        </p>
        </div>

        {statusType === 'success' && (
            <div className="mt-8 flex items-center justify-center gap-2 text-[10px] font-bold tracking-widest text-slate-500 uppercase">
            <ShieldCheck size={14} className="text-emerald-500" />
            <span>Redirecting to Sign In...</span>
            </div>
        )}
        </div>
        </div>
    );
};

export default VerifyEmail;
