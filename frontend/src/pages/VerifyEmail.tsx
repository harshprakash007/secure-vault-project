import React, { useEffect, useState, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import { ButtonLink } from '../components/Button';
import EntryLayout, { SIGN_UP_LINK } from '../components/EntryLayout';

type VerificationStatus = 'loading' | 'success' | 'error';

const TITLES: Record<VerificationStatus, string> = {
    loading: 'Confirming your email…',
    success: 'Email confirmed',
    error: 'Email not confirmed',
};

const VerifyEmail: React.FC = () => {
    const token = useLocation().hash.slice(1);

    const [problem, setProblem] = useState<string>('');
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
            } catch (error) {
                const axiosError = error as AxiosError<ApiFault>;
                setStatusType('error');
                setProblem(axiosError.response?.data?.fault || 'Could not reach the server. Check your connection and open the link again.');
            }
        };

        verifyAccount();
    }, [token]);

    return (
        <EntryLayout
            title={TITLES[statusType]}
            intro={<>
                <p role="status" className="sr-only">{TITLES[statusType]}</p>
                {problem && <p role="alert">{problem}</p>}
            </>}
            // Signing up again sends a new link.
            link={statusType === 'error' ? SIGN_UP_LINK : undefined}
        >
            {statusType !== 'loading' && <ButtonLink to="/auth/identify" className="w-full">Sign in</ButtonLink>}
        </EntryLayout>
    );
};

export default VerifyEmail;
