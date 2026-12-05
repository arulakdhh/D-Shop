const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../ledger.js");

const orders = {
  o1: { cid: "c1", no: "DS-1", status: "billed", bill: { no: "D01", date: "2026-10-05", amount: 11800, due: "2026-11-04" },
        totals: { taxable: 10000, gst: 1800, grand: 11800, byRate: [{ rate: 18, taxable: 10000, gst: 1800 }] } },
  o2: { cid: "c1", no: "DS-2", status: "billed", bill: { no: "D02", date: "2026-11-10", amount: 1680, due: "2026-12-10" },
        totals: { taxable: 1500, gst: 180, grand: 1680, byRate: [{ rate: 5, taxable: 500, gst: 25 }, { rate: 12, taxable: 1000, gst: 120 }, { rate: 18, taxable: 0, gst: 35 }] } },
  o3: { cid: "c2", no: "DS-3", status: "billed", bill: { no: "D03", date: "2026-11-20", amount: 1120, due: "2026-12-20" },
        totals: { taxable: 1000, gst: 120, grand: 1120, byRate: [{ rate: 12, taxable: 1000, gst: 120 }] } },
  o4: { cid: "c1", no: "DS-4", status: "sent", totals: { grand: 999 } },
};
const payments = {
  p1: { cid: "c1", orderId: "o1", amount: 5000, date: "2026-10-20", mode: "UPI", ref: "U1" },
  p2: { cid: "c1", orderId: "o1", amount: 999, date: "2026-11-01", status: "void" },
  p3: { cid: "c1", orderId: "o2", amount: 1680, date: "2026-11-10", mode: "NEFT" },
};

test("statement: running balance, invoices Dr, payments Cr, void ignored", () => {
  const s = L.statement(orders, payments, "c1", "", "");
  assert.deepEqual(s.rows.map(r => [r.date, r.kind, r.balance]), [
    ["2026-10-05", "inv", 11800], ["2026-10-20", "pay", 6800], ["2026-11-10", "inv", 8480], ["2026-11-10", "pay", 6800]]);
  assert.equal(s.totalDebit, 13480); assert.equal(s.totalCredit, 6680); assert.equal(s.closing, 6800); assert.equal(s.opening, 0);
});

test("statement: opening balance carries entries before the from date", () => {
  const s = L.statement(orders, payments, "c1", "2026-11-01", "2026-11-30");
  assert.equal(s.opening, 6800); assert.equal(s.rows.length, 2); assert.equal(s.closing, 6800);
  assert.equal(s.opening + s.totalDebit - s.totalCredit, s.closing);
});

test("statement: other customers and unbilled orders are not included", () => {
  const s = L.statement(orders, payments, "c2", "", "");
  assert.equal(s.rows.length, 1); assert.equal(s.closing, 1120);
});

test("ageing buckets by days past due", () => {
  const a = L.ageing(orders, payments, "c1", "2026-12-05");
  assert.equal(a.d60, 6800); assert.equal(a.d30, 0); assert.equal(a.total, 6800); assert.equal(a.notdue, 0);
  const b = L.ageing(orders, payments, null, "2027-03-01");
  assert.equal(b.d90p, 6800); assert.equal(b.d90, 1120); assert.equal(b.total, 7920);
});

test("GST summary: month filter, rate rows, CGST/SGST split and IGST", () => {
  const cust = { c1: { name: "A" }, c2: { name: "B", igst: true } };
  const g = L.gstSummary(orders, cust, "2026-11");
  assert.equal(g.invoices.length, 2);
  const r12 = g.rows.find(r => r.rate === 12);
  assert.equal(r12.taxable, 2000); assert.equal(r12.cgst, 60); assert.equal(r12.sgst, 60); assert.equal(r12.igst, 120); assert.equal(r12.gst, 240);
  assert.equal(g.total.gst, 300); assert.equal(g.total.cgst + g.total.sgst + g.total.igst, g.total.gst);
  assert.equal(g.total.amount, 2800);
  assert.equal(L.gstSummary(orders, cust, "2026-09").rows.length, 0);
});

test("GST summary scales to the billed amount when it differs from the order", () => {
  const o = { x: { cid: "c", status: "billed", bill: { no: "Z", date: "2026-12-01", amount: 5600 },
    totals: { grand: 11200, byRate: [{ rate: 12, taxable: 10000, gst: 1200 }] } } };
  const g = L.gstSummary(o, {}, "2026-12");
  assert.equal(g.rows[0].taxable, 5000); assert.equal(g.rows[0].gst, 600);
});

test("odd paise split keeps CGST + SGST equal to GST", () => {
  const o = { x: { cid: "c", status: "billed", bill: { no: "Z", date: "2026-12-01", amount: 105 },
    totals: { grand: 105, byRate: [{ rate: 5, taxable: 100.2, gst: 5.01 }] } } };
  const r = L.gstSummary(o, {}, "2026-12").rows[0];
  assert.equal(Math.round((r.cgst + r.sgst) * 100), 501);
});

test("financial year start", () => {
  assert.equal(L.fyStart("2026-12-05"), "2026-04-01"); assert.equal(L.fyStart("2027-02-10"), "2026-04-01"); assert.equal(L.monthStart("2026-12-05"), "2026-12-01");
});

test("Order again: products still in the catalog are added to the cart, others reported", () => {
  const r = L.reorderInto([{ mat: "A", qty: 1 }], { lines: [{ mat: "A", qty: 2, desc: "Plate" }, { mat: "B", qty: 1.4, desc: "Screw" }, { mat: "Z", qty: 1, desc: "Old kit" }] }, [{ mat: "A" }, { mat: "B" }]);
  assert.deepEqual(r.items, [{ mat: "A", qty: 3 }, { mat: "B", qty: 1 }]); assert.deepEqual(r.missing, ["Old kit"]); assert.equal(r.added.length, 2);
});

test("WhatsApp order updates and phone numbers", () => {
  const f = d => d, m = n => "Rs " + n;
  const o = { no: "DS-7", bill: { no: "D0100", amount: 1180, due: "2026-12-20" }, dispatch: { no: "DC1", via: "Courier" } };
  assert.match(L.orderWaText(o, "Apollo", "billed", f, m), /Invoice D0100 for your order DS-7 is ready: Rs 1180, due on 2026-12-20/);
  assert.match(L.orderWaText({ ...o, _balance: 500 }, "Apollo", "due", f, m), /Rs 500 pending/);
  assert.match(L.orderWaText(o, "Apollo", "dispatched", f, m), /challan DC1, Courier/);
  assert.equal(L.waPhone("98400 12345"), "919840012345"); assert.equal(L.waPhone("+91 98400-12345"), "919840012345"); assert.equal(L.waPhone("12345"), "");
});
