import { AmplifyStore } from '../../../src/amplify-store';
import { serve } from '../../../src/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let store: AmplifyStore | undefined;
function getStore() {
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url) throw new Error('Falta AMPLIFY_BACKEND_URL');
  return (store ??= new AmplifyStore(url));
}

export function GET(request: Request) {
  return serve(request, getStore);
}
export const POST = GET;
