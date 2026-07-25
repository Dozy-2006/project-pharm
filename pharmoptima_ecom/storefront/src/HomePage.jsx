import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, ChevronRight, Loader2, AlertCircle, ShoppingCart, Pill } from 'lucide-react'
import MedicineVisual from './MedicineVisual'

const API = '/api'

// ── Category icons map ─────────────────────────────────────────────────────────
const CAT_ICONS = {
  default:     '💊',
  pharma:      '💊',
  tablet:      '🔵',
  capsule:     '💉',
  syrup:       '🧴',
  injection:   '💉',
  cream:       '🧴',
  drops:       '💧',
  allopathy:   '🏥',
  ayurvedic:   '🌿',
  homeopathy:  '⚗️',
  vitamins:    '🌟',
  surgical:    '🩹',
  devices:     '🩺',
  baby:        '👶',
  personal:    '🧼',
}
function catIcon(name) {
  const key = (name || '').toLowerCase()
  for (const [k, v] of Object.entries(CAT_ICONS)) {
    if (key.includes(k)) return v
  }
  return CAT_ICONS.default
}

// ── Medicine card ──────────────────────────────────────────────────────────────
function MedicineCard({ med, onAddToCart }) {
  const navigate = useNavigate()
  const price = med.sell_price ?? med.mrp ?? 0
  const mrp   = med.mrp ?? 0
  const discount = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0

  return (
    <div
      className="group bg-white rounded-xl border border-slate-200 hover:shadow-lg hover:-translate-y-0.5 hover:border-slate-300 transition-all duration-200 cursor-pointer flex flex-col"
      onClick={() => navigate(`/medicine/${med.id}`)}
    >
      {/* Product visual */}
      <div className="relative h-32 rounded-t-xl overflow-hidden">
        <MedicineVisual name={med.name} size="card" />
        {discount > 0 && (
          <span className="absolute top-2 right-2 bg-green-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded shadow-sm">
            {discount}% OFF
          </span>
        )}
        {med.requires_prescription && (
          <span className="absolute top-2 left-2 bg-white/90 text-orange-600 text-[10px] font-bold px-1.5 py-0.5 rounded shadow-sm">
            Rx
          </span>
        )}
      </div>

      <div className="p-3 flex flex-col flex-1">
        <p className="text-xs text-slate-400 mb-0.5 truncate">{med.category || 'General'}</p>
        <h3 className="font-semibold text-slate-800 text-sm leading-snug line-clamp-2 mb-1">{med.name}</h3>
        {med.composition && (
          <p className="text-xs text-slate-400 line-clamp-1 mb-2">{med.composition}</p>
        )}

        <div className="mt-auto flex items-end justify-between gap-2">
          <div>
            <span className="text-green-700 font-bold text-base">₹{Number(price).toFixed(2)}</span>
            {discount > 0 && (
              <span className="ml-1 text-slate-400 text-xs line-through">₹{Number(mrp).toFixed(2)}</span>
            )}
          </div>
          <button
            onClick={e => { e.stopPropagation(); onAddToCart(med) }}
            className="flex items-center gap-1 bg-green-600 hover:bg-green-700 text-white text-xs px-2.5 py-1.5 rounded-lg transition"
          >
            <ShoppingCart size={12} /> Add
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Search bar ─────────────────────────────────────────────────────────────────
function SearchBar({ onResults }) {
  const [query, setQuery]     = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState(null)
  const debounce = useRef(null)

  function handleChange(e) {
    const q = e.target.value
    setQuery(q)
    clearTimeout(debounce.current)
    if (q.trim().length < 2) { onResults(null); return }
    debounce.current = setTimeout(async () => {
      setLoading(true); setError(null)
      try {
        const res  = await fetch(`${API}/catalog/search?q=${encodeURIComponent(q.trim())}`)
        const data = await res.json()
        onResults(data.results || [])
      } catch {
        setError('Search failed. Is the backend running?')
      } finally {
        setLoading(false)
      }
    }, 350)
  }

  return (
    <div className="relative w-full max-w-2xl mx-auto">
      <div className="flex items-center bg-white rounded-2xl shadow-lg border border-slate-200 px-5 py-3 gap-3">
        {loading
          ? <Loader2 size={20} className="text-green-500 animate-spin shrink-0" />
          : <Search size={20} className="text-slate-400 shrink-0" />
        }
        <input
          type="text"
          value={query}
          onChange={handleChange}
          placeholder="Search medicines, brands, compositions…"
          className="flex-1 outline-none text-slate-800 placeholder-slate-400 text-base bg-transparent"
          autoFocus
        />
        {query && (
          <button onClick={() => { setQuery(''); onResults(null) }} className="text-slate-400 hover:text-slate-600 text-lg leading-none">×</button>
        )}
      </div>
      {error && (
        <div className="mt-2 flex items-center gap-2 text-red-500 text-sm">
          <AlertCircle size={14} /> {error}
        </div>
      )}
    </div>
  )
}

// ── Category pills ─────────────────────────────────────────────────────────────
function CategoryRow({ categories, activeCategory, onSelect }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
      <button
        onClick={() => onSelect(null)}
        className={`shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition ${
          !activeCategory
            ? 'bg-green-600 text-white border-green-600'
            : 'bg-white text-slate-600 border-slate-200 hover:border-green-400'
        }`}
      >
        All
      </button>
      {categories.map(cat => (
        <button
          key={cat}
          onClick={() => onSelect(cat)}
          className={`shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition ${
            activeCategory === cat
              ? 'bg-green-600 text-white border-green-600'
              : 'bg-white text-slate-600 border-slate-200 hover:border-green-400'
          }`}
        >
          <span>{catIcon(cat)}</span> {cat}
        </button>
      ))}
    </div>
  )
}

// ── Section: Featured / by category ───────────────────────────────────────────
function SkeletonCard() {
  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden animate-pulse">
      <div className="h-32 bg-slate-100" />
      <div className="p-3 space-y-2">
        <div className="h-2.5 bg-slate-100 rounded w-1/3" />
        <div className="h-3.5 bg-slate-200 rounded w-full" />
        <div className="h-3.5 bg-slate-200 rounded w-2/3" />
        <div className="flex justify-between items-center pt-1">
          <div className="h-4 bg-slate-200 rounded w-14" />
          <div className="h-7 bg-slate-100 rounded-lg w-14" />
        </div>
      </div>
    </div>
  )
}

function MedicineGrid({ title, medicines, onAddToCart, loading }) {
  if (loading) return (
    <section>
      {title && <div className="h-5 bg-slate-200 rounded w-44 mb-3 animate-pulse" />}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
        {Array.from({ length: 10 }).map((_, i) => <SkeletonCard key={i} />)}
      </div>
    </section>
  )
  if (!medicines.length) return (
    <div className="text-center py-10 text-slate-400">No medicines found.</div>
  )
  return (
    <section>
      {title && <h2 className="text-lg font-bold text-slate-800 mb-3">{title}</h2>}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
        {medicines.map(med => (
          <MedicineCard key={med.id} med={med} onAddToCart={onAddToCart} />
        ))}
      </div>
    </section>
  )
}

// ── Hero banner ────────────────────────────────────────────────────────────────
function HeroBanner() {
  return (
    <div className="bg-gradient-to-r from-green-600 to-emerald-500 rounded-2xl p-8 text-white flex flex-col sm:flex-row items-center justify-between gap-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold mb-2">Medicines delivered<br />to your doorstep</h1>
        <p className="text-green-100 text-sm">Free delivery on orders above ₹500 · Genuine medicines · Fast dispatch</p>
        <div className="flex gap-3 mt-4 flex-wrap">
          <span className="bg-white/20 text-white text-xs px-3 py-1.5 rounded-full">✓ Licensed pharmacy</span>
          <span className="bg-white/20 text-white text-xs px-3 py-1.5 rounded-full">✓ Prescription accepted</span>
          <span className="bg-white/20 text-white text-xs px-3 py-1.5 rounded-full">✓ COD available</span>
        </div>
      </div>
      {/* Stylized pill cluster */}
      <div className="relative w-36 h-32 shrink-0 hidden sm:block" aria-hidden>
        <div className="absolute top-2 left-4 w-20 h-20 bg-white/15 rounded-3xl rotate-12 backdrop-blur-sm border border-white/20 flex items-center justify-center">
          <Pill size={36} className="text-white/90" />
        </div>
        <div className="absolute bottom-0 right-2 w-16 h-16 bg-white/10 rounded-2xl -rotate-6 backdrop-blur-sm border border-white/15 flex items-center justify-center">
          <Pill size={26} className="text-white/70" />
        </div>
        <div className="absolute top-0 right-6 w-9 h-9 bg-white/20 rounded-full flex items-center justify-center">
          <Pill size={16} className="text-white/80" />
        </div>
      </div>
    </div>
  )
}

// ── Main HomePage ──────────────────────────────────────────────────────────────
export default function HomePage({ onAddToCart }) {
  const [searchResults, setSearchResults] = useState(null)
  const [categories,    setCategories]    = useState([])
  const [activeCategory, setActiveCategory] = useState(null)
  const [featured,      setFeatured]      = useState([])
  const [catMeds,       setCatMeds]       = useState([])
  const [loadingFeatured, setLoadingFeatured] = useState(true)
  const [loadingCat,      setLoadingCat]      = useState(false)

  useEffect(() => {
    fetch(`${API}/catalog/categories`)
      .then(r => r.json())
      .then(d => setCategories(d.categories || []))
      .catch(() => {})

    fetch(`${API}/catalog/featured`)
      .then(r => r.json())
      .then(d => setFeatured(d.results || []))
      .catch(() => {})
      .finally(() => setLoadingFeatured(false))
  }, [])

  useEffect(() => {
    if (!activeCategory) { setCatMeds([]); return }
    setLoadingCat(true)
    fetch(`${API}/catalog/category/${encodeURIComponent(activeCategory)}?per_page=20`)
      .then(r => r.json())
      .then(d => setCatMeds(d.results || []))
      .catch(() => setCatMeds([]))
      .finally(() => setLoadingCat(false))
  }, [activeCategory])

  const displayMeds = searchResults ?? (activeCategory ? catMeds : featured)
  const gridTitle = searchResults
    ? `${searchResults.length} result${searchResults.length !== 1 ? 's' : ''} found`
    : activeCategory
      ? activeCategory
      : 'Featured Medicines'

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <HeroBanner />

      <SearchBar onResults={setSearchResults} />

      <CategoryRow
        categories={categories}
        activeCategory={activeCategory}
        onSelect={cat => { setActiveCategory(cat); setSearchResults(null) }}
      />

      <MedicineGrid
        title={gridTitle}
        medicines={displayMeds}
        onAddToCart={onAddToCart}
        loading={loadingFeatured || loadingCat}
      />
    </div>
  )
}
