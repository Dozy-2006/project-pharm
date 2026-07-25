import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Bike, Phone, MapPin, Navigation, CheckCircle, Loader2, RefreshCw,
  IndianRupee, LocateFixed, LogOut, PackageCheck, KeyRound
} from 'lucide-react'

const API = '/api'

/**
 * Rider phone page — /rider
 * No app needed: the rider opens this on their phone, logs in with an OTP
 * sent to their registered number, sees assigned deliveries, shares live GPS,
 * and completes handover with the customer's OTP.
 */
export default function RiderPage() {
  const [token, setToken] = useState(() => localStorage.getItem('rider_token') || '')
  const [data, setData] = useState(null)   // {agent, orders}
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sharing, setSharing] = useState(false)
  const [lastPing, setLastPing] = useState(null)
  const watchRef = useRef(null)
  const ordersRef = useRef([])

  const authHeaders = useCallback(() => ({
    'Authorization': `Bearer ${localStorage.getItem('rider_token') || ''}`,
    'Content-Type': 'application/json',
  }), [])

  function stopSharing() {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current)
    watchRef.current = null
    setSharing(false)
  }

  function logout() {
    stopSharing()
    localStorage.removeItem('rider_token')
    setToken(''); setData(null)
  }

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const res = await fetch(`${API}/delivery/rider/orders`, { headers: authHeaders() })
      if (res.status === 401) {           // token expired → back to login
        localStorage.removeItem('rider_token')
        setToken(''); setData(null)
        return
      }
      const d = await res.json()
      if (!res.ok) throw new Error(d.detail || 'Could not load deliveries')
      setData(d)
      ordersRef.current = d.orders
    } catch (e) {
      setError(e.message)
    } finally { setLoading(false) }
  }, [authHeaders])

  useEffect(() => {
    if (token) {
      load()
      const t = setInterval(load, 30000)
      return () => clearInterval(t)
    }
  }, [token, load])

  // ── Live GPS sharing ──
  function startSharing() {
    if (!navigator.geolocation) { setError('This phone does not support GPS'); return }
    setSharing(true)
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords
        for (const o of ordersRef.current) {
          fetch(`${API}/delivery/${o.id}/location`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ lat: latitude, lng: longitude }),
          }).catch(() => {})
        }
        setLastPing(new Date())
      },
      () => setError('Location permission denied — enable GPS to share your position'),
      { enableHighAccuracy: true, maximumAge: 10000 },
    )
  }
  useEffect(() => () => stopSharing(), [])

  async function completeDelivery(orderId, otp) {
    if (!otp || otp.length !== 4) { alert('Ask the customer for their 4-digit OTP'); return }
    try {
      const res = await fetch(`${API}/delivery/${orderId}/complete`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ otp }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.detail || 'Failed')
      alert(`✅ Delivered! Order ${d.order_no} completed.`)
      load()
    } catch (e) {
      alert(`⛔ ${e.message}`)
    }
  }

  if (!token) {
    return <RiderLogin onLogin={(t) => { localStorage.setItem('rider_token', t); setToken(t) }} />
  }

  return (
    <div className="max-w-md mx-auto px-4 py-5">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 bg-emerald-100 rounded-xl flex items-center justify-center">
            <Bike size={18} className="text-emerald-600" />
          </div>
          <div>
            <div className="font-bold text-slate-800 text-sm">{data?.agent?.name || 'Rider'}</div>
            <div className="text-[11px] text-slate-400">
              +91 {data?.agent?.phone || ''} · {data?.agent?.deliveries_done ?? 0} delivered
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="p-2 border border-slate-200 rounded-lg text-slate-500">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
          <button onClick={logout}
            className="p-2 border border-slate-200 rounded-lg text-slate-400 hover:text-red-500">
            <LogOut size={14} />
          </button>
        </div>
      </div>

      {/* GPS sharing toggle */}
      <button
        onClick={sharing ? stopSharing : startSharing}
        className={`w-full flex items-center justify-center gap-2 font-semibold text-sm py-3.5 rounded-xl mb-4 transition ${
          sharing ? 'bg-emerald-600 text-white' : 'bg-white border-2 border-emerald-500 text-emerald-600'
        }`}
      >
        <LocateFixed size={16} className={sharing ? 'animate-pulse' : ''} />
        {sharing
          ? `Sharing live location${lastPing ? ` · ${lastPing.toLocaleTimeString()}` : '…'}`
          : 'Start sharing my location'}
      </button>

      {error && <p className="text-red-500 text-xs mb-3 text-center">{error}</p>}

      {/* Deliveries */}
      {loading && !data ? (
        <div className="flex justify-center py-14"><Loader2 size={24} className="animate-spin text-emerald-500" /></div>
      ) : !data?.orders?.length ? (
        <div className="bg-white rounded-2xl border border-slate-200 py-14 text-center">
          <PackageCheck size={34} className="mx-auto mb-3 text-slate-200" />
          <p className="text-sm text-slate-400">No active deliveries.</p>
          <p className="text-xs text-slate-300 mt-1">New assignments appear here automatically.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {data.orders.map(o => <RiderOrderCard key={o.id} order={o} onComplete={completeDelivery} />)}
        </div>
      )}
    </div>
  )
}

// ── OTP login (two-step) ────────────────────────────────────────────────────────
function RiderLogin({ onLogin }) {
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [step, setStep] = useState('phone')       // phone | otp
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [devOtp, setDevOtp] = useState('')

  const cleanPhone = phone.replace(/\D/g, '').slice(-10)

  async function requestOtp() {
    setBusy(true); setError('')
    try {
      const res = await fetch(`${API}/delivery/rider/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleanPhone }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.detail || 'Could not send OTP')
      setDevOtp(d.otp_dev || '')
      setStep('otp')
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  async function verifyOtp() {
    setBusy(true); setError('')
    try {
      const res = await fetch(`${API}/delivery/rider/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleanPhone, otp: otp.trim() }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.detail || 'Verification failed')
      onLogin(d.token)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="flex items-center justify-center min-h-[70vh] px-4">
      <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-8 w-full max-w-sm text-center">
        <div className="w-14 h-14 bg-emerald-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <Bike size={26} className="text-emerald-600" />
        </div>
        <h1 className="text-lg font-bold text-slate-800 mb-1">Rider Login</h1>

        {step === 'phone' ? (
          <>
            <p className="text-xs text-slate-400 mb-6">We'll text an OTP to your registered number</p>
            <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-3 mb-4 focus-within:border-emerald-500 transition">
              <Phone size={16} className="text-slate-400" />
              <span className="text-slate-500 text-sm">+91</span>
              <input
                type="tel" value={phone} onChange={e => setPhone(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && cleanPhone.length === 10 && requestOtp()}
                placeholder="Rider phone" autoFocus
                className="flex-1 outline-none text-slate-800 font-semibold bg-transparent"
              />
            </div>
            <button
              onClick={requestOtp}
              disabled={cleanPhone.length !== 10 || busy}
              className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
            >
              {busy ? 'Sending…' : 'Send OTP'}
            </button>
          </>
        ) : (
          <>
            <p className="text-xs text-slate-400 mb-2">Enter the OTP sent to +91 {cleanPhone}</p>
            {devOtp && (
              <p className="text-[11px] text-amber-600 bg-amber-50 border border-amber-200 rounded-lg py-1.5 px-3 mb-3">
                Dev mode — OTP: <span className="font-mono font-bold">{devOtp}</span>
              </p>
            )}
            <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-3 mb-4 focus-within:border-emerald-500 transition">
              <KeyRound size={16} className="text-slate-400" />
              <input
                value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={e => e.key === 'Enter' && otp.length === 6 && verifyOtp()}
                inputMode="numeric" placeholder="6-digit OTP" autoFocus
                className="flex-1 outline-none text-slate-800 font-mono font-bold tracking-[0.3em] bg-transparent text-center"
              />
            </div>
            <button
              onClick={verifyOtp}
              disabled={otp.length !== 6 || busy}
              className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
            >
              {busy ? 'Verifying…' : 'Login'}
            </button>
            <button onClick={() => { setStep('phone'); setOtp(''); setError('') }}
              className="text-xs text-slate-400 mt-3 hover:text-slate-600">
              ← Different number
            </button>
          </>
        )}
        {error && <p className="text-red-500 text-xs mt-3">{error}</p>}
      </div>
    </div>
  )
}

function RiderOrderCard({ order, onComplete }) {
  const [otp, setOtp] = useState('')
  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <div className="bg-emerald-600 px-4 py-2.5 flex items-center justify-between">
        <span className="font-mono font-bold text-white text-sm">{order.order_no}</span>
        {order.collect_cash && (
          <span className="flex items-center gap-1 bg-white/20 text-white text-[11px] font-bold px-2.5 py-1 rounded-full">
            <IndianRupee size={11} /> COLLECT ₹{Number(order.total).toFixed(0)} CASH
          </span>
        )}
      </div>

      <div className="p-4 space-y-3">
        <div>
          <div className="font-semibold text-slate-800">{order.customer_name}</div>
          <div className="flex items-start gap-1.5 text-xs text-slate-500 mt-1">
            <MapPin size={12} className="mt-0.5 shrink-0 text-slate-400" />
            {order.address}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <a href={`tel:${order.customer_phone}`}
            className="flex items-center justify-center gap-1.5 border border-slate-200 text-slate-700 text-xs font-semibold py-2.5 rounded-xl">
            <Phone size={13} /> Call customer
          </a>
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(order.address)}`}
            target="_blank" rel="noreferrer"
            className="flex items-center justify-center gap-1.5 bg-blue-600 text-white text-xs font-semibold py-2.5 rounded-xl">
            <Navigation size={13} /> Navigate
          </a>
        </div>

        {/* OTP handover */}
        <div className="border-t border-slate-100 pt-3">
          <p className="text-[11px] text-slate-400 mb-2">Ask the customer for their 4-digit delivery OTP:</p>
          <div className="flex gap-2">
            <input
              value={otp}
              onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
              inputMode="numeric" placeholder="• • • •"
              className="flex-1 text-center font-mono font-bold text-xl tracking-[0.4em] border border-slate-200 rounded-xl py-2.5 outline-none focus:border-emerald-500"
            />
            <button
              onClick={() => onComplete(order.id, otp)}
              disabled={otp.length !== 4}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold px-5 rounded-xl transition"
            >
              <CheckCircle size={14} /> Delivered
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
