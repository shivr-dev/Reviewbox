# Reviewbox Studio 2.0

Open `?connect=studio` on the Pages build for account and grant management. Start an OAuth connection from the plugin. The page uses the existing encrypted site configuration and browser session. Only synced records are visible. After approval, sync other devices before making further edits. Offline edits may still need reconciliation.

## Trust boundary

- A public client uses authorization code with S256, an exact redirect, issuer identification and an MCP resource audience. Only the single registered client is accepted. One-time codes expire in three minutes. Short access tokens last 30 minutes. Refresh tokens rotate within a 30-day grant. Database storage contains token hashes only.
- The OAuth scope studio delegates the finer content, records, write and delete choices to the consent screen. A grant with write rights can stage proposals only. The web route authenticates an independent Supabase session. Confirming a removal requires the separate delete checkbox. All database lookups are scoped by authenticated owner. History and grades are never valid write targets.
- Previews last 24 hours. A new authorization with sufficient rights can resume a pending preview by ID for the same user. A generation reset clears grants and changes. Revocation does not erase audit history. Applied snapshots are retained until account data reset or account deletion. Studio rollback checks the committed snapshot, refuses later changes and creates another proposal. An older non-Studio installation remains subject to the existing pack history workflow.
- Content Doctor checks structure and media references. Decoding, listening and checking answer accuracy still require independent review. CE revisions create a separate paper. Large ZIP files should use the native importer. The HTTP request ceiling is 8.5 MB. Only JSON and path-to-base64 CE media are accepted remotely.

## Operations

Run `node scripts/test-studio.mjs` and `node scripts/build-studio-edge.mjs`. Deploy work/studio-edge.mjs as index.js in the review-studio Edge Function after applying the studio migration. Platform JWT verification must be off for OAuth discovery. Every data operation checks a Studio token or a Supabase session inside the handler. Never include service credentials in Pages, plugin files or build artifacts. Update the Pages site using the existing workflow.

## Additional AI clients

workbench.ts contains model-independent business rules. A provider with a remote MCP client can consume the same tools through its own adapter. Before adding another client, register its reviewed callback, persist client ID on grants and enforce that binding for exchange, refresh and revocation. Extend consent to display the real client and add cross-client denial tests. For a model without MCP support use a trusted server-side adapter with the same user grant and tool schemas. Never pass OAuth credentials to a model or auto-share historical records. No other model provider is enabled.
