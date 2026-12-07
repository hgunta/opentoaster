# Chrome Web Store release automation

The desktop release stays independent: publish a GitHub release with a new v-prefixed widget version tag, as before. No Chrome submission occurs when a desktop release or PR merges.

## One-time setup (owner)

1. In [Google Cloud](https://console.cloud.google.com/), create/select a dedicated project and enable **Chrome Web Store API**.
2. In IAM & Admin → Service Accounts, create a dedicated service account (e.g. opentoaster-publisher). Do not grant project roles.
3. In [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), under Account, add the service account email. Google allows one service account per publisher; do not replace an existing one without checking its use.
4. In Publisher → Settings copy the publisher ID (not the extension ID).
5. Create a GitHub environment named **chrome-store-production** at https://github.com/hgunta/opentoaster/settings/environments. Under deployment branches and tags, choose Selected branches and tags; add a branch rule for exactly `main` (no tag rules). Save. Protect main with required reviewed PRs and restrict who can merge workflow changes. Optionally enable required reviewers for the environment (allow self-review if the owner is the sole reviewer). Never keep publisher credentials in repository-wide secrets.
6. If a repository secret named CWS_SERVICE_ACCOUNT_JSON was previously created, delete it and revoke that service account key in Google Cloud. Create a fresh JSON key. In the environment settings add **CWS_PRODUCTION_SERVICE_ACCOUNT_JSON** under Environment secrets. Paste the complete fresh JSON directly there; never paste into chat or logs. Delete the downloaded key after storing it. Retain **CWS_PUBLISHER_ID** as a repository variable (not sensitive).
7. Once the workflow is merged to main, open Actions → Chrome Web Store → Run workflow → main → status. This only reads status. Confirm the published version and any pending submission.

## Submit a release

Bump extension/manifest.json to a higher version, merge tested changes, then open Actions → Chrome Web Store → Run workflow → main → submit. Type the exact manifest version in confirm_version. This is the approval; the workflow checks version, runs tests, packs the extension, uploads and submits for review with automatic publishing after approval. A successful submission is not proof it is live. Run status again to check review progress.

The workflow refuses duplicate/older versions, existing active submissions, policy warnings and failed uploads. It does not cancel reviews or retry write requests automatically. If a run fails after upload, inspect the dashboard before retrying: the store may already have a draft. Avoid simultaneous manual uploads while the workflow runs. No changes to listing visibility or permissions are made.

Official references: https://developer.chrome.com/docs/webstore/using-api and https://developer.chrome.com/docs/webstore/service-accounts.
