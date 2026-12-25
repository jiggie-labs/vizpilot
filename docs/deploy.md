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

## Taking a newer MultiPaaS

The registry deletes images older than a day, except the newest two of each name. So copy the MultiPaaS image to a name of our own, and use that
in `agents/Dockerfile` with the digest it prints:

```bash
docker buildx imagetools create --prefer-index=false -t REGISTRY/vizpilot-agents-base:multipaas-COMMIT REGISTRY/multipaas:COMMIT
```

`REGISTRY` is `us-central1-docker.pkg.dev/portfolio-demos-517703/cloud-run-source-deploy`. Docker needs `gcloud auth configure-docker us-central1-docker.pkg.dev` once.
