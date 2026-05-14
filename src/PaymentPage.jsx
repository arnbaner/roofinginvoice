/**
 * PaymentPage — public, no login required.
 * Route: /pay/:invoiceId?token=xxx
 *
 * The contractor sends the client a link. The client lands here,
 * sees their invoice summary, and pays by card.
 *
 * Payment processing calls publicPayApi.charge() which hits
 * POST /pay/:id/charge on the Lambda — currently a placeholder.
 * The payment developer replaces processPayment() in index.js.
 */

import { useState, useEffect } from 'react';
import { publicPayApi } from './roofpay-api';

const fmt = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);

export default function PaymentPage() {
  const parts     = window.location.pathname.split('/');
  const invoiceId = parts[parts.length - 1];
  const token     = new URLSearchParams(window.location.search).get('token');

  const [invoice, setInvoice]   = useState(null);
  const [loading, setLoading]   = useState(true);
  const [fetchErr, setFetchErr] = useState(null);
  const [step, setStep]         = useState('form'); // form | processing | success | failed
  const [txn, setTxn]           = useState(null);
  const [payErr, setPayErr]     = useState(null);
  const [card, setCard]         = useState({ name:'', number:'', expiry:'', cvv:'' });

  const accent    = invoice?.accent_color || '#f97316';
  const isDeposit = invoice?.deposit_pct > 0 && parseFloat(invoice?.deposit) > 0;
  const payAmt    = isDeposit ? parseFloat(invoice.deposit) : parseFloat(invoice?.total || 0);

  useEffect(() => {
    if (!invoiceId || !token) {
      setFetchErr('Invalid payment link. Please ask the company to resend it.');
      setLoading(false);
      return;
    }
    publicPayApi.getInvoice(invoiceId, token)
      .then(inv => { setInvoice(inv); setLoading(false); })
      .catch(e  => { setFetchErr(e.message); setLoading(false); });
  }, []);

  const setC = k => e => {
    let v = e.target.value;
    if (k === 'number') v = v.replace(/\D/g,'').replace(/(.{4})/g,'$1 ').trim().slice(0,19);
    if (k === 'expiry') v = v.replace(/\D/g,'').replace(/^(\d{2})(\d)/,'$1/$2').slice(0,5);
    if (k === 'cvv')    v = v.replace(/\D/g,'').slice(0,4);
    setCard(p => ({ ...p, [k]: v }));
  };

  const pay = async e => {
    e.preventDefault();
    setPayErr(null);
    setStep('processing');
    try {
      const result = await publicPayApi.charge({
        invoiceId, token,
        cardNumber    : card.number,
        expiry        : card.expiry,
        cvv           : card.cvv,
        cardholderName: card.name,
        amount        : payAmt,
      });
      setTxn(result);
      setStep('success');
    } catch (err) {
      setPayErr(err.message || 'Payment failed. Please try again.');
      setStep('form');
    }
  };

  // ── Loading ────────────────────────────────────────────────────────────────
  if (loading) return (
    <Shell>
      <div style={{ textAlign:'center', padding:'60px 0' }}>
        <Spin />
        <div style={{ color:'#6b7280', marginTop:14, fontSize:14 }}>Loading invoice...</div>
      </div>
    </Shell>
  );

  // ── Error ──────────────────────────────────────────────────────────────────
  if (fetchErr) return (
    <Shell>
      <div style={{ textAlign:'center', padding:'60px 0' }}>
        <div style={{ fontSize:48, marginBottom:14 }}>🔗</div>
        <div style={{ fontWeight:700, fontSize:18, color:'#111', marginBottom:8 }}>Link Not Found</div>
        <div style={{ color:'#6b7280', fontSize:13, maxWidth:300, margin:'0 auto' }}>{fetchErr}</div>
      </div>
    </Shell>
  );

  // ── Already paid ───────────────────────────────────────────────────────────
  if (invoice.status === 'Paid') return (
    <Shell>
      <TopBar invoice={invoice} accent={accent} />
      <div style={{ padding:'40px 28px', textAlign:'center' }}>
        <div style={{ fontSize:56, marginBottom:14 }}>✅</div>
        <div style={{ fontWeight:700, fontSize:20, color:'#111' }}>Already Paid</div>
        <div style={{ color:'#6b7280', marginTop:8, fontSize:14 }}>This invoice has been paid. Thank you!</div>
      </div>
    </Shell>
  );

  // ── Main ───────────────────────────────────────────────────────────────────
  return (
    <Shell>
      <style>{pageCss}</style>
      <TopBar invoice={invoice} accent={accent} />

      <div style={{ padding:'22px 28px' }}>

        {/* Invoice summary */}
        <div style={{ background:'#f9fafb', borderRadius:10, padding:18, marginBottom:20 }}>
          <div style={sectionLabel}>Invoice Summary</div>
          <div style={{ display:'flex', justifyContent:'space-between', fontSize:13, color:'#374151', marginBottom:4 }}>
            <span>{invoice.type} {invoice.id}</span>
            <span>{new Date(invoice.created_at).toLocaleDateString()}</span>
          </div>
          {invoice.job_type && <div style={{ fontSize:12, color:'#9ca3af', marginBottom:10 }}>{invoice.job_type}</div>}

          {/* Line items (first 4) */}
          <div style={{ borderTop:'1px solid #e5e7eb', paddingTop:8 }}>
            {(invoice.items || []).slice(0,4).map((item, i) => (
              <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'3px 0', fontSize:12, color:'#374151' }}>
                <span>{item.name} × {item.qty}</span>
                <span>{fmt((parseFloat(item.qty)||0) * (parseFloat(item.price)||0))}</span>
              </div>
            ))}
            {(invoice.items||[]).length > 4 && (
              <div style={{ fontSize:11, color:'#9ca3af', marginTop:3 }}>+{invoice.items.length-4} more items</div>
            )}
          </div>

          {/* Totals */}
          <div style={{ borderTop:'2px solid #111', marginTop:8, paddingTop:8 }}>
            <Row label="Subtotal" value={fmt(invoice.subtotal)} />
            <Row label={'Tax (' + invoice.tax_rate + '%)'} value={fmt(invoice.tax)} />
            <div style={{ display:'flex', justifyContent:'space-between', marginTop:6 }}>
              <span style={{ fontWeight:700, fontSize:14 }}>Total</span>
              <span style={{ fontWeight:900, fontSize:20, color:accent }}>{fmt(invoice.total)}</span>
            </div>
          </div>
        </div>

        {/* Amount due box */}
        <div style={{
          background: isDeposit ? '#f0fdf4' : '#eff6ff',
          border: '2px solid ' + (isDeposit ? '#86efac' : '#bfdbfe'),
          borderRadius:10, padding:'14px 18px', textAlign:'center', marginBottom:20,
        }}>
          <div style={{ fontSize:11, fontWeight:700, textTransform:'uppercase', letterSpacing:1,
            color: isDeposit ? '#15803d' : '#1d4ed8', marginBottom:4 }}>
            {isDeposit ? 'Deposit Required (' + invoice.deposit_pct + '%)' : 'Full Payment Due'}
          </div>
          <div style={{ fontSize:32, fontWeight:900, color: isDeposit ? '#15803d' : '#1d4ed8' }}>
            {fmt(payAmt)}
          </div>
          {isDeposit && (
            <div style={{ fontSize:11, color:'#6b7280', marginTop:4 }}>
              Remaining {fmt(parseFloat(invoice.total) - parseFloat(invoice.deposit))} due on completion
            </div>
          )}
        </div>

        {/* ── PAYMENT FORM ── */}
        {step === 'form' && (
          <form onSubmit={pay}>
            <div style={sectionLabel}>Card Details</div>

            {payErr && (
              <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:8,
                padding:'10px 14px', marginBottom:14, color:'#ef4444', fontSize:13 }}>
                ⚠️ {payErr}
              </div>
            )}

            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <div>
                <label style={fldLabel}>Cardholder Name</label>
                <input style={inp} placeholder="John Smith" required value={card.name} onChange={setC('name')} />
              </div>
              <div>
                <label style={fldLabel}>Card Number</label>
                <input style={inp} placeholder="4242 4242 4242 4242" maxLength={19} required value={card.number} onChange={setC('number')} />
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
                <div>
                  <label style={fldLabel}>Expiry</label>
                  <input style={inp} placeholder="MM/YY" maxLength={5} required value={card.expiry} onChange={setC('expiry')} />
                </div>
                <div>
                  <label style={fldLabel}>CVV</label>
                  <input style={inp} placeholder="•••" maxLength={4} type="password" required value={card.cvv} onChange={setC('cvv')} />
                </div>
              </div>

              <button type="submit" style={{
                width:'100%', padding:15, background:accent, color:'#fff',
                border:'none', borderRadius:10, fontSize:15, fontWeight:700, cursor:'pointer', marginTop:4,
              }}>
                🔒 Pay {fmt(payAmt)} Securely
              </button>
            </div>

            <div style={{ textAlign:'center', marginTop:12, fontSize:11, color:'#9ca3af' }}>
              Secured by Auth-Clear · PCI DSS Level 1 · 256-bit SSL
            </div>
            <div style={{ display:'flex', justifyContent:'center', gap:8, marginTop:8, flexWrap:'wrap' }}>
              {['Visa','Mastercard','Amex','Discover','ACH'].map(b => (
                <span key={b} style={{ fontSize:10, color:'#9ca3af', background:'#f3f4f6', padding:'2px 8px', borderRadius:4 }}>{b}</span>
              ))}
            </div>
          </form>
        )}

        {/* ── PROCESSING ── */}
        {step === 'processing' && (
          <div style={{ textAlign:'center', padding:'32px 0' }}>
            <Spin color={accent} />
            <div style={{ fontWeight:600, marginTop:16, color:'#111', fontSize:15 }}>Processing payment...</div>
            <div style={{ color:'#6b7280', fontSize:12, marginTop:4 }}>Do not close this page</div>
          </div>
        )}

        {/* ── SUCCESS ── */}
        {step === 'success' && (
          <div style={{ textAlign:'center', padding:'10px 0' }}>
            <div style={{ fontSize:56, marginBottom:14 }}>✅</div>
            <div style={{ fontWeight:800, fontSize:22, color:'#111', marginBottom:6 }}>Payment Successful!</div>
            <div style={{ color:'#6b7280', fontSize:13, marginBottom:20 }}>
              {fmt(txn?.amount || payAmt)} received. A confirmation will be sent to {invoice.client_email}.
            </div>
            <div style={{ background:'#f0fdf4', border:'1px solid #86efac', borderRadius:10, padding:16, textAlign:'left' }}>
              <div style={{ fontSize:11, fontWeight:700, textTransform:'uppercase', letterSpacing:1, color:'#15803d', marginBottom:10 }}>Receipt</div>
              <Row label="Amount Paid"     value={fmt(txn?.amount || payAmt)} green />
              <Row label="Card"            value={'•••• ' + txn?.last4} />
              <Row label="Transaction ID"  value={<span style={{ fontFamily:'monospace', fontSize:11 }}>{txn?.transactionId}</span>} />
            </div>
            <div style={{ marginTop:18, fontSize:11, color:'#9ca3af' }}>
              Thank you from {invoice.company_name} · Powered by Auth-Clear
            </div>
          </div>
        )}

        {/* ── FAILED ── */}
        {step === 'failed' && (
          <div style={{ textAlign:'center', padding:'32px 0' }}>
            <div style={{ fontSize:48, marginBottom:14 }}>❌</div>
            <div style={{ fontWeight:700, fontSize:18, color:'#111', marginBottom:8 }}>Payment Declined</div>
            <div style={{ color:'#6b7280', fontSize:13, marginBottom:20 }}>{payErr}</div>
            <button onClick={() => setStep('form')}
              style={{ background:accent, color:'#fff', border:'none', padding:'12px 28px', borderRadius:8, fontWeight:700, cursor:'pointer', fontSize:14 }}>
              Try Again
            </button>
          </div>
        )}
      </div>
    </Shell>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────
function Shell({ children }) {
  return (
    <div style={{ minHeight:'100vh', background:'#f3f4f6', display:'flex', alignItems:'flex-start',
      justifyContent:'center', padding:'28px 14px', fontFamily:"'DM Sans','Helvetica Neue',Arial,sans-serif" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&display=swap'); *{box-sizing:border-box;margin:0;padding:0}`}</style>
      <div style={{ width:'100%', maxWidth:480, background:'#fff', borderRadius:16,
        boxShadow:'0 8px 40px rgba(0,0,0,0.10)', overflow:'hidden' }}>
        {children}
      </div>
    </div>
  );
}

function TopBar({ invoice, accent }) {
  return (
    <div style={{ background:accent, padding:'22px 28px' }}>
      <div style={{ fontWeight:900, fontSize:20, color:'#fff', letterSpacing:2, textTransform:'uppercase' }}>
        {invoice.company_name}
      </div>
      <div style={{ color:'rgba(255,255,255,0.7)', fontSize:11, marginTop:2 }}>
        {invoice.tagline || 'Professional Services'}
      </div>
      <div style={{ marginTop:14, background:'rgba(0,0,0,0.15)', borderRadius:8,
        padding:'8px 12px', display:'inline-block' }}>
        <div style={{ color:'rgba(255,255,255,0.6)', fontSize:9, textTransform:'uppercase', letterSpacing:1 }}>
          {invoice.type} for
        </div>
        <div style={{ color:'#fff', fontWeight:700, fontSize:14, marginTop:1 }}>{invoice.client_name}</div>
      </div>
    </div>
  );
}

function Row({ label, value, green }) {
  return (
    <div style={{ display:'flex', justifyContent:'space-between', padding:'4px 0', fontSize:13 }}>
      <span style={{ color:'#374151' }}>{label}</span>
      <span style={{ fontWeight:600, color: green ? '#15803d' : '#111' }}>{value}</span>
    </div>
  );
}

function Spin({ color = '#f97316' }) {
  return (
    <div style={{ display:'inline-block', width:40, height:40, border:'4px solid #f3f4f6',
      borderTop:'4px solid ' + color, borderRadius:'50%', animation:'rp-spin 1s linear infinite' }}>
      <style>{`@keyframes rp-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

const sectionLabel = { fontSize:10, fontWeight:700, textTransform:'uppercase', letterSpacing:1, color:'#9ca3af', marginBottom:10 };
const fldLabel     = { display:'block', fontSize:10, fontWeight:600, color:'#6b7280', textTransform:'uppercase', letterSpacing:0.5, marginBottom:5 };
const inp          = { width:'100%', padding:'11px 13px', border:'1px solid #d1d5db', borderRadius:8, fontSize:14, outline:'none', fontFamily:'inherit', color:'#111' };
const pageCss      = '';
