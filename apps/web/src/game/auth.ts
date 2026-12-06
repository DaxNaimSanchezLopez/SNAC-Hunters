// Identidad del jugador ante la API. Tres modos:
//  - Cognito (VITE_USER_POOL_ID + VITE_USER_POOL_CLIENT_ID): cuentas con inicio de sesión SRP.
//  - Sin cuentas (VITE_PLAYER_MODE=anonymous): cada navegador genera un UUID aleatorio, lo guarda y
//    lo manda en X-Player-Id. No hay registro; las partidas son de ese navegador.
//  - Ninguno: modo local (Firebase público) o, con VITE_DEV_USER, la API local de desarrollo.
import { Amplify } from 'aws-amplify';
import {
  confirmSignUp,
  fetchAuthSession,
  getCurrentUser,
  signIn,
  signOut,
  signUp,
} from 'aws-amplify/auth';

const userPoolId = import.meta.env.VITE_USER_POOL_ID as string | undefined;
const userPoolClientId = import.meta.env.VITE_USER_POOL_CLIENT_ID as string | undefined;
/** Solo desarrollo local contra `pnpm --filter @snac-hunters/api dev` (nunca en AWS). */
export const devUser = (import.meta.env.VITE_DEV_USER as string | undefined) || null;

export const authEnabled = Boolean(userPoolId && userPoolClientId);
/** Partidas en el servidor sin cuentas: el jugador es el UUID de este navegador. */
export const anonymousMode = !authEnabled && import.meta.env.VITE_PLAYER_MODE === 'anonymous';
/** La partida vive en el servidor (AWS o la API local); si no, solo en este dispositivo. */
export const remoteMode = authEnabled || anonymousMode || devUser !== null;

const PLAYER_KEY = 'snac-hunters-player-id';
let memoryPlayerId: string | null = null;

/**
 * UUID del jugador en este navegador. Se crea una vez y se reutiliza; si el almacenamiento no está
 * disponible (modo privado estricto) vive solo en memoria durante la sesión.
 */
export function playerId(): string {
  try {
    const saved = localStorage.getItem(PLAYER_KEY);
    if (saved) return saved;
    const created = crypto.randomUUID();
    localStorage.setItem(PLAYER_KEY, created);
    return created;
  } catch {
    memoryPlayerId ??= crypto.randomUUID();
    return memoryPlayerId;
  }
}

if (authEnabled) {
  Amplify.configure({
    Auth: { Cognito: { userPoolId: userPoolId!, userPoolClientId: userPoolClientId! } },
  });
}

export async function getIdToken(): Promise<string | null> {
  if (!authEnabled) return null;
  try {
    const session = await fetchAuthSession();
    return session.tokens?.idToken?.toString() ?? null;
  } catch {
    return null;
  }
}

/** Correo del usuario con sesión (o el ID anónimo del navegador), o null. */
export async function currentAccount(): Promise<string | null> {
  if (anonymousMode) return playerId();
  if (!authEnabled) return devUser;
  try {
    const user = await getCurrentUser();
    return user.signInDetails?.loginId ?? user.username;
  } catch {
    return null;
  }
}

export type AuthStep = 'done' | 'confirm';

export async function logIn(email: string, password: string): Promise<AuthStep> {
  const res = await signIn({ username: email, password });
  if (res.isSignedIn) return 'done';
  if (res.nextStep.signInStep === 'CONFIRM_SIGN_UP') return 'confirm';
  throw new Error(res.nextStep.signInStep);
}

export async function register(email: string, password: string): Promise<AuthStep> {
  const res = await signUp({
    username: email,
    password,
    options: { userAttributes: { email } },
  });
  return res.isSignUpComplete ? 'done' : 'confirm';
}

export async function confirm(email: string, code: string): Promise<void> {
  await confirmSignUp({ username: email, confirmationCode: code });
}

export async function logOut(): Promise<void> {
  if (authEnabled) await signOut();
}
