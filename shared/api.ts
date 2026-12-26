/**
 * The HTTP contract between web/ and server/. All routes are under /api, JSON in and out, cookie session.
 * Errors: `{ error: { code: string; message: string } }` with a 4xx or 5xx status. Changes need the header `X-Requested-With: vizpilot`.
 */
import type { ChartView, DatasetProfile, Recommendation, Row, VizAction, VizState } from 'vizkit';

export interface User {
  id: string;
  email: string;
  name: string;
  /** Only where email can be sent, and only while the address has not been confirmed. Publishing needs it confirmed. */
  unconfirmed?: true;
}

/** GET /api/auth/me -> { user: User | null, providers: AuthProviders, limits: UploadLimits } */
export interface AuthProviders {
  /** Which sign-in buttons to show. A provider is on when its client id and secret are set on the server. */
  google: boolean;
  github: boolean;
  /** Whether "forgot password" can send email. When false the page says so. */
  email: boolean;
}

/** What an upload may hold, from the server's settings. */
export interface UploadLimits {
  maxRows: number;
  maxColumns: number;
  maxBytes: number;
}

/*
 * Auth
 * POST /api/auth/signup   { email, password, name }        -> { user }      (also signs in)
 * POST /api/auth/login    { email, password }              -> { user }
 * POST /api/auth/logout                                    -> { ok: true }
 * POST /api/auth/forgot   { email }                        -> { ok: true }  (always, whether or not the address exists)
 * POST /api/auth/reset    { token, password }              -> { ok: true }
 * POST /api/auth/confirm/send                              -> { ok: true }  (signed in: mails a new confirmation link)
 * POST /api/auth/confirm  { token, password? }             -> { ok: true }  (signs nobody in)
 *      Not signed in to that account, it needs the password too: 403 `password_needed`, or `wrong_password`.
 * GET  /api/auth/oauth/:provider/start                     -> 302 to the provider   (provider: google | github)
 * GET  /api/auth/oauth/:provider/callback                  -> 302 to / (signed in) or /login?error=...
 *
 * Signup with a taken address: 409 `email_taken`.
 */

export interface GuestAllowance {
  /** Assistant messages this address can still send without an account. */
  remaining: number;
  limit: number;
}

export interface DatasetSummary {
  id: string;
  name: string;
  description: string;
  /** Where the data came from, for samples. */
  source: string | null;
  /** True for the samples that every user sees. */
  shared: boolean;
  rowCount: number;
  columnCount: number;
  createdAt: string;
}

export interface Dataset extends DatasetSummary {
  profile: DatasetProfile;
}

/*
 * Datasets
 * GET    /api/datasets                       -> { datasets: DatasetSummary[] }   (shared samples + the user's own)
 * POST   /api/datasets  multipart: file (.csv, .tsv or .json array of objects, up to limits.maxBytes), name?  -> { dataset: Dataset }
 *        Limits: 50,000 rows and 20 columns by default (env MAX_ROWS, MAX_COLUMNS). Over the limit: 413 with a clear message.
 * GET    /api/datasets/:id                   -> { dataset: Dataset, recommendations: Recommendation[] }
 * GET    /api/datasets/:id/rows              -> { rows: Row[] }   (all rows, typed; cache privately by id)
 * DELETE /api/datasets/:id                   -> { ok: true }      (own only; 409 if a visualization uses it)
 * POST also takes `clientId`, for work brought over from a browser: the same id again returns the same dataset.
 */

export interface VisualizationSummary {
  id: string;
  name: string;
  datasetId: string;
  datasetName: string;
  chartType: string;
  /** True for the examples every user sees. They are read-only: open one with POST .../copy. */
  example: boolean;
  /** For an example: one or two sentences on what it shows. */
  description: string;
  stepCount: number;
  /** Whether anyone with the link can see it. */
  published: boolean;
  updatedAt: string;
}

/** One entry in a visualization's history. Step 0 is how it started. */
export interface Step {
  index: number;
  state: VizState;
  /** "Grouped by Continent". For step 0: "Started as a bar chart". */
  summary: string;
  by: 'user' | 'agent';
  /** The actions that led here from the previous step. Empty for step 0. */
  actions: VizAction[];
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** For an assistant message that changed the chart: the steps it added (indexes into the history). */
  steps: number[];
  /** True if those steps were later cut off by going back and making a new change. */
  stepsDiscarded: boolean;
  createdAt: string;
}

export interface Visualization extends VisualizationSummary {
  dataset: Dataset;
  /** The whole chain, oldest first. */
  steps: Step[];
  /** The index of the step being shown. Less than steps.length - 1 after going back. */
  head: number;
  /** = steps[head].state */
  state: VizState;
  /** Bumped on every change. Send it back as `rev`; a stale one gets 409 with the current visualization. */
  rev: number;
  chat: ChatMessage[];
  /** Null: private. */
  publication: Publication | null;
}

export interface Publication {
  /** The public page is /p/:slug. Unguessable, and never used again after unpublishing. */
  slug: string;
  publishedAt: string;
  /** False when the chart or its name has changed since. The public page keeps the published version. */
  current: boolean;
}

/** What anyone with the link gets: the drawn view, never the dataset's rows, the history or the chat. */
export interface PublicChart {
  name: string;
  publishedAt: string;
  view: ChartView;
  /** Without filters and folded branches. */
  state: VizState;
  /** Only the columns the chart uses, without statistics. */
  profile: DatasetProfile;
  /** For the sample datasets, to give credit. */
  source: { name: string; credit: string | null } | null;
}

/*
 * Visualizations
 * GET    /api/visualizations                          -> { visualizations: VisualizationSummary[] }  (examples first, then own by updatedAt desc)
 * POST   /api/visualizations  { datasetId, chartType?, name? }  -> { visualization }
 *        Without chartType, the best recommendation is used.
 * POST   /api/visualizations/import  { clientId, datasetId, name, chartType, head, steps: { by, actions }[], exampleId, chat } -> { visualization }
 *        A guest's chart. The actions are replayed here. The same clientId again returns the same visualization.
 * GET    /api/visualizations/:id                      -> { visualization: Visualization }
 * PATCH  /api/visualizations/:id  { name }            -> { visualization }
 * DELETE /api/visualizations/:id                      -> { ok: true }
 * POST   /api/visualizations/:id/copy  { name? }      -> { visualization }   (fork: own copy with its history and chat. The only way to open an example.)
 * POST   /api/visualizations/:id/actions  { rev, actions: VizAction[] }   -> { visualization }
 *        Applies them in order as ONE new step after `head`. Steps after `head` are deleted first (no branches).
 *        400 with the VizError's message if an action can't be done; nothing is saved then.
 * POST   /api/visualizations/:id/head  { rev, head }  -> { visualization }   (undo, redo, or jump to any step. Deletes nothing.)
 * POST   /api/visualizations/:id/chat  { rev, message } -> { visualization, reply: ChatMessage }
 *        Runs the assistant. It may add steps; the returned visualization has them. Up to ~75 s.
 * DELETE /api/visualizations/:id/chat                 -> { visualization }   (clears the conversation, keeps the history)
 * POST   /api/visualizations/:id/publish  { rev }     -> { visualization }   (makes the chart public as it is now, or updates the public version)
 *        403 `unconfirmed` while the account's email address is not confirmed, where email can be sent.
 * DELETE /api/visualizations/:id/publish              -> { visualization }   (the link stops working at once)
 * GET    /api/public/:slug                            -> { chart: PublicChart }   (no sign-in needed)
 * GET    /api/visualizations/:id/events               -> text/event-stream: `event: changed\ndata: {"rev": n}` whenever it changes,
 *        so a second tab (or a slow chat reply) picks changes up. The browser then refetches.
 */

/*
 * Without an account: the shared samples and examples, read only. All other routes above need a session.
 * GET /api/samples/datasets | /api/samples/datasets/:id | /api/samples/datasets/:id/rows
 * GET /api/samples/visualizations | /api/samples/visualizations/:id
 *
 * The assistant without an account: two messages for each IP address, ever.
 * GET  /api/guest/chat                      -> GuestAllowance
 * POST /api/guest/chat  multipart: message, chart (JSON, as for import), file? (the upload it draws)
 *      -> { visualization, remaining, limit }. 403 `guest_limit` when used up. Nothing is kept.
 */

/*
 * Chart knowledge (no sign-in needed)
 * GET /api/charts -> { charts: ChartSpec[] }
 * GET /api/health -> { ok: true }
 */

export type { ChartView, DatasetProfile, Recommendation, Row, VizAction, VizState };

export interface AccountInfo extends User {
  createdAt: string;
  /** False: signs in only with Google or GitHub. */
  hasPassword: boolean;
  /** Without a password: the providers that can confirm it is you, before deleting. */
  recheckWith: ('google' | 'github')[];
  /** Without a password: for how many more seconds this session may delete the account. Null: confirm first. */
  confirmedSeconds: number | null;
}

/** How confirming with a provider ended, in `/account?recheck=`. */
export type RecheckResult = 'ok' | 'cancelled' | 'wrong_account' | 'expired' | 'stale' | 'unavailable' | 'too_many' | 'failed';

/** One place an account is signed in. */
export interface SessionInfo {
  id: string;
  /** The one asking. */
  current: boolean;
  /** Null for a sign-in from before this was recorded. */
  device: string | null;
  signedInAt: string | null;
  expiresAt: string;
}
