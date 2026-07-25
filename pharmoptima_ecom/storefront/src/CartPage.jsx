import { useNavigate, Link } from 'react-router-dom'
import { ShoppingCart, Plus, Minus, Trash2, FileText, Truck, ArrowRight, Pill } from 'lucide-react'
import MedicineVisual from './MedicineVisual'

const FREE_DELIVERY_ABOVE = 500
const DELIVERY_CHARGE = 40

export default function CartPage({ cart, onUpdateQty, onRemove, isLoggedIn }) {
  const navigate = useNavigate()

  const subtotal = cart.reduce((s, i) => s + (Number(i.sell_price ?? i.mrp ?? 0) * i.qty), 0)
  const mrpTotal = cart.reduce((s, i) => s + (Number(i.mrp ?? i.sell_price ?? 0) * i.qty), 0)
  const savings = Math.max(0, mrpTotal - subtotal)
  const delivery = subtotal === 0 ? 0 : subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_CHARGE
  const total = subtotal + delivery
  const needsRx = cart.some(i => i.requires_prescription)
  const toFreeDelivery = FREE_DELIVERY_ABOVE - subtotal

  if (!cart.length) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-4">
        <div className="bg-white rounded-2xl shadow p-10 max-w-md w-full">
          <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <ShoppingCart className="text-slate-300" size={30} />
          </div>
          <h2 className="text-xl font-bold text-slate-800 mb-2">Your cart is empty</h2>
          <p className="text-slate-500 text-sm mb-6">Search for medicines and add them to your cart.</p>
          <Link to="/" className="inline-block bg-green-600 hover:bg-green-700 text-white font-semibold text-sm px-6 py-3 rounded-xl transition">
            Browse medicines
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <h1 className="text-xl font-bold text-slate-800 mb-5 flex items-center gap-2">
        <ShoppingCart size={22} className="text-green-600" />
        Cart <span className="text-slate-400 font-normal text-base">({cart.length} item{cart.length !== 1 ? 's' : ''})</span>
      </h1>

      <div className="grid md:grid-cols-3 gap-6 items-start">
        {/* Items */}
        <div className="md:col-span-2 space-y-3">
          {toFreeDelivery > 0 && (
            <div className="bg-amber-50 border border-amber-200 text-amber-700 text-xs px-4 py-2.5 rounded-xl flex items-center gap-2">
              <Truck size={14} />
              Add ₹{toFreeDelivery.toFixed(0)} more for <b>free delivery</b>
            </div>
          )}

          {cart.map(item => {
            const price = Number(item.sell_price ?? item.mrp ?? 0)
            const mrp = Number(item.mrp ?? 0)
            return (
              <div key={item.id} className="bg-white rounded-xl border border-slate-200 p-4 flex gap-4">
                <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 border border-slate-100">
                  <MedicineVisual name={item.name} size="mini" />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-slate-800 text-sm leading-snug">{item.name}</h3>
                      {item.composition && <p className="text-xs text-slate-400 line-clamp-1">{item.composition}</p>}
                      {item.requires_prescription && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded mt-1">
                          <FileText size={9} /> Rx required
                        </span>
                      )}
                    </div>
                    <button onClick={() => onRemove(item.id)} className="text-slate-300 hover:text-red-500 transition shrink-0" title="Remove">
                      <Trash2 size={16} />
                    </button>
                  </div>

                  <div className="flex items-end justify-between mt-3">
                    <div className="flex items-center gap-2 bg-slate-100 rounded-lg px-1.5 py-1">
                      <button onClick={() => onUpdateQty(item.id, item.qty - 1)} className="w-6 h-6 flex items-center justify-center rounded hover:bg-white text-slate-600 transition">
                        <Minus size={12} />
                      </button>
                      <span className="w-6 text-center text-sm font-semibold text-slate-800">{item.qty}</span>
                      <button onClick={() => onUpdateQty(item.id, item.qty + 1)} className="w-6 h-6 flex items-center justify-center rounded hover:bg-white text-slate-600 transition">
                        <Plus size={12} />
                      </button>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-slate-800">₹{(price * item.qty).toFixed(2)}</span>
                      {mrp > price && (
                        <span className="ml-1.5 text-xs text-slate-400 line-through">₹{(mrp * item.qty).toFixed(2)}</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Summary */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sticky top-20">
          <h2 className="font-bold text-slate-800 text-sm uppercase tracking-wide mb-4">Bill Summary</h2>
          <div className="space-y-2.5 text-sm border-b border-slate-100 pb-4 mb-4">
            <div className="flex justify-between text-slate-600">
              <span>Item total</span><span>₹{subtotal.toFixed(2)}</span>
            </div>
            {savings > 0 && (
              <div className="flex justify-between text-green-600">
                <span>You save</span><span>− ₹{savings.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>Delivery</span>
              <span>{delivery === 0 ? <span className="text-green-600 font-semibold">FREE</span> : `₹${delivery.toFixed(2)}`}</span>
            </div>
          </div>
          <div className="flex justify-between items-baseline mb-5">
            <span className="font-bold text-slate-800">To pay</span>
            <span className="text-2xl font-bold text-green-700">₹{total.toFixed(2)}</span>
          </div>

          {needsRx && (
            <div className="bg-orange-50 border border-orange-200 text-orange-700 text-xs px-3 py-2.5 rounded-lg mb-4 flex gap-2">
              <FileText size={13} className="shrink-0 mt-0.5" />
              Some items need a prescription — you'll upload it at checkout.
            </div>
          )}

          <button
            onClick={() => navigate(isLoggedIn ? '/checkout' : '/login?next=/checkout')}
            className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white font-semibold text-sm py-3.5 rounded-xl transition"
          >
            {isLoggedIn ? 'Proceed to Checkout' : 'Login to Checkout'} <ArrowRight size={16} />
          </button>
          <Link to="/" className="block text-center text-xs text-green-600 hover:underline mt-3">
            + Add more items
          </Link>
        </div>
      </div>
    </div>
  )
}
