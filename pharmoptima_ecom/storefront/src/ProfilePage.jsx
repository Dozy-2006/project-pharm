import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { User, Phone, Mail, MapPin, ShieldCheck, Loader2, CheckCircle } from 'lucide-react'

const API = '/api'

function authHeaders() {
  return { 'Authorization': `Bearer ${localStorage.getItem('ecom_token') || ''}` }
}

export default function ProfilePage({ onProfileUpdate }) {
  const navigate = useNavigate()
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch(`${API}/auth/me`, { headers: authHeaders() })
      .then(r => {
        if (r.status === 401) { navigate('/login?next=/profile', { replace: true }); throw new Error('auth') }
        return r.json()
      })
      .then(p => setForm({
        name: p.name || '', email: p.email || '',
        address_line1: p.address_line1 || '', city: p.city || '',
        state: p.state || 'Tamil Nadu', pincode: p.pincode || '',
        abha_id: p.abha_id || '', phone: p.phone || '',
      }))
      .catch(() => {})
  }, [navigate])

  const set = (k) => (e) => { setForm(f => ({ ...f, [k]: e.target.value })); setSaved(false) }

  async function save() {
    setSaving(true); setError(''); setSaved(false)
    try {
      const { phone, ...payload } = form
      const res = await fetch(`${API}/auth/me`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(payload),
      })
      const patient = await res.json()
      if (!res.ok) throw new Error(patient.detail || 'Could not save')
      localStorage.setItem('ecom_patient', JSON.stringify(patient))
      onProfileUpdate?.(patient)
      setSaved(true)
    } catch (e) {
      setError(e.message)
    } finally { setSaving(false) }
  }

  if (!form) return (
    <div className="flex justify-center py-20"><Loader2 size={26} className="animate-spin text-green-500" /></div>
  )

  return (
    <div className="max-w-xl mx-auto px-4 py-6">
      <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2 mb-5">
        <User size={22} className="text-green-600" /> My Profile
      </h1>

      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        {/* Phone — verified, read-only */}
        <div>
          <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Mobile (verified)</label>
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-3 mt-1.5">
            <Phone size={15} className="text-slate-400" />
            <span className="text-sm font-semibold text-slate-600">+91 {form.phone}</span>
            <CheckCircle size={14} className="text-green-500 ml-auto" />
          </div>
        </div>

        <Field label="Full name" icon={User} value={form.name} onChange={set('name')} placeholder="Your name" />
        <Field label="Email" icon={Mail} value={form.email} onChange={set('email')} placeholder="you@example.com" type="email" />
        <Field label="Address" icon={MapPin} value={form.address_line1} onChange={set('address_line1')} placeholder="House no, street, area" />

        <div className="grid grid-cols-2 gap-3">
          <Field label="City / Town" value={form.city} onChange={set('city')} placeholder="e.g. Eruvadi" />
          <Field label="Pincode" value={form.pincode} onChange={set('pincode')} placeholder="627103" maxLength={6} />
        </div>
        <Field label="State" value={form.state} onChange={set('state')} />

        <div>
          <Field label="ABHA ID (optional)" icon={ShieldCheck} value={form.abha_id} onChange={set('abha_id')} placeholder="14-digit ABHA health ID" />
          <p className="text-[10px] text-slate-400 mt-1">
            Link your Ayushman Bharat Health Account to attach orders to your national health record.
          </p>
        </div>

        {error && <p className="text-red-500 text-xs">{error}</p>}

        <button
          onClick={save}
          disabled={saving || !form.name.trim()}
          className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : saved ? <CheckCircle size={16} /> : null}
          {saved ? 'Saved!' : 'Save changes'}
        </button>
      </div>
    </div>
  )
}

function Field({ label, icon: Icon, type = 'text', maxLength, ...props }) {
  return (
    <div>
      {label && <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">{label}</label>}
      <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-3 mt-1.5 focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-100 transition">
        {Icon && <Icon size={15} className="text-slate-400 shrink-0" />}
        <input type={type} maxLength={maxLength} {...props}
          className="flex-1 outline-none text-sm text-slate-800 bg-transparent placeholder-slate-300" />
      </div>
    </div>
  )
}
