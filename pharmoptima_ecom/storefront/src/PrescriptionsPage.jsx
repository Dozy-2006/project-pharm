import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, UploadCloud, CheckCircle, Clock, XCircle, Loader2, RefreshCw } from 'lucide-react'

const API = '/api'

function authHeaders() {
  return { 'Authorization': `Bearer ${localStorage.getItem('ecom_token') || ''}` }
}

const RX_STATUS = {
  PENDING:  { label: 'Awaiting review', icon: Clock,       color: 'text-orange-600 bg-orange-50 border-orange-200' },
  VERIFIED: { label: 'Verified',        icon: CheckCircle, color: 'text-green-700 bg-green-50 border-green-200' },
  REJECTED: { label: 'Rejected',        icon: XCircle,     color: 'text-red-600 bg-red-50 border-red-200' },
}

export default function PrescriptionsPage() {
  const navigate = useNavigate()
  const [rxs, setRxs] = useState([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [uploadedPreview, setUploadedPreview] = useState(null)

  const load = useCallback(() => {
    setLoading(true); setError('')
    fetch(`${API}/prescriptions`, { headers: authHeaders() })
      .then(r => {
        if (r.status === 401) { navigate('/login?next=/prescriptions', { replace: true }); throw new Error('auth') }
        return r.json()
      })
      .then(d => setRxs(Array.isArray(d) ? d : []))
      .catch(e => { if (e.message !== 'auth') setError('Could not load prescriptions.') })
      .finally(() => setLoading(false))
  }, [navigate])

  useEffect(() => { load() }, [load])

  async function handleUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true); setError(''); setUploadedPreview(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`${API}/prescriptions/upload`, { method: 'POST', headers: authHeaders(), body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Upload failed')
      setUploadedPreview(data)
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <div className="flex items-center justify-between mb-5">
        <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2">
          <FileText size={22} className="text-green-600" /> My Prescriptions
        </h1>
        <button onClick={load} disabled={loading}
          className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 border border-slate-200 hover:border-slate-400 px-3 py-2 rounded-lg transition">
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* Upload zone */}
      <label className={`flex flex-col items-center gap-2 bg-white border-2 border-dashed rounded-2xl py-8 mb-5 cursor-pointer transition ${
        uploading ? 'border-green-300 opacity-60' : 'border-slate-200 hover:border-green-400'
      }`}>
        {uploading
          ? <Loader2 size={26} className="text-green-500 animate-spin" />
          : <UploadCloud size={26} className="text-green-500" />}
        <span className="text-sm font-semibold text-slate-700">
          {uploading ? 'Uploading…' : 'Upload a prescription'}
        </span>
        <span className="text-xs text-slate-400">JPG, PNG or PDF · reviewed by a licensed pharmacist</span>
        <input type="file" accept=".jpg,.jpeg,.png,.pdf" className="hidden" onChange={handleUpload} disabled={uploading} />
      </label>

      {uploadedPreview && (
        <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 mb-5 text-sm text-green-700">
          <b>Rx #{uploadedPreview.id} uploaded.</b> Status: awaiting pharmacist review.
          {uploadedPreview.ocr_preview && (
            <p className="text-xs text-green-600/70 mt-1 line-clamp-2">Detected text: {uploadedPreview.ocr_preview}</p>
          )}
        </div>
      )}

      {error && <p className="text-red-500 text-sm mb-4">{error}</p>}

      {/* List */}
      {loading && !rxs.length ? (
        <div className="flex justify-center py-12"><Loader2 size={24} className="animate-spin text-green-500" /></div>
      ) : !rxs.length ? (
        <div className="bg-white rounded-2xl border border-slate-200 py-12 text-center text-slate-400 text-sm">
          No prescriptions uploaded yet.
        </div>
      ) : (
        <div className="space-y-3">
          {rxs.map(rx => {
            const meta = RX_STATUS[rx.status] || RX_STATUS.PENDING
            const Icon = meta.icon
            return (
              <div key={rx.id} className="bg-white rounded-xl border border-slate-200 px-5 py-4 flex items-center gap-4">
                <div className="w-10 h-10 bg-slate-50 rounded-xl flex items-center justify-center shrink-0">
                  <FileText size={17} className="text-slate-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-slate-800 text-sm">Prescription #{rx.id}</div>
                  <div className="text-xs text-slate-400">
                    {new Date(rx.uploaded_at).toLocaleString()}
                    {rx.doctor_name ? ` · Dr. ${rx.doctor_name}` : ''}
                  </div>
                </div>
                <span className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border shrink-0 ${meta.color}`}>
                  <Icon size={11} /> {meta.label}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
