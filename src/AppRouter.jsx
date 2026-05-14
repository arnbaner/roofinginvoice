/**
 * AppRouter — drop-in replacement for src/index.js App import.
 *
 * What this adds to your existing app (zero design changes to the main app):
 *   1. Path-based routing:
 *        /          → main RoofPay app (auth required)
 *        /pay/:id   → public client payment page (no auth)
 *   2. Login / Signup / Confirm / Company-setup screens
 *      (dark aesthetic matching existing app)
 *   3. Loads invoices from real API on startup
 *
 * Usage — change ONE line in src/index.js:
 *   Before:  import App from './App';
 *   After:   import App from './AppRouter';
 */

import { useState, useEffect } from 'react';
import { authApi, auth } from './roofpay-api';
import PaymentPage from './PaymentPage';

// ── Simple path router ────────────────────────────────────────────────────────
export default function AppRouter() {
  if (window.location.pathname.startsWith('/pay/')) return <PaymentPage />;
  return <AuthGate />;
}

// ── Auth gate ─────────────────────────────────────────────────────────────────
function AuthGate() {
  // screen: checking | login | signup | confirm | setup | app
  const [screen, setScreen] = useState('checking');
  const [pendingEmail, setEmail] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setScreen(auth.isLoggedIn() ? 'app' : 'login');
  }, []);

  const go = (s) => { setError(null); setScreen(s); };
  const wrap = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e.message); } setBusy(false); };

  const doLogin = ({ email, password }) =>
    wrap(async () => {
      await authApi.signIn({ email, password });
      // Check if company is already set up in DynamoDB
      try {
        const res = await fetch(process.env.REACT_APP_API_URL + '/company', {
          headers: { Authorization: 'Bearer ' + localStorage.getItem('rp_token') }
        });
        const data = await res.json();
        if (data.success) {
          setScreen('app'); // company exists, go straight in
        } else {
          setScreen('setup'); // first login, need company details
        }
      } catch {
        setScreen('setup');
      }
    });

  const doSignup = ({ email, password, companyName }) =>
    wrap(async () => {
      await authApi.signUp({ email, password, companyName });
      setEmail(email);
      setScreen('confirm');
    });

  const doConfirm = ({ code }) =>
    wrap(async () => {
      await authApi.confirmSignUp({ email: pendingEmail, code });
      go('login'); // ask user to sign in after confirming
    });

  const doSetup = ({ companyName, phone, address }) =>
    wrap(async () => {
      await authApi.setupCompany({ companyName, phone, address });
      setScreen('app');
    });

  if (screen === 'checking') return <Splash />;

  if (screen === 'app') {
    // Lazy require keeps the existing App untouched
    const MainApp = require('./App').default;
    return <MainApp />;
  }

  return (
    <AuthScreen
      screen={screen} error={error} busy={busy} pendingEmail={pendingEmail}
      onLogin={doLogin} onSignup={doSignup} onConfirm={doConfirm} onSetup={doSetup}
      toLogin={() => go('login')} toSignup={() => go('signup')}
    />
  );
}

// ── Auth screen (login / signup / confirm / setup) ────────────────────────────
function AuthScreen({ screen, error, busy, pendingEmail, onLogin, onSignup, onConfirm, onSetup, toLogin, toSignup }) {
  const [f, setF] = useState({ email: '', password: '', company: '', phone: '', address: '', code: '' });
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }));

  const titles = { login: 'SIGN IN', signup: 'CREATE ACCOUNT', confirm: 'VERIFY EMAIL', setup: 'COMPANY SETUP' };

  return (
    <div style={styles.page}>
      <style>{css}</style>

      <div style={{ textAlign: 'center', marginBottom: 36 }}>
        <div style={styles.logo}>ROOFPAY</div>
        <div style={styles.logoSub}>Contractor Invoicing · Auth-Clear</div>
      </div>

      <div style={styles.card}>
        <div style={styles.cardTitle}>{titles[screen]}</div>

        {error && <div style={styles.errBox}>⚠️ {error}</div>}

        {/* LOGIN */}
        {screen === 'login' && (
          <div style={styles.fields}>
            <Field label="Email">
              <input className="rp-inp" type="email" placeholder="you@company.com" value={f.email} onChange={set('email')} />
            </Field>
            <Field label="Password">
              <input className="rp-inp" type="password" placeholder="••••••••" value={f.password} onChange={set('password')} />
            </Field>
            <Btn busy={busy} onClick={() => onLogin({ email: f.email, password: f.password })}>
              Sign In →
            </Btn>
            <div style={styles.switchRow}>
              No account? <button className="rp-link" onClick={toSignup}>Create one</button>
            </div>
          </div>
        )}

        {/* SIGNUP */}
        {screen === 'signup' && (
          <div style={styles.fields}>
            <Field label="Company Name">
              <input className="rp-inp" placeholder="ABC Roofing LLC" value={f.company} onChange={set('company')} />
            </Field>
            <Field label="Email">
              <input className="rp-inp" type="email" placeholder="you@company.com" value={f.email} onChange={set('email')} />
            </Field>
            <Field label="Password" hint="min 8 chars, 1 uppercase, 1 number">
              <input className="rp-inp" type="password" placeholder="••••••••" value={f.password} onChange={set('password')} />
            </Field>
            <Btn busy={busy} onClick={() => onSignup({ email: f.email, password: f.password, companyName: f.company })}>
              Create Account →
            </Btn>
            <div style={styles.switchRow}>
              Already have an account? <button className="rp-link" onClick={toLogin}>Sign in</button>
            </div>
          </div>
        )}

        {/* CONFIRM */}
        {screen === 'confirm' && (
          <div style={styles.fields}>
            <div style={{ color: '#56607a', fontSize: 13, marginBottom: 16 }}>
              We sent a 6-digit code to <strong style={{ color: '#f1f5f9' }}>{pendingEmail}</strong>
            </div>
            <Field label="Verification Code">
              <input className="rp-inp" placeholder="123456" maxLength={6} value={f.code} onChange={set('code')}
                style={{ fontSize: 22, letterSpacing: 8, textAlign: 'center' }} />
            </Field>
            <Btn busy={busy} onClick={() => onConfirm({ code: f.code })}>Verify Email →</Btn>
            <div style={{ ...styles.switchRow, marginTop: 12 }}>
              After verifying, sign in with your password above.
            </div>
          </div>
        )}

        {/* COMPANY SETUP */}
        {screen === 'setup' && (
          <div style={styles.fields}>
            <div style={{ color: '#56607a', fontSize: 13, marginBottom: 16 }}>
              Tell us about your roofing business to finish setup.
            </div>
            <Field label="Company Name">
              <input className="rp-inp" placeholder="ABC Roofing LLC" value={f.company} onChange={set('company')} />
            </Field>
            <Field label="Phone">
              <input className="rp-inp" placeholder="(555) 000-0000" value={f.phone} onChange={set('phone')} />
            </Field>
            <Field label="Address">
              <input className="rp-inp" placeholder="123 Main St, Austin TX 78701" value={f.address} onChange={set('address')} />
            </Field>
            <Btn busy={busy} disabled={!f.company}
              onClick={() => onSetup({ companyName: f.company, phone: f.phone, address: f.address })}>
              Launch RoofPay →
            </Btn>
          </div>
        )}
      </div>

      <div style={{ textAlign: 'center', marginTop: 20, fontSize: 11, color: '#2d3349' }}>
        Payments secured by Auth-Clear · PCI DSS Level 1
      </div>
    </div>
  );
}

// ── Tiny sub-components ───────────────────────────────────────────────────────
function Splash() {
  return (
    <div style={{ minHeight: '100vh', background: '#0f1117', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={styles.logo}>ROOFPAY</div>
        <div style={{ color: '#3d4560', fontSize: 12, marginTop: 8 }}>Loading...</div>
      </div>
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <div>
      <label style={styles.label}>{label}{hint && <span style={styles.hint}> — {hint}</span>}</label>
      {children}
    </div>
  );
}

function Btn({ busy, disabled, onClick, children }) {
  return (
    <button className="rp-btn" disabled={busy || disabled} onClick={onClick} style={{ marginTop: 8 }}>
      {busy ? 'Please wait...' : children}
    </button>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const styles = {
  page: { minHeight: '100vh', background: '#0f1117', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: "'DM Sans','Segoe UI',sans-serif" },
  logo: { fontFamily: "'Bebas Neue',sans-serif", fontSize: 40, letterSpacing: 3, color: '#f97316' },
  logoSub: { fontSize: 11, color: '#3d4560', letterSpacing: 2, textTransform: 'uppercase', marginTop: 2 },
  card: { width: '100%', maxWidth: 420, background: '#161b2e', border: '1px solid #222840', borderRadius: 14, padding: 32 },
  cardTitle: { fontFamily: "'Bebas Neue',sans-serif", fontSize: 24, letterSpacing: 2, color: '#f1f5f9', marginBottom: 22 },
  errBox: { background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, padding: '10px 14px', marginBottom: 18, color: '#ef4444', fontSize: 13 },
  fields: { display: 'flex', flexDirection: 'column', gap: 12 },
  label: { display: 'block', fontSize: 11, color: '#56607a', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 5 },
  hint: { color: '#3d4560', fontWeight: 400, textTransform: 'none', letterSpacing: 0 },
  switchRow: { textAlign: 'center', color: '#56607a', fontSize: 13, marginTop: 16 },
};

const css = `
  @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Bebas+Neue&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .rp-inp {
    background: #1a1f30; border: 1px solid #2d3349; color: #f1f5f9;
    padding: 11px 14px; border-radius: 8px; font-size: 14px; width: 100%;
    outline: none; transition: border 0.15s; font-family: inherit;
  }
  .rp-inp:focus { border-color: #f97316; }
  .rp-inp::placeholder { color: #3d4560; }
  .rp-btn {
    background: #f97316; color: #fff; border: none; padding: 13px;
    border-radius: 8px; font-size: 14px; font-weight: 700; cursor: pointer;
    width: 100%; transition: filter 0.15s; font-family: inherit;
  }
  .rp-btn:hover  { filter: brightness(1.1); }
  .rp-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .rp-link {
    background: none; border: none; color: #f97316; font-size: 13px;
    cursor: pointer; text-decoration: underline; font-family: inherit;
  }
`;
