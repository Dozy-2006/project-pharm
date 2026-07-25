import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import {
  MapPin, Phone, User, CreditCard, Banknote, FileText, Loader2,
  CheckCircle, ShoppingCart, UploadCloud, X
} from 'lucide-react'

const API = '/api'
const FREE_DELIVERY_ABOVE = 500
const DELIVERY_CHARGE = 40

function authHeaders() {
  return { 'Authorization': `Bearer ${localStorage.getItem('ecom_token') || ''}` }
}

export default function CheckoutPage({ cart, patient, onOrderPlaced }) {
  const navigate = useNavigate()
  const needsRx = cart.some(i => i.requires_prescription)

  const [form, setForm] = useState({
    delivery_name: patient?.name || '',
    delivery_phone: patient?.phone || '',
    delivery_address: patient?.address_line1 || '',
    delivery_city: patient?.city || '',
    delivery_pincode: patient?.pincode || '',
    notes: '',
  })
  const [payment, setPayment] = useState('COD')
  const [rxFile, setRxFile] = useState(null)
  const [rxUploaded, setRxUploaded] = useState(null)  // {id}
  const [uploadingRx, setUploadingRx] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState('')
  const [placedOrder, setPlacedOrder] = useState(null)

  useEffect(() => {
    if (!localStorage.getItem('ecom_token')) navigate('/login?next=/checkout', { replace: true })
  }, [navigate])

  const subtotal = cart.reduce((s, i) => s + (Number(i.sell_price ?? i.mrp ?? 0) * i.qty), 0)
  const delivery = subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_CHARGE
  const total = subtotal + delivery

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))
  const formValid = form.delivery_name.trim() && /^\d{10}$/.test(form.delivery_phone.replace(/\D/g, '').slice(-10)) &&
    form.delivery_address.trim() && form.delivery_city.trim() && /^\d{6}$/.test(form.delivery_pincode.trim())

  async function uploadRx() {
    if (!rxFile) return null
    setUploadingRx(true); setError('')
    try {
      const fd = new FormData()
      fd.append('file', rxFile)
      const res = await fetch(`${API}/prescriptions/upload`, { method: 'POST', headers: authHeaders(), body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Prescription upload failed')
      setRxUploaded(data)
      return data
    } catch (e) {
      setError(e.message)
      return null
    } finally { setUploadingRx(false) }
  }

  async function placeOrder() {
    if (!formValid) { setError('Fill all delivery fields correctly (10-digit phone, 6-digit pincode).'); return }
    setPlacing(true); setError('')
    try {
      // Upload prescription first if attached and not yet uploaded
      let rx = rxUploaded
      if (needsRx && rxFile && !rx) {
        rx = await uploadRx()
        if (!rx && rxFile) { setPlacing(false); return }
      }

      const res = await fetch(`${API}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          items: cart.map(i => ({ medicine_id: i.id, quantity: i.qty, unit: 'strips' })),
          ...form,
          delivery_phone: form.delivery_phone.replace(/\D/g, '').slice(-10),
          payment_method: payment,
          prescription_id: rx?.id || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || data.error || 'Could not place order')

      // Cashfree checkout — mock sessions (dev, no keys) skip straight to success
      if (payment === 'ONLINE' && data.payment_session_id && !data.payment_mock) {
        await new Promise((resolve) => {
          const s = document.createElement('script')
          s.src = 'https://sdk.cashfree.com/js/v3/cashfree.js'
          s.onload = resolve; s.onerror = resolve
          document.body.appendChild(s)
        })
        if (window.Cashfree) {
          const cashfree = window.Cashfree({ mode: data.cashfree_env === 'production' ? 'production' : 'sandbox' })
          await cashfree.checkout({
            paymentSessionId: data.payment_session_id,
            redirectTarget: '_modal',
          })
          // Server-side verification is the source of truth
          await fetch(`${API}/orders/payment/confirm`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ order_id: data.id }),
          })
        }
      } else if (payment === 'ONLINE' && data.payment_mock) {
        // Dev mock: confirm immediately so the flow completes
        await fetch(`${API}/orders/payment/confirm`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ order_id: data.id }),
        })
      }

      setPlacedOrder(data)
      onOrderPlaced()
    } catch (e) {
      setError(e.message)
    } finally { setPlacing(false) }
  }

  // ── Success screen ──
  if (placedOrder) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] px-4">
        <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-8 w-full max-w-md text-center">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle size={32} className="text-green-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-800 mb-1">Order placed!</h1>
          <p className="font-mono text-green-700 font-bold text-lg mb-3">{placedOrder.order_no}</p>
          {placedOrder.status === 'PRESCRIPTION_PENDING' ? (
            <p className="text-xs text-orange-600 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2 mb-4">
              Your order is on hold until the pharmacist verifies your prescription.
            </p>
          ) : (
            <p className="text-sm text-slate-500 mb-4">
              The pharmacy will verify and pack your order shortly.
            </p>
          )}
          <div className="text-sm text-slate-600 bg-slate-50 rounded-xl p-4 mb-5 text-left">
            <div className="flex justify-between mb-1"><span>Items</span><span>{placedOrder.items?.length}</span></div>
            <div className="flex justify-between mb-1"><span>Payment</span><span>{placedOrder.payment_method}</span></div>
            <div className="flex justify-between font-bold text-slate-800"><span>Total</span><span>₹{Number(placedOrder.total).toFixed(2)}</span></div>
          </div>
          <div className="flex gap-3">
            <Link to="/orders" className="flex-1 bg-green-600 hover:bg-green-700 text-white font-semibold text-sm py-3 rounded-xl transition">
              Track order
            </Link>
            <Link to="/" className="flex-1 border border-slate-200 text-slate-600 font-semibold text-sm py-3 rounded-xl hover:border-slate-400 transition">
              Keep shopping
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (!cart.length) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-slate-400 gap-3">
        <ShoppingCart size={36} className="opacity-30" />
        <p className="text-sm">Nothing to checkout.</p>
        <Link to="/" className="text-green-600 text-sm hover:underline">Browse medicines</Link>
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <h1 className="text-xl font-bold text-slate-800 mb-5">Checkout</h1>
      <div className="grid md:grid-cols-3 gap-6 items-start">
        <div className="md:col-span-2 space-y-5">

          {/* Delivery address */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 className="font-bold text-slate-800 text-sm uppercase tracking-wide mb-4 flex items-center gap-2">
              <MapPin size={15} className="text-green-600" /> Delivery Address
            </h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field icon={User} placeholder="Full name" value={form.delivery_name} onChange={set('delivery_name')} />
              <Field icon={Phone} placeholder="Mobile number" value={form.delivery_phone} onChange={set('delivery_phone')} type="tel" />
              <div className="sm:col-span-2">
                <Field icon={MapPin} placeholder="House no, street, area" value={form.delivery_address} onChange={set('delivery_address')} />
              </div>
              <Field placeholder="City / Town (e.g. Eruvadi)" value={form.delivery_city} onChange={set('delivery_city')} />
              <Field placeholder="Pincode" value={form.delivery_pincode} onChange={set('delivery_pincode')} type="tel" maxLength={6} />
              <div className="sm:col-span-2">
                <Field placeholder="Delivery notes (optional)" value={form.notes} onChange={set('notes')} />
              </div>
            </div>
          </div>

          {/* Prescription */}
          {needsRx && (
            <div className="bg-white rounded-2xl border border-orange-200 p-5">
              <h2 className="font-bold text-slate-800 text-sm uppercase tracking-wide mb-1 flex items-center gap-2">
                <FileText size={15} className="text-orange-500" /> Prescription Required
              </h2>
              <p className="text-xs text-slate-400 mb-4">Some items in your cart need a valid doctor's prescription (JPG, PNG or PDF).</p>
              {rxUploaded ? (
                <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-700 text-sm px-4 py-3 rounded-xl">
                  <CheckCircle size={16} /> Prescription uploaded (Rx #{rxUploaded.id})
                </div>
              ) : rxFile ? (
                <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
                  <span className="text-sm text-slate-700 truncate">{rxFile.name}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button onClick={uploadRx} disabled={uploadingRx}
                      className="text-xs font-semibold bg-orange-500 hover:bg-orange-600 text-white px-3 py-1.5 rounded-lg transition disabled:opacity-50">
                      {uploadingRx ? 'Uploading…' : 'Upload now'}
                    </button>
                    <button onClick={() => setRxFile(null)} className="text-slate-400 hover:text-red-500"><X size={15} /></button>
                  </div>
                </div>
              ) : (
                <label className="flex flex-col items-center gap-2 border-2 border-dashed border-slate-200 hover:border-orange-300 rounded-xl py-6 cursor-pointer transition">
                  <UploadCloud size={22} className="text-slate-300" />
                  <span className="text-xs text-slate-400">Click to choose file — or skip and upload later (order stays on hold)</span>
                  <input type="file" accept=".jpg,.jpeg,.png,.pdf" className="hidden"
                    onChange={e => setRxFile(e.target.files?.[0] || null)} />
                </label>
              )}
            </div>
          )}

          {/* Payment */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 className="font-bold text-slate-800 text-sm uppercase tracking-wide mb-4 flex items-center gap-2">
              <CreditCard size={15} className="text-green-600" /> Payment Method
            </h2>
            <div className="grid sm:grid-cols-2 gap-3">
              {[
                { key: 'COD', label: 'Cash on Delivery', desc: 'Pay when your order arrives', icon: Banknote },
                { key: 'ONLINE', label: 'Pay Online', desc: 'UPI / Card / Netbanking via Cashfree', icon: CreditCard },
              ].map(({ key, label, desc, icon: Icon }) => (
                <button key={key} onClick={() => setPayment(key)}
                  className={`flex items-start gap-3 border rounded-xl p-4 text-left transition ${
                    payment === key ? 'border-green-500 bg-green-50 ring-2 ring-green-100' : 'border-slate-200 hover:border-slate-300'
                  }`}>
                  <Icon size={18} className={payment === key ? 'text-green-600' : 'text-slate-400'} />
                  <div>
                    <div className="font-semibold text-slate-800 text-sm">{label}</div>
                    <div className="text-xs text-slate-400">{desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Summary */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sticky top-20">
          <h2 className="font-bold text-slate-800 text-sm uppercase tracking-wide mb-4">Order Summary</h2>
          <div className="space-y-2 max-h-44 overflow-y-auto mb-4 pr-1">
            {cart.map(i => (
              <div key={i.id} className="flex justify-between text-xs text-slate-600">
                <span className="truncate mr-2">{i.name} × {i.qty}</span>
                <span className="shrink-0">₹{(Number(i.sell_price ?? i.mrp ?? 0) * i.qty).toFixed(2)}</span>
              </div>
            ))}
          </div>
          <div className="space-y-2 text-sm border-t border-slate-100 pt-3 mb-4">
            <div className="flex justify-between text-slate-600"><span>Subtotal</span><span>₹{subtotal.toFixed(2)}</span></div>
            <div className="flex justify-between text-slate-600">
              <span>Delivery</span>
              <span>{delivery === 0 ? <b className="text-green-600">FREE</b> : `₹${delivery.toFixed(2)}`}</span>
            </div>
            <div className="flex justify-between font-bold text-slate-800 text-base pt-1">
              <span>Total</span><span className="text-green-700">₹{total.toFixed(2)}</span>
            </div>
          </div>

          {error && <p className="text-red-500 text-xs mb-3">{error}</p>}

          <button
            onClick={placeOrder}
            disabled={placing || !formValid}
            className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
          >
            {placing ? <Loader2 size={16} className="animate-spin" /> : null}
            {payment === 'COD' ? `Place Order · ₹${total.toFixed(2)}` : `Pay ₹${total.toFixed(2)}`}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ icon: Icon, type = 'text', maxLength, ...props }) {
  return (
    <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-2.5 focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-100 transition">
      {Icon && <Icon size={14} className="text-slate-400 shrink-0" />}
      <input type={type} maxLength={maxLength} {...props}
        className="flex-1 outline-none text-sm text-slate-800 bg-transparent placeholder-slate-400" />
    </div>
  )
}
