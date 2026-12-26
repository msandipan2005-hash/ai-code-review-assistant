# API Documentation

Base URL: `/api` (default `http://localhost:4000/api`). All JSON. Protected routes need `Authorization: Bearer <token>`.
Errors: `{ "error": "message" }` with status 400 / 401 / 404 / 409 / 413 / 500.

## Auth
| Method | Path | Body | Response |
|---|---|---|---|
| POST | /auth/signup | `{name, email, password}` (password ≥ 8) | 201 `{user, token}`; 409 if email exists |
| POST | /auth/login | `{email, password}` | `{user, token}`; 401 on bad credentials |
| POST | /auth/forgot | `{email}` | `{ok:true}` always. Dev: reset token printed in server console |
| POST | /auth/reset | `{token, password}` | `{ok:true}`; 400 if invalid/expired (30 min) |

Logout is client-side (discard the JWT).

## Profile (protected)
| Method | Path | Body | Response |
|---|---|---|---|
| GET | /profile | – | `{id, name, email, created_at}` |
| PUT | /profile | `{name}` | `{id, name, email}` |

## Reviews (protected)
| Method | Path | Notes |
|---|---|---|
| POST | /reviews | JSON `{code, file_name?, language?, project_name?}` **or** multipart with `file` (≤ 200 KB, .js/.jsx/.py/.txt). Runs static analysis + AI review. 201 `{id}` |
| GET | /reviews?q=&language= | List current user's reviews (search + filter), newest first |
| GET | /reviews/:id | Full report: summary, score, metrics, documentation, code, `findings[]` sorted by severity |
| DELETE | /reviews/:id | 204; 404 if not yours |

### Finding object
`{id, severity: high|medium|low, source: static|ai, issue, explanation, suggested_fix, file_name, line_number}`

### Metrics object
`{loc, classes, functionCount, cyclomatic, functions: [{name, line, complexity}]}`
