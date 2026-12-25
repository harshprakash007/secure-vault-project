import React, { useState } from 'react';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import Button from '../components/Button';
import EntryLayout, { SIGN_IN_LINK } from '../components/EntryLayout';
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
        link={SIGN_IN_LINK}
      />
    );
  }

  return (
    <EntryLayout title="Reset your password" link={SIGN_IN_LINK}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        {error && <Notice>{error}</Notice>}
        <Button type="submit" isBusy={isSubmitting} className="w-full">Email me a link</Button>
      </form>
    </EntryLayout>
  );
};

export default ForgotPassword;
