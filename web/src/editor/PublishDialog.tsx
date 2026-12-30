import { useState } from 'react';
import type { Publication } from '../../../shared/api';
import { useAuth } from '../auth';
import { ApiError } from '../lib/api';
import { nameColumn, type ChartView, type DatasetProfile } from 'vizkit';
import { ago } from '../lib/format';
import type { VizStore } from '../lib/vizStore';
import { LoadError, useSubmit } from '../ui/bits';
import { ResendLink } from '../ui/ConfirmEmail';
import { Modal } from '../ui/Modal';

interface Props { publication: Publication | null; view: ChartView | null; profile: DatasetProfile; saving: boolean; store: VizStore; onClose: () => void }

/** What goes public beyond totals and averages. Dots show single rows, named by a column the owner may not have picked. */
function RowNote({ view, profile }: Pick<Props, 'view' | 'profile'>) {
  if (view?.kind === 'boxes') return <p><strong>Check first:</strong> the outlier dots show values of single rows.</p>;
  if (view?.kind === 'sequences') return <p><strong>Check first:</strong> a path that only one or two cases follow shows what happened to them, and how long it took.</p>;
  if (view?.kind !== 'points') return null;
  const name = nameColumn(profile);
  return <p><strong>Check first:</strong> each dot is one row of your data{name ? <>, and visitors can see its <strong>{name}</strong></> : ''}.</p>;
}

export function PublishDialog({ publication, view, profile, saving, store, onClose }: Props) {
  const [copied, setCopied] = useState(false);
  const { user, refresh } = useAuth();
  const unconfirmed = Boolean(user?.unconfirmed);
  const publish = useSubmit(async () => {
    try { await store.publish(); } catch (e) {
      // This tab didn't know yet that confirming is asked for.
      if (e instanceof ApiError && e.code === 'unconfirmed') await refresh();
      throw e;
    }
  });
  const unpublish = useSubmit(store.unpublish);
  const busy = publish.busy || unpublish.busy;
  const error = publish.error ?? unpublish.error;
  const url = publication && `${location.origin}/p/${publication.slug}`;
  const copy = async (input: HTMLInputElement | null) => {
    try { await navigator.clipboard.writeText(url!); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { input?.select(); }
  };

  return (
    <Modal title={publication ? 'This chart is public' : 'Publish this chart'} onClose={onClose} className="modal-small">
      <div className="modal-content">
        {publication ? (
          <>
            <p>Anyone with this link can see it, without an account.</p>
            <div className="row publish-link">
              <input readOnly aria-label="Public link" value={url!} onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="btn" onClick={(e) => copy(e.currentTarget.parentElement!.querySelector('input'))}>{copied ? 'Copied' : 'Copy link'}</button>
            </div>
            <p className="muted">Published {ago(publication.publishedAt)}. <a href={url!} target="_blank" rel="noreferrer">Open the public page</a></p>
            {unconfirmed && (
              <div className="notice">
                <span>
                  To update the public version, or publish this chart again after unpublishing it, first confirm your email address.
                  {!publication.current && ' You\'ve changed the chart since: visitors still see the published version.'}
                </span>
                <ResendLink />
              </div>
            )}
            {!unconfirmed && !publication.current && !saving && (
              <>
                <div className="notice">
                  <span>You've changed the chart since. Visitors still see the published version.</span>
                  <button type="button" className="btn btn-primary" disabled={busy || !view} onClick={() => publish.submit()}>Update public version</button>
                </div>
                <RowNote view={view} profile={profile} />
              </>
            )}
          </>
        ) : (
          <>
            <p>It's private now: only you can open it. Publishing gives you a link that anyone can open without an account.</p>
            <p>Visitors see the chart, its name and the numbers it shows. They don't get your dataset, history or chat. Later changes stay private until you update the public version.</p>
            <RowNote view={view} profile={profile} />
            {unconfirmed && (
              <div className="notice">
                <span>To publish, first confirm your email address, <strong>{user!.email}</strong>, with a link emailed to it.</span>
                <ResendLink />
              </div>
            )}
          </>
        )}
        {error && <LoadError message={error} />}
        <div className="row end">
          {publication
            ? <button type="button" className="btn" disabled={busy} onClick={() => unpublish.submit()}>Unpublish</button>
            : <button type="button" className="btn btn-primary" disabled={busy || !view || unconfirmed} onClick={() => publish.submit()}>Publish</button>}
          <button type="button" className="btn" onClick={onClose}>{publication ? 'Done' : 'Cancel'}</button>
        </div>
      </div>
    </Modal>
  );
}
