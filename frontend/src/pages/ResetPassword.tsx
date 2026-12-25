import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import Button from '../components/Button';
import EntryLayout from '../components/EntryLayout';
import Field from '../components/Field';
import Notice from '../components/Notice';

const ResetPassword = () => {
  const token = useLocation().hash.slice(1);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('The two passwords are different.');
      return;
    }
    
    if (password.length < 12) {
      setError('Use at least 12 characters for the password.');
      return;
    }

    setIsSubmitting(true);
    try {
      await networkClient.post('/identity/reset-password', { token, newPassword: password });
      setIsSuccess(true);
    } catch (err) {
      setError((err as AxiosError<ApiFault>).response?.data?.fault || 'Could not change the password. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isSuccess) {
    return (
      <EntryLayout title="Password changed" intro={<p role="status">Every device that was signed in has been signed out.</p>}>
        <p><Link to="/auth/identify" className="text-link">Go to sign in</Link></p>
      </EntryLayout>
    );
  }

  return (
    <EntryLayout title="Set a new password">
      {error && <Notice>{error}</Notice>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters, with upper and lower case letters and a number."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Field
          label="New password again"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
        />
        <Button type="submit" isBusy={isSubmitting} className="w-full">Change password</Button>
      </form>
    </EntryLayout>
  );
};

export default ResetPassword;
