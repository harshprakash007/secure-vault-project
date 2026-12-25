import React, { useState } from 'react';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import Button from '../components/Button';
import EntryLayout, { SIGN_IN_LINK } from '../components/EntryLayout';
import Field from '../components/Field';
import NewPasswordFields from '../components/NewPasswordFields';
import Notice from '../components/Notice';
import { NewPasswordProblem, newPasswordProblem } from '../utils/newPassword';

const Register: React.FC = () => {
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [repeat, setRepeat] = useState<string>('');
  const [passwordProblem, setPasswordProblem] = useState<NewPasswordProblem | null>(null);
  const [error, setError] = useState<string>('');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSent, setIsSent] = useState<boolean>(false);

  const handleSignUp = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');

    const problem = newPasswordProblem(password, repeat);
    setPasswordProblem(problem);
    if (problem) return;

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
        intro={<>Open the link we sent to <strong className="font-medium text-ink">{email}</strong> within 24 hours, then sign in.</>}
        link={SIGN_IN_LINK}
      />
    );
  }

  return (
    <EntryLayout title="Create an account" link={SIGN_IN_LINK}>
      <form onSubmit={handleSignUp} className="space-y-4">
        <Field
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <NewPasswordFields
          label="Password"
          password={password}
          repeat={repeat}
          problem={passwordProblem}
          onPassword={setPassword}
          onRepeat={setRepeat}
        />
        {error && <Notice>{error}</Notice>}
        <Button type="submit" isBusy={isLoading} className="w-full">Create account</Button>
      </form>
    </EntryLayout>
  );
};

export default Register;
