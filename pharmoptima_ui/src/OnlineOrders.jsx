import React, { useState, useEffect, useCallback } from 'react';
import {
  ShoppingBag, RefreshCw, Package, Truck, CheckCircle, FileText,
  Phone, MapPin, Clock, AlertTriangle, XCircle, IndianRupee, Search
} from 'lucide-react';

const ECOM_API = 'http://localhost:8001/api';

// The e-com backend accepts the same staff JWT the ERP login issued —
// no shared admin key in frontend code anymore.
const headers = () => ({
  'Authorization': `Bearer ${localStorage.getItem('pharmoptima_token') || ''}`,
  'Content-Type': 'application/json',
});

const STATUS_STYLES = {
  PLACED:                { label: 'New Order',    bg: 'bg-blue-50',    text: 'text-blue-700',    border: 'border-blue-200' },
  PRESCRIPTION_PENDING:  { label: 'Rx Pending',   bg: 'bg-orange-50',  text: 'text-orange-700',  border: 'border-orange-200' },
  VERIFIED:              { label: 'Verified',     bg: 'bg-indigo-50',  text: 'text-indigo-700',  border: 'border-indigo-200' },
  PACKED:                { label: 'Packed',       bg: 'bg-purple-50',  text: 'text-purple-700',  border: 'border-purple-200' },
  DISPATCHED:            { label: 'Dispatched',   bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' },
  OUT_FOR_DELIVERY:      { label: 'Out for Delivery', bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' },
  DELIVERED:             { label: 'Delivered',    bg: 'bg-green-50',   text: 'text-green-700',   border: 'border-green-200' },
  CANCELLED:             { label: 'Cancelled',    bg: 'bg-red-50',     text: 'text-red-600',     border: 'border-red-200' },
};

function StatusBadge({ status }) {
  const s = STATUS_STYLES[status] || STATUS_STYLES.PLACED;
  return (
    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${s.bg} ${s.text} ${s.border}`}>
      {s.label}
    </span>
  );
}

function StatCard({ icon: Icon, label, value, accent }) {
  return (
    <div className="clay-card p-5 flex items-center gap-4">
      <div className={`w-11 h-11 rounded-lg flex items-center justify-center ${accent}`}>
        <Icon size={20} className="text-white" />
      </div>
      <div>
        <div className="text-2xl font-bold text-slate-800 leading-none">{value}</div>
        <div className="text-xs text-slate-500 mt-1">{label}</div>
      </div>
    </div>
  );
}

function OrderCard({ order, onAction, busy }) {
  const [expanded, setExpanded] = useState(false);
  const needsRx = order.items?.some(i => i.requires_prescription);

  return (
    <div className="clay-card overflow-hidden">
      {/* Header row */}
      <div
        className="px-5 py-4 flex flex-wrap items-center gap-3 cursor-pointer hover:bg-slate-50 transition-colors"
        onClick={() => setExpanded(e => !e)}
      >
        <div className="flex-1 min-w-[180px]">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800 font-mono text-sm">{order.order_no}</span>
            <StatusBadge status={order.status} />
            {needsRx && (
              <span className="text-[10px] font-bold bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded">Rx</span>
            )}
          </div>
          <div className="text-xs text-slate-400 mt-1 flex items-center gap-1">
            <Clock size={11} />
            {order.placed_at ? new Date(order.placed_at).toLocaleString() : '—'}
          </div>
        </div>

        <div className="text-right">
          <div className="font-bold text-slate-800 flex items-center justify-end gap-0.5">
            <IndianRupee size={13} />{Number(order.total).toFixed(2)}
          </div>
          <div className="text-xs text-slate-400">
            {order.payment_method} · {order.payment_status || 'UNPAID'}
          </div>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-100 px-5 py-4 space-y-4 bg-slate-50/50">
          {/* Delivery info */}
          <div className="grid sm:grid-cols-2 gap-3 text-sm">
            <div className="flex items-start gap-2 text-slate-600">
              <MapPin size={14} className="mt-0.5 text-slate-400 shrink-0" />
              <div>
                <div className="font-semibold text-slate-800">{order.delivery_name}</div>
                <div className="text-xs">{order.delivery_address}, {order.delivery_city} – {order.delivery_pincode}</div>
              </div>
            </div>
            <div className="flex items-center gap-2 text-slate-600 text-sm">
              <Phone size={14} className="text-slate-400" /> {order.delivery_phone}
            </div>
          </div>

          {/* Items */}
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400 uppercase tracking-wider">
                <th className="py-1.5">Item</th>
                <th className="py-1.5 text-center">Qty</th>
                <th className="py-1.5 text-right">Rate</th>
                <th className="py-1.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(order.items || []).map((it, i) => (
                <tr key={i}>
                  <td className="py-2 font-medium text-slate-700">
                    {it.medicine_name}
                    {it.requires_prescription && <span className="ml-1.5 text-[9px] font-bold text-orange-500">Rx</span>}
                  </td>
                  <td className="py-2 text-center text-slate-500">{it.quantity} {it.unit}</td>
                  <td className="py-2 text-right text-slate-500">₹{Number(it.rate).toFixed(2)}</td>
                  <td className="py-2 text-right font-semibold text-slate-700">₹{Number(it.subtotal).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex justify-between text-xs text-slate-500 pt-1 border-t border-slate-100">
            <span>Delivery: ₹{Number(order.delivery_charge).toFixed(2)}</span>
            <span className="font-bold text-slate-800">Total: ₹{Number(order.total).toFixed(2)}</span>
          </div>

          {/* Actions */}
          <div className="flex gap-2 flex-wrap pt-1">
            {(order.status === 'PLACED' || order.status === 'PRESCRIPTION_PENDING') && (
              <button
                onClick={() => onAction(order.id, 'verify')}
                disabled={busy}
                className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold px-4 py-2 rounded-lg transition disabled:opacity-50"
              >
                <CheckCircle size={13} /> Verify Order
              </button>
            )}
            {order.status === 'VERIFIED' && (
              <button
                onClick={() => onAction(order.id, 'pack')}
                disabled={busy}
                className="flex items-center gap-1.5 bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold px-4 py-2 rounded-lg transition disabled:opacity-50"
              >
                <Package size={13} /> Mark Packed
              </button>
            )}
            {order.status === 'PACKED' && (
              <button
                onClick={() => onAction(order.id, 'dispatch')}
                disabled={busy}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-4 py-2 rounded-lg transition disabled:opacity-50"
              >
                <Truck size={13} /> Assign Rider & Dispatch
              </button>
            )}
            {order.tracking_url && (
              <a
                href={order.tracking_url} target="_blank" rel="noreferrer"
                className="flex items-center gap-1.5 border border-slate-200 text-slate-600 text-xs font-semibold px-4 py-2 rounded-lg hover:border-slate-400 transition"
              >
                <Truck size={13} /> Track Shipment
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PrescriptionQueue() {
  const [pending, setPending] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetch(`${ECOM_API}/prescriptions/pharmacy/pending`, { headers: headers() })
      .then(r => r.json())
      .then(d => setPending(Array.isArray(d) ? d : []))
      .catch(() => setPending([]));
  }, []);

  useEffect(() => { load(); }, [load]);

  const act = async (id, action) => {
    setBusy(true);
    try {
      await fetch(`${ECOM_API}/prescriptions/pharmacy/${id}/${action}`, { method: 'POST', headers: headers() });
      load();
    } finally { setBusy(false); }
  };

  if (!pending.length) return null;

  return (
    <div className="clay-card p-5">
      <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-3 text-sm">
        <FileText size={16} className="text-orange-500" />
        Pending Prescriptions ({pending.length})
      </h3>
      <div className="space-y-2">
        {pending.map(rx => (
          <div key={rx.id} className="flex items-center justify-between bg-orange-50/60 border border-orange-100 rounded-lg px-4 py-2.5">
            <div className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Rx #{rx.id}</span>
              <span className="ml-2 text-slate-400">{new Date(rx.uploaded_at).toLocaleString()}</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => act(rx.id, 'verify')}
                disabled={busy}
                className="text-xs font-semibold bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded-lg transition disabled:opacity-50"
              >
                Verify
              </button>
              <button
                onClick={() => act(rx.id, 'reject')}
                disabled={busy}
                className="text-xs font-semibold border border-red-200 text-red-500 hover:bg-red-50 px-3 py-1.5 rounded-lg transition disabled:opacity-50"
              >
                Reject
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function OnlineOrders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    fetch(`${ECOM_API}/orders/pharmacy/queue`, { headers: headers() })
      .then(r => {
        if (r.status === 401 || r.status === 403) throw new Error('auth');
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(d => setOrders(Array.isArray(d) ? d : []))
      .catch(e => setError(e.message === 'auth'
        ? 'Session expired or not a pharmacy account — log in to the ERP again.'
        : 'Cannot reach e-commerce backend (port 8001). Is it running?'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // auto-refresh every 30s
    return () => clearInterval(t);
  }, [load]);

  const handleAction = async (orderId, action) => {
    setBusy(true);
    try {
      const res = await fetch(`${ECOM_API}/orders/pharmacy/${orderId}/${action}`, {
        method: 'POST', headers: headers(),
        ...(action === 'dispatch' ? { body: JSON.stringify({}) } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.error || '');
      if (action === 'dispatch' && data.agent) {
        alert(`🛵 Rider assigned: ${data.agent.name} (${data.agent.vehicle}, ${data.agent.phone})\n\nDelivery OTP: ${data.delivery_otp}\nThe customer sees this OTP in their app and shows it to the rider at handover.`);
      }
      load();
    } catch (e) {
      setError(e.message || `Action "${action}" failed. Try again.`);
    } finally { setBusy(false); }
  };

  const counts = {
    new:      orders.filter(o => o.status === 'PLACED' || o.status === 'PRESCRIPTION_PENDING').length,
    verified: orders.filter(o => o.status === 'VERIFIED').length,
    packed:   orders.filter(o => o.status === 'PACKED').length,
    revenue:  orders.reduce((s, o) => s + Number(o.total || 0), 0),
  };

  const visible = orders.filter(o => {
    if (filter !== 'ALL' && o.status !== filter) return false;
    if (search) {
      const q = search.toLowerCase();
      return o.order_no.toLowerCase().includes(q)
        || (o.delivery_name || '').toLowerCase().includes(q)
        || (o.delivery_phone || '').includes(q);
    }
    return true;
  });

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <ShoppingBag size={22} className="text-[var(--color-clay-primary)]" />
            Online Orders
          </h2>
          <p className="text-sm text-slate-500">E-commerce orders from your storefront — verify, pack and dispatch.</p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="clay-button px-4 py-2 text-sm flex items-center gap-2"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-600 text-sm px-4 py-3 rounded-lg">
          <AlertTriangle size={15} /> {error}
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={ShoppingBag} label="New Orders"      value={counts.new}      accent="bg-blue-500" />
        <StatCard icon={CheckCircle} label="Verified"        value={counts.verified} accent="bg-indigo-500" />
        <StatCard icon={Package}     label="Ready to Ship"   value={counts.packed}   accent="bg-purple-500" />
        <StatCard icon={IndianRupee} label="Queue Value"     value={`₹${counts.revenue.toFixed(0)}`} accent="bg-emerald-500" />
      </div>

      {/* Prescription queue */}
      <PrescriptionQueue />

      {/* Filter + search */}
      <div className="flex flex-wrap items-center gap-2">
        {['ALL', 'PLACED', 'PRESCRIPTION_PENDING', 'VERIFIED', 'PACKED'].map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`text-xs font-semibold px-3.5 py-1.5 rounded-full border transition ${
              filter === f
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
            }`}
          >
            {f === 'ALL' ? 'All' : (STATUS_STYLES[f]?.label || f)}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Order no, name, phone…"
            className="clay-input pl-8 pr-3 py-1.5 text-xs w-52"
          />
        </div>
      </div>

      {/* Orders */}
      {loading && !orders.length ? (
        <div className="text-center py-16 text-slate-400 text-sm">Loading orders…</div>
      ) : !visible.length ? (
        <div className="clay-card py-16 text-center text-slate-400">
          <ShoppingBag size={36} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">No online orders in this view.</p>
          <p className="text-xs mt-1">Orders placed on the storefront will appear here automatically.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map(o => (
            <OrderCard key={o.id} order={o} onAction={handleAction} busy={busy} />
          ))}
        </div>
      )}
    </div>
  );
}
