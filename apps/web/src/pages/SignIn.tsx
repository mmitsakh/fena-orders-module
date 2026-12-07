import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { errorMessage } from '../api';
import { useSession } from '../session';
import { ErrorBox, PageTitle } from '../components/ui';

/** Simulated sign-in: email only. Unknown emails get the same generic error as a wrong password would. */
export function SignIn() {
  const s = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await s.signIn(email);
      navigate(params.get('next') ?? '/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-sm">
      <PageTitle>Sign in</PageTitle>
      <form onSubmit={submit} className="card space-y-3">
        <ErrorBox error={error} />
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <button className="btn-primary w-full" disabled={busy}>
          Sign in
        </button>
        <p className="text-xs text-slate-500">Demo only: no password. Try alex@example.com, bea@example.com or chris@example.com.</p>
      </form>
    </div>
  );
}
