import { useState, useRef, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Phone, ShieldCheck, User, Loader2, ArrowLeft, Pill } from 'lucide-react'

const API = '/api'

export default function LoginPage({ onLogin }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next') || '/'

  const [step, setStep] = useState('phone')   // phone | otp | name
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState(['', '', '', '', '', ''])
  const [name, setName] = useState('')
  const [devOtp, setDevOtp] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [resendIn, setResendIn] = useState(0)
  const [pendingAuth, setPendingAuth] = useState(null) // token+patient held until name is set
  const otpRefs = useRef([])

  useEffect(() => {
    if (resendIn <= 0) return
    const t = setTimeout(() => setResendIn(s => s - 1), 1000)
    return () => clearTimeout(t)
  }, [resendIn])

  const cleanPhone = phone.replace(/\D/g, '').slice(-10)

  async function sendOtp() {
    if (cleanPhone.length !== 10) { setError('Enter a valid 10-digit mobile number'); return }
    setLoading(true); setError('')
    try {
      const res = await fetch(`${API}/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleanPhone }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || data.error || 'Could not send OTP')
      setDevOtp(data.otp_dev || null)
      setStep('otp')
      setOtp(['', '', '', '', '', ''])
      setResendIn(30)
      setTimeout(() => otpRefs.current[0]?.focus(), 50)
    } catch (e) {
      setError(e.message)
    } finally { setLoading(false) }
  }

  function handleOtpChange(i, val) {
    const digit = val.replace(/\D/g, '').slice(-1)
    const nextOtp = [...otp]
    nextOtp[i] = digit
    setOtp(nextOtp)
    if (digit && i < 5) otpRefs.current[i + 1]?.focus()
    if (nextOtp.every(d => d) && nextOtp.join('').length === 6) verifyOtp(nextOtp.join(''))
  }

  function handleOtpKeyDown(i, e) {
    if (e.key === 'Backspace' && !otp[i] && i > 0) otpRefs.current[i - 1]?.focus()
    if (e.key === 'Enter' && otp.every(d => d)) verifyOtp(otp.join(''))
  }

  function handleOtpPaste(e) {
    const text = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6)
    if (text.length === 6) {
      e.preventDefault()
      setOtp(text.split(''))
      verifyOtp(text)
    }
  }

  async function verifyOtp(code) {
    setLoading(true); setError('')
    try {
      const res = await fetch(`${API}/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleanPhone, otp: code }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || data.error || 'Incorrect OTP')
      if (data.is_new || !data.patient?.name) {
        setPendingAuth(data)
        setStep('name')
      } else {
        finishLogin(data)
      }
    } catch (e) {
      setError(e.message)
      setOtp(['', '', '', '', '', ''])
      otpRefs.current[0]?.focus()
    } finally { setLoading(false) }
  }

  async function saveName() {
    if (!name.trim()) { setError('Please enter your name'); return }
    setLoading(true); setError('')
    try {
      const res = await fetch(`${API}/auth/me`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${pendingAuth.token}`,
        },
        body: JSON.stringify({ name: name.trim() }),
      })
      const patient = await res.json()
      if (!res.ok) throw new Error(patient.detail || 'Could not save name')
      finishLogin({ ...pendingAuth, patient })
    } catch (e) {
      setError(e.message)
    } finally { setLoading(false) }
  }

  function finishLogin(data) {
    localStorage.setItem('ecom_token', data.token)
    localStorage.setItem('ecom_patient', JSON.stringify(data.patient))
    onLogin(data.patient)
    navigate(next, { replace: true })
  }

  return (
    <div className="flex items-center justify-center min-h-[70vh] px-4 py-8">
      <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-8 w-full max-w-sm">
        {/* Brand */}
        <div className="flex items-center gap-2 justify-center mb-6">
          <div className="w-10 h-10 bg-green-100 rounded-xl flex items-center justify-center">
            <Pill size={20} className="text-green-600" />
          </div>
          <span className="font-bold text-slate-800 text-lg">PharmOptima</span>
        </div>

        {/* Step: phone */}
        {step === 'phone' && (
          <>
            <h1 className="text-lg font-bold text-slate-800 text-center mb-1">Login / Sign up</h1>
            <p className="text-xs text-slate-400 text-center mb-6">We'll send a one-time password to your mobile</p>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Mobile number</label>
            <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-3 mt-1.5 mb-4 focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-100 transition">
              <Phone size={16} className="text-slate-400" />
              <span className="text-slate-500 text-sm font-medium">+91</span>
              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && sendOtp()}
                placeholder="98765 43210"
                maxLength={12}
                autoFocus
                className="flex-1 outline-none text-slate-800 font-semibold tracking-wide bg-transparent"
              />
            </div>
            <button
              onClick={sendOtp}
              disabled={loading || cleanPhone.length !== 10}
              className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
              Send OTP
            </button>
          </>
        )}

        {/* Step: otp */}
        {step === 'otp' && (
          <>
            <button onClick={() => setStep('phone')} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600 mb-4">
              <ArrowLeft size={12} /> +91 {cleanPhone}
            </button>
            <h1 className="text-lg font-bold text-slate-800 text-center mb-1">Enter OTP</h1>
            <p className="text-xs text-slate-400 text-center mb-6">Sent to +91 {cleanPhone}</p>

            <div className="flex justify-center gap-2 mb-4" onPaste={handleOtpPaste}>
              {otp.map((d, i) => (
                <input
                  key={i}
                  ref={el => otpRefs.current[i] = el}
                  value={d}
                  onChange={e => handleOtpChange(i, e.target.value)}
                  onKeyDown={e => handleOtpKeyDown(i, e)}
                  inputMode="numeric"
                  maxLength={2}
                  className="w-11 h-13 text-center text-xl font-bold text-slate-800 border border-slate-200 rounded-xl py-3 outline-none focus:border-green-500 focus:ring-2 focus:ring-green-100 transition"
                />
              ))}
            </div>

            {devOtp && (
              <div className="bg-blue-50 border border-blue-200 text-blue-700 text-xs px-3 py-2 rounded-lg text-center mb-4">
                Dev mode (no SMS gateway): your OTP is <b className="font-mono tracking-widest">{devOtp}</b>
              </div>
            )}

            <button
              onClick={() => verifyOtp(otp.join(''))}
              disabled={loading || otp.some(d => !d)}
              className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : 'Verify & Login'}
            </button>
            <button
              onClick={sendOtp}
              disabled={resendIn > 0 || loading}
              className="w-full text-center text-xs text-green-600 disabled:text-slate-300 hover:underline mt-3"
            >
              {resendIn > 0 ? `Resend OTP in ${resendIn}s` : 'Resend OTP'}
            </button>
          </>
        )}

        {/* Step: name (new account) */}
        {step === 'name' && (
          <>
            <h1 className="text-lg font-bold text-slate-800 text-center mb-1">Welcome! 👋</h1>
            <p className="text-xs text-slate-400 text-center mb-6">Tell us your name to finish setting up</p>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Full name</label>
            <div className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 py-3 mt-1.5 mb-4 focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-100 transition">
              <User size={16} className="text-slate-400" />
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && saveName()}
                placeholder="e.g. Senthil Murugan"
                autoFocus
                className="flex-1 outline-none text-slate-800 font-medium bg-transparent"
              />
            </div>
            <button
              onClick={saveName}
              disabled={loading || !name.trim()}
              className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-40 text-white font-semibold text-sm py-3.5 rounded-xl transition"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : 'Continue'}
            </button>
          </>
        )}

        {error && (
          <p className="text-red-500 text-xs text-center mt-4">{error}</p>
        )}

        <p className="text-[10px] text-slate-300 text-center mt-6">
          By continuing you agree to PharmOptima's terms. Medicines are dispensed by a licensed pharmacy.
        </p>
      </div>
    </div>
  )
}
