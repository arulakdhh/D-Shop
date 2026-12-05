/* D Shop – Tally-style books: customer statement (ledger) with running balance, ageing of dues,
   and the monthly GST summary by rate (CGST + SGST inside Tamil Nadu, IGST for other states).
   Pure functions first (tested in tests/ledger.test.js), then the screens that use window.DS. */
(function (root) {
  "use strict";
  const r2 = n => Math.round((+n || 0) * 100) / 100;
  const asArr = m => Array.isArray(m) ? m : Object.entries(m || {}).map(([id, v]) => ({ id, ...v }));
  const live = p => p && p.status !== "void";

  /* Statement for one customer between two dates (YYYY-MM-DD, both included).
     Invoices are debits (bill amount on the bill date); payments are credits. */
  function statement(orders, payments, cid, from, to) {
    const inv = asArr(orders).filter(o => o.cid === cid && o.status === "billed" && o.bill && o.bill.date)
      .map(o => ({ date: o.bill.date, kind: "inv", ref: "Invoice " + (o.bill.no || ""), note: "Order " + (o.no || ""), debit: r2(o.bill.amount), credit: 0, orderId: o.id, due: o.bill.due || "" }));
    const pay = asArr(payments).filter(p => p.cid === cid && live(p) && p.date)
      .map(p => ({ date: p.date, kind: "pay", ref: "Payment" + (p.mode ? " · " + p.mode : ""), note: [p.ref, p.invNo ? "for " + p.invNo : ""].filter(Boolean).join(" "), debit: 0, credit: r2(p.amount), orderId: p.orderId || "" }));
    // same day: invoice first, then the payment against it
    const all = [...inv, ...pay].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === "inv" ? -1 : 1));
    const f = from || "0000-00-00", t = to || "9999-12-31";
    let opening = 0;
    for (const x of all) if (x.date < f) opening = r2(opening + x.debit - x.credit);
    let bal = opening, dr = 0, cr = 0; const rows = [];
    for (const x of all) {
      if (x.date < f || x.date > t) continue;
      bal = r2(bal + x.debit - x.credit); dr = r2(dr + x.debit); cr = r2(cr + x.credit);
      rows.push({ ...x, balance: bal });
    }
    return { cid, from: from || "", to: to || "", opening, rows, totalDebit: dr, totalCredit: cr, closing: bal };
  }

  /* Ageing of what is still unpaid, by days past the due date, as on a date. */
  const BUCKETS = [["notdue", "Not due yet"], ["d30", "1–30 days"], ["d60", "31–60 days"], ["d90", "61–90 days"], ["d90p", "Over 90 days"]];
  function ageing(orders, payments, cid, asOf) {
    const out = { notdue: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0 };
    const pays = asArr(payments).filter(live);
    for (const o of asArr(orders)) {
      if ((cid && o.cid !== cid) || o.status !== "billed" || !o.bill) continue;
      const paid = pays.filter(p => p.orderId === o.id).reduce((n, p) => n + (+p.amount || 0), 0);
      const bal = r2((+o.bill.amount || 0) - paid); if (bal <= 0.5) continue;
      const late = o.bill.due ? Math.round((Date.parse(asOf) - Date.parse(o.bill.due)) / 864e5) : 0;
      const k = late <= 0 ? "notdue" : late <= 30 ? "d30" : late <= 60 ? "d60" : late <= 90 ? "d90" : "d90p";
      out[k] = r2(out[k] + bal); out.total = r2(out.total + bal);
    }
    return out;
  }

  /* GST summary of billed orders whose bill date falls in the month (YYYY-MM).
     isIgst(customer) says whether the customer is outside Tamil Nadu. The rate split is the
     order's totals.byRate, scaled to the bill amount when DHH billed a different amount. */
  function gstSummary(orders, customers, month, isIgst) {
    const igstOf = isIgst || (c => !!(c && c.igst));
    const by = {}, invoices = [];
    for (const o of asArr(orders)) {
      if (o.status !== "billed" || !o.bill || !(o.bill.date || "").startsWith(month)) continue;
      const t = o.totals || {}; const c = (customers || {})[o.cid] || {}; const ig = igstOf(c);
      const rates = t.byRate && t.byRate.length ? t.byRate : [{ rate: 0, taxable: +t.taxable || 0, gst: +t.gst || 0 }];
      const grand = +t.grand || 0, billAmt = +o.bill.amount || grand;
      const k = grand > 0 ? billAmt / grand : 1;
      let tx = 0, gs = 0;
      for (const b of rates) {
        const taxable = r2(b.taxable * k), gst = r2(b.gst * k);
        const half = r2(gst / 2);
        const row = by[b.rate] = by[b.rate] || { rate: +b.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, invoices: 0 };
        row.taxable = r2(row.taxable + taxable); row.gst = r2(row.gst + gst); row.invoices++;
        if (ig) row.igst = r2(row.igst + gst); else { row.cgst = r2(row.cgst + half); row.sgst = r2(row.sgst + r2(gst - half)); }
        tx += taxable; gs += gst;
      }
      invoices.push({ id: o.id, no: o.bill.no || "", date: o.bill.date, cid: o.cid, customer: c.name || "", igst: ig, taxable: r2(tx), gst: r2(gs), amount: r2(billAmt) });
    }
    const rows = Object.values(by).sort((a, b) => a.rate - b.rate);
    const sum = f => r2(rows.reduce((n, x) => n + x[f], 0));
    invoices.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
    return { month, rows, invoices, total: { taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"), gst: sum("gst"), amount: r2(invoices.reduce((n, x) => n + x.amount, 0)) } };
  }

  const monthStart = d => d.slice(0, 7) + "-01";
  const fyStart = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return (m >= 4 ? y : y - 1) + "-04-01"; };

  /* "Order again": the past order's products that are still in the catalog, merged into the cart. */
  function reorderInto(cartItems, order, catalogItems) {
    const has = new Set((catalogItems || []).map(i => i.mat)); const next = (cartItems || []).map(i => ({ ...i })); const added = [], missing = [];
    for (const l of (order && order.lines) || []) {
      const q = Math.max(1, Math.round(+l.qty || 1));
      if (!l.mat || !has.has(l.mat)) { missing.push(l.desc || l.mat || ""); continue; }
      const ex = next.find(i => i.mat === l.mat); if (ex) ex.qty += q; else next.push({ mat: l.mat, qty: q }); added.push(l.mat);
    }
    return { items: next, added, missing };
  }
  /* WhatsApp text to a customer about their order (status / bill / payment due). */
  function orderWaText(o, custName, kind, fmt, money) {
    const no = o.no || o.id || ""; const b = o.bill || {};
    const head = `Dear ${custName || "Customer"},`;
    const body = {
      confirmed: `Your D Shop order ${no} is confirmed. We'll let you know when it is dispatched.`,
      dispatched: `Your order ${no} has been dispatched${o.dispatch && o.dispatch.no ? ` (challan ${o.dispatch.no}${o.dispatch.via ? ", " + o.dispatch.via : ""})` : ""}.`,
      delivered: `Your order ${no} has been delivered. Thank you!`,
      billed: `Invoice ${b.no || ""} for your order ${no} is ready: ${money(b.amount)}, due on ${fmt(b.due)}.`,
      due: `A gentle reminder: invoice ${b.no || ""} (order ${no}) has ${money(o._balance != null ? o._balance : b.amount)} pending, due on ${fmt(b.due)}. Kindly arrange the payment.`,
    }[kind] || `Update on your order ${no}.`;
    return `${head}\n\n${body}\n\nYou can see the details in the D Shop app.\n– Dr. Han Health Care`;
  }
  const waPhone = p => { const d = String(p || "").replace(/\D/g, ""); return d.length === 10 ? "91" + d : d.length === 12 && d.startsWith("91") ? d : ""; };

  const api = { statement, ageing, gstSummary, reorderInto, orderWaText, waPhone, BUCKETS, monthStart, fyStart, r2 };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------------- screens (browser only) ---------------- */
  const st = { from: "", to: "", month: "" };
  const S = () => root.DS;

  function statementHtml(cid, custName, back) {
    const { esc, inr, fmtDate, today, letterhead, D } = S(); const A = root.DSAdmin && root.DSAdmin.A;
    const orders = A && D.role === "admin" ? A.orders : D.orders, payments = A && D.role === "admin" ? A.payments : D.payments;
    const to = st.to || today(), from = st.from || fyStart(to);
    const s = statement(orders, payments, cid, from, to), ag = ageing(orders, payments, cid, to);
    const amt = (n, cls) => n ? `<span class="${cls || ""}">${inr(n)}</span>` : "";
    const balTxt = n => n > 0.5 ? `${inr(n)} Dr` : n < -0.5 ? `${inr(-n)} Cr` : inr(0);
    return `<div class="stack" style="max-width:900px;gap:14px">
      <div class="row between wrap noprint" style="gap:8px"><a href="${back}" class="row small strong" style="gap:4px">${S().ico("back", 18)}Back</a>
        <div class="row wrap" style="gap:8px;align-items:flex-end">
          <label class="field tiny">From<input class="inp sm" type="date" data-ledger="from" value="${esc(from)}"></label>
          <label class="field tiny">To<input class="inp sm" type="date" data-ledger="to" value="${esc(to)}"></label>
          <button class="btn sm ghost" data-ledgerq="fy">This year</button><button class="btn sm ghost" data-ledgerq="month">This month</button>
          <button class="btn sm primary" data-print>Print / save as PDF</button></div></div>
      ${letterhead("Statement of account", `${esc(custName)}<br>${fmtDate(from)} to ${fmtDate(to)}`)}
      <div class="card pad grid two ledger-kpi">
        <div class="kpi"><span class="tiny muted">Opening balance</span><b>${balTxt(s.opening)}</b></div>
        <div class="kpi"><span class="tiny muted">Invoices (Dr)</span><b>${inr(s.totalDebit)}</b></div>
        <div class="kpi"><span class="tiny muted">Payments (Cr)</span><b class="good">${inr(s.totalCredit)}</b></div>
        <div class="kpi"><span class="tiny muted">Closing balance</span><b class="${s.closing > 0.5 ? "warnc" : ""}">${balTxt(s.closing)}</b></div></div>
      <div class="card scrollx"><table class="tbl ledger"><thead><tr><th>Date</th><th>Particulars</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>
        <tr class="muted"><td style="white-space:nowrap">${fmtDate(from)}</td><td><i>Opening balance</i></td><td></td><td></td><td class="num">${balTxt(s.opening)}</td></tr>
        ${s.rows.length ? s.rows.map(x => `<tr><td style="white-space:nowrap">${fmtDate(x.date)}</td><td><b>${esc(x.ref)}</b>${x.note ? `<div class="tiny muted">${esc(x.note)}${x.kind === "inv" && x.due ? ` · due ${fmtDate(x.due)}` : ""}</div>` : ""}</td>
          <td class="num">${amt(x.debit)}</td><td class="num">${amt(x.credit, "good")}</td><td class="num">${balTxt(x.balance)}</td></tr>`).join("") : `<tr><td colspan="5" class="empty">No invoices or payments in these dates.</td></tr>`}
        <tr class="ledger-total"><td></td><td><b>Total / closing balance</b></td><td class="num"><b>${inr(s.totalDebit)}</b></td><td class="num"><b>${inr(s.totalCredit)}</b></td><td class="num"><b>${balTxt(s.closing)}</b></td></tr>
      </tbody></table></div>
      <h2 style="font-size:16px">Unpaid by age (as on ${fmtDate(to)})</h2>
      <div class="card scrollx"><table class="tbl"><thead><tr>${BUCKETS.map(b => `<th class="num">${b[1]}</th>`).join("")}<th class="num">Total due</th></tr></thead>
        <tbody><tr>${BUCKETS.map(b => `<td class="num ${b[0] !== "notdue" && ag[b[0]] ? "warnc" : ""}">${ag[b[0]] ? inr(ag[b[0]]) : "—"}</td>`).join("")}<td class="num"><b>${inr(ag.total)}</b></td></tr></tbody></table></div>
      <div class="tiny muted">Dr = amount you owe DHH · Cr = paid in advance. Payments still being checked by DHH are not shown until accepted. This is a computer-made statement.</div></div>`;
  }

  function gstHtml() {
    const { esc, inr, fmtDate, today, letterhead } = S(); const A = root.DSAdmin.A;
    const month = st.month || today().slice(0, 7);
    const g = gstSummary(A.orders, A.customers, month);
    const name = cid => (A.customers[cid] || {}).name || "(removed customer)";
    const [yy, mm] = month.split("-"); const label = new Date(+yy, +mm - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" });
    return `<div class="stack" style="gap:14px">
      <div class="row between wrap noprint" style="gap:8px"><h1 class="display" style="font-size:24px">GST summary</h1>
        <div class="row wrap" style="gap:8px;align-items:flex-end"><label class="field tiny">Month<input class="inp sm" type="month" data-ledger="month" value="${esc(month)}"></label>
          <button class="btn sm ghost" data-gstx>Excel</button><button class="btn sm primary" data-print>Print / PDF</button></div></div>
      ${letterhead("GST summary – sales", `${esc(label)}<br>GSTIN ${esc(S().COMPANY.gstin)}`)}
      <div class="card pad grid two ledger-kpi">
        <div class="kpi"><span class="tiny muted">Invoices</span><b>${g.invoices.length}</b></div>
        <div class="kpi"><span class="tiny muted">Taxable value</span><b>${inr(g.total.taxable)}</b></div>
        <div class="kpi"><span class="tiny muted">Total GST</span><b>${inr(g.total.gst)}</b></div>
        <div class="kpi"><span class="tiny muted">Invoice value</span><b>${inr(g.total.amount)}</b></div></div>
      <h2 style="font-size:16px">By GST rate</h2>
      <div class="card scrollx"><table class="tbl"><thead><tr><th>GST rate</th><th class="num">Invoices</th><th class="num">Taxable value</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total GST</th></tr></thead><tbody>
        ${g.rows.length ? g.rows.map(x => `<tr><td><b>${x.rate}%</b></td><td class="num">${x.invoices}</td><td class="num">${inr(x.taxable)}</td><td class="num">${inr(x.cgst)}</td><td class="num">${inr(x.sgst)}</td><td class="num">${inr(x.igst)}</td><td class="num"><b>${inr(x.gst)}</b></td></tr>`).join("") : `<tr><td colspan="7" class="empty">No invoices billed in ${esc(label)}.</td></tr>`}
        ${g.rows.length ? `<tr class="ledger-total"><td><b>Total</b></td><td></td><td class="num"><b>${inr(g.total.taxable)}</b></td><td class="num"><b>${inr(g.total.cgst)}</b></td><td class="num"><b>${inr(g.total.sgst)}</b></td><td class="num"><b>${inr(g.total.igst)}</b></td><td class="num"><b>${inr(g.total.gst)}</b></td></tr>` : ""}
      </tbody></table></div>
      ${g.invoices.length ? `<h2 style="font-size:16px">Invoices</h2><div class="card scrollx"><table class="tbl"><thead><tr><th>Date</th><th>Invoice</th><th>Customer</th><th>Tax</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Invoice value</th></tr></thead><tbody>
        ${g.invoices.map(x => `<tr><td style="white-space:nowrap">${fmtDate(x.date)}</td><td>${esc(x.no)}</td><td>${esc(name(x.cid))}</td><td class="tiny">${x.igst ? "IGST" : "CGST+SGST"}</td><td class="num">${inr(x.taxable)}</td><td class="num">${inr(x.gst)}</td><td class="num">${inr(x.amount)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      <div class="tiny muted">From D Shop orders billed in this month (bill date). Customers marked “Outside Tamil Nadu” on the Customers page are shown under IGST; everyone else as CGST + SGST (half each). Match with the GST invoices in D Cart before filing.</div></div>`;
  }

  function gstExcel() {
    const XLSX = root.XLSX; if (!XLSX) return S().toast("The Excel writer didn't load. Check the internet connection.");
    const A = root.DSAdmin.A; const month = st.month || S().today().slice(0, 7);
    const g = gstSummary(A.orders, A.customers, month); const name = cid => (A.customers[cid] || {}).name || "";
    const wb = XLSX.utils.book_new();
    const rates = g.rows.map(x => ({ "GST %": x.rate, Invoices: x.invoices, "Taxable value": x.taxable, CGST: x.cgst, SGST: x.sgst, IGST: x.igst, "Total GST": x.gst }));
    rates.push({ "GST %": "Total", Invoices: "", "Taxable value": g.total.taxable, CGST: g.total.cgst, SGST: g.total.sgst, IGST: g.total.igst, "Total GST": g.total.gst });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rates), "By rate");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(g.invoices.map(x => ({ Date: x.date, Invoice: x.no, Customer: name(x.cid), Tax: x.igst ? "IGST" : "CGST+SGST", Taxable: x.taxable, GST: x.gst, "Invoice value": x.amount }))), "Invoices");
    XLSX.writeFile(wb, `DShop_GST_${month}.xlsx`);
  }

  if (root.document) {
    root.document.addEventListener("change", e => {
      const k = e.target.dataset && e.target.dataset.ledger; if (!k) return;
      st[k] = e.target.value; S().route();
    });
    root.document.addEventListener("click", e => {
      const q = e.target.closest && e.target.closest("[data-ledgerq],[data-gstx]"); if (!q) return;
      if (q.dataset.gstx !== undefined) return gstExcel();
      const t = S().today(); st.to = t; st.from = q.dataset.ledgerq === "fy" ? fyStart(t) : monthStart(t); S().route();
    });
  }
  root.DSLedger = { ...api, statementHtml, gstHtml, gstExcel, st };
})(typeof window !== "undefined" ? window : globalThis);
