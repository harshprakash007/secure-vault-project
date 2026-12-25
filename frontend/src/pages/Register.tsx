import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import networkClient, { ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import Button from '../components/Button';
import EntryLayout from '../components/EntryLayout';
import Field from '../components/Field';
import Notice from '../components/Notice';

const Register: React.FC = () => {
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [error, setError] = useState<string>('');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSent, setIsSent] = useState<boolean>(false);

  const handleSignUp = async (e: React.FormEvent<HTMLFormElement>) => {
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

    const hasUppercase = /[A-Z]/.test(password);
    const hasLowercase = /[a-z]/.test(password);
    const hasNumber = /[0-9]/.test(password);
    if (!hasUppercase || !hasLowercase || !hasNumber) {
      setError('The password needs an upper case letter, a lower case letter and a number.');
      return;
    }

    setIsLoading(true);

    try {
      await networkClient.post('/identity/provision', {
        identityClaim: email,
        secretKey: password
      });
      setIsSent(true);
    } catch (err) {
      const axiosError = err as AxiosError<ApiFault>;
      setError(axiosError.response?.data?.fault || 'Could not create the account. Check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  if (isSent) {
    return (
      <EntryLayout
        title="Check your email"
        intro={<>We sent a link to <strong className="font-medium text-ink">{email}</strong>. Open it within 24 hours to confirm the address, then sign in.</>}
      >
        <p><Link to="/auth/identify" className="text-link">Go to sign in</Link></p>
      </EntryLayout>
    );
  }

  return (
    <EntryLayout title="Create an account" intro="You need one to send files. The people you send them to do not.">
      {error && <Notice>{error}</Notice>}

      <form onSubmit={handleSignUp} className="space-y-5">
        <Field
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters, with upper and lower case letters and a number."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Field
          label="Password again"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
        />
        <Button type="submit" isBusy={isLoading} className="w-full">Create account</Button>
      </form>

      <p className="text-muted">
        Already have an account? <Link to="/auth/identify" className="text-link">Sign in</Link>
      </p>
    </EntryLayout>
  );
};

export default Register;
