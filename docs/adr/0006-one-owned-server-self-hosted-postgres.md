# Server-side application with PostgreSQL

HWDOJO combines a Hono application on Node.js with PostgreSQL, Better Auth and Drizzle. The application serves the static build, handles accounts and payments, and prepares per-Learner Lab material. Shared server code owns authorization checks and database access.

## Rationale

A single application lets developers exercise the same authorization and persistence logic in local tests and in releases. It also provides the server-side processing needed for Learner-specific Flags, provider webhooks and redirects. Reusing an authentication library reduces the amount of sign-in and account-linking code the project maintains.

## Consequences

- Commit and review forward-only SQL migrations. Test changes with an isolated development database.
- Exercise authorization rules at the server boundary, including denied requests.
- Include [recovery considerations](../ops/backups.md) in changes to persistent data.
