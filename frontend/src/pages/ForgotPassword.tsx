import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import Button from '../components/Button';
import EntryLayout from '../components/EntryLayout';
import Field from '../components/Field';
import Notice from '../components/Notice';

const ForgotPassword = () => {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isSent, setIsSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    setError('');
    setIsSubmitting(true);
    try {
      await networkClient.post('/identity/forgot-password', { email });
      setIsSent(true);
    } catch (err) {
      setError((err as AxiosError<ApiFault>).response?.data?.fault || 'Could not send the link. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isSent) {
    return (
      <EntryLayout
        title="Check your email"
        intro={<>If <strong className="font-medium text-ink">{email}</strong> has an account, a link to set a new password is on its way.</>}
      >
        <p><Link to="/auth/identify" className="text-link">Back to sign in</Link></p>
      </EntryLayout>
    );
  }

  return (
    <EntryLayout title="Reset your password" intro="We will email you a link to set a new one.">
      {error && <Notice>{error}</Notice>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <Field
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Button type="submit" isBusy={isSubmitting} className="w-full">Send the link</Button>
      </form>

      <p><Link to="/auth/identify" className="text-link">Back to sign in</Link></p>
    </EntryLayout>
  );
};

export default ForgotPassword;
