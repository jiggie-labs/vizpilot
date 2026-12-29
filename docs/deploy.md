# Deploying

| | Staging | Prod |
|---|---|---|
| App | https://vizpilot-staging-358109219573.us-central1.run.app | https://vizpilot-358109219573.us-central1.run.app (jf4.dev/vizpilot) |
| Deployed by | a push or merge to `main` | a push to `prod` |
| Cloud Run services | `vizpilot-staging`, `vizpilot-staging-agents` | `vizpilot`, `vizpilot-agents` |
| Neon project | `vizpilot-staging` (databases `neondb` and `agents`) | `vizpilot` and `vizpilot-agents` |
| Secrets (Secret Manager) | `vizpilot-staging-*` | `vizpilot-database-url`, `vizpilot-agents-*` |
| Assistant's daily limit | $0.10 | $0.75, and $0.25 a user |
| Messages a day, an account (first 7 days) | 50 (10) | 125 (25). See [design](design.md#the-days-share-of-the-assistant) |
| Logs, kept 30 days | [`vizpilot-staging`](https://console.cloud.google.com/logs/query;storageScope=storage,projects%2Fportfolio-demos-517703%2Flocations%2Fglobal%2Fbuckets%2Fvizpilot-staging%2Fviews%2F_AllLogs?project=portfolio-demos-517703) | [`vizpilot-prod`](https://console.cloud.google.com/logs/query;storageScope=storage,projects%2Fportfolio-demos-517703%2Flocations%2Fglobal%2Fbuckets%2Fvizpilot-prod%2Fviews%2F_AllLogs?project=portfolio-demos-517703) |

They share one thing: the assistant's Hugging Face key, `vizpilot-agents-hf-token`.

You don't need any key to work on the app. It runs on your computer without one (see the [README](../README.md)), and GitHub deploys it.

## To staging

Merge to `main`. GitHub runs the tests and then deploys.

## To prod

Do one of these:

- **Push:** `git fetch && git push origin origin/main:prod` sends what is on `main` to prod.
- **Button:** [Actions > Deploy](https://github.com/jiggie-labs/vizpilot/actions/workflows/deploy.yml) > "Run workflow". Leave the branch on `main`, and choose `prod`. The `prod` branch
  is then moved to match.

Only commits that are on `main` can be deployed.

**To go back:** use the button with `prod` and the full hash of an earlier commit. It can't be one from before `docs/deploy.md` existed: the image its agent
service needs is gone. This doesn't undo changes to the database.

## Switching email on

Without a mail service, "Forgot password" doesn't work and [confirming addresses](design.md#confirming-email-addresses) is off. Switching on turns on both. On **prod**:

1. Make a [Resend](https://resend.com) account, verify a domain of yours there, and make an API key that can only send. **Leave click tracking and open tracking off** for the domain: click tracking sends the reset and confirmation links through Resend's address, and open tracking puts an image in the mail.
2. Put the key in Secret Manager as `vizpilot-resend-key`, and let `vizpilot-runtime@portfolio-demos-517703.iam.gserviceaccount.com` read that secret (`roles/secretmanager.secretAccessor`).
3. In the GitHub repository's variables, set `MAIL_FROM` (such as `VizPilot <no-reply@your-domain>`) and add `RESEND_API_KEY=vizpilot-resend-key:latest` to `APP_EXTRA_SECRETS` (entries are separated by commas).
4. Deploy to prod again: variables take effect only at a deploy.
5. Check it: sign up with an address of yours, confirm from the mail, publish a chart, and try "Forgot password".

From that moment every account from before counts as unconfirmed, and sees the reminder. No mail goes to them by itself.

At most `MAIL_PER_DAY` emails go out in a day (90 by default, under the free plan's 100). On a bigger plan, raise it by adding `MAIL_PER_DAY` to the app's environment in `deploy.yml`, beside `MAIL_FROM`. The log says "daily limit on email is reached" when it is used up, or when the open two thirds of it are (see [the limits](design.md#confirming-email-addresses)).

To be told when that happens, make a log-based alert. In the Cloud Console, open Logging > Logs Explorer for the project, run this query, and choose "Create alert" from the Actions menu (or "Create log-based alert"). Pick an email notification channel, and a long time between notifications, such as a day:

```
resource.type="cloud_run_revision"
resource.labels.service_name="vizpilot"
"daily limit on email is reached"
```

The line holds no address. For staging the service is `vizpilot-staging`.

### Staging

Staging can't send email as `deploy.yml` stands: it passes `MAIL_FROM` and `APP_EXTRA_SECRETS` to prod only. To give it its own:

1. Change those two lines in `deploy.yml`, under the `deploy` job's `env`, to:
   ```yaml
   APP_EXTRA_SECRETS: ${{ inputs.target == 'prod' && vars.APP_EXTRA_SECRETS || inputs.target != 'prod' && vars.STAGING_APP_EXTRA_SECRETS || '' }}
   MAIL_FROM: ${{ inputs.target == 'prod' && vars.MAIL_FROM || inputs.target != 'prod' && vars.STAGING_MAIL_FROM || '' }}
   ```
2. Put a second send-only key in Secret Manager as `vizpilot-staging-resend-key`, readable by `vizpilot-staging-runtime@portfolio-demos-517703.iam.gserviceaccount.com`.
3. Set the variables `STAGING_MAIL_FROM` and `STAGING_APP_EXTRA_SECRETS` (`RESEND_API_KEY=vizpilot-staging-resend-key:latest`), and deploy staging.

### Switching it off

Take `RESEND_API_KEY=...` out of `APP_EXTRA_SECRETS` (or delete `MAIL_FROM`) and deploy again: each deploy replaces the service's settings. The reminder and the publishing rule go, and "Forgot password" stops working. Nothing is deleted: who had confirmed is remembered for when it is switched on again.

## Unconfirmed accounts

`npm run unconfirmed` lists accounts whose address isn't confirmed: age, last sign-in on record, how much each holds, and how it signs in. It changes nothing. To delete some, name them; it shows them again and asks you to type the number:

```bash
npm run unconfirmed -- --delete someone@example.com another@example.com
```

It deletes as the account page does. The [assistant service's records](design.md#the-agent-services-records) of a deleted account are noted, and the running app asks for their removal while it is in use. Before email is switched on, every account is in the list.

It reads the database address from `DATABASE_URL` only. For prod, let the shell fetch it, so that it is neither an argument nor in your history (which keeps the line as typed, with the secret's name and not its value):

```bash
DATABASE_URL="$(gcloud secrets versions access latest --secret=vizpilot-database-url --project=portfolio-demos-517703)" npm run unconfirmed
```

For staging the secret is `vizpilot-staging-database-url`. Don't `export` it, or it stays in that shell. The app must have been deployed there since this was added: the script doesn't change tables.

## The agent service's one extra route

`agents/forget.py` adds `POST /v1/forget` to our copy of the service, for [removing its records](design.md#the-agent-services-records). It adds a table and two triggers to the agents' database when it starts. Nothing needs setting up, and the two services can be deployed in either order: until the route is there, the app keeps the removals it owes.

CI can't try it, since MultiPaaS is private. After changing it or taking a newer MultiPaaS, run this with a throwaway Postgres:

```bash
TEST_DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5432/postgres agents/test.sh PATH/TO/MultiPaaS
```

### Records from before the route

Once, for each of staging and prod, after both services are deployed there. This needs access to the databases, so it is for whoever runs VizPilot.

**Deleted accounts.** On the **app's** database (`vizpilot-staging-database-url` or `vizpilot-database-url`). It notes what is owed, from the security log's list of deleted accounts, and the app then asks the service itself, 20 a minute while it is in use. **It can take up to an hour to start**: with nothing noted of its own, the app looks for rows added by hand only once an hour, or when it next starts (after a deploy, or after sitting unused).

```sql
INSERT INTO agent_removals (org_id)
SELECT DISTINCT user_id FROM audit_log WHERE action = 'account_deleted' AND user_id IS NOT NULL
ON CONFLICT DO NOTHING;
```

It is done when `SELECT count(*) FROM agent_removals` gives 0.

**Guests.** Their ids are recorded nowhere else, but all of their records are of finished messages. On the **agents'** database (`vizpilot-staging-agents-database-url` or `vizpilot-agents-database-url`). Note the time when both services were deployed, and **wait at least 10 minutes** after it: the delete leaves out newer records and ones still running, so that it can't touch a message being answered. Look first, then delete; `agent_spend` is left alone:

```sql
SELECT count(*) FROM agent_runs WHERE org_id = 'guests' AND status <> 'running' AND created_at < now() - interval '10 minutes';
DELETE FROM agent_runs WHERE org_id = 'guests' AND status <> 'running' AND created_at < now() - interval '10 minutes';
```

Then count what is left from before the deploy, with its time in place of the one below. **Repeat the delete until this gives 0** (a run that was cut off shows as running until the agent service is next up, which marks it failed within a minute or two):

```sql
SELECT count(*) FROM agent_runs WHERE org_id = 'guests' AND created_at < '2027-01-01 12:00:00+00';
```

## Taking a newer MultiPaaS

The registry deletes images older than a day, except the newest two of each name. So copy the MultiPaaS image to a name of our own, and use that
in `agents/Dockerfile` with the digest it prints:

```bash
docker buildx imagetools create --prefer-index=false -t REGISTRY/vizpilot-agents-base:multipaas-COMMIT REGISTRY/multipaas:COMMIT
```

`REGISTRY` is `us-central1-docker.pkg.dev/portfolio-demos-517703/cloud-run-source-deploy`. Docker needs `gcloud auth configure-docker us-central1-docker.pkg.dev` once.

Then check that `agents/forget.py` still fits its tables, with `agents/test.sh` (above).
