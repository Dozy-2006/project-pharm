import { useState, useEffect, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Package, Clock, CheckCircle, Truck, XCircle, FileText, ChevronDown,
  ChevronUp, Loader2, RefreshCw, MapPin, ExternalLink
} from 'lucide-react'

const API = '/api'

const STATUS_META = {
  PLACED:               { label: 'Placed',        color: 'text-blue-600 bg-blue-50 border-blue-200' },
  PRESCRIPTION_PENDING: { label: 'Rx Pending',    color: 'text-orange-600 bg-orange-50 border-orange-200' },
  VERIFIED:             { label: 'Verified',      color: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
  PACKED:               { label: 'Packed',        color: 'text-purple-600 bg-purple-50 border-purple-200' },
  DISPATCHED:           { label: 'On the way',    color: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
  OUT_FOR_DELIVERY:     { label: 'Out for delivery', color: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
  DELIVERED:            { label: 'Delivered',     color: 'text-green-700 bg-green-50 border-green-200' },
  CANCELLED:            { label: 'Cancelled',     color: 'text-red-600 bg-red-50 border-red-200' },
  PAID:                 { label: 'Paid',          color: 'text-green-700 bg-green-50 border-green-200' },
}

const EVENT_ICONS = {
  PLACED: Package, PRESCRIPTION_PENDING: FileText, VERIFIED: CheckCircle,
  PACKED: Package, DISPATCHED: Truck, OUT_FOR_DELIVERY: Truck, DELIVERED: CheckCircle,
  CANCELLED: XCircle, PAID: CheckCircle,
}

// ── Swiggy-style live delivery card ────────────────────────────────────────────
function LiveDelivery({ orderId }) {
  const [track, setTrack] = useState(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      fetch(`${API}/delivery/${orderId}/track`, { headers: authHeaders() })
        .then(r => r.ok ? r.json() : null)
        .then(d => { if (alive && d) setTrack(d) })
        .catch(() => {})
    load()
    const t = setInterval(load, 15000)   // live refresh every 15s
    return () => { alive = false; clearInterval(t) }
  }, [orderId])

  if (!track || track.status !== 'OUT_FOR_DELIVERY') return null
  const loc = track.location
  return (
    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 mb-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="relative flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
        </span>
        <span className="text-sm font-bold text-emerald-800">Your order is on the way</span>
      </div>

      {track.agent && (
        <div className="flex items-center gap-3 bg-white rounded-lg px-3 py-2.5 mb-3">
          <div className="w-9 h-9 bg-emerald-100 rounded-full flex items-center justify-center">
            <Truck size={16} className="text-emerald-600" />
          </div>
          <div className="flex-1">
            <div className="text-sm font-semibold text-slate-800">{track.agent.name}</div>
            <div className="text-xs text-slate-400">{track.agent.vehicle} · {track.agent.phone}</div>
          </div>
          <a href={`tel:${track.agent.phone}`}
            className="text-xs font-semibold bg-emerald-600 text-white px-3 py-1.5 rounded-lg">
            Call
          </a>
        </div>
      )}

      {track.delivery_otp && (
        <div className="flex items-center justify-between bg-white border border-dashed border-emerald-300 rounded-lg px-4 py-2.5 mb-3">
          <span className="text-xs text-slate-500">Share this OTP with the rider at handover</span>
          <span className="font-mono font-bold text-lg tracking-[0.3em] text-emerald-700">{track.delivery_otp}</span>
        </div>
      )}

      {loc?.lat != null && (
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            Rider location updated {loc.updated_at ? new Date(loc.updated_at).toLocaleTimeString() : ''}
          </span>
          <a
            href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`}
            target="_blank" rel="noreferrer"
            className="flex items-center gap-1 font-semibold text-emerald-600 hover:underline"
          >
            <MapPin size={11} /> View on map
          </a>
        </div>
      )}
    </div>
  )
}

function authHeaders() {
  return { 'Authorization': `Bearer ${localStorage.getItem('ecom_token') || ''}` }
}

function StatusBadge({ status }) {
  const m = STATUS_META[status] || STATUS_META.PLACED
  return <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${m.color}`}>{m.label}</span>
}

function Timeline({ events }) {
  if (!events?.length) return null
  return (
    <div className="space-y-0">
      {events.map((e, i) => {
        const Icon = EVENT_ICONS[e.status] || Clock
        const last = i === events.length - 1
        return (
          <div key={i} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                last ? 'bg-green-600 text-white' : 'bg-green-100 text-green-600'
              }`}>
                <Icon size={13} />
              </div>
              {!last && <div className="w-px flex-1 bg-green-200 my-0.5" />}
            </div>
            <div className={`pb-4 ${last ? '' : ''}`}>
              <div className="text-sm font-semibold text-slate-800">{STATUS_META[e.status]?.label || e.status}</div>
              <div className="text-xs text-slate-500">{e.description}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {new Date(e.timestamp).toLocaleString()}{e.location ? ` · ${e.location}` : ''}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function OrderCard({ order, onCancel, busy }) {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  async function toggle() {
    if (!open && !detail) {
      setLoadingDetail(true)
      try {
        const res = await fetch(`${API}/orders/${order.id}`, { headers: authHeaders() })
        if (res.ok) setDetail(await res.json())
      } finally { setLoadingDetail(false) }
    }
    setOpen(o => !o)
  }

  const cancellable = !['DISPATCHED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].includes(order.status)
  const d = detail || order

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <button onClick={toggle} className="w-full px-5 py-4 flex items-center gap-3 hover:bg-slate-50 transition text-left">
        <div className="w-10 h-10 bg-green-50 rounded-xl flex items-center justify-center shrink-0">
          <Package size={18} className="text-green-600" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold text-slate-800 text-sm">{order.order_no}</span>
            <StatusBadge status={order.status} />
          </div>
          <div className="text-xs text-slate-400 mt-0.5">
            {order.placed_at ? new Date(order.placed_at).toLocaleString() : ''} · {order.items?.length || 0} item{(order.items?.length || 0) !== 1 ? 's' : ''}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-bold text-slate-800">₹{Number(order.total).toFixed(2)}</div>
          <div className="text-[10px] text-slate-400">{order.payment_method}</div>
        </div>
        {open ? <ChevronUp size={16} className="text-slate-400" /> : <ChevronDown size={16} className="text-slate-400" />}
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 py-4 bg-slate-50/50">
          <LiveDelivery orderId={order.id} />
          <div className="grid md:grid-cols-2 gap-6">
          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-3">Items</h3>
            <div className="space-y-2 mb-4">
              {(d.items || []).map((it, i) => (
                <div key={i} className="flex justify-between text-sm">
                  <span className="text-slate-700">
                    {it.medicine_name} <span className="text-slate-400 text-xs">× {it.quantity}</span>
                    {it.requires_prescription && <span className="ml-1 text-[9px] font-bold text-orange-500">Rx</span>}
                  </span>
                  <span className="text-slate-600">₹{Number(it.subtotal).toFixed(2)}</span>
                </div>
              ))}
              <div className="flex justify-between text-xs text-slate-400 border-t border-slate-200 pt-2">
                <span>Delivery</span><span>{Number(d.delivery_charge) === 0 ? 'FREE' : `₹${Number(d.delivery_charge).toFixed(2)}`}</span>
              </div>
            </div>

            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2 flex items-center gap-1">
              <MapPin size={11} /> Deliver to
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {d.delivery_name} · {d.delivery_phone}<br />
              {d.delivery_address}, {d.delivery_city} – {d.delivery_pincode}
            </p>

            <div className="flex gap-2 mt-4 flex-wrap">
              {order.tracking_url && (
                <a href={order.tracking_url} target="_blank" rel="noreferrer"
                  className="flex items-center gap-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-lg transition">
                  <Truck size={12} /> Track shipment <ExternalLink size={10} />
                </a>
              )}
              {cancellable && (
                <button onClick={() => onCancel(order.id)} disabled={busy}
                  className="flex items-center gap-1.5 text-xs font-semibold border border-red-200 text-red-500 hover:bg-red-50 px-3.5 py-2 rounded-lg transition disabled:opacity-50">
                  <XCircle size={12} /> Cancel order
                </button>
              )}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-3">Tracking</h3>
            {loadingDetail
              ? <Loader2 size={18} className="animate-spin text-green-500" />
              : <Timeline events={detail?.tracking_events} />}
          </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function OrdersPage() {
  const navigate = useNavigate()
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setLoading(true); setError('')
    fetch(`${API}/orders`, { headers: authHeaders() })
      .then(r => {
        if (r.status === 401) { navigate('/login?next=/orders', { replace: true }); throw new Error('auth') }
        return r.json()
      })
      .then(d => setOrders(Array.isArray(d) ? d : []))
      .catch(e => { if (e.message !== 'auth') setError('Could not load orders.') })
      .finally(() => setLoading(false))
  }, [navigate])

  useEffect(() => { load() }, [load])

  async function handleCancel(id) {
    if (!window.confirm('Cancel this order?')) return
    setBusy(true)
    try {
      const res = await fetch(`${API}/orders/${id}/cancel`, { method: 'POST', headers: authHeaders() })
      if (!res.ok) {
        const e = await res.json()
        throw new Error(e.detail || 'Cancel failed')
      }
      load()
    } catch (e) {
      alert(e.message)
    } finally { setBusy(false) }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <div className="flex items-center justify-between mb-5">
        <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2">
          <Package size={22} className="text-green-600" /> My Orders
        </h1>
        <button onClick={load} disabled={loading}
          className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 border border-slate-200 hover:border-slate-400 px-3 py-2 rounded-lg transition">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      {loading && !orders.length ? (
        <div className="flex justify-center py-16"><Loader2 size={26} className="animate-spin text-green-500" /></div>
      ) : !orders.length ? (
        <div className="bg-white rounded-2xl border border-slate-200 py-16 text-center">
          <Package size={36} className="mx-auto mb-3 text-slate-200" />
          <p className="text-sm text-slate-400 mb-4">No orders yet.</p>
          <Link to="/" className="text-green-600 text-sm font-semibold hover:underline">Start shopping</Link>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map(o => <OrderCard key={o.id} order={o} onCancel={handleCancel} busy={busy} />)}
        </div>
      )}
    </div>
  )
}
