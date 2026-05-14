/**
 * RoofPay API Service Layer
 * All backend calls go through here.
 * Set REACT_APP_API_URL in .env
 */

const BASE = process.env.REACT_APP_API_URL || '';

// ── Token helpers ─────────────────────────────────────────────────────────────
export const auth = {
  getToken  : ()    => localStorage.getItem('rp_token'),
  setToken  : (t)   => localStorage.setItem('rp_token', t),
  getRefresh: ()    => localStorage.getItem('rp_refresh'),
  setRefresh: (t)   => localStorage.setItem('rp_refresh', t),
  getUser   : ()    => { try { return JSON.parse(localStorage.getItem('rp_user')); } catch { return null; } },
  setUser   : (u)   => localStorage.setItem('rp_user', JSON.stringify(u)),
  clear     : ()    => { ['rp_token','rp_refresh','rp_user'].forEach(k => localStorage.removeItem(k)); },
  isLoggedIn: ()    => !!localStorage.getItem('rp_token'),
};

// ── Authenticated fetch ───────────────────────────────────────────────────────
async function call(path, opts = {}) {
  const token = auth.getToken();
  const res   = await fetch(BASE + '/' + path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(opts.headers || {}),
    },
  });
  const data = await res.json();
  if (res.status === 401) { auth.clear(); window.location.reload(); return; }
  if (!data.success) throw new Error(data.error || 'API error');
  return data.data;
}

// ── Cognito helpers ───────────────────────────────────────────────────────────
const COGNITO = 'https://cognito-idp.' + process.env.REACT_APP_AWS_REGION + '.amazonaws.com/';
const CLIENT  = process.env.REACT_APP_COGNITO_CLIENT_ID;

async function cognito(action, payload) {
  const res  = await fetch(COGNITO, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + action,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || data.__type || 'Auth error');
  return data;
}

// ── Auth API ──────────────────────────────────────────────────────────────────
export const authApi = {
  signUp: ({ email, password, companyName }) =>
    cognito('SignUp', {
      ClientId: CLIENT,
      Username: email,
      Password: password,
      UserAttributes: [
        { Name: 'email', Value: email },
        { Name: 'custom:company_name', Value: companyName },
      ],
    }),

  confirmSignUp: ({ email, code }) =>
    cognito('ConfirmSignUp', { ClientId: CLIENT, Username: email, ConfirmationCode: code }),

  resendCode: ({ email }) =>
    cognito('ResendConfirmationCode', { ClientId: CLIENT, Username: email }),

  signIn: async ({ email, password }) => {
    const data    = await cognito('InitiateAuth', {
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: CLIENT,
      AuthParameters: { USERNAME: email, PASSWORD: password },
    });
    const { IdToken, RefreshToken } = data.AuthenticationResult;
    auth.setToken(IdToken);
    auth.setRefresh(RefreshToken);
    const [, b64] = IdToken.split('.');
    const claims  = JSON.parse(atob(b64));
    auth.setUser({ email: claims.email, sub: claims.sub });
    return claims;
  },

  signOut: () => { auth.clear(); window.location.reload(); },

  setupCompany: ({ companyName, phone, address }) =>
    call('auth/setup', {
      method: 'POST',
      body: JSON.stringify({ name: companyName, phone, address }),
    }),
};

// ── Company API ───────────────────────────────────────────────────────────────
export const companyApi = {
  get   : ()     => call('company'),
  update: (data) => call('company', { method: 'PUT', body: JSON.stringify(data) }),
};

// ── Invoice API ───────────────────────────────────────────────────────────────
export const invoiceApi = {
  list        : ()       => call('invoices'),
  get         : (id)     => call('invoices/' + id),
  create      : (data)   => call('invoices',            { method: 'POST', body: JSON.stringify(data) }),
  update      : (id, d)  => call('invoices/' + id,      { method: 'PUT',  body: JSON.stringify(d)    }),
  convert     : (id)     => call('invoices/' + id + '/convert', { method: 'PUT' }),
  updateStatus: (id, s)  => call('invoices/' + id + '/status',  { method: 'PUT', body: JSON.stringify({ status: s }) }),
  sendEmail   : (id)     => call('email/send', { method: 'POST', body: JSON.stringify({ invoiceId: id }) }),
};

// ── Client API ────────────────────────────────────────────────────────────────
export const clientApi = {
  list  : ()       => call('clients'),
  create: (data)   => call('clients',      { method: 'POST', body: JSON.stringify(data) }),
  update: (id, d)  => call('clients/' + id,{ method: 'PUT',  body: JSON.stringify(d)    }),
};

// ── Photo Upload (presigned S3) ───────────────────────────────────────────────
export const photoApi = {
  upload: async ({ invoiceId, type, file }) => {
    // Step 1 — get presigned URL from Lambda
    const { uploadUrl, fileUrl } = await call('photos/presign', {
      method: 'POST',
      body: JSON.stringify({ invoiceId, type, filename: file.name, contentType: file.type }),
    });
    // Step 2 — upload directly to S3 (no Lambda bandwidth used)
    await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    return { url: fileUrl, name: file.name };
  },
};

// ── Public Payment API (no auth — client-facing) ──────────────────────────────
export const publicPayApi = {
  getInvoice: async (invoiceId, token) => {
    const res  = await fetch(BASE + '/pay/' + invoiceId + '?token=' + token);
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Invoice not found');
    return data.data;
  },

  charge: async ({ invoiceId, token, cardNumber, expiry, cvv, cardholderName, amount }) => {
    const res  = await fetch(BASE + '/pay/' + invoiceId + '/charge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, cardNumber, expiry, cvv, cardholderName, amount }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Payment failed');
    return data.data;
  },
};
