import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AxiosError } from 'axios';
import networkClient, { ApiFault } from '../api/axios';
import Button, { ButtonLink } from '../components/Button';
import EntryLayout, { SIGN_IN_LINK } from '../components/EntryLayout';
import NewPasswordFields from '../components/NewPasswordFields';
import Notice from '../components/Notice';
import { NewPasswordProblem, newPasswordProblem } from '../utils/newPassword';

const ResetPassword = () => {
  const token = useLocation().hash.slice(1);

  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [passwordProblem, setPasswordProblem] = useState<NewPasswordProblem | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const problem = newPasswordProblem(password, repeat);
    setPasswordProblem(problem);
    if (problem) return;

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
      <EntryLayout title="Password changed" intro={<p role="status">You have been signed out on every device.</p>}>
        <ButtonLink to="/auth/identify" className="w-full">Sign in</ButtonLink>
      </EntryLayout>
    );
  }

  return (
    <EntryLayout title="Set a new password" link={SIGN_IN_LINK}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <NewPasswordFields
          label="New password"
          password={password}
          repeat={repeat}
          problem={passwordProblem}
          onPassword={setPassword}
          onRepeat={setRepeat}
        />
        {error && <Notice>{error}</Notice>}
        <Button type="submit" isBusy={isSubmitting} className="w-full">Change password</Button>
      </form>
    </EntryLayout>
  );
};

export default ResetPassword;
