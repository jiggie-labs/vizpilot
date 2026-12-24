import type { Config } from '../config';

/** Sends the reset link. The link is as good as the password, so it is never written to a log. Never throws. */
export async function sendResetLink(config: Config, to: string, link: string, fetcher: typeof fetch = fetch): Promise<void> {
  if (!config.email) {
    console.warn('A password reset was asked for, but email is not set up, so nothing was sent.');
    return;
  }
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.email.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: config.email.from,
        to: [to],
        subject: 'Reset your VizPilot password',
        text: `Someone asked to reset the password for this address on VizPilot.\n\nChoose a new password here (the link works once, for one hour):\n${link}\n\nIf it wasn't you, ignore this email.`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn(`Sending a reset email failed with status ${response.status}`);
  } catch (error) {
    console.warn(`Sending a reset email failed: ${error instanceof Error ? error.name : 'error'}`);
  }
}
