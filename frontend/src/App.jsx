import { useEffect, useState } from 'react';

const call = async (path, token, opts = {}) => {
  const form = opts.body instanceof FormData;
  const res = await fetch('/api' + path, {
    ...opts,
    headers: {
      ...(opts.body && !form ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
};
const send = (method, path, body, token) => call(path, token, { method, body: JSON.stringify(body) });
function Auth({ onAuth }) {
  const resetTokenFromUrl = new URLSearchParams(window.location.search).get('token') || '';

  const [mode, setMode] = useState(resetTokenFromUrl ? 'reset' : 'login');

  const [f, setF] = useState({
    name: '',
    email: '',
    password: '',
    token: resetTokenFromUrl
  });
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setMsg('');
    try {
      if (mode === 'forgot') {
        await send('POST', '/auth/forgot', { email: f.email });
        setMode('reset');
        return setMsg('If the email exists, a reset token was generated (dev: printed in the server console).');
      }
      if (mode === 'reset') {
        await send('POST', '/auth/reset', { token: f.token, password: f.password });
        setMode('login');
        return setMsg('Password updated. Please log in.');
      }
      onAuth((await send('POST', `/auth/${mode}`, f)).token);
    } catch (err) {
      setMsg(err.message);
    }
  };

  return (
    <form className="wrap col" style={{ maxWidth: 380 }} onSubmit={submit}>
      <h2>AI Code Review Assistant</h2>
      {mode === 'signup' && <input placeholder="Name" value={f.name} onChange={set('name')} required />}
      {mode !== 'reset' && <input type="email" placeholder="Email" value={f.email} onChange={set('email')} required />}
      {mode === 'reset' && <input placeholder="Reset token" value={f.token} onChange={set('token')} required />}
      {mode !== 'forgot' && (
        <input type="password" placeholder={mode === 'reset' ? 'New password' : 'Password (min 8)'} value={f.password} onChange={set('password')} required minLength={8} />
      )}
      <button className="p">{{ login: 'Log in', signup: 'Sign up', forgot: 'Send reset token', reset: 'Reset password' }[mode]}</button>
      {msg && <div className="err">{msg}</div>}
      <div className="row muted">
        <a href="#" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'Create account' : 'Back to login'}</a>
        {mode === 'login' && <a href="#" onClick={() => setMode('forgot')}>Forgot password?</a>}
      </div>
    </form>
  );
}

function NewReview({ token, onDone }) {
  const [code, setCode] = useState('');
  const [file, setFile] = useState(null);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
  setErr('');

  if (!file && !code.trim()) {
    setErr('Please enter code before submitting.');
    return;
  }

  setBusy(true);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      else fd.append('code', code);
      if (name) fd.append('project_name', name);
      if (language) fd.append('language', language);
      const { id } = await call('/reviews', token, { method: 'POST', body: fd });
      onDone(id);
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };

  return (
    <div className="col">
      <input placeholder="Project / review name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
      <textarea placeholder="Paste code here..." value={code} onChange={(e) => setCode(e.target.value)} disabled={!!file} />
      <div className="row">
        <input type="file" accept=".js,.jsx,.mjs,.py,.txt" onChange={(e) => setFile(e.target.files[0] || null)} />
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          <option value="">Auto-detect language</option>
          <option value="javascript">JavaScript</option>
          <option value="python">Python</option>
        </select>
        <button
  className="p"
  disabled={busy || (!file && !code.trim())}
  onClick={submit}
>
  {busy ? 'Reviewing...' : 'Review code'}
</button>

{!file && !code.trim() && (
  <p className="hint">
    Please paste your code or upload a file to enable review.
  </p>
)}        
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  );
}

function History({ token, onOpen }) {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('');
  const load = () => call(`/reviews?q=${encodeURIComponent(search)}&language=${language}`, token).then(setRows).catch(() => {});
  useEffect(() => { load(); }, [search, language]);

  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <input placeholder="Search reviews" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          <option value="">All languages</option>
          <option value="javascript">JavaScript</option>
          <option value="python">Python</option>
        </select>
      </div>
      {rows.length === 0 && <p className="muted">No reviews yet.</p>}
      {rows.map((r) => (
        <div className="card row" key={r.id} style={{ justifyContent: 'space-between' }}>
          <div>
            <b>{r.project_name}</b> <span className="muted">{r.language} · {new Date(r.created_at).toLocaleString()}</span>
            <div className="muted">Score {r.overall_score ?? '–'} · {r.findings} findings</div>
          </div>
          <div className="row">
            <button onClick={() => onOpen(r.id)}>View</button>
            <button onClick={async () => { if (confirm('Delete this review?')) { await call(`/reviews/${r.id}`, token, { method: 'DELETE' }); load(); } }}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Detail({ token, id, onBack }) {
  const [r, setR] = useState(null);
  useEffect(() => { call(`/reviews/${id}`, token).then(setR); }, [id]);
  if (!r) return <p>Loading...</p>;
  const m = r.metrics || {};
  return (
    <div>
      <button onClick={onBack}>← Back</button>
      <h3>{r.project_name} <span className="muted">({r.language})</span></h3>
      <div className="card">
        <b>Score: {r.overall_score ?? '–'}/100</b>
        <p>{r.summary}</p>
        <div className="muted">Lines of code {m.loc} · Functions {m.functionCount} · Classes {m.classes} · Cyclomatic complexity {m.cyclomatic}</div>
        {m.functions?.length > 0 && (
          <div className="muted">Per function: {m.functions.map((f) => `${f.name} (${f.complexity})`).join(', ')}</div>
        )}
      </div>
      <h4>Findings ({r.findings.length})</h4>
      {r.findings.map((f) => (
        <div className="card" key={f.id}>
          <span className={`badge ${f.severity}`}>{f.severity}</span> <b>{f.issue}</b>{' '}
          <span className="muted">{f.source} · {f.file_name}{f.line_number ? `:${f.line_number}` : ''}</span>
          <p>{f.explanation}</p>
          {f.suggested_fix && <p><b>Fix:</b> {f.suggested_fix}</p>}
        </div>
      ))}
      {r.documentation && (<><h4>Generated documentation</h4><pre className="card">{r.documentation}</pre></>)}
      <h4>Submitted code</h4>
      <pre className="card">{r.code}</pre>
    </div>
  );
}

function Profile({ token }) {
  const [p, setP] = useState(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { call('/profile', token).then(setP); }, []);
  if (!p) return null;
  return (
    <div className="col" style={{ maxWidth: 360 }}>
      <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
      <input value={p.email} disabled />
      <button className="p" onClick={async () => { await send('PUT', '/profile', { name: p.name }, token); setMsg('Saved'); }}>Save profile</button>
      {msg && <div className="muted">{msg}</div>}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [tab, setTab] = useState('new');
  const [openId, setOpenId] = useState(null);
  const auth = (t) => { localStorage.setItem('token', t); setToken(t); };
  const open = (id) => { setOpenId(id); setTab('detail'); };

  if (!token) return <Auth onAuth={auth} />;
  return (
    <div className="wrap">
      <nav>
        {[['new', 'New review'], ['history', 'History'], ['profile', 'Profile']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
        <span className="sp" />
        <button onClick={() => { localStorage.removeItem('token'); setToken(null); }}>Log out</button>
      </nav>
      {tab === 'new' && <NewReview token={token} onDone={open} />}
      {tab === 'history' && <History token={token} onOpen={open} />}
      {tab === 'detail' && <Detail token={token} id={openId} onBack={() => setTab('history')} />}
      {tab === 'profile' && <Profile token={token} />}
    </div>
  );
}
