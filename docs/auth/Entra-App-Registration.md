# Entra App Registration Contract (M3-01 + M3-02)

This document is the repository contract for:

- [#29](https://github.com/Jon2050/Conspectus-Mobile/issues/29): app registration (SPA, personal accounts)
- [#31](https://github.com/Jon2050/Conspectus-Mobile/issues/31): Graph scopes and consent documentation

Goal:

- Register one Microsoft Entra application for Conspectus-Mobile authentication.
- Configure it as a single-page application (SPA) for personal Microsoft accounts.
- Define the redirect URI contract used by local development and production.

Application (client) ID: `94c434a2-a0ad-485e-90a6-660a08dd8a48`

## Required Entra Registration Settings

Create or update an app registration with the following values:

1. Supported account types:
   - `Personal Microsoft accounts only`
2. Platform configuration:
   - `Single-page application (SPA)`
3. Redirect URIs:
   - `http://localhost:5173/`
   - `https://jon2050.de/conspectus/`
   - `https://jon2050.github.io/Conspectus-Mobile/previews/main/`
   - `https://jon2050.github.io/Conspectus-Mobile/previews/test/`

Remove every retired production redirect URI after the exact current URI above has been verified.

The GitHub Pages entries are required only while real Microsoft sign-in is tested on those preview
channels. Remove both together if preview authentication is intentionally retired.

Redirect URI matching note:

- Matching is exact.
- `http://localhost:5173/` does not match `http://127.0.0.1:5173/`.
- `npm run dev` is pinned to `http://localhost:5173/` with `--strictPort` so local auth testing stays on the registered SPA redirect URI.
- Local development ignores `VITE_DEPLOY_BASE_PATH`; that setting is reserved for non-channel builds and cannot change the localhost auth callback.
- If local sign-in is tested from a different host or port, that exact URI must also be registered in the SPA redirect URI list.

## Redirect Mismatch Troubleshooting

The app derives `redirect_uri` from the current origin plus the Vite deployment base path. Do not
replace that behavior with one hard-coded production URI because local and preview channels need
their own exact callbacks.

When Microsoft reports an invalid `redirect_uri`:

1. Record the exact app start URL, browser or installed-PWA mode, and footer version/build time.
2. In the failed authorize request, record only the public `client_id`, decoded `redirect_uri`,
   Microsoft error code, correlation ID, and timestamp. Never record tokens, authorization codes,
   passwords, or MFA data.
3. Compare the decoded URI character-for-character with the SPA entries above, including scheme,
   host, case-sensitive path, and trailing slash.
4. Do not use `http://127.0.0.1:5173/`, Vite preview ports such as `http://localhost:4173/`, a
   retired subdomain, or the removed `/webapp/` route unless that exact URI is deliberately added.
5. Check for a leading `www.`; Chrome hides it in the address bar. `http://jon2050.de/conspectus/`
   redirects to `https://www.jon2050.de/conspectus/`, which is deliberately not registered. The app
   moves to the address without `www.` on start, but an app already installed from
   `www.` must be removed and installed again from `https://jon2050.de/conspectus/`.
6. For an old installed PWA, clear the site's data or uninstall it, open the canonical URL in the
   browser, confirm the current footer identity, and install again before retesting.

On 2026-07-21, the live main preview reached Microsoft's account sign-in page with its expected
PKCE callback. Separate public authorization probes confirmed that Microsoft also accepted the
production and test-preview callback values.

On 2026-07-22, the application owner confirmed that the required Entra SPA registration was
complete and that a real production sign-in and OneDrive application smoke test succeeded at
`https://jon2050.de/conspectus/`. This is the production verification evidence for release blocker
RB-02.

## Frontend Configuration Contract

After registration, copy the `Application (client) ID` and configure:

1. Local development:
   - `.env` -> `VITE_AZURE_CLIENT_ID=<application-client-id>`
   - Run `npm run dev` and open `http://localhost:5173/` when testing real Microsoft sign-in unless another exact local redirect URI is registered.
   - MSAL is configured explicitly with `http://localhost:5173/`; restart the dev server after changing `.env`.
2. CI/CD:
   - GitHub repository variable `VITE_AZURE_CLIENT_ID=<application-client-id>`

## Graph Delegated Scope Contract (M3-02)

Authentication and Graph requests MUST use only this combined scope set:

- `openid`
- `profile`
- `offline_access`
- `Files.ReadWrite`

Scope rationale:

- `openid`: required for OpenID Connect sign-in.
- `profile`: required for basic account claims used in session UI/state.
- `offline_access`: enables refresh-token based silent session continuation.
- `Files.ReadWrite`: minimum delegated Graph permission for OneDrive DB metadata read, DB download, conditional DB upload, and the settings backup file.

Explicitly not requested:

- `User.Read`: not required because MVP does not call Graph `/me` profile APIs.
- `Files.Read`: redundant because `Files.ReadWrite` already includes read capability.
- `Files.Read.All`, `Files.ReadWrite.All`: broader-than-required permissions.

## Consent Model

- Consent type is delegated user consent for personal Microsoft accounts.
- No tenant-wide or admin-consent scope is part of the MVP contract.
- "Scope list approved" means this document and its matching code/tests are reviewed and merged in the M3-02 PR.

## Entra Configuration and Verification Steps

Portal configuration:

1. Open the app registration.
2. Go to `API permissions`.
3. Ensure `Microsoft Graph` delegated permissions include `Files.ReadWrite`.
4. Ensure no broader `Files.*.All` permission is configured.

CLI verification (optional):

1. Run `az login` with an account that can view the app registration.
2. Run `az ad app permission list --id <application-client-id>`.
3. Confirm delegated Graph permissions include only `Files.ReadWrite` for OneDrive file operations.

Operational notes:

- The client ID is public metadata, not a secret.
- OIDC scopes (`openid`, `profile`, `offline_access`) are requested by the SPA auth flow and may not be listed as Graph API permissions in the Entra portal.

## Verification Checklist (Issue Close Gate)

- Entra app registration exists and is accessible to the project owner.
- Supported account type is set to personal Microsoft accounts only.
- SPA platform is configured.
- Every redirect URI still used for local, production, or preview sign-in is configured exactly.
- The same `Application (client) ID` is set in local `.env` and repository variable `VITE_AZURE_CLIENT_ID`.
- Graph delegated permission for file operations is `Files.ReadWrite`.
- Broader file permissions (`Files.Read.All`, `Files.ReadWrite.All`) are absent.
- SPA scope request contract is exactly: `openid profile offline_access Files.ReadWrite`.
