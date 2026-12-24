// Talking to a VizPilot app over its API, as the web app does.
export interface Answer {
  status: number;
  body: any;
}

export interface Session {
  userId: string;
  call(method: string, path: string, body?: object | FormData): Promise<Answer>;
}

/** The app waits this long at most for the agent service, with a retry. */
const TIMEOUT_MS = 160_000;
const RETRIES = 4;

/** Refused without being looked at, so it is safe to send again. */
const notTaken = (answer: Answer) => answer.status === 429 && ['too_many', 'busy'].includes(answer.body?.error?.code);

export async function openSession(
  base: string, how: 'login' | 'signup', account: object,
  { fetcher = fetch, wait = (ms: number) => new Promise<unknown>((r) => setTimeout(r, ms)) } = {},
): Promise<Session> {
  let cookie = '';
  const send = async (method: string, path: string, body?: object | FormData) => {
    const json = body && !(body instanceof FormData);
    for (let tries = 0; ; tries++) {
      const response = await fetcher(base + path, {
        method,
        headers: { 'X-Requested-With': 'vizpilot', ...(cookie && { Cookie: cookie }), ...(json && { 'Content-Type': 'application/json' }) },
        body: json ? JSON.stringify(body) : (body as FormData | undefined),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const answer = { status: response.status, body: await response.json().catch(() => null) };
      if (!notTaken(answer) || tries >= RETRIES) return { ...answer, cookie: response.headers.getSetCookie()[0]?.split(';')[0] };
      await wait(20_000);
    }
  };
  const signed = await send('POST', `/api/auth/${how}`, account);
  if (signed.status !== 200 || !signed.cookie) throw new Error(`${how} at ${base} answered ${signed.status}: ${signed.body?.error?.message ?? 'no session'}`);
  cookie = signed.cookie;
  return { userId: signed.body.user.id, call: send };
}
