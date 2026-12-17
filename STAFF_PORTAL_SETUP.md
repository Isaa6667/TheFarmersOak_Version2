# Staff Portal Setup

## Cloudflare Pages

1. Create a D1 database named `the-farmers-oak`.
2. Bind it as `DB` in Pages > Settings > Bindings.
3. Apply `migrations/0001_staff_portal.sql`:

```powershell
npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0001_staff_portal.sql
```

## Required secrets

Add these in Pages > Settings > Variables and Secrets:

- `ROBLOX_CLIENT_ID`: `2627328270927333466`
- `ROBLOX_CLIENT_SECRET`: the replacement OAuth secret, never commit it
- `SESSION_SECRET`: a long random secret used to sign portal sessions
- `STAFF_USER_IDS`: optional comma-separated Roblox user IDs with an explicit management override
- `APPLICATION_WEBHOOK_URL`: optional Discord webhook URL for new staff applications
- `ROBLOX_GROUP_ID`: `972666931` (defaults automatically if omitted)
- `TEAM_USER_IDS`: optional comma-separated Roblox user IDs for the public Team page roster

The registered OAuth redirect URI must be:

```text
https://thefarmersoak.co.uk/api/auth/roblox/callback
```

For Cloudflare Pages preview deployments, add the matching preview callback domain in Roblox if it is used.

## Optional bot bridge

If the Python bot exposes a private/public HTTP API:

- `BOT_API_BASE`: base URL of the bot API
- `BOT_API_TOKEN`: bearer token used by Cloudflare Pages

The portal expects `/activity` under `BOT_API_BASE` and will show the activity card as not configured until this exists.

## Group rank access

- Roblox rank 30-179: staff portal access
- Roblox rank 180+: management portal access
- `STAFF_USER_IDS` and D1 staff records are optional overrides

An account can also be authorised explicitly from D1:

```sql
INSERT INTO staff (roblox_user_id, roblox_username, role, active, created_at)
VALUES ('ROBLOX_USER_ID', 'ROBLOX_USERNAME', 'management', 1, '2026-12-17T00:00:00.000Z');
```

## Security

- Rotate the OAuth secret that was previously shared in chat.
- Never put the client secret or session secret in source files.
- Review applications and HR records only through authorised staff accounts.
