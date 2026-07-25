import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, ShoppingCart, Plus, Minus, Pill, AlertCircle,
  Loader2, CheckCircle, FileText, Truck, Shield, Clock
} from 'lucide-react'
import MedicineVisual from './MedicineVisual'

const API = '/api'

function InfoBadge({ icon: Icon, text, color = 'text-slate-500' }) {
  return (
    <div className={`flex items-center gap-1.5 text-xs ${color}`}>
      <Icon size={13} /> {text}
    </div>
  )
}

function StockBar({ qty }) {
  if (qty === null || qty === undefined) return null
  const pct = Math.min(100, (qty / 200) * 100)
  const color = qty === 0 ? 'bg-red-400' : qty < 20 ? 'bg-orange-400' : 'bg-green-500'
  const label = qty === 0 ? 'Out of stock' : qty < 20 ? `Only ${qty} left` : 'In stock'
  const labelColor = qty === 0 ? 'text-red-500' : qty < 20 ? 'text-orange-500' : 'text-green-600'

  return (
    <div className="space-y-1">
      <div className="flex justify-between items-center">
        <span className="text-xs text-slate-500">Stock</span>
        <span className={`text-xs font-medium ${labelColor}`}>{label}</span>
      </div>
      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function MedicineDetailPage({ onAddToCart }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [med, setMed]       = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]   = useState(null)
  const [qty, setQty]       = useState(1)
  const [added, setAdded]   = useState(false)

  useEffect(() => {
    setLoading(true)
    fetch(`${API}/catalog/medicine/${id}`)
      .then(r => {
        if (!r.ok) throw new Error('Not found')
        return r.json()
      })
      .then(data => setMed(data))
      .catch(() => setError('Medicine not found or unavailable.'))
      .finally(() => setLoading(false))
  }, [id])

  function handleAdd() {
    if (!med) return
    for (let i = 0; i < qty; i++) onAddToCart(med)
    setAdded(true)
    setTimeout(() => setAdded(false), 2000)
  }

  if (loading) return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <Loader2 size={32} className="text-green-500 animate-spin" />
    </div>
  )

  if (error || !med) return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-slate-500">
      <AlertCircle size={40} className="text-red-400" />
      <p>{error || 'Something went wrong.'}</p>
      <button onClick={() => navigate(-1)} className="text-green-600 text-sm hover:underline">Go back</button>
    </div>
  )

  const price    = Number(med.sell_price ?? med.mrp ?? 0)
  const mrp      = Number(med.mrp ?? 0)
  const discount = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0
  const inStock  = (med.available_qty ?? 1) > 0

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Back */}
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1.5 text-slate-500 hover:text-slate-800 text-sm mb-6 transition"
      >
        <ArrowLeft size={16} /> Back
      </button>

      <div className="grid md:grid-cols-2 gap-8">
        {/* Left – product visual panel */}
        <div className="relative rounded-2xl overflow-hidden min-h-[280px] border border-slate-100 shadow-sm">
          <MedicineVisual name={med.name} size="hero" />
          <div className="absolute top-3 left-3 right-3 flex flex-wrap gap-2 justify-start">
            {med.requires_prescription && (
              <span className="bg-white/90 backdrop-blur text-orange-600 text-xs font-semibold px-3 py-1 rounded-full flex items-center gap-1 shadow-sm">
                <FileText size={11} /> Prescription Required
              </span>
            )}
            {discount > 0 && (
              <span className="bg-green-600 text-white text-xs font-bold px-3 py-1 rounded-full shadow-sm">
                {discount}% OFF
              </span>
            )}
            {!inStock && (
              <span className="bg-white/90 text-red-600 text-xs font-semibold px-3 py-1 rounded-full shadow-sm">Out of Stock</span>
            )}
          </div>
        </div>

        {/* Right – details */}
        <div className="flex flex-col gap-4">
          {/* Category */}
          {med.category && (
            <span className="text-xs text-green-600 font-medium uppercase tracking-wide">{med.category}</span>
          )}

          {/* Name */}
          <h1 className="text-2xl font-bold text-slate-800 leading-snug">{med.name}</h1>

          {/* Composition */}
          {med.composition && (
            <p className="text-sm text-slate-500">{med.composition}</p>
          )}

          {/* Price */}
          <div className="flex items-baseline gap-3">
            <span className="text-3xl font-bold text-green-700">₹{(price * qty).toFixed(2)}</span>
            {discount > 0 && (
              <>
                <span className="text-slate-400 line-through text-lg">₹{(mrp * qty).toFixed(2)}</span>
                <span className="text-green-600 text-sm font-medium">Save ₹{((mrp - price) * qty).toFixed(2)}</span>
              </>
            )}
          </div>

          {/* Stock bar */}
          <StockBar qty={med.available_qty} />

          {/* Qty selector */}
          {inStock && (
            <div className="flex items-center gap-4">
              <span className="text-sm text-slate-600 font-medium">Quantity</span>
              <div className="flex items-center gap-2 bg-slate-100 rounded-xl px-2 py-1">
                <button
                  onClick={() => setQty(q => Math.max(1, q - 1))}
                  className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-white transition text-slate-600"
                >
                  <Minus size={14} />
                </button>
                <span className="w-8 text-center font-semibold text-slate-800">{qty}</span>
                <button
                  onClick={() => setQty(q => Math.min(med.available_qty ?? 99, q + 1))}
                  className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-white transition text-slate-600"
                >
                  <Plus size={14} />
                </button>
              </div>
              <span className="text-xs text-slate-400">
                {med.pack_size ? `Pack: ${med.pack_size}` : ''}
              </span>
            </div>
          )}

          {/* Add to cart button */}
          <button
            onClick={handleAdd}
            disabled={!inStock}
            className={`flex items-center justify-center gap-2 w-full py-3.5 rounded-xl font-semibold text-sm transition ${
              !inStock
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : added
                  ? 'bg-emerald-500 text-white'
                  : 'bg-green-600 hover:bg-green-700 text-white'
            }`}
          >
            {added
              ? <><CheckCircle size={18} /> Added to Cart!</>
              : <><ShoppingCart size={18} /> {inStock ? 'Add to Cart' : 'Out of Stock'}</>
            }
          </button>

          {/* Trust badges */}
          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="bg-slate-50 rounded-xl p-3 flex flex-col items-center gap-1 text-center">
              <Truck size={18} className="text-green-600" />
              <span className="text-xs text-slate-600 font-medium">Free delivery</span>
              <span className="text-[10px] text-slate-400">Orders ₹500+</span>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 flex flex-col items-center gap-1 text-center">
              <Shield size={18} className="text-green-600" />
              <span className="text-xs text-slate-600 font-medium">Genuine</span>
              <span className="text-[10px] text-slate-400">Licensed pharmacy</span>
            </div>
            <div className="bg-slate-50 rounded-xl p-3 flex flex-col items-center gap-1 text-center">
              <Clock size={18} className="text-green-600" />
              <span className="text-xs text-slate-600 font-medium">Same-day</span>
              <span className="text-[10px] text-slate-400">Order by 2 PM</span>
            </div>
          </div>
        </div>
      </div>

      {/* Details table */}
      <div className="mt-8 bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-800">Product Details</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {[
            ['Name',          med.name],
            ['Composition',   med.composition],
            ['Category',      med.category],
            ['Pack Size',     med.pack_size],
            ['MRP',           mrp ? `₹${mrp.toFixed(2)}` : null],
            ['Selling Price', price ? `₹${price.toFixed(2)}` : null],
            ['GST',           med.gst_pct != null ? `${med.gst_pct}%` : null],
            ['Batch No.',     med.batch_id || med.batch_no],
            ['Expiry',        med.expiry_date],
            ['Manufacturer',  med.manufacturer_name],
          ].filter(([, v]) => v).map(([label, value]) => (
            <div key={label} className="grid grid-cols-2 px-5 py-3">
              <span className="text-xs text-slate-500">{label}</span>
              <span className="text-xs text-slate-800 font-medium">{value}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Prescription notice */}
      {med.requires_prescription && (
        <div className="mt-4 bg-orange-50 border border-orange-200 rounded-xl px-5 py-4 flex gap-3">
          <FileText size={18} className="text-orange-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-orange-700">Prescription required</p>
            <p className="text-xs text-orange-600 mt-0.5">
              This medicine requires a valid doctor's prescription. You can upload it during checkout or from the Prescriptions section.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
