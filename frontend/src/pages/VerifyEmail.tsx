import React, { useEffect, useState, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import EntryLayout from '../components/EntryLayout';

type VerificationStatus = 'loading' | 'success' | 'error';

const TITLES: Record<VerificationStatus, string> = {
    loading: 'Confirming your email',
    success: 'Email confirmed',
    error: 'Email not confirmed',
};

const VerifyEmail: React.FC = () => {
    const token = useLocation().hash.slice(1);

    const [statusText, setStatusText] = useState<string>('This takes a moment.');
    const [statusType, setStatusType] = useState<VerificationStatus>('loading');

    // React's strict mode runs effects twice, but the token works once.
    const hasFetched = useRef(false);

    useEffect(() => {
        if (hasFetched.current) return;
        hasFetched.current = true;

        const verifyAccount = async () => {
            try {
                await networkClient.post('/identity/verify-email', { token });

                setStatusType('success');
                setStatusText('Your account is ready.');
            } catch (error) {
                const axiosError = error as AxiosError<ApiFault>;
                setStatusType('error');
                setStatusText(axiosError.response?.data?.fault || 'Could not reach the server. Check your connection and open the link again.');
            }
        };

        verifyAccount();
    }, [token]);

    return (
        <EntryLayout title={TITLES[statusType]} intro={<p role="status">{statusText}</p>}>
            {statusType !== 'loading' && (
                <p><Link to="/auth/identify" className="text-link">Go to sign in</Link></p>
            )}
        </EntryLayout>
    );
};

export default VerifyEmail;
