import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import networkClient, { ApiFault } from '../api/axios';
import { AxiosError } from 'axios';
import Button from '../components/Button';
import EntryLayout, { SIGN_UP_LINK } from '../components/EntryLayout';
import Field from '../components/Field';
import Notice from '../components/Notice';

// The backend reports a failed Google sign-in as ?error=... This is a Map because the address can
// contain any name, even "__proto__".
const OAUTH_PROBLEMS = new Map([
  ['oauth_failed', 'Google sign-in did not finish. Please try again.'],
  ['oauth_not_configured', 'Google sign-in is not set up on this server. Use your email and password.'],
]);

const Login = () => {
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const [hasGoogle, setHasGoogle] = useState<boolean>(false);

  useEffect(() => {
    networkClient.get<{ google: boolean }>('/identity/options')
      .then(({ data }) => setHasGoogle(data.google))
      .catch(() => setHasGoogle(false));
  }, []);

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const oauthError = searchParams.get('error');

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await networkClient.post('/identity/initiate', { identityClaim: email, secretKey: password });
      sessionStorage.setItem('pending_mfa_claim', email);
      navigate('/auth/challenge');
    } catch (err) {
      const axiosError = err as AxiosError<ApiFault>;
      setError(axiosError.response?.data?.fault || 'Could not sign in. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleLogin = () => {
    const apiBase = import.meta.env.VITE_API_BASE || 'http://localhost:5000/api';
    window.location.href = `${apiBase}/identity/google`;
  };

  const problem = error || OAUTH_PROBLEMS.get(oauthError ?? '');

  return (
    <EntryLayout
      title="Sign in"
      intro="Send encrypted files that can be downloaded once and are deleted after 24 hours."
      link={SIGN_UP_LINK}
    >
      <form onSubmit={handleLogin} className="space-y-4">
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
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aside={<Link to="/forgot-password" className="text-link -my-2 px-1 py-2 text-sm">Forgot password?</Link>}
          required
        />
        {problem && <Notice>{problem}</Notice>}
        <Button type="submit" isBusy={isSubmitting} className="w-full">Sign in</Button>
      </form>

      {/* Last, because it appears once the server has answered and must not push anything down. */}
      {hasGoogle && <Button variant="secondary" onClick={handleGoogleLogin} className="w-full">
        <svg viewBox="0 0 48 48" aria-hidden="true" className="h-5 w-5 shrink-0">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
        </svg>
        Continue with Google
      </Button>}
    </EntryLayout>
  );
};

export default Login;
