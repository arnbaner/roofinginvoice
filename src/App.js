import { useState, useEffect, useRef } from "react";
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import { invoiceApi, photoApi } from './roofpay-api';

// ─── Constants ───────────────────────────────────────────────────────────────
const ROOFING_ITEMS = [
  { name: "Asphalt Shingles (30yr)", unit: "sq ft", price: 4.50 },
  { name: "Architectural Shingles (50yr)", unit: "sq ft", price: 6.25 },
  { name: "Metal Roofing Panel", unit: "sq ft", price: 9.00 },
  { name: "Underlayment / Felt Paper", unit: "sq ft", price: 0.75 },
  { name: "Ice & Water Shield", unit: "sq ft", price: 1.20 },
  { name: "Drip Edge Flashing", unit: "lin ft", price: 2.50 },
  { name: "Ridge Cap Shingles", unit: "lin ft", price: 3.75 },
  { name: "Pipe Boot Flashing", unit: "each", price: 45.00 },
  { name: "Chimney Flashing Kit", unit: "each", price: 185.00 },
  { name: "Roof Deck Replacement (OSB)", unit: "sq ft", price: 3.20 },
  { name: "Gutter Installation", unit: "lin ft", price: 8.50 },
  { name: "Gutter Guard", unit: "lin ft", price: 5.00 },
  { name: "Fascia Board Replacement", unit: "lin ft", price: 6.00 },
  { name: "Soffit Panel", unit: "lin ft", price: 4.25 },
  { name: "Roof Vent Installation", unit: "each", price: 125.00 },
  { name: "Ridge Vent", unit: "lin ft", price: 12.00 },
  { name: "Tear-Off / Disposal", unit: "sq", price: 75.00 },
  { name: "Labor – Standard Install", unit: "hour", price: 85.00 },
  { name: "Emergency Tarping", unit: "sq ft", price: 1.50 },
  { name: "Inspection & Report", unit: "flat", price: 250.00 },
];

const STATUS_COLORS = {
  Draft: "#64748b", Sent: "#3b82f6", Viewed: "#8b5cf6",
  Approved: "#f59e0b", Paid: "#22c55e", Overdue: "#ef4444",
};

const mockInvoices = [
  { id: "INV-001", client: "Johnson Family", address: "142 Maple Ave, Austin TX", type: "Invoice", status: "Paid", total: 8450, date: "2025-04-10", jobType: "Full Replacement", items: [], photos: { before: [], after: [] } },
  { id: "INV-002", client: "Greenview HOA", address: "500 Elm Blvd, Dallas TX", type: "Estimate", status: "Approved", total: 32600, date: "2025-04-22", jobType: "Multi-Unit Repair", items: [], photos: { before: [], after: [] } },
  { id: "INV-003", client: "Mike Ramirez", address: "89 Sunstone Dr, Houston TX", type: "Invoice", status: "Sent", total: 3200, date: "2025-04-28", jobType: "Gutter & Flashing", items: [], photos: { before: [], after: [] } },
  { id: "INV-004", client: "Lakeview Church", address: "12 Church Rd, San Antonio TX", type: "Estimate", status: "Draft", total: 51000, date: "2025-05-01", jobType: "Commercial Flat Roof", items: [], photos: { before: [], after: [] } },
  { id: "INV-005", client: "Sandra Wu", address: "67 Oak Lane, Plano TX", type: "Invoice", status: "Overdue", total: 5875, date: "2025-03-30", jobType: "Storm Damage Repair", items: [], photos: { before: [], after: [] } },
];

const fmt = (n) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
const generateId = () => "INV-" + String(Math.floor(Math.random() * 9000) + 1000);

// ─── Main App ────────────────────────────────────────────────────────────────
export default function App() {
  const [view, setView] = useState("dashboard");
  const [invoices, setInvoices] = useState(mockInvoices);

  // Load real invoices from DynamoDB on startup
  useEffect(() => {
    invoiceApi.list().then(setInvoices).catch(console.error);
  }, []);

  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [showItemPicker, setShowItemPicker] = useState(false);
  const [itemSearch, setItemSearch] = useState("");
  const [pdfLoading, setPdfLoading] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [payStep, setPayStep] = useState(1);
  const [payForm, setPayForm] = useState({ name: "", card: "", expiry: "", cvv: "" });
  const invoiceRef = useRef(null);

  const [form, setForm] = useState({
    type: "Estimate",
    client: "", email: "", phone: "", address: "",
    jobType: "", insuranceClaim: false, claimNumber: "",
    notes: "", items: [], taxRate: 8.25, depositPct: 50,
    photos: { before: [], after: [] },
  });

  // ── Calculations ──
  const subtotal = form.items.reduce((s, i) => s + (parseFloat(i.qty) || 0) * (parseFloat(i.price) || 0), 0);
  const tax = subtotal * (form.taxRate / 100);
  const total = subtotal + tax;
  const deposit = total * (form.depositPct / 100);

  // ── Item helpers ──
  const addItem = (item) => {
    setForm((f) => ({ ...f, items: [...f.items, { ...item, qty: 1, lineId: Date.now() }] }));
    setShowItemPicker(false); setItemSearch("");
  };
  const updateItem = (id, field, val) =>
    setForm((f) => ({ ...f, items: f.items.map((i) => i.lineId === id ? { ...i, [field]: val } : i) }));
  const removeItem = (id) =>
    setForm((f) => ({ ...f, items: f.items.filter((i) => i.lineId !== id) }));

  // ── Photo upload ──
  const handlePhotoUpload = async (type, files) => {
    Array.from(files).forEach(async (file) => {
      // Show preview immediately using base64
      const reader = new FileReader();
      reader.onload = (e) => {
        setForm((f) => ({
          ...f,
          photos: {
            ...f.photos,
            [type]: [...f.photos[type], { url: e.target.result, name: file.name }],
          },
        }));
      };
      reader.readAsDataURL(file);

      // Upload to S3 in background
      try {
        const { url: s3Url } = await photoApi.upload({
          invoiceId: 'temp-' + Date.now(),
          type,
          file,
        });
        // Replace base64 preview with real S3 URL
        setForm((f) => ({
          ...f,
          photos: {
            ...f.photos,
            [type]: f.photos[type].map((p) =>
              p.name === file.name ? { url: s3Url, name: file.name } : p
            ),
          },
        }));
      } catch (e) {
        console.error('Photo upload failed:', e);
      }
    });
  };

  const removePhoto = (type, idx) =>
    setForm((f) => ({ ...f, photos: { ...f.photos, [type]: f.photos[type].filter((_, i) => i !== idx) } }));

  // ── Save & Preview ──
  const saveAndPreview = async () => {
    try {
      const inv = await invoiceApi.create({
        clientName: form.client,
        clientEmail: form.email,
        clientPhone: form.phone,
        clientAddress: form.address,
        type: form.type,
        jobType: form.jobType,
        insuranceClaim: form.insuranceClaim,
        claimNumber: form.claimNumber,
        items: form.items,
        photos: form.photos,
        subtotal, taxRate: form.taxRate, tax, total,
        depositPct: form.depositPct, deposit,
        notes: form.notes,
      });
      setSelectedInvoice(inv);
      setInvoices(prev => [inv, ...prev]);
      setView('preview');
    } catch (e) { alert('Save failed: ' + e.message); }
  };

  // ── Estimate → Invoice Conversion ──
  const convertToInvoice = async (inv) => {
    try {
      const updated = await invoiceApi.convert(inv.invoiceId);
      setInvoices(prev => prev.map(i => i.invoiceId === inv.invoiceId ? updated : i));
      setSelectedInvoice(updated);
    } catch (e) { alert('Failed: ' + e.message); }
  };

  // ── PDF Export ──
  const exportPDF = async () => {
    if (!invoiceRef.current) return;
    setPdfLoading(true);
    try {
      const canvas = await html2canvas(invoiceRef.current, { scale: 2, useCORS: true, backgroundColor: "#ffffff" });
      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const imgH = (canvas.height * pageW) / canvas.width;
      let y = 0;
      while (y < imgH) {
        pdf.addImage(imgData, "PNG", 0, -y, pageW, imgH);
        y += pageH;
        if (y < imgH) pdf.addPage();
      }
      pdf.save(`${selectedInvoice?.id}-${selectedInvoice?.client?.replace(/\s/g, "-")}.pdf`);
    } catch (err) {
      alert("PDF export failed.\n\nMake sure you have installed the required packages:\nnpm install jspdf html2canvas");
    }
    setPdfLoading(false);
  };

  // ── Pay Now ──
  const handlePay = (e) => {
    e.preventDefault();
    setPayStep(2);
    setTimeout(() => setPayStep(3), 2200);
  };

  const filteredItems = ROOFING_ITEMS.filter((i) => i.name.toLowerCase().includes(itemSearch.toLowerCase()));
  const stats = {
    paid: invoices.filter((i) => i.status === "Paid").reduce((s, i) => s + i.total, 0),
    pending: invoices.filter((i) => ["Sent", "Approved", "Viewed"].includes(i.status)).reduce((s, i) => s + i.total, 0),
    overdue: invoices.filter((i) => i.status === "Overdue").length,
    count: invoices.length,
  };

  return (
    <div style={{ fontFamily: "'DM Sans','Segoe UI',sans-serif", background: "#0f1117", minHeight: "100vh", color: "#f1f5f9" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700&family=Bebas+Neue&display=swap');
        *{box-sizing:border-box;margin:0;padding:0}
        ::-webkit-scrollbar{width:5px}::-webkit-scrollbar-track{background:#1a1f30}::-webkit-scrollbar-thumb{background:#3a4060;border-radius:3px}
        input,select,textarea{font-family:inherit}
        .btn-p{background:#f97316;color:#fff;border:none;padding:10px 20px;border-radius:7px;font-size:13px;font-weight:600;cursor:pointer;transition:filter .15s}
        .btn-p:hover{filter:brightness(1.1)}
        .btn-p:disabled{opacity:.4;cursor:not-allowed}
        .btn-g{background:transparent;color:#94a3b8;border:1px solid #2d3349;padding:9px 16px;border-radius:7px;font-size:13px;font-weight:500;cursor:pointer;transition:all .15s}
        .btn-g:hover{background:#1e2030;color:#f1f5f9}
        .btn-green{background:#22c55e;color:#fff;border:none;padding:10px 20px;border-radius:7px;font-size:13px;font-weight:600;cursor:pointer;transition:filter .15s}
        .btn-green:hover{filter:brightness(1.1)}
        .btn-blue{background:#3b82f6;color:#fff;border:none;padding:8px 14px;border-radius:7px;font-size:11px;font-weight:600;cursor:pointer;transition:filter .15s}
        .btn-blue:hover{filter:brightness(1.1)}
        .card{background:#161b2e;border:1px solid #222840;border-radius:12px}
        .inp{background:#1a1f30;border:1px solid #2d3349;color:#f1f5f9;padding:9px 12px;border-radius:7px;font-size:13px;width:100%;outline:none;transition:border .15s}
        .inp:focus{border-color:#f97316}
        .inp::placeholder{color:#3d4560}
        .tag{display:inline-block;padding:3px 10px;border-radius:100px;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase}
        .nav-btn{display:flex;align-items:center;gap:9px;padding:9px 12px;border-radius:8px;color:#56607a;font-size:13px;font-weight:500;cursor:pointer;border:none;background:transparent;width:100%;text-align:left;transition:all .15s}
        .nav-btn:hover{background:#1a1f30;color:#e2e8f0}
        .nav-btn.active{background:#1a1f30;color:#f97316}
        .row-hover:hover{background:#181d2e}
        .catalog-row:hover{background:#1a1f30;cursor:pointer}
        .photo-drop{border:2px dashed #2d3349;border-radius:10px;padding:18px;text-align:center;cursor:pointer;transition:all .15s}
        .photo-drop:hover{border-color:#f97316;background:#f9731608}
        @keyframes fadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
        .fu{animation:fadeUp .2s ease-out}
        @keyframes spin{to{transform:rotate(360deg)}}
        .spinner{animation:spin 1s linear infinite;display:inline-block}
        @keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
        .pulse{animation:pulse 1.4s ease-in-out infinite}
        .modal-bg{position:fixed;inset:0;background:#00000099;z-index:200;display:flex;align-items:center;justify-content:center}
      `}</style>

      <div style={{ display: "flex", height: "100vh", overflow: "hidden" }}>

        {/* ── Sidebar ── */}
        <aside style={{ width: 210, background: "#0b0e1a", borderRight: "1px solid #181d2e", padding: "20px 10px", display: "flex", flexDirection: "column", gap: 3, flexShrink: 0 }}>
          <div style={{ padding: "0 8px 20px", marginBottom: 4, borderBottom: "1px solid #181d2e" }}>
            <div style={{ fontFamily: "'Bebas Neue'", fontSize: 22, letterSpacing: 2, color: "#f97316" }}>ROOFPAY</div>
            <div style={{ fontSize: 10, color: "#3d4560", letterSpacing: 1, textTransform: "uppercase", marginTop: 1 }}>Contractor Invoicing</div>
          </div>
          {[
            { id: "dashboard", icon: "▦", label: "Dashboard" },
            { id: "new", icon: "+", label: "New Document" },
            { id: "clients", icon: "◎", label: "Clients" },
            { id: "reports", icon: "◈", label: "Reports" },
          ].map((n) => (
            <button key={n.id} className={`nav-btn ${view === n.id ? "active" : ""}`} onClick={() => setView(n.id)}>
              <span style={{ fontSize: 14, width: 18, textAlign: "center" }}>{n.icon}</span>{n.label}
            </button>
          ))}
          <div style={{ marginTop: "auto", padding: "14px 8px", borderTop: "1px solid #181d2e" }}>
            <div style={{ fontSize: 10, color: "#3d4560", textTransform: "uppercase", letterSpacing: 1 }}>Payments via</div>
            <div style={{ fontSize: 13, color: "#f97316", fontWeight: 700, marginTop: 2 }}>Auth-Clear</div>
            <div style={{ fontSize: 10, color: "#3d4560", marginTop: 1 }}></div>
          </div>
        </aside>

        {/* ── Main ── */}
        <main style={{ flex: 1, overflowY: "auto", padding: "32px 36px" }}>

          {/* ══ DASHBOARD ══ */}
          {view === "dashboard" && (
            <div className="fu">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 28 }}>
                <div>
                  <h1 style={{ fontFamily: "'Bebas Neue'", fontSize: 34, letterSpacing: 2 }}>DASHBOARD</h1>
                  <div style={{ color: "#56607a", fontSize: 13 }}>May 2025 · Austin, TX</div>
                </div>
                <button className="btn-p" onClick={() => setView("new")}>+ New Document</button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 14, marginBottom: 28 }}>
                {[
                  { label: "Collected", val: fmt(stats.paid), color: "#22c55e", icon: "💰" },
                  { label: "Pending", val: fmt(stats.pending), color: "#f59e0b", icon: "⏳" },
                  { label: "Overdue", val: `${stats.overdue} invoices`, color: "#ef4444", icon: "⚠️" },
                  { label: "Total Docs", val: stats.count, color: "#3b82f6", icon: "📋" },
                ].map((s) => (
                  <div key={s.label} className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 20, marginBottom: 6 }}>{s.icon}</div>
                    <div style={{ fontSize: 22, fontWeight: 700, color: s.color }}>{s.val}</div>
                    <div style={{ fontSize: 11, color: "#56607a", marginTop: 2 }}>{s.label}</div>
                  </div>
                ))}
              </div>

              <div className="card" style={{ overflow: "hidden" }}>
                <div style={{ padding: "14px 20px", borderBottom: "1px solid #1e2335", display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>Recent Documents</span>
                  <span style={{ fontSize: 12, color: "#56607a" }}>{invoices.length} records</span>
                </div>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ background: "#101320" }}>
                      {["#", "Client", "Job Type", "Type", "Date", "Status", "Amount", "Actions"].map((h) => (
                        <th key={h} style={{ padding: "9px 16px", textAlign: "left", fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: .5 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((inv) => (
                      <tr key={inv.id} className="row-hover" style={{ borderTop: "1px solid #181d2e" }}>
                        <td style={{ padding: "11px 16px", fontSize: 12, fontWeight: 700, color: "#f97316", fontFamily: "monospace" }}>{inv.id}</td>
                        <td style={{ padding: "11px 16px", fontSize: 13, fontWeight: 500 }}>{inv.client}</td>
                        <td style={{ padding: "11px 16px", fontSize: 12, color: "#94a3b8" }}>{inv.jobType}</td>
                        <td style={{ padding: "11px 16px", fontSize: 11, color: inv.type === "Invoice" ? "#3b82f6" : "#8b5cf6", fontWeight: 600 }}>{inv.type}</td>
                        <td style={{ padding: "11px 16px", fontSize: 12, color: "#56607a" }}>{inv.date}</td>
                        <td style={{ padding: "11px 16px" }}>
                          <span className="tag" style={{ background: STATUS_COLORS[inv.status] + "22", color: STATUS_COLORS[inv.status] }}>{inv.status}</span>
                        </td>
                        <td style={{ padding: "11px 16px", fontSize: 13, fontWeight: 700 }}>{fmt(inv.total)}</td>
                        <td style={{ padding: "11px 16px" }}>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button className="btn-g" style={{ padding: "4px 10px", fontSize: 11 }}
                              onClick={() => { setSelectedInvoice(inv); setView("preview"); }}>View</button>
                            {/* ── Estimate → Invoice from table ── */}
                            {inv.type === "Estimate" && (
                              <button className="btn-blue"
                                onClick={() => { convertToInvoice(inv); setView("preview"); }}
                                title="Convert to Invoice">⚡ Invoice</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ══ NEW DOCUMENT ══ */}
          {view === "new" && (
            <div className="fu">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
                <div>
                  <h1 style={{ fontFamily: "'Bebas Neue'", fontSize: 34, letterSpacing: 2 }}>NEW DOCUMENT</h1>
                  <div style={{ color: "#56607a", fontSize: 13 }}>Create estimate or invoice with job site photos</div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn-g" onClick={() => setView("dashboard")}>Cancel</button>
                  <button className="btn-p" onClick={saveAndPreview} disabled={!form.client || form.items.length === 0}>Preview & Save</button>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 16 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

                  {/* Doc Type */}
                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Document Type</div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {["Estimate", "Invoice"].map((t) => (
                        <button key={t} onClick={() => setForm((f) => ({ ...f, type: t }))}
                          style={{ flex: 1, padding: "10px", border: `2px solid ${form.type === t ? "#f97316" : "#2d3349"}`, borderRadius: 8, background: form.type === t ? "#f9731618" : "transparent", color: form.type === t ? "#f97316" : "#56607a", fontWeight: 600, cursor: "pointer", fontSize: 13, transition: "all .15s" }}>
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Client Info */}
                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginBottom: 14 }}>Client Information</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <div>
                        <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Client Name *</label>
                        <input className="inp" placeholder="John Smith" value={form.client} onChange={(e) => setForm((f) => ({ ...f, client: e.target.value }))} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Email</label>
                        <input className="inp" type="email" placeholder="john@email.com" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Phone</label>
                        <input className="inp" placeholder="(555) 000-0000" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Job Type</label>
                        <select className="inp" value={form.jobType} onChange={(e) => setForm((f) => ({ ...f, jobType: e.target.value }))}>
                          <option value="">Select type...</option>
                          {["Full Replacement", "Partial Repair", "Storm Damage Repair", "Gutter & Flashing", "Flat Roof", "Commercial", "Inspection"].map((j) => <option key={j}>{j}</option>)}
                        </select>
                      </div>
                      <div style={{ gridColumn: "1/-1" }}>
                        <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Job Site Address</label>
                        <input className="inp" placeholder="123 Main St, City, State ZIP" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
                      </div>
                      <div style={{ gridColumn: "1/-1", display: "flex", alignItems: "center", gap: 10 }}>
                        <input type="checkbox" id="ins" checked={form.insuranceClaim} onChange={(e) => setForm((f) => ({ ...f, insuranceClaim: e.target.checked }))} style={{ accentColor: "#f97316" }} />
                        <label htmlFor="ins" style={{ fontSize: 13, color: "#94a3b8", cursor: "pointer" }}>Insurance Claim Job</label>
                        {form.insuranceClaim && (
                          <input className="inp" placeholder="Claim #" style={{ width: 150 }} value={form.claimNumber} onChange={(e) => setForm((f) => ({ ...f, claimNumber: e.target.value }))} />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* ── FEATURE 1: BEFORE / AFTER PHOTOS ── */}
                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginBottom: 14 }}>
                      📷 Before / After Job Photos
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                      {["before", "after"].map((type) => (
                        <div key={type}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: type === "before" ? "#ef4444" : "#22c55e", marginBottom: 8, textTransform: "uppercase", letterSpacing: 1 }}>
                            {type === "before" ? "🔴 Before" : "🟢 After"}
                          </div>
                          <label className="photo-drop" style={{ display: "block" }}>
                            <input type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => handlePhotoUpload(type, e.target.files)} />
                            <div style={{ fontSize: 24, marginBottom: 5 }}>📁</div>
                            <div style={{ fontSize: 12, color: "#56607a" }}>Click to upload {type} photos</div>
                            <div style={{ fontSize: 10, color: "#3d4560", marginTop: 2 }}>JPG, PNG, HEIC · Multiple allowed</div>
                          </label>
                          {form.photos[type].length > 0 && (
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                              {form.photos[type].map((photo, idx) => (
                                <div key={idx} style={{ position: "relative" }}>
                                  <img src={photo.url} alt={photo.name} style={{ width: 64, height: 56, objectFit: "cover", borderRadius: 6, border: "2px solid #2d3349" }} />
                                  <button onClick={() => removePhoto(type, idx)}
                                    style={{ position: "absolute", top: -6, right: -6, width: 18, height: 18, borderRadius: "50%", background: "#ef4444", border: "none", color: "#fff", fontSize: 10, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Line Items */}
                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                      <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>Line Items</div>
                      <button className="btn-p" style={{ padding: "5px 12px", fontSize: 11 }} onClick={() => setShowItemPicker(true)}>+ Add Item</button>
                    </div>
                    {form.items.length === 0 ? (
                      <div style={{ textAlign: "center", padding: "28px 0", color: "#3d4560", fontSize: 13 }}>
                        <div style={{ fontSize: 28, marginBottom: 6 }}>🏠</div>Click "Add Item" to select roofing materials & labor
                      </div>
                    ) : (
                      <div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 80px 110px 100px 26px", gap: 8, marginBottom: 6 }}>
                          {["Description", "Qty", "Unit Price", "Total", ""].map((h) => (
                            <div key={h} style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase" }}>{h}</div>
                          ))}
                        </div>
                        {form.items.map((item) => (
                          <div key={item.lineId} style={{ display: "grid", gridTemplateColumns: "1fr 80px 110px 100px 26px", gap: 8, alignItems: "center", padding: "7px 0", borderTop: "1px solid #181d2e" }}>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 500 }}>{item.name}</div>
                              <div style={{ fontSize: 10, color: "#56607a" }}>per {item.unit}</div>
                            </div>
                            <input className="inp" type="number" min="0" value={item.qty} onChange={(e) => updateItem(item.lineId, "qty", e.target.value)} style={{ padding: "5px 8px" }} />
                            <input className="inp" type="number" min="0" step="0.01" value={item.price} onChange={(e) => updateItem(item.lineId, "price", e.target.value)} style={{ padding: "5px 8px" }} />
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{fmt((item.qty || 0) * (item.price || 0))}</div>
                            <button onClick={() => removeItem(item.lineId)} style={{ background: "none", border: "none", color: "#ef4444", cursor: "pointer", fontSize: 16 }}>×</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Notes */}
                  <div className="card" style={{ padding: 18 }}>
                    <label style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, display: "block", marginBottom: 8 }}>Notes / Terms</label>
                    <textarea className="inp" rows={3} placeholder="Payment terms, warranty, scope of work..." value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} style={{ resize: "vertical" }} />
                  </div>
                </div>

                {/* Right Column */}
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginBottom: 14 }}>Summary</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                        <span style={{ color: "#94a3b8" }}>Subtotal</span>
                        <span style={{ fontWeight: 600 }}>{fmt(subtotal)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
                        <span style={{ color: "#94a3b8" }}>Tax</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                          <input className="inp" type="number" value={form.taxRate} onChange={(e) => setForm((f) => ({ ...f, taxRate: parseFloat(e.target.value) || 0 }))} style={{ width: 55, padding: "4px 7px", fontSize: 12 }} />
                          <span style={{ fontSize: 11, color: "#56607a" }}>%</span>
                          <span style={{ fontWeight: 600, minWidth: 60, textAlign: "right" }}>{fmt(tax)}</span>
                        </div>
                      </div>
                      <div style={{ borderTop: "1px solid #2d3349", paddingTop: 9, display: "flex", justifyContent: "space-between" }}>
                        <span style={{ fontWeight: 700, fontSize: 14 }}>Total</span>
                        <span style={{ fontWeight: 800, fontSize: 18, color: "#f97316" }}>{fmt(total)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginBottom: 12 }}>Deposit Request</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 12 }}>
                      {[0, 25, 50, 75, 100].map((p) => (
                        <button key={p} onClick={() => setForm((f) => ({ ...f, depositPct: p }))}
                          style={{ padding: "8px 0", border: `1px solid ${form.depositPct === p ? "#f97316" : "#2d3349"}`, borderRadius: 6, background: form.depositPct === p ? "#f9731618" : "transparent", color: form.depositPct === p ? "#f97316" : "#56607a", fontSize: 12, fontWeight: 600, cursor: "pointer", gridColumn: p === 0 ? "1/-1" : "auto" }}>
                          {p === 0 ? "No Deposit" : `${p}%`}
                        </button>
                      ))}
                    </div>
                    {form.depositPct > 0 && (
                      <div style={{ background: "#0f1117", borderRadius: 7, padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 11, color: "#56607a" }}>Deposit Due</span>
                        <span style={{ fontSize: 18, fontWeight: 800, color: "#22c55e" }}>{fmt(deposit)}</span>
                      </div>
                    )}
                  </div>

                  <div className="card" style={{ padding: 18 }}>
                    <div style={{ fontSize: 10, color: "#3d4560", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginBottom: 10 }}>Accepted Payments</div>
                    {["💳 Credit / Debit Card", "🏦 ACH Bank Transfer", "📱 Digital Wallet"].map((m) => (
                      <div key={m} style={{ display: "flex", alignItems: "center", gap: 7, padding: "7px 0", borderBottom: "1px solid #181d2e", fontSize: 13, color: "#94a3b8" }}>
                        <span style={{ color: "#22c55e", fontSize: 10 }}>✓</span> {m}
                      </div>
                    ))}
                    <div style={{ marginTop: 8, fontSize: 10, color: "#3d4560" }}>Via Auth-Clear</div>
                  </div>
                </div>
              </div>

              {/* Item Picker Modal */}
              {showItemPicker && (
                <div className="modal-bg" onClick={() => setShowItemPicker(false)}>
                  <div className="card fu" style={{ width: 480, maxHeight: "70vh", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
                    <div style={{ padding: "16px 20px", borderBottom: "1px solid #222840", display: "flex", justifyContent: "space-between" }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>🏠 Roofing Materials & Labor</div>
                      <button onClick={() => setShowItemPicker(false)} style={{ background: "none", border: "none", color: "#56607a", fontSize: 20, cursor: "pointer" }}>×</button>
                    </div>
                    <div style={{ padding: 12 }}>
                      <input className="inp" placeholder="Search items..." value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} autoFocus />
                    </div>
                    <div style={{ overflowY: "auto", flex: 1 }}>
                      {filteredItems.map((item) => (
                        <div key={item.name} className="catalog-row" style={{ padding: "12px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #181d2e" }} onClick={() => addItem(item)}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 500 }}>{item.name}</div>
                            <div style={{ fontSize: 11, color: "#56607a" }}>per {item.unit}</div>
                          </div>
                          <div style={{ fontSize: 14, fontWeight: 700, color: "#f97316" }}>{fmt(item.price)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══ PREVIEW ══ */}
          {view === "preview" && selectedInvoice && (
            <div className="fu">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24, flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h1 style={{ fontFamily: "'Bebas Neue'", fontSize: 34, letterSpacing: 2 }}>DOCUMENT PREVIEW</h1>
                  <div style={{ color: "#56607a", fontSize: 13 }}>{selectedInvoice.id} · {selectedInvoice.client}</div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn-g" onClick={() => setView("dashboard")}>← Back</button>

                  {/* FEATURE 3: Estimate → Invoice */}
                  {selectedInvoice.type === "Estimate" && (
                    <button className="btn-blue" style={{ padding: "9px 16px", fontSize: 13 }}
                      onClick={() => convertToInvoice(selectedInvoice)}>
                      ⚡ Convert to Invoice
                    </button>
                  )}

                  {/* FEATURE 2: PDF Export */}
                  <button className="btn-g" onClick={exportPDF} disabled={pdfLoading}>
                    {pdfLoading ? <span className="pulse">⏳ Generating PDF...</span> : "📄 Download PDF"}
                  </button>

                  {/* FEATURE 4: Pay Now */}
                  {selectedInvoice.type === "Invoice" && selectedInvoice.status !== "Paid" && (
                    <button className="btn-green"
                      onClick={() => { setShowPayModal(true); setPayStep(1); setPayForm({ name: "", card: "", expiry: "", cvv: "" }); }}>
                      💳 Pay Now
                    </button>
                  )}

                  <button className="btn-p" onClick={async () => {
                    try {
                      await invoiceApi.sendEmail(selectedInvoice.invoiceId);
                      alert('Invoice sent to ' + selectedInvoice.clientEmail);
                    } catch (e) {
                      alert('Failed to send: ' + e.message);
                    }
                  }}>📤 Send to Client</button>
                </div>
              </div>

              {/* Conversion notice */}
              {selectedInvoice.convertedAt && (
                <div style={{ background: "#3b82f618", border: "1px solid #3b82f633", borderRadius: 8, padding: "10px 16px", marginBottom: 16, fontSize: 12, color: "#3b82f6" }}>
                  ⚡ Converted from Estimate to Invoice on {selectedInvoice.convertedAt}
                </div>
              )}

              {/* White paper invoice — captured by html2canvas */}
              <div ref={invoiceRef} style={{ background: "#fff", borderRadius: 12, padding: 48, maxWidth: 800, color: "#111", fontFamily: "'DM Sans', sans-serif" }}>

                {/* Header */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 36 }}>
                  <div>
                    <div style={{ fontFamily: "'Bebas Neue'", fontSize: 28, letterSpacing: 3, color: "#f97316" }}>ROOFPAY</div>
                    <div style={{ fontSize: 12, color: "#9ca3af", marginTop: 1 }}>Professional Roofing Services</div>
                    <div style={{ marginTop: 10, fontSize: 11, color: "#6b7280", lineHeight: 1.8 }}>
                      <div>123 Contractor Way, Austin, TX 78701</div>
                      <div>billing@roofpay.com · (512) 000-0000</div>
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontFamily: "'Bebas Neue'", fontSize: 40, letterSpacing: 3, color: selectedInvoice.type === "Estimate" ? "#8b5cf6" : "#111" }}>
                      {selectedInvoice.type?.toUpperCase()}
                    </div>
                    <div style={{ fontSize: 13, color: "#9ca3af", fontFamily: "monospace", marginTop: 3 }}>{selectedInvoice.id}</div>
                    <div style={{ marginTop: 10 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, padding: "3px 10px", borderRadius: 100, background: (STATUS_COLORS[selectedInvoice.status] || "#64748b") + "22", color: STATUS_COLORS[selectedInvoice.status] || "#64748b", textTransform: "uppercase", letterSpacing: .5 }}>
                        {selectedInvoice.status}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bill To + Details */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 32, background: "#f9fafb", borderRadius: 8, padding: 18 }}>
                  <div>
                    <div style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "#9ca3af", marginBottom: 5 }}>Bill To</div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedInvoice.client}</div>
                    {selectedInvoice.address && <div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>{selectedInvoice.address}</div>}
                    {selectedInvoice.email && <div style={{ fontSize: 11, color: "#6b7280" }}>{selectedInvoice.email}</div>}
                    {selectedInvoice.phone && <div style={{ fontSize: 11, color: "#6b7280" }}>{selectedInvoice.phone}</div>}
                  </div>
                  <div>
                    <div style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "#9ca3af", marginBottom: 5 }}>Job Details</div>
                    <div style={{ fontSize: 11, color: "#374151", display: "flex", flexDirection: "column", gap: 2 }}>
                      {selectedInvoice.jobType && <div><span style={{ fontWeight: 600 }}>Type:</span> {selectedInvoice.jobType}</div>}
                      <div><span style={{ fontWeight: 600 }}>Date:</span> {selectedInvoice.date}</div>
                      {selectedInvoice.insuranceClaim && <div style={{ color: "#d97706" }}><span style={{ fontWeight: 600 }}>⚠ Claim #:</span> {selectedInvoice.claimNumber || "—"}</div>}
                    </div>
                  </div>
                </div>

                {/* Line Items Table */}
                <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 24 }}>
                  <thead>
                    <tr style={{ background: "#111", color: "#fff" }}>
                      {["DESCRIPTION", "QTY", "UNIT", "UNIT PRICE", "AMOUNT"].map((h, i) => (
                        <th key={h} style={{ padding: "10px 14px", textAlign: i === 0 ? "left" : "right", fontSize: 10, fontWeight: 600, letterSpacing: .5 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedInvoice.items?.length ? selectedInvoice.items : [
                      { name: "Architectural Shingles (50yr)", unit: "sq ft", qty: 1800, price: 6.25 },
                      { name: "Ice & Water Shield", unit: "sq ft", qty: 600, price: 1.20 },
                      { name: "Tear-Off / Disposal", unit: "sq", qty: 18, price: 75.00 },
                      { name: "Labor – Standard Install", unit: "hour", qty: 24, price: 85.00 },
                    ]).map((item, i) => (
                      <tr key={i} style={{ borderBottom: "1px solid #e5e7eb", background: i % 2 ? "#f9fafb" : "#fff" }}>
                        <td style={{ padding: "11px 14px", fontSize: 13, fontWeight: 500 }}>{item.name}</td>
                        <td style={{ padding: "11px 14px", fontSize: 13, textAlign: "right" }}>{item.qty}</td>
                        <td style={{ padding: "11px 14px", fontSize: 11, color: "#9ca3af", textAlign: "right" }}>{item.unit}</td>
                        <td style={{ padding: "11px 14px", fontSize: 13, textAlign: "right" }}>{fmt(item.price)}</td>
                        <td style={{ padding: "11px 14px", fontSize: 13, fontWeight: 600, textAlign: "right" }}>{fmt((parseFloat(item.qty) || 0) * (parseFloat(item.price) || 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Totals */}
                <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 24 }}>
                  <div style={{ width: 260 }}>
                    {[
                      { label: "Subtotal", val: fmt(selectedInvoice.subtotal ?? selectedInvoice.total * 0.92) },
                      { label: `Tax (${selectedInvoice.taxRate ?? 8.25}%)`, val: fmt(selectedInvoice.tax ?? selectedInvoice.total * 0.08) },
                    ].map((r) => (
                      <div key={r.label} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", fontSize: 12, color: "#374151" }}>
                        <span>{r.label}</span><span style={{ fontWeight: 500 }}>{r.val}</span>
                      </div>
                    ))}
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 0", borderTop: "2px solid #111", marginTop: 4 }}>
                      <span style={{ fontWeight: 700, fontSize: 14 }}>TOTAL DUE</span>
                      <span style={{ fontWeight: 800, fontSize: 20, color: "#f97316" }}>{fmt(selectedInvoice.total)}</span>
                    </div>
                    {selectedInvoice.depositPct > 0 && selectedInvoice.deposit > 0 && (
                      <div style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "9px 12px", marginTop: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#15803d" }}>DEPOSIT DUE ({selectedInvoice.depositPct}%)</span>
                        <span style={{ fontSize: 15, fontWeight: 800, color: "#15803d" }}>{fmt(selectedInvoice.deposit)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Before / After Photos on printed invoice */}
                {selectedInvoice.photos && (selectedInvoice.photos.before?.length > 0 || selectedInvoice.photos.after?.length > 0) && (
                  <div style={{ borderTop: "1px solid #e5e7eb", paddingTop: 20, marginBottom: 20 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1, color: "#9ca3af", marginBottom: 12 }}>📷 Job Site Photos</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                      {["before", "after"].map((type) =>
                        selectedInvoice.photos[type]?.length > 0 ? (
                          <div key={type}>
                            <div style={{ fontSize: 10, fontWeight: 700, color: type === "before" ? "#ef4444" : "#22c55e", marginBottom: 6, textTransform: "uppercase" }}>
                              {type === "before" ? "🔴 Before" : "🟢 After"}
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                              {selectedInvoice.photos[type].map((photo, idx) => (
                                <img key={idx} src={photo.url} alt={`${type}-${idx}`}
                                  style={{ width: 88, height: 66, objectFit: "cover", borderRadius: 5, border: "1px solid #e5e7eb" }} />
                              ))}
                            </div>
                          </div>
                        ) : null
                      )}
                    </div>
                  </div>
                )}
                {/* Send Payment Link in invoice */}
                {selectedInvoice && selectedInvoice.type === 'Invoice' &&
                  selectedInvoice.status !== 'Paid' &&
                  selectedInvoice.paymentToken && (
                    <div style={{
                      border: '2px solid #22c55e', borderRadius: 10,
                      padding: '18px 20px', marginBottom: 24, textAlign: 'center'
                    }}>
                      <div style={{
                        fontSize: 11, fontWeight: 700,
                        textTransform: 'uppercase', letterSpacing: 1,
                        color: '#15803d', marginBottom: 10
                      }}>
                        Pay This Invoice Online — Secure and Instant
                      </div>
                      <div style={{
                        display: 'inline-block', background: '#22c55e',
                        color: '#fff', padding: '12px 28px', borderRadius: 8,
                        fontWeight: 700, fontSize: 15, marginBottom: 10
                      }}>
                        Pay {fmt(selectedInvoice.deposit > 0
                          ? selectedInvoice.deposit
                          : selectedInvoice.total)} Now
                      </div>
                      <div style={{ fontSize: 11, color: '#6b7280', marginTop: 6 }}>
                        {process.env.REACT_APP_CLOUDFRONT_URL + '/pay/'
                          + selectedInvoice.invoiceId + '?token='
                          + selectedInvoice.paymentToken}
                      </div>
                      <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 4 }}>
                        Visa · Mastercard · Amex · ACH · Secured by Auth-Clear
                      </div>
                    </div>
                  )}

                {/* Footer */}
                <div style={{ borderTop: "1px solid #e5e7eb", paddingTop: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontSize: 10, color: "#9ca3af" }}>
                    <div style={{ fontWeight: 600, marginBottom: 1 }}>Payment powered by Auth-Clear</div>
                    <div>Visa · MC · Amex · Discover · ACH </div>
                  </div>
                  <div style={{ textAlign: "right", fontSize: 10, color: "#9ca3af", maxWidth: 260 }}>
                    {selectedInvoice.notes || "Thank you for choosing us. We appreciate your business."}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Placeholders */}
          {(view === "clients" || view === "reports") && (
            <div className="fu" style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "60vh", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 44 }}>🚧</div>
              <div style={{ fontFamily: "'Bebas Neue'", fontSize: 28, letterSpacing: 2 }}>{view.toUpperCase()} MODULE</div>
              <div style={{ color: "#56607a", fontSize: 13 }}>Coming in Phase 2</div>
              <button className="btn-p" style={{ marginTop: 8 }} onClick={() => setView("dashboard")}>Back to Dashboard</button>
            </div>
          )}
        </main>
      </div>

      {/* ══ PAY NOW MODAL ══ */}
      {showPayModal && (
        <div className="modal-bg" onClick={() => payStep !== 2 && setShowPayModal(false)}>
          <div className="card fu" style={{ width: 440, padding: 32 }} onClick={(e) => e.stopPropagation()}>

            {/* Step 1 — Payment Form */}
            {payStep === 1 && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
                  <div>
                    <div style={{ fontFamily: "'Bebas Neue'", fontSize: 24, letterSpacing: 2, color: "#22c55e" }}>PAY NOW</div>
                    <div style={{ fontSize: 11, color: "#56607a" }}>Secured by Auth-Clear · 256-bit SSL</div>
                  </div>
                  <button onClick={() => setShowPayModal(false)} style={{ background: "none", border: "none", color: "#56607a", fontSize: 22, cursor: "pointer" }}>×</button>
                </div>

                <div style={{ background: "#0f1117", borderRadius: 10, padding: "14px 18px", marginBottom: 20, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontSize: 11, color: "#56607a" }}>{selectedInvoice?.id} · {selectedInvoice?.client}</div>
                    <div style={{ fontSize: 10, color: "#3d4560", marginTop: 2 }}>
                      {selectedInvoice?.depositPct > 0 ? `${selectedInvoice.depositPct}% Deposit Request` : "Full Payment"}
                    </div>
                  </div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: "#22c55e" }}>
                    {fmt(selectedInvoice?.deposit > 0 ? selectedInvoice.deposit : selectedInvoice?.total)}
                  </div>
                </div>

                <form onSubmit={handlePay} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
                  <div>
                    <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Cardholder Name</label>
                    <input className="inp" placeholder="John Smith" required value={payForm.name} onChange={(e) => setPayForm((p) => ({ ...p, name: e.target.value }))} />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Card Number</label>
                    <input className="inp" placeholder="4242 4242 4242 4242" maxLength={19} required value={payForm.card}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim();
                        setPayForm((p) => ({ ...p, card: v }));
                      }} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div>
                      <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>Expiry (MM/YY)</label>
                      <input className="inp" placeholder="08/27" maxLength={5} required value={payForm.expiry}
                        onChange={(e) => {
                          const v = e.target.value.replace(/\D/g, "").replace(/^(\d{2})(\d)/, "$1/$2");
                          setPayForm((p) => ({ ...p, expiry: v }));
                        }} />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, color: "#56607a", display: "block", marginBottom: 4 }}>CVV</label>
                      <input className="inp" placeholder="•••" maxLength={4} type="password" required value={payForm.cvv} onChange={(e) => setPayForm((p) => ({ ...p, cvv: e.target.value }))} />
                    </div>
                  </div>
                  <button type="submit" className="btn-green" style={{ width: "100%", padding: "13px", fontSize: 14, marginTop: 6 }}>
                    🔒 Pay {fmt(selectedInvoice?.deposit > 0 ? selectedInvoice.deposit : selectedInvoice?.total)} Securely
                  </button>
                  <div style={{ textAlign: "center", fontSize: 10, color: "#3d4560" }}>
                    Auth-Clear · PCI DSS Level 1 · FDIC Insured · Encrypted
                  </div>
                </form>
              </>
            )}

            {/* Step 2 — Processing */}
            {payStep === 2 && (
              <div style={{ textAlign: "center", padding: "48px 0" }}>
                <div style={{ fontSize: 52, marginBottom: 16 }} className="spinner">⚙️</div>
                <div style={{ fontFamily: "'Bebas Neue'", fontSize: 26, letterSpacing: 2 }}>PROCESSING PAYMENT</div>
                <div style={{ color: "#56607a", fontSize: 13, marginTop: 8 }}>Connecting to Auth-Clear...</div>
              </div>
            )}

            {/* Step 3 — Success */}
            {payStep === 3 && (
              <div style={{ textAlign: "center", padding: "32px 0" }}>
                <div style={{ fontSize: 56, marginBottom: 14 }}>✅</div>
                <div style={{ fontFamily: "'Bebas Neue'", fontSize: 28, letterSpacing: 2, color: "#22c55e" }}>PAYMENT SUCCESS</div>
                <div style={{ color: "#94a3b8", fontSize: 13, marginTop: 8 }}>
                  {fmt(selectedInvoice?.deposit > 0 ? selectedInvoice.deposit : selectedInvoice?.total)} received · {selectedInvoice?.client}
                </div>
                <div style={{ background: "#0f1117", borderRadius: 8, padding: "12px 16px", margin: "18px 0", fontSize: 12, color: "#56607a", textAlign: "left" }}>
                  <div>Transaction ID: <span style={{ color: "#f97316", fontFamily: "monospace" }}>AC-{Math.floor(Math.random() * 9000000) + 1000000}</span></div>
                  <div style={{ marginTop: 4 }}>Auth-Clear</div>
                  <div style={{ marginTop: 4, color: "#22c55e" }}>Funds deposited within 1–2 business days</div>
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                  <button className="btn-g" onClick={() => setShowPayModal(false)}>Close</button>
                  <button className="btn-p" onClick={() => {
                    setInvoices((prev) => prev.map((i) => i.id === selectedInvoice.id ? { ...i, status: "Paid" } : i));
                    setSelectedInvoice((inv) => ({ ...inv, status: "Paid" }));
                    setShowPayModal(false);
                  }}>Mark as Paid ✓</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
