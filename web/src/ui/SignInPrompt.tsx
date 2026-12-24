import { Link } from 'react-router-dom';
import { Modal } from './Modal';

/** The two ways in, coming back to `next` afterwards. */
export function AccountButtons({ next }: { next: string }) {
  const q = `?next=${encodeURIComponent(next)}`;
  return (
    <div className="row">
      <Link className="btn btn-primary" to={`/signup${q}`}>Sign up</Link>
      <Link className="btn" to={`/signin${q}`}>Sign in</Link>
    </div>
  );
}

export function SignInPrompt({ title, children, next, onClose }: { title: string; children: string; next: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} className="modal-small">
      <div className="modal-content">
        <p>{children}</p>
        <p className="muted">Your work comes with you.</p>
        <AccountButtons next={next} />
      </div>
    </Modal>
  );
}

/** For an address that needs an account. */
export function SignInPage({ next }: { next: string }) {
  return (
    <div className="page narrow">
      <h1>Sign in to open this</h1>
      <p>This belongs to an account. Sign in to the account it is in, or sign up.</p>
      <AccountButtons next={next} />
      <p><Link to="/">Go to Home</Link></p>
    </div>
  );
}
