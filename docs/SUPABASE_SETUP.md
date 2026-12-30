# Supabase setup for Valora

This guide connects a fresh Supabase project to the Valora development build.

## 1. Create a Supabase project

Create a new project dedicated to Valora. Do not reuse the MasterSafe production database.

## 2. Apply the database migration

Open the Supabase SQL editor and run:

`supabase/migrations/20260918_001_initial_core.sql`

The migration creates:

- user profiles
- companies
- company memberships
- financial accounts
- categories
- transactions
- row-level security policies
- company creation RPC
- default account and categories for new companies

## 3. Configure authentication

In Supabase Authentication:

- Enable Email/Password authentication.
- For local development, you may disable email confirmation while the product is still being tested.
- Before production, re-enable confirmation and configure the official application URL.

## 4. Get the public project credentials

From the Supabase project **Connect** panel, copy:

- Project URL
- Publishable key

Never put a Secret key or service-role key in the desktop frontend.

## 5. Create the local environment file

Copy `.env.example` to `.env.local`:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxxxxxxx
```

The `.env.local` file is ignored by Git.

## 6. Install and run

```bash
npm install
npm run dev
```

For the desktop shell:

```bash
npm run tauri:dev
```

## 7. First functional test

1. Create a Valora account.
2. Sign in.
3. Create the first company.
4. Open **Lançamentos**.
5. Register one income and one expense.
6. Return to **Início**.
7. Confirm that the dashboard reflects the real transactions.

## Updating an existing project

When a release brings new files in `supabase/migrations/`, apply them in name order, after every earlier file and
before installing that version:

1. Open the Supabase SQL editor of the Valora project.
2. Paste the whole file, leave nothing selected and run it.
3. Read the last result. A file that ends with a check answers `Pronto`.

Do not use `supabase db push`: production does not have every file registered, so the command would try to run
old ones again.

`node scripts/verify-recurrences-and-closing.mjs` runs every migration on a Postgres inside Node and uses the
built app on it, without a Supabase project. It needs the tools of `docs/DESIGN_SYSTEM_PHASE1.md`.

## Security model

Every business record contains a `company_id`. Row Level Security checks company membership before returning or changing data.

Roles currently supported:

- `owner`
- `admin`
- `member`
- `viewer`

The first user who creates a company becomes its owner.

What each one can change, in the screens and in the database:

| | `owner` and `admin` | `member` | `viewer` |
|---|---|---|---|
| Entries, records, planning, reconciliation by hand | yes | yes | no |
| Bank connections, categorization rules, automatic reconciliation, tags, attachments, what the AI creates | yes | no | no |
| Team and company | yes | no | no |

Everyone in the company reads the first two lines; invitations and the audit are only for `owner` and `admin`.
`can_manage_company` stands for the first line and `can_admin_company` for the others: a new policy or function uses the
one of its line, and so does the screen. The `open-finance` Edge Function asks `can_admin_company` too, and is published
apart from the migrations.

Among those who manage the team, only `owner` gives, changes or takes the role `admin`. This includes an invitation that is
waiting: an administrator does not change or cancel the one of another administrator, nor invites that e-mail again with a
lower role.

`node scripts/verify-permissions.mjs` tries changes of each line as each role, on the real migrations.

## Not included in this phase

- Open Finance
- direct bank integrations
- NFS-e
- DDA
- official WhatsApp integrations
