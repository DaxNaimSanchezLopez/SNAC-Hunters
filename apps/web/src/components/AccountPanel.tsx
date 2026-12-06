import { useState } from 'react';
import { authEnabled, confirm, logIn, register } from '../game/auth';
import { useGame } from '../game/store';
import { useT } from '../game/useT';
import { Button } from './Button';

type Step = 'form' | 'confirm';

/**
 * Cuenta de Cognito en el menú principal (solo en modo remoto): la partida se guarda en el
 * servidor y se recupera al volver a iniciar sesión. El formulario es de la propia web (SRP),
 * así que la contraseña nunca pasa por nuestro servidor.
 */
export function AccountPanel() {
  const t = useT();
  const { account, accountReady, refreshAccount, signOutAccount } = useGame();
  const [step, setStep] = useState<Step>('form');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!accountReady) return null;

  if (account) {
    return (
      <section className="rounded-3xl border-4 border-black bg-white/90 p-3 text-center">
        <p className="text-sm font-bold text-bark">{t('account.signedIn', { email: account })}</p>
        {authEnabled && (
          <button
            type="button"
            onClick={() => void signOutAccount()}
            className="mt-1 min-h-[44px] text-sm text-bark/70 underline"
          >
            {t('account.signOut')}
          </button>
        )}
      </section>
    );
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(t('account.error', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  const signIn = () =>
    run(async () => {
      if ((await logIn(email, password)) === 'confirm') setStep('confirm');
      else await refreshAccount();
    });
  const signUp = () =>
    run(async () => {
      if ((await register(email, password)) === 'confirm') setStep('confirm');
      else await signIn();
    });
  const verify = () =>
    run(async () => {
      await confirm(email, code);
      setStep('form');
      if ((await logIn(email, password)) === 'done') await refreshAccount();
    });

  const field =
    'min-h-[48px] w-full rounded-xl border-[3px] border-black bg-white px-3 text-base text-bark';

  return (
    <section className="rounded-3xl border-4 border-black bg-sherbet/95 p-4 shadow-[0_6px_0_#000]">
      <h2 className="text-center font-comic text-2xl text-bark">{t('account.title')}</h2>
      <p className="mb-2 text-center text-sm text-bark/80">{t('account.required')}</p>
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void (step === 'confirm' ? verify() : signIn());
        }}
      >
        <label className="grid gap-1 text-sm font-bold text-bark">
          {t('account.email')}
          <input
            className={field}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={step === 'confirm'}
          />
        </label>
        {step === 'form' ? (
          <label className="grid gap-1 text-sm font-bold text-bark">
            {t('account.password')}
            <input
              className={field}
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <span className="text-[11px] font-normal text-bark/70">{t('account.hint')}</span>
          </label>
        ) : (
          <label className="grid gap-1 text-sm font-bold text-bark">
            {t('account.code')}
            <span className="text-[11px] font-normal text-bark/70">{t('account.codeSent')}</span>
            <input
              className={field}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-xl border-2 border-black bg-red-200 p-2 text-sm text-red-900"
          >
            {error}
          </p>
        )}
        {step === 'confirm' ? (
          <Button type="submit" disabled={busy}>
            {t('account.confirm')}
          </Button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button type="submit" disabled={busy}>
              {t('account.signIn')}
            </Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void signUp()}>
              {t('account.signUp')}
            </Button>
          </div>
        )}
      </form>
    </section>
  );
}
