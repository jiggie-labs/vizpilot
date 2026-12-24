import { Link, useParams } from 'react-router-dom';
import { Chart } from '../charts/Chart';
import { ApiError, api, errorMessage } from '../lib/api';
import { useAsync, useTitle } from '../lib/hooks';
import { Brand, LoadError, Spinner } from '../ui/bits';

/** Turns the addresses in a credit line into links. */
const linked = (text: string) => text.split(/(https?:\/\/[^\s)]+)/).map((part, i) =>
  (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{new URL(part).hostname}</a> : part));

/** A published chart, for anyone with the link. Read-only, and drawn from the published copy: it never loads the dataset. */
export default function PublicPage() {
  const { slug = '' } = useParams();
  const { data, error, reload } = useAsync(async () => {
    try { return { chart: await api.publicChart(slug) }; } catch (e) {
      if (e instanceof ApiError && e.status === 404) return { chart: null };
      throw new Error(errorMessage(e));
    }
  }, slug);
  const chart = data?.chart;
  useTitle(chart?.name ?? (data ? 'Not public' : ''));

  if (error) return <div className="page narrow"><LoadError message={error} retry={reload} /></div>;
  if (!data) return <div className="page"><Spinner label="Opening" /></div>;
  if (!chart) {
    return <div className="page narrow"><h1>This chart isn't public</h1><p>The link may be wrong, or its owner has made it private again.</p><p><Link className="btn" to="/">Go to VizPilot</Link></p></div>;
  }
  return (
    <div className="public">
      <header className="public-head">
        <h1>{chart.name}</h1>
        <Brand />
      </header>
      <main className="canvas" aria-label="Chart"><Chart view={chart.view} state={chart.state} profile={chart.profile} /></main>
      <footer className="public-foot muted">
        <span>Published {new Date(chart.publishedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
        <Link to="/privacy">Privacy</Link>
        {chart.source && <span>Data: {chart.source.name}{chart.source.credit && <>. {linked(chart.source.credit)}</>}</span>}
      </footer>
    </div>
  );
}
