import type { Config } from '../config';

/**
 * Sends one plain-text mail. What it holds may be a link that acts for the person, so neither it nor the address is written
 * to a log. Never throws; false means it was not accepted.
 */
async function send(config: Config, kind: string, to: string, subject: string, text: string, fetcher: typeof fetch): Promise<boolean> {
  if (!config.email) {
    console.warn(`A ${kind} email was asked for, but email is not set up, so nothing was sent.`);
    return false;
  }
  try {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.email.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.email.from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn(`Sending a ${kind} email failed with status ${response.status}`);
    return response.ok;
  } catch (error) {
    console.warn(`Sending a ${kind} email failed: ${error instanceof Error ? error.name : 'error'}`);
    return false;
  }
}

/** The reset link is as good as the password. */
export function sendResetLink(config: Config, to: string, link: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  return send(
    config, 'reset', to, 'Reset your VizPilot password',
    `Someone asked to reset the password for this address on VizPilot.\n\nChoose a new password here (the link works once, for one hour):\n${link}\n\nIf it wasn't you, ignore this email.`,
    fetcher,
  );
}

/**
 * Nothing the person typed goes in, not even their name: whoever signs up with someone else's address would be writing to
 * them through us.
 */
export function sendConfirmLink(config: Config, to: string, link: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  return send(
    config, 'confirmation', to, 'Confirm your email address for VizPilot',
    `A VizPilot account uses this email address.\n\nIf you made that account, confirm the address here (the link works once, for 24 hours):\n${link}\n\nIn a browser where you aren't signed in to it, you'll be asked for the account's password.\n\nIf you didn't make it, don't confirm it. Ignore this email, or take the account over with "Forgot password" on VizPilot's sign-in page.`,
    fetcher,
  );
}
