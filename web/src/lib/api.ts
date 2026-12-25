import type {
  AccountInfo, AuthProviders, ChatMessage, Dataset, DatasetSummary, GuestAllowance, PublicChart, Recommendation, Row, UploadLimits, SessionInfo, User, VizAction, Visualization, VisualizationSummary,
} from '../../../shared/api';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly body: unknown) {
    super(message);
  }
}

/** Fired on window when any request says the session is over. AuthProvider listens. */
export const UNAUTHORIZED = 'vizpilot:unauthorized';

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-Requested-With'] = 'vizpilot';
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'network', "Can't reach the server. Check your connection and try again.", null);
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* a proxy's HTML error page */ }
  if (!res.ok || json === null) {
    const status = res.ok ? 502 : res.status;
    const message = typeof json?.error?.message === 'string'
      ? json.error.message
      : status === 429 ? 'Too many requests. Wait a moment and try again.' : `Something went wrong on the server (${status}).`;
    // A wrong password is also a 401: only other routes mean "signed out".
    if (status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event(UNAUTHORIZED));
    throw new ApiError(status, json?.error?.code ?? 'unknown', message, json);
  }
  return json as T;
}

const get = <T,>(path: string) => request<T>('GET', path);
const post = <T,>(path: string, body: unknown = {}) => request<T>('POST', path, body);
type V = { visualization: Visualization };
const viz = (id: string, rest = '') => `/visualizations/${encodeURIComponent(id)}${rest}`;
const ds = (id: string, rest = '') => `/datasets/${encodeURIComponent(id)}${rest}`;

export interface DatasetDetail { dataset: Dataset; recommendations: Recommendation[] }
export interface ImportViz {
  clientId: string;
  datasetId: string;
  name: string;
  chartType: string;
  head: number;
  steps: { by: 'user' | 'agent'; actions: VizAction[] }[];
  exampleId: string | null;
  chat: Pick<ChatMessage, 'role' | 'content' | 'steps' | 'stepsDiscarded'>[];
}

/** Calls to the server. */
export const server = {
  me: () => get<{ user: User | null; providers: AuthProviders; limits: UploadLimits }>('/auth/me'),
  signup: (b: { email: string; password: string; name: string }) => post<{ user: User }>('/auth/signup', b),
  login: (b: { email: string; password: string }) => post<{ user: User }>('/auth/login', b),
  logout: () => post<{ ok: true }>('/auth/logout'),
  forgot: (email: string) => post<{ ok: true; devLink?: string }>('/auth/forgot', { email }),
  reset: (token: string, password: string) => post<{ ok: true }>('/auth/reset', { token, password }),
  sendConfirmation: () => post<{ ok: true }>('/auth/confirm/send'),
  confirmEmail: (token: string, password?: string) => post<{ ok: true }>('/auth/confirm', { token, password }),

  account: () => get<{ account: AccountInfo }>('/account').then((r) => r.account),
  sessions: () => get<{ sessions: SessionInfo[] }>('/account/sessions').then((r) => r.sessions),
  endSession: (id: string) => request<{ ok: true }>('DELETE', `/account/sessions/${encodeURIComponent(id)}`),
  endAllSessions: () => request<{ ok: true }>('DELETE', '/account/sessions'),
  deleteAccount: (b: { email: string; password?: string }) => request<{ ok: true }>('DELETE', '/account', b),
  /** Where to go to confirm with a provider, before deleting an account without a password. */
  recheck: (provider: 'google' | 'github') => post<{ url: string }>('/account/recheck', { provider }).then((r) => r.url),

  datasets: () => get<{ datasets: DatasetSummary[] }>('/datasets').then((r) => r.datasets),
  dataset: (id: string) => get<DatasetDetail>(ds(id)),
  rows: (id: string) => get<{ rows: Row[] }>(ds(id, '/rows')).then((r) => r.rows),
  upload: (file: File, name?: string, clientId?: string) => {
    const form = new FormData();
    if (name) form.append('name', name);
    if (clientId) form.append('clientId', clientId);
    form.append('file', file);
    return post<{ dataset: Dataset }>('/datasets', form).then((r) => r.dataset);
  },
  deleteDataset: (id: string) => request<{ ok: true }>('DELETE', ds(id)),

  visualizations: () => get<{ visualizations: VisualizationSummary[] }>('/visualizations').then((r) => r.visualizations),
  createViz: (b: { datasetId: string; chartType?: string; name?: string }) => post<V>('/visualizations', b).then((r) => r.visualization),
  viz: (id: string) => get<V>(viz(id)).then((r) => r.visualization),
  renameViz: (id: string, name: string) => request<V>('PATCH', viz(id), { name }).then((r) => r.visualization),
  deleteViz: (id: string) => request<{ ok: true }>('DELETE', viz(id)),
  copyViz: (id: string, name?: string) => post<V>(viz(id, '/copy'), name ? { name } : {}).then((r) => r.visualization),
  actions: (id: string, rev: number, actions: VizAction[]) => post<V>(viz(id, '/actions'), { rev, actions }).then((r) => r.visualization),
  head: (id: string, rev: number, head: number) => post<V>(viz(id, '/head'), { rev, head }).then((r) => r.visualization),
  chat: (id: string, rev: number, message: string) => post<V & { reply: ChatMessage }>(viz(id, '/chat'), { rev, message }).then((r) => r.visualization),
  clearChat: (id: string) => request<V>('DELETE', viz(id, '/chat')).then((r) => r.visualization),
  publish: (id: string, rev: number) => post<V>(viz(id, '/publish'), { rev }).then((r) => r.visualization),
  unpublish: (id: string) => request<V>('DELETE', viz(id, '/publish')).then((r) => r.visualization),
  importViz: (b: ImportViz) => post<V>('/visualizations/import', b).then((r) => r.visualization),
  sampleDatasets: () => get<{ datasets: DatasetSummary[] }>('/samples/datasets').then((r) => r.datasets),
  sampleDataset: (id: string) => get<DatasetDetail>(`/samples/datasets/${encodeURIComponent(id)}`),
  sampleRows: (id: string) => get<{ rows: Row[] }>(`/samples/datasets/${encodeURIComponent(id)}/rows`).then((r) => r.rows),
  examples: () => get<{ visualizations: VisualizationSummary[] }>('/samples/visualizations').then((r) => r.visualizations),
  example: (id: string) => get<V>(`/samples/visualizations/${encodeURIComponent(id)}`).then((r) => r.visualization),
  guestAllowance: () => get<GuestAllowance>('/guest/chat'),
  guestChat: (message: string, chart: Omit<ImportViz, 'clientId'>, file: File | null) => {
    const form = new FormData();
    form.append('message', message);
    form.append('chart', JSON.stringify(chart));
    if (file) form.append('file', file);
    return post<V & GuestAllowance>('/guest/chat', form);
  },
  publicChart: (slug: string) => get<{ chart: PublicChart }>(`/public/${encodeURIComponent(slug)}`).then((r) => r.chart),
  eventsUrl: (id: string) => `/api${viz(id, '/events')}`,
};

export type Api = typeof server;

let guest: Partial<Api> | null = null;
/** Without an account, the calls about a person's work are answered in the browser. Null: everything goes to the server. */
export const setGuestApi = (impl: Partial<Api> | null) => { guest = impl; };
export const isGuest = () => guest !== null;

export const api = new Proxy(server, {
  get: (target, key: keyof Api) => guest?.[key] ?? target[key],
});

export const errorMessage = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong.');
