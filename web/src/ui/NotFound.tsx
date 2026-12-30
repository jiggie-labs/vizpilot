import { Link } from 'react-router-dom';
import { useTitle } from '../lib/hooks';

export function NotFound() {
  useTitle('Page not found');
  return <div className="page narrow"><h1>Page not found</h1><p>There is nothing at this address.</p><p><Link className="btn" to="/">Go to Home</Link></p></div>;
}
