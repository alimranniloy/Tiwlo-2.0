# Integrated Newsroom Storage & Architecture

The News platform (`dailybulletin.site`, configurable dynamically from **Tiwlo Administrator → Newsroom & News Site**) runs natively inside the unified Tiwlo Express/GraphQL/React application — no separate Node.js or Vite server is used.

- **Database:** Isolated PostgreSQL database named `news` (provisioned automatically by `server/news/newsDb.js`).
- **GraphQL API:** Routed through Tiwlo's unified `/api/graphql` (`applicationRoutes` + `applicationFetch`) via `server/news/newsRoutes.js`.
- **Authentication:** Unified Tiwlo Master Accounts, Admin RBAC, 2FA, and OAuth/SSO.
- **Categorized Uploads Directory (`news/upload/`):**
  - `avatars/` — Reporter & user profile portraits
  - `photos/` — General editorial photos
  - `files/` — Private identity & credential verification documents
  - `media/` — Media library uploads & rendered social cards
  - `posts/` — Per-section and per-article editorial media
