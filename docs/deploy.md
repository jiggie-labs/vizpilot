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

## Switching email on

Without a mail service, "Forgot password" doesn't work and [confirming addresses](design.md#confirming-email-addresses) is off. Switching on turns on both. On **prod**:

1. Make a [Resend](https://resend.com) account, verify a domain of yours there, and make an API key that can only send. **Leave click tracking and open tracking off** for the domain: click tracking sends the reset and confirmation links through Resend's address, and open tracking puts an image in the mail.
2. Put the key in Secret Manager as `vizpilot-resend-key`, and let `vizpilot-runtime@portfolio-demos-517703.iam.gserviceaccount.com` read that secret (`roles/secretmanager.secretAccessor`).
3. In the GitHub repository's variables, set `MAIL_FROM` (such as `VizPilot <no-reply@your-domain>`) and add `RESEND_API_KEY=vizpilot-resend-key:latest` to `APP_EXTRA_SECRETS` (entries are separated by commas).
4. Deploy to prod again: variables take effect only at a deploy.
5. Check it: sign up with an address of yours, confirm from the mail, publish a chart, and try "Forgot password".

From that moment every account from before counts as unconfirmed, and sees the reminder. No mail goes to them by itself.

At most `MAIL_PER_DAY` emails go out in a day (90 by default, under the free plan's 100). On a bigger plan, raise it by adding `MAIL_PER_DAY` to the app's environment in `deploy.yml`, beside `MAIL_FROM`. The log says "daily limit on email is reached" when it is used up.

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

It deletes as the account page does. Before email is switched on, every account is in the list.

It reads the database address from `DATABASE_URL` only. For prod, let the shell fetch it, so that it is neither an argument nor in your history (which keeps the line as typed, with the secret's name and not its value):

```bash
DATABASE_URL="$(gcloud secrets versions access latest --secret=vizpilot-database-url --project=portfolio-demos-517703)" npm run unconfirmed
```

For staging the secret is `vizpilot-staging-database-url`. Don't `export` it, or it stays in that shell. The app must have been deployed there since this was added: the script doesn't change tables.

## Taking a newer MultiPaaS

The registry deletes images older than a day, except the newest two of each name. So copy the MultiPaaS image to a name of our own, and use that
in `agents/Dockerfile` with the digest it prints:

```bash
docker buildx imagetools create --prefer-index=false -t REGISTRY/vizpilot-agents-base:multipaas-COMMIT REGISTRY/multipaas:COMMIT
```

`REGISTRY` is `us-central1-docker.pkg.dev/portfolio-demos-517703/cloud-run-source-deploy`. Docker needs `gcloud auth configure-docker us-central1-docker.pkg.dev` once.
