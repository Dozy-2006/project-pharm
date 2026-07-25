import { Routes, Route, Link, useNavigate } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { ShoppingCart, Search, User, Menu, X, Pill } from 'lucide-react'
import HomePageContent from './HomePage'
import MedicineDetailContent from './MedicineDetailPage'
import CartPageContent from './CartPage'
import LoginPageContent from './LoginPage'
import CheckoutPageContent from './CheckoutPage'
import OrdersPageContent from './OrdersPage'
import PrescriptionsPageContent from './PrescriptionsPage'
import ProfilePageContent from './ProfilePage'
import RiderPage from './RiderPage'

// ── Navbar ─────────────────────────────────────────────────────────────────────
function Navbar({ cartCount, isLoggedIn, onLogout }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const navigate = useNavigate()

  return (
    <nav className="bg-white border-b border-slate-200 sticky top-0 z-50 shadow-sm">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center gap-4">
        <Link to="/" className="flex items-center gap-2 font-bold text-green-600 text-lg shrink-0">
          <Pill size={22} />
          <span>PharmOptima</span>
        </Link>

        <div className="flex-1 max-w-xl">
          <div
            className="flex items-center gap-2 bg-slate-100 rounded-full px-4 py-2 cursor-pointer hover:bg-slate-200 transition"
            onClick={() => navigate('/')}
          >
            <Search size={16} className="text-slate-400" />
            <span className="text-slate-400 text-sm">Search medicines, health products…</span>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-3">
          <Link to="/cart" className="relative flex items-center gap-1 text-slate-600 hover:text-green-600 transition">
            <ShoppingCart size={22} />
            {cartCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-green-500 text-white text-[10px] rounded-full w-4 h-4 flex items-center justify-center">
                {cartCount}
              </span>
            )}
          </Link>

          {isLoggedIn ? (
            <div className="flex items-center gap-2">
              <Link to="/orders" className="text-sm text-slate-600 hover:text-green-600">Orders</Link>
              <Link to="/profile">
                <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center">
                  <User size={16} className="text-green-600" />
                </div>
              </Link>
              <button onClick={onLogout} className="text-xs text-slate-400 hover:text-red-500 transition">
                Logout
              </button>
            </div>
          ) : (
            <Link to="/login" className="bg-green-600 text-white text-sm px-4 py-2 rounded-full hover:bg-green-700 transition">
              Login
            </Link>
          )}
        </div>

        <button className="sm:hidden ml-auto text-slate-600" onClick={() => setMenuOpen(o => !o)}>
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {menuOpen && (
        <div className="sm:hidden border-t border-slate-100 bg-white px-4 py-3 flex flex-col gap-3 text-sm">
          <Link to="/"              onClick={() => setMenuOpen(false)} className="text-slate-700">Home</Link>
          <Link to="/cart"          onClick={() => setMenuOpen(false)} className="text-slate-700">Cart {cartCount > 0 && `(${cartCount})`}</Link>
          <Link to="/orders"        onClick={() => setMenuOpen(false)} className="text-slate-700">My Orders</Link>
          <Link to="/prescriptions" onClick={() => setMenuOpen(false)} className="text-slate-700">Prescriptions</Link>
          {isLoggedIn
            ? <button onClick={() => { onLogout(); setMenuOpen(false) }} className="text-left text-red-500">Logout</button>
            : <Link to="/login"     onClick={() => setMenuOpen(false)} className="text-green-600 font-medium">Login</Link>
          }
        </div>
      )}
    </nav>
  )
}

// ── Footer ─────────────────────────────────────────────────────────────────────
function Footer() {
  return (
    <footer className="bg-slate-800 text-slate-400 text-sm mt-auto">
      <div className="max-w-6xl mx-auto px-4 py-8 grid grid-cols-2 sm:grid-cols-4 gap-6">
        <div>
          <div className="text-white font-semibold mb-2 flex items-center gap-1">
            <Pill size={14} className="text-green-400" /> PharmOptima
          </div>
          <p className="text-xs">Your local pharmacy, delivered.</p>
        </div>
        <div>
          <div className="text-white font-medium mb-2">Shop</div>
          <ul className="space-y-1 text-xs">
            <li><Link to="/" className="hover:text-white">Medicines</Link></li>
            <li><Link to="/" className="hover:text-white">Health Products</Link></li>
          </ul>
        </div>
        <div>
          <div className="text-white font-medium mb-2">Account</div>
          <ul className="space-y-1 text-xs">
            <li><Link to="/orders"        className="hover:text-white">My Orders</Link></li>
            <li><Link to="/prescriptions" className="hover:text-white">Prescriptions</Link></li>
            <li><Link to="/profile"       className="hover:text-white">Profile</Link></li>
          </ul>
        </div>
        <div>
          <div className="text-white font-medium mb-2">Help</div>
          <ul className="space-y-1 text-xs">
            <li>Mon–Sat 9am–6pm</li>
            <li>support@pharmoptima.in</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-700 text-center text-xs py-3">
        © {new Date().getFullYear()} PharmOptima Solutions. All rights reserved.
      </div>
    </footer>
  )
}

// ── Root App ───────────────────────────────────────────────────────────────────
export default function App() {
  const [cart, setCart] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ecom_cart') || '[]') } catch { return [] }
  })
  const [patient, setPatient] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ecom_patient') || 'null') } catch { return null }
  })

  useEffect(() => {
    localStorage.setItem('ecom_cart', JSON.stringify(cart))
  }, [cart])

  function handleLogout() {
    localStorage.removeItem('ecom_token')
    localStorage.removeItem('ecom_patient')
    setPatient(null)
  }

  function handleAddToCart(med) {
    setCart(prev => {
      const existing = prev.find(i => i.id === med.id)
      if (existing) return prev.map(i => i.id === med.id ? { ...i, qty: i.qty + 1 } : i)
      return [...prev, { ...med, qty: 1 }]
    })
  }

  function handleUpdateQty(id, qty) {
    if (qty <= 0) return handleRemove(id)
    setCart(prev => prev.map(i => i.id === id ? { ...i, qty } : i))
  }

  function handleRemove(id) {
    setCart(prev => prev.filter(i => i.id !== id))
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <Navbar cartCount={cart.reduce((s, i) => s + i.qty, 0)} isLoggedIn={!!patient} onLogout={handleLogout} />
      <main className="flex-1">
        <Routes>
          <Route path="/"               element={<HomePageContent onAddToCart={handleAddToCart} />} />
          <Route path="/medicine/:id"   element={<MedicineDetailContent onAddToCart={handleAddToCart} />} />
          <Route path="/cart"           element={<CartPageContent cart={cart} onUpdateQty={handleUpdateQty} onRemove={handleRemove} isLoggedIn={!!patient} />} />
          <Route path="/login"          element={<LoginPageContent onLogin={setPatient} />} />
          <Route path="/checkout"       element={<CheckoutPageContent cart={cart} patient={patient} onOrderPlaced={() => setCart([])} />} />
          <Route path="/orders"         element={<OrdersPageContent />} />
          <Route path="/prescriptions"  element={<PrescriptionsPageContent />} />
          <Route path="/profile"        element={<ProfilePageContent onProfileUpdate={setPatient} />} />
          <Route path="/rider"          element={<RiderPage />} />
        </Routes>
      </main>
      <Footer />
    </div>
  )
}
