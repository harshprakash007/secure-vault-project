import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import networkClient, { ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import { useSession } from '../context/AuthContext';
import Button from '../components/Button';
import EntryLayout from '../components/EntryLayout';
import Field from '../components/Field';
import Notice from '../components/Notice';

const VerifyOTP: React.FC = () => {
  const [otp, setOtp] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [codeError, setCodeError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const { establishSession } = useSession();

  // Read once. Finishing the login removes it from storage while this page is still on screen;
  // reading it again then would send the freshly signed-in user back to the login page.
  const [email] = useState(() => sessionStorage.getItem('pending_mfa_claim'));

  if (!email) {
    return <Navigate to="/auth/identify" replace />;
  }

  const handleVerify = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    if (otp.length !== 6) {
      setCodeError('Enter all 6 digits.');
      return;
    }
    setIsSubmitting(true);
    try {
      await networkClient.post('/identity/finalize', { challengeResponse: otp });
      sessionStorage.removeItem('pending_mfa_claim');
      establishSession();
    } catch (err) {
      const axiosError = err as AxiosError<ApiFault>;
      setError(axiosError.response?.data?.fault || 'Could not check the code. Check your connection and try again.');
      setIsSubmitting(false);
    }
  };

  return (
    <EntryLayout
      title="Enter your code"
      intro={<>We emailed a 6-digit code to <strong className="font-medium text-ink">{email}</strong>. It works for 5 minutes.</>}
    >
      <form onSubmit={handleVerify} className="space-y-4">
        <Field
          label="Code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="font-mono text-2xl tracking-[0.3em]"
          value={otp}
          onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '').slice(0, 6)); setCodeError(''); }}
          error={codeError}
          required
        />
        {error && <Notice>{error}</Notice>}
        <Button type="submit" isBusy={isSubmitting} className="w-full">Sign in</Button>
      </form>

      <p className="text-muted">
        No code? <Link to="/auth/identify" className="text-link">Sign in again</Link>
      </p>
    </EntryLayout>
  );
};

export default VerifyOTP;
