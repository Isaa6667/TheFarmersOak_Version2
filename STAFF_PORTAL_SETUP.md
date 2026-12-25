# Staff Portal Setup

## Cloudflare Pages

1. Create a D1 database named `the-farmers-oak`.
2. Bind it as `DB`. This is done in `wrangler.toml`, which is the Pages config for this project.
3. Apply `migrations/0001_staff_portal.sql`:

```powershell
npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0001_staff_portal.sql
npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0002_staff_directory.sql
npx wrangler d1 execute the-farmers-oak --remote --file=migrations/0003_portal_state.sql
```

All migrations are safe to re-run. `0002` adds the staff directory, departments (with five starter
departments), management notes, HR actions and the audit log. `0003` records when the Roblox sync last ran.

## Staff directory

Once `ROBLOX_API_KEY` is set (see below), the directory syncs itself with the Roblox group: whenever
anyone opens the portal and the last sync is over 10 minutes old, it imports everyone ranked 10 or above (trainees included),
refreshes usernames and ranks, and flags anyone who has dropped below staff rank (never deleted
automatically). The directory shows when it last synced and any error. **Sync now** forces an immediate
sync. Staff can also be added by Roblox username.

| Feature | Trainee (10-29) | Staff (30-179) | Management (180+) |
| --- | --- | --- | --- |
| Sign in to the portal | No | Yes | Yes |
| Listed in the directory | Yes | Yes | Yes |
| View directory and departments | No | Yes (terminated staff hidden) | Yes |
| Edit profiles, departments, leads | No | No | Yes |
| Management notes (pin, edit, delete) | No | Never sees them, even about themselves | Yes |
| HR actions (promotion, warning, LOA, suspension, termination, ...) | Can be logged against them | Sees their own under **My record** | Log and revoke for anyone |
| Audit log | No | No | Yes |

Leave of absence, suspension, termination and reinstatement actions update the member's status
automatically. Revoking a leave or suspension returns them to Active. Managers cannot log disciplinary
actions against themselves. Every management change is written to the audit log.

## Required secrets

Add these in Pages > Settings > Variables and Secrets:

- `ROBLOX_CLIENT_ID`: `2627328270927333466`
- `ROBLOX_CLIENT_SECRET`: the replacement OAuth secret, never commit it
- `SESSION_SECRET`: a long random secret used to sign portal sessions
- `STAFF_USER_IDS`: optional comma-separated Roblox user IDs with an explicit management override
- `APPLICATION_WEBHOOK_URL`: optional Discord webhook URL for new staff applications
- `ROBLOX_GROUP_ID`: `972666931` (defaults automatically if omitted)
- `TEAM_MIN_RANK`: lowest Roblox group rank on the public Team page (default `180`). `TEAM_HIDE_ROLES` and
  `TEAM_HIDE_USERS` (comma-separated) leave roles or user IDs off it. The page needs `ROBLOX_API_KEY`

The registered OAuth redirect URI must be:

```text
https://thefarmersoak.co.uk/api/auth/roblox/callback
```

For Cloudflare Pages preview deployments, add the matching preview callback domain in Roblox if it is used.

## Roblox Open Cloud key (group sync and activity)

Roblox no longer lets anonymous requests list group members, and game activity lives in the game's
data stores, so both need an Open Cloud API key. The Discord bot's `ROBLOX_API_KEY` works if it has
these permissions (Creator Hub > Open Cloud > API Keys):

- `group:read` for group 972666931 (staff directory sync)
- `universe-datastores.objects:read` for The Farmers Oak experience (activity)
- `universe.user-restriction:read` and `universe.user-restriction:write` for the experience (Game bans page)

Add it as a **Secret** named `ROBLOX_API_KEY` in Pages > Settings > Variables and Secrets.
Optional overrides: `ROBLOX_UNIVERSE_ID` (default `10774935156`) and `ACTIVITY_DATASTORE`
(default `FarmersOakActivity_v1`).

The Activity page reads the same data as the bot's `/activity` command, written by the game's
`ServerScriptService.ActivityTracker`. It shows who is in game now, time in game and on duty,
shifts, a 30-day chart, busiest hours, and staff not seen for a week. Results are cached for a
minute; the Refresh button fetches fresh data.

## Rota, leave, documents, game bans, reports and settings

Apply `migrations/0007_rota_leave_documents.sql` (it also adds the staff documents list).

| Page | Who | What it does |
| --- | --- | --- |
| Shift rota | All staff | Weekly calendar. Staff sign up or drop out; rota editors add, edit, cancel, repeat and delete shifts |
| Documents | All staff | Links to the handbook, policies and forms; management can add, edit and remove them |
| Leave requests | All staff | Ask for leave; management approves or denies. Approved leave sets the status to Leave of absence for those days and back afterwards |
| Settings | All staff | Edit your own display name, timezone, Discord and bio. Management also sets the portal settings below |
| Game bans | Moderation rank+ | Ban or unban players through Roblox's ban system, see who is banned and the ban history |
| Statistics | Management | Game activity for 7, 30, 90 or 182 days, for everyone or one department: heatmaps, trends against the period before, departments, and who went up or down |
| Reports | Management | Makes PDF reports (full, activity, conduct, roster, or one person) for any dates, each recorded in the audit log. Below that: six-month trends, staff by department and rank, warnings, shift hosts, leave, and the weekly activity target |

Website features (no setup needed; the tables are made automatically, or apply `migrations/0011_website_features.sql`):

| Page | Who | What it does |
| --- | --- | --- |
| Booking requests | Management | A copy of every message sent from the website's contact form. Mark each one confirmed, declined or done, with a note for the team |
| Reviews & gallery | Management or Public Relations | Approve, feature or hide guest reviews from reviews.html; upload gallery photos; choose the staff member of the month shown on the Team page |

The home page shows how many guests and staff are in the game now (`/api/live`, counts only), the next event
from the Google Calendar, a few gallery photos and reviews. Public forms are limited per connection each day.

Reports are built in the browser by `js/portal-pdf.js`; nothing is uploaded or stored. Day-by-day activity goes
back 26 weeks at most. Only management can see other people's day-by-day activity; staff see their own and the
team totals.

Portal settings (management): days out of game before someone shows as Inactive, the weekly hours target,
the minimum rank to edit the rota and to use game bans (both default to 180), whether staff can sign up to
shifts, the longest leave request, and whether approved leave changes status automatically.

Game bans use Roblox's own ban API (the same as `Players:BanAsync` and the Creator Dashboard), so they
apply in every server at once. Bans made by Adonis only appear if Adonis is set to use the Roblox ban API;
bans kept only in Adonis's own data store are not visible to the portal. You cannot ban anyone ranked the
same as or above you in the group.

## Bloxlink (Discord details)

The portal fills in each staff member's Discord account from Bloxlink: during each automatic sync
(for anyone missing it, a batch at a time), when someone is added, from **Find Discord via Bloxlink**
on a profile, and in the **Look up / add staff** dialog. Discord details typed in by hand are never
overwritten. Add these in Pages > Settings > Variables and Secrets:

- `BLOXLINK_API_KEY` (Secret): the server API key from the Bloxlink dashboard, same as the bot's
- `DISCORD_GUILD_ID` (plain text): the staff Discord server ID, the bot's `GUILD_ID`
- `DISCORD_BOT_TOKEN` (Secret, optional): only used to turn a Discord ID into a username, because
  Bloxlink returns IDs only. Leave it out and each profile shows the Discord ID with a working
  Discord profile link; usernames can still be typed in by hand.

Then apply `migrations/0004_note_categories_discord.sql` once (it adds note categories and Bloxlink
bookkeeping).

## Discord bot link

Every action logged or revoked in the portal is picked up by the Discord bot within about 20 seconds. The bot
DMs the staff member and posts it in the HR log channel. Management notes are never sent to Discord.
It works the other way too: `/infraction give`, `/infraction revoke`, accepted appeals, `/staff promote` and
`/staff demote` show up in the portal. A termination from either side sets the portal status to Terminated.

There is nothing to set up if the website and the bot use the same `ROBLOX_API_KEY`: both work out a private key
from it. If they use different Roblox keys, set the same `PORTAL_BOT_KEY` (32 or more random characters) as a Secret
in Pages and in the bot's `.env`. The database tables are made automatically.

New applications are posted by the website itself to `APPLICATION_WEBHOOK_URL`. Add the webhook URL there as a
Secret. Never commit it: this repository is public, and anyone with the URL can post in that channel.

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
