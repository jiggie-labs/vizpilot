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
- **Button:** [Actions > Deploy](https://github.com/joeflack4/vizpilot/actions/workflows/deploy.yml) > "Run workflow". Leave the branch on `main`, and choose `prod`. The `prod` branch
  is then moved to match.

Only commits that are on `main` can be deployed.

**To go back:** use the button with `prod` and the full hash of an earlier commit. It can't be one from before `docs/deploy.md` existed: the image its agent
service needs is gone. This doesn't undo changes to the database.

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
