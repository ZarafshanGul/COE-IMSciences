# CoE IMSciences Website

The existing Express/EJS website now includes a MongoDB-backed Events CMS at `/admin`. Public event listings show only published records. The website continues to use the existing Mongoose connection and MongoDB Atlas database.

## CMS routes

- `GET /events` — public featured event, updates and pagination.
- `GET /events/:slug` — public event article; unpublished or missing events return 404.
- `GET /admin/login` — admin sign-in.
- `GET /admin/dashboard` — summary and recent events.
- `GET /admin/events` — event list, filters and pagination.
- `GET /admin/events/create` and `/admin/events/:id/edit` — event editor.
- `GET /admin/users` — Super Admin only.
- `GET /admin/change-password` — signed-in user's password change form.

Admin data-changing forms use session-bound CSRF tokens. Session cookies are HTTP-only, secure in production, and stored in MongoDB using the app's existing Mongoose connection. Login attempts are rate limited.

## Database models

- `Event`: title, generated unique slug, excerpt and sanitized description, image path, date, category, venue, optional external links, draft/published state, one featured flag, author and timestamps.
- `User`: name, unique email, bcrypt password hash, role, active state, manager publishing permissions, authentication version and login/timestamp details.

The event model has unique slug and single-featured partial indexes. User passwords are excluded from normal queries. Do not drop collections or indexes as part of deployment.

## Environment

Use Node.js 20.19.0 or newer (required by the patched MongoDB driver used for secure Atlas connections). Configure these on the application host; `.env.example` contains placeholders only:

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Yes | Existing MongoDB Atlas connection URI |
| `SESSION_SECRET` | Yes in production | Random secret of at least 32 characters for signing session cookies |
| `SUPER_ADMIN_EMAIL` | For initial setup | Email address assigned to the first Super Admin |
| `NODE_ENV` | Recommended | Set to `production` on the VPS to enable secure cookies |
| `PORT` | No | Express port; defaults to `3000` |
| `EVENT_UPLOAD_DIR` | No | Persistent event-image directory; defaults to `public/uploads/events` relative to the project root |

Generate a session secret on Ubuntu with `openssl rand -hex 48`. Keep `.env` readable only by the application account, and never commit it. The app trusts one reverse-proxy hop for HTTPS detection; keep Nginx in front of Express and forward the original protocol.

## First-time Super Admin setup

1. Deploy the application and set `MONGODB_URI`, `SESSION_SECRET`, `NODE_ENV=production`, and your intended `SUPER_ADMIN_EMAIL` in `/var/www/COE-IMSciences/.env`.
2. From the project directory, run `npm ci` if dependencies have not yet been installed.
3. Run `npm run setup:super-admin` in an interactive terminal as the application account. The command checks for an existing Super Admin, prompts twice for a password without echoing it, requires at least 12 characters (maximum 72 UTF-8 bytes for bcrypt), hashes it, and creates the account only if no Super Admin exists. The password is not read from or stored in an environment variable.
4. Start or restart the existing PM2 process (`coe-imsciences`) using the deployment's normal procedure.
5. Sign in at `https://coe.imsciences.edu.pk/admin/login`. Change the initial password from **Change Password** after signing in.

The provisioning command refuses to overwrite an existing Super Admin. It has no public setup route and is not run during app startup. If provisioning fails, correct the environment/database access and run the command again; do not remove database collections.

## Accounts and permissions

In the admin dashboard open **Users → Add User** to create a Content Manager. Use a unique email and a temporary password of at least 12 characters (maximum 72 UTF-8 bytes); share that password privately and ask the manager to change it after signing in. The Super Admin can later set the manager's publish and own-event unpublish permissions, deactivate/reactivate accounts, edit account details and role, reset passwords, or delete Content Manager accounts.

Content Managers can list all events and view published events, but can edit and preview drafts only when they authored them. Publishing and unpublishing are checked on the server against account permissions. User management and permanent event deletion are Super Admin-only. Super Admin accounts cannot be demoted, deactivated or deleted through the user screens.

## Creating and publishing events

From **Add New Event**, enter a title, full description and JPG/PNG/WebP cover image (maximum 5 MB). The editor provides headings, bold, italics, lists and links; HTML is sanitized on the server. Optionally add an excerpt, date, category, venue, registration link or original social post link. Save a draft or publish if the account is authorized. The Super Admin may mark a published event as featured; selecting another one replaces the previous featured event. If the featured event is unpublished or deleted, the newest published event is shown instead.

Images are stored as uniquely named files in `public/uploads/events` by default, not in MongoDB or a temporary directory. This path must be writable and persistent across PM2 and VPS restarts. On the VPS, retain this directory during deployments and ensure the PM2 application user can write to it. A custom `EVENT_UPLOAD_DIR` can be set to another persistent absolute path or project-relative path; the app serves that directory under `/uploads/events`.

## Development and testing

```sh
npm ci
npm run dev
npm test
```

`npm run seed` remains the existing website-data seed command; it is separate from Super Admin provisioning. Tests cover CMS input sanitization, CSRF validation, role checks, upload file-signature detection, model indexes and EJS template compilation. Full authentication and database flows require a non-production MongoDB Atlas test database and must not be tested against production data.

## VPS deployment

Keep the current project path (`/var/www/COE-IMSciences`), PM2 process name (`coe-imsciences`), MongoDB Atlas connection, and existing Nginx reverse proxy. Confirm the VPS and PM2 use Node.js 20.19.0 or newer, deploy the code, install the locked dependencies with `npm ci`, preserve the uploads directory and `.env`, then use the existing PM2 restart procedure. Session documents are stored in MongoDB, so logins survive a PM2 restart; cookies require HTTPS in production. Uploaded images persist separately on the VPS filesystem. No Nginx or attendance-system changes are required.
