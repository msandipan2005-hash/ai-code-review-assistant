import bcrypt from 'bcryptjs';
import cors from 'cors';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { aiReview } from './ai.js';
import { analyzeAll } from './review.js';
import { requireAuth, sign } from './auth.js';
import { pool, q } from './db.js';
import { Resend } from 'resend';
import rateLimit from 'express-rate-limit';

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;
const app = express();
app.set('trust proxy', 1);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 } });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const api = express.Router();
// Password reset request rate limiter
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: {
    error: 'Too many password reset requests. Please try again later.'
  },
  standardHeaders: 'draft-7',
  legacyHeaders: false
});

// Password reset attempt rate limiter
const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: {
    error: 'Too many reset attempts. Please try again later.'
  },
  standardHeaders: 'draft-7',
  legacyHeaders: false
});
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use('/api', api);

// ---------- Auth ----------
api.post('/auth/signup', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 8)
    return res.status(400).json({ error: 'name, email and a password of at least 8 characters are required' });
  try {
    const { rows } = await q('INSERT INTO users(name,email,password) VALUES($1,$2,$3) RETURNING id,name,email', [
      name, email.toLowerCase(), await bcrypt.hash(password, 10),
    ]);
    res.status(201).json({ user: rows[0], token: sign(rows[0]) });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Email already registered' });
    throw e;
  }
});

api.post('/auth/login', async (req, res) => {
  const { rows } = await q('SELECT * FROM users WHERE email=$1', [(req.body.email || '').toLowerCase()]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(req.body.password || '', u.password)))
    return res.status(401).json({ error: 'Invalid email or password' });
  res.json({ user: { id: u.id, name: u.name, email: u.email }, token: sign(u) });
});

// Dev-mode reset: token is printed to the server console (plug in an email service for production).
api.post('/auth/forgot', forgotPasswordLimiter, async (req, res) => {
  const email = (req.body.email || '').toLowerCase();
  const token = crypto.randomBytes(20).toString('hex');

  const { rowCount } = await q(
    "UPDATE users SET reset_token=$1, reset_expires=now()+interval '30 minutes' WHERE email=$2",
    [sha(token), email],
  );

  if (rowCount && resend) {
  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');

  if (!appUrl) {
    console.error('APP_URL is not configured');
  } else {
    const resetUrl = `${appUrl}/?token=${encodeURIComponent(token)}`;

    const { error } = await resend.emails.send({
      from: 'AI Code Review Assistant <onboarding@resend.dev>',
      to: [email],
      subject: 'Password Reset Request',

      html: `
        <h2>Password Reset Request</h2>
        <p>You requested to reset your password.</p>
        <p>
          <a href="${resetUrl}"
             style="background-color:#2563eb;color:white;padding:12px 20px;text-decoration:none;border-radius:6px;">
            Reset Password
          </a>
        </p>
        <p>This link expires in 30 minutes.</p>
        <p>If you did not request this, please ignore this email.</p>
      `,

      text: `Reset your password using this link: ${resetUrl}\n\nThis link expires in 30 minutes.`
    });

    if (error) console.error('Resend email failed:', error);
  }
}
  res.json({ ok: true });
});
api.post('/auth/reset', resetPasswordLimiter, async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password || password.length < 8) return res.status(400).json({ error: 'token and new password (min 8 chars) required' });
  const { rowCount } = await q(
    'UPDATE users SET password=$1, reset_token=NULL, reset_expires=NULL WHERE reset_token=$2 AND reset_expires>now()',
    [await bcrypt.hash(password, 10), sha(token)],
  );
  if (!rowCount) return res.status(400).json({ error: 'Invalid or expired token' });
  res.json({ ok: true });
});

// ---------- Profile ----------
api.get('/profile', requireAuth, async (req, res) => {
  const { rows } = await q('SELECT id,name,email,created_at FROM users WHERE id=$1', [req.user.id]);
  res.json(rows[0]);
});

api.put('/profile', requireAuth, async (req, res) => {
  const { rows } = await q('UPDATE users SET name=COALESCE($1,name) WHERE id=$2 RETURNING id,name,email', [req.body.name || null, req.user.id]);
  res.json(rows[0]);
});

// ---------- Reviews ----------
api.post('/reviews', requireAuth, upload.single('file'), async (req, res) => {
  const code = req.file ? req.file.buffer.toString('utf8') : req.body.code;
  if (!code?.trim()) return res.status(400).json({ error: 'Provide code or a file' });
  const fileName = req.file?.originalname || req.body.file_name || 'snippet';
  const result = await analyzeAll({ code, fileName, language: req.body.language, ai: aiReview });

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const p = await c.query('INSERT INTO projects(user_id,project_name) VALUES($1,$2) RETURNING id', [req.user.id, req.body.project_name || fileName]);
    const r = await c.query(
      `INSERT INTO reviews(project_id,review_type,language,overall_score,summary,documentation,metrics,code)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [p.rows[0].id, req.file ? 'file' : 'snippet', result.language, result.score, result.summary, result.documentation, result.metrics, code],
    );
    for (const f of result.findings)
      await c.query(
        `INSERT INTO review_findings(review_id,severity,source,issue,explanation,suggested_fix,file_name,line_number)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [r.rows[0].id, f.severity, f.source, f.issue, f.explanation, f.suggested_fix, f.file_name || fileName, f.line_number || null],
      );
    await c.query('COMMIT');
    res.status(201).json({ id: r.rows[0].id });
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
});

api.get('/reviews', requireAuth, async (req, res) => {
  const { rows } = await q(
    `SELECT r.id, p.project_name, r.language, r.overall_score, r.summary, r.created_at,
            (SELECT count(*) FROM review_findings f WHERE f.review_id=r.id)::int AS findings
     FROM reviews r JOIN projects p ON p.id=r.project_id
     WHERE p.user_id=$1
       AND ($2::text IS NULL OR p.project_name ILIKE '%'||$2||'%' OR r.summary ILIKE '%'||$2||'%')
       AND ($3::text IS NULL OR r.language=$3)
     ORDER BY r.created_at DESC`,
    [req.user.id, req.query.q || null, req.query.language || null],
  );
  res.json(rows);
});

api.get('/reviews/:id', requireAuth, async (req, res) => {
  const { rows } = await q(
    `SELECT r.*, p.project_name FROM reviews r JOIN projects p ON p.id=r.project_id WHERE r.id=$1 AND p.user_id=$2`,
    [req.params.id, req.user.id],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Review not found' });
  const f = await q(
    `SELECT * FROM review_findings WHERE review_id=$1
     ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, line_number`,
    [req.params.id],
  );
  res.json({ ...rows[0], findings: f.rows });
});

api.delete('/reviews/:id', requireAuth, async (req, res) => {
  const { rowCount } = await q(
    'DELETE FROM projects WHERE user_id=$2 AND id=(SELECT project_id FROM reviews WHERE id=$1)',
    [req.params.id, req.user.id],
  );
  if (!rowCount) return res.status(404).json({ error: 'Review not found' });
  res.status(204).end();
});

app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large (max 200 KB)' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

// Single-service deployment: serve the built frontend and apply the (idempotent) schema on boot.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.join(root, 'frontend/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('/{*splat}', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}
await pool.query(fs.readFileSync(path.join(root, 'db/schema.sql'), 'utf8'));

app.listen(process.env.PORT || 4000, () => console.log('API running'));
