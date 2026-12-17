import { useState, type FormEvent } from 'react';
import { apiFetch, errorMessage } from '../api';

// The password set in .env; the API answers with the session cookie
export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    try {
      const resp = await apiFetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (!resp.ok) throw new Error(await errorMessage(resp));
      onSignedIn();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : String(err));
      setSigningIn(false);
    }
  };

  return (
    <form className="upload sign-in" onSubmit={submit}>
      <h2>Sign in</h2>
      <input type="password" value={password} onChange={e => setPassword(e.target.value)} aria-label="Password" autoComplete="current-password" required />
      <button type="submit" disabled={!password || signingIn}>
        {signingIn ? 'Signing in…' : 'Sign in'}
      </button>
      {message && <p role="alert">{message}</p>}
    </form>
  );
}
