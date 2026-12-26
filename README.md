# AI Code Review Assistant

Full-stack app that reviews pasted code or uploaded source files in two stages:
1. **Static analysis** – ESLint (JavaScript) / Pylint (Python), duplicate-code detection, complexity metrics.
2. **AI review** – OpenAI model returns bugs, smells, security/performance tips, naming, refactors, and generated docs.

Reviews are stored per user with search, filter, delete and a detail dashboard.

**Scope:** paste snippets + upload files. GitHub repository integration is intentionally not included.

## Stack
React (Vite) · Node.js + Express 5 · PostgreSQL · JWT + bcrypt · OpenAI API · ESLint / Pylint

## Run locally
Requirements: Node 20+, PostgreSQL, optionally Python + `pip install pylint`.

```bash
createdb codereview
psql codereview -f db/schema.sql

cd backend
cp .env.example .env      # set DATABASE_URL, JWT_SECRET, OPENAI_API_KEY
npm install
npm run dev               # http://localhost:4000

cd ../frontend
npm install
npm run dev               # http://localhost:5173 (proxies /api to :4000)
```
Without `OPENAI_API_KEY` the app still works; reviews contain static analysis only.

## Tests
```bash
cd backend && npm test
```

## Structure
```
db/schema.sql         database schema (users, projects, reviews, review_findings)
docs/API.md           API documentation
backend/src           index.js (routes) · auth.js · analyze.js (static + metrics) · ai.js · review.js (pipeline)
backend/test          sample test cases (node:test)
frontend/src          App.jsx (auth, new review, history, detail, profile)
```

## Deployment (Railway, single service)
The backend serves the built frontend and applies `db/schema.sql` on startup, so one service plus a Postgres database is enough.
1. Push this repo to GitHub.
2. Railway: add a PostgreSQL service, then a service from the GitHub repo (repo root; build `npm run build`, start `npm start`).
3. Service variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `JWT_SECRET`, `OPENAI_API_KEY`, `OPENAI_MODEL`.
4. Generate a public domain for the service; that URL is the deployment link.
Pylint needs Python on the host; without it Python reviews skip static lint.

## Known limitations
- Complexity metrics are regex-based approximations, not a full parser.
- Forgot-password prints the token to the console; connect an email provider for production.
- No rate limiting on the API (add `express-rate-limit` before going public).
