/** Asking a signed-up person to confirm their address. The server only says they need to where it can send email. */
import { useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { server } from '../lib/api';
import { LoadError, useSubmit } from './bits';

export function ResendLink() {
  const { refresh } = useAuth();
  const [sent, setSent] = useState(false);
  const { busy, error, submit } = useSubmit(async () => {
    await server.sendConfirmation();
    setSent(true);
    // Confirmed somewhere else meanwhile: nothing was sent, and the reminder goes.
    await refresh();
  });
  return (
    <>
      <button type="button" className="btn btn-small" disabled={busy || sent} onClick={() => submit()}>{sent ? 'Sent. Check your inbox' : busy ? 'Sending…' : 'Send a confirmation link'}</button>
      {error && <LoadError message={error} />}
    </>
  );
}

export function ConfirmReminder() {
  const { user, refresh } = useAuth();
  const waiting = Boolean(user?.unconfirmed);
  // They confirm in their mail, often in another tab: look again when they come back.
  useEffect(() => {
    if (!waiting) return;
    const back = () => { void refresh(); };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [waiting, refresh]);
  if (!user?.unconfirmed) return null;
  return (
    <div className="confirm-reminder" role="region" aria-label="Confirm your email address">
      <span>Confirm your email address, <strong>{user.email}</strong>, to publish charts.</span>
      <ResendLink />
    </div>
  );
}
