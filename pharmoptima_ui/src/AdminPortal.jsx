import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield, Plus, Search, RefreshCw, CheckCircle2, XCircle,
  Key, Building2, Trash2, Edit3, ChevronDown, BarChart3,
  LogOut, Eye, EyeOff, Copy, Check, UserPlus, Users,
  Factory, Truck, Package, Activity
} from 'lucide-react';

const API = 'http://localhost:8000/api/admin';

const ROLE_CONFIG = {
  pharmacy:     { label: 'Pharmacy / Retail',        icon: Package,  color: '#1b4f3b', bg: '#f0fdf4' },
  wholesale:    { label: 'Wholesaler / Distributor', icon: Building2, color: '#92400e', bg: '#fffbeb' },
  supplier:     { label: 'Supplier / C&F Agent',     icon: Truck,    color: '#1e3a8a', bg: '#eff6ff' },
  manufacturer: { label: 'Drug Manufacturer (HQ)',   icon: Factory,  color: '#7c3aed', bg: '#f5f3ff' },
  company:      { label: 'PharmOptima Solutions',    icon: Shield,   color: '#4c1d95', bg: '#f5f3ff' },
};

const PLANS = ['STARTER', 'PRO', 'ENTERPRISE'];

function adminHeaders(key) {
  return { 'Content-Type': 'application/json', 'X-ADMIN-KEY': key };
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  return (
    <button onClick={copy} className="ml-2 text-gray-400 hover:text-gray-700 transition-colors">
      {copied ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

function StatCard({ label, value, color, icon: Icon }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-4">
      <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: `${color}18` }}>
        <Icon className="w-5 h-5" style={{ color }} />
      </div>
      <div>
        <div className="text-2xl font-black" style={{ color }}>{value}</div>
        <div className="text-xs text-gray-500 font-medium">{label}</div>
      </div>
    </div>
  );
}

export default function AdminPortal({ onExit }) {
  const [adminKey, setAdminKey] = useState(() => sessionStorage.getItem('pharmoptima_admin_key') || '');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState('dashboard'); // dashboard | register | detail
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [filterRole, setFilterRole] = useState('');
  const [filterActive, setFilterActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notification, setNotification] = useState(null);

  // Register form state
  const [form, setForm] = useState({
    org_name: '', role_type: 'pharmacy', contact_name: '', contact_phone: '',
    contact_email: '', gstin: '', city: '', state: '', subscription_plan: 'STARTER', notes: ''
  });
  const [registering, setRegistering] = useState(false);

  const notify = (msg, type = 'success') => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 3500);
  };

  const authenticate = async () => {
    setAuthError('');
    setLoading(true);
    try {
      const res = await fetch(`${API}/stats`, { headers: adminHeaders(adminKey) });
      if (res.ok) {
        sessionStorage.setItem('pharmoptima_admin_key', adminKey);
        setIsAuthenticated(true);
        const data = await res.json();
        setStats(data);
      } else {
        setAuthError('Invalid admin key. Contact PharmOptima headquarters.');
      }
    } catch {
      setAuthError('Cannot reach PharmOptima server. Is the backend running?');
    } finally {
      setLoading(false);
    }
  };

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterRole) params.append('role_type', filterRole);
      if (filterActive) params.append('active_only', 'true');
      const res = await fetch(`${API}/customers?${params}`, { headers: adminHeaders(adminKey) });
      if (res.ok) setCustomers(await res.json());
    } finally { setLoading(false); }
  }, [adminKey, filterRole, filterActive]);

  const loadStats = useCallback(async () => {
    const res = await fetch(`${API}/stats`, { headers: adminHeaders(adminKey) });
    if (res.ok) setStats(await res.json());
  }, [adminKey]);

  useEffect(() => {
    if (isAuthenticated) { loadCustomers(); loadStats(); }
  }, [isAuthenticated, loadCustomers, loadStats]);

  const handleRegister = async (e) => {
    e.preventDefault();
    setRegistering(true);
    try {
      const res = await fetch(`${API}/customers`, {
        method: 'POST',
        headers: adminHeaders(adminKey),
        body: JSON.stringify({ ...form, org_name: form.org_name.trim().toUpperCase() }),
      });
      const data = await res.json();
      if (res.ok) {
        notify(`✓ Registered: ${data.org_name}  |  License: ${data.license_key}`);
        setForm({ org_name: '', role_type: 'pharmacy', contact_name: '', contact_phone: '', contact_email: '', gstin: '', city: '', state: '', subscription_plan: 'STARTER', notes: '' });
        setView('dashboard');
        loadCustomers(); loadStats();
      } else {
        notify(data.detail || 'Registration failed', 'error');
      }
    } catch { notify('Network error', 'error'); }
    finally { setRegistering(false); }
  };

  const toggleActive = async (customer) => {
    const endpoint = customer.is_active
      ? `${API}/customers/${customer.id}`
      : `${API}/customers/${customer.id}/reactivate`;
    const method = customer.is_active ? 'DELETE' : 'POST';
    const res = await fetch(endpoint, { method, headers: adminHeaders(adminKey) });
    if (res.ok) {
      notify(customer.is_active ? `Deactivated ${customer.org_name}` : `Reactivated ${customer.org_name}`,
             customer.is_active ? 'warn' : 'success');
      loadCustomers(); loadStats();
    }
  };

  const regenerateKey = async (customer) => {
    if (!confirm(`Regenerate license key for ${customer.org_name}? The old key will stop working.`)) return;
    const res = await fetch(`${API}/customers/${customer.id}/regenerate-key`, {
      method: 'POST', headers: adminHeaders(adminKey)
    });
    const data = await res.json();
    if (res.ok) { notify(`New key: ${data.license_key}`); loadCustomers(); }
  };

  const filtered = customers.filter(c =>
    !searchQuery || c.org_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (c.contact_name || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  // ── Auth screen ──
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #0f172a 100%)' }}>
        <div className="w-full max-w-sm bg-white/5 backdrop-blur-xl border border-white/10 rounded-3xl p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-8">
            <div className="w-12 h-12 rounded-2xl bg-violet-600 flex items-center justify-center shadow-lg shadow-violet-500/30">
              <Shield className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-white font-black text-xl">PharmOptima</h1>
              <p className="text-violet-300 text-xs font-medium">Solutions Admin Portal</p>
            </div>
          </div>

          <p className="text-white/60 text-sm mb-6">Restricted access — PharmOptima staff only</p>

          <div className="relative mb-4">
            <input
              type={showKey ? 'text' : 'password'}
              value={adminKey}
              onChange={e => setAdminKey(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && authenticate()}
              placeholder="Enter admin secret key..."
              className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-white/30 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400 pr-10"
            />
            <button onClick={() => setShowKey(v => !v)} className="absolute right-3 top-3 text-white/40 hover:text-white/70">
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          {authError && (
            <div className="bg-red-500/20 border border-red-500/30 text-red-300 text-xs rounded-xl px-4 py-2 mb-4">{authError}</div>
          )}

          <button
            onClick={authenticate}
            disabled={!adminKey.trim() || loading}
            className="w-full py-3 rounded-xl font-bold text-white transition-all disabled:opacity-40"
            style={{ background: 'linear-gradient(135deg, #7c3aed, #4c1d95)' }}
          >
            {loading ? 'Authenticating...' : 'Enter Admin Portal'}
          </button>

          <button onClick={onExit} className="w-full mt-3 py-2 text-white/40 hover:text-white/70 text-sm transition-colors">
            ← Back to PharmOptima
          </button>
        </div>
      </div>
    );
  }

  // ── Main admin UI ──
  return (
    <div className="min-h-screen" style={{ background: '#f8fafc' }}>
      {/* Notification */}
      {notification && (
        <div className={`fixed top-4 right-4 z-50 px-5 py-3 rounded-2xl shadow-xl text-white text-sm font-bold transition-all ${
          notification.type === 'error' ? 'bg-red-500' : notification.type === 'warn' ? 'bg-amber-500' : 'bg-emerald-500'
        }`}>
          {notification.msg}
        </div>
      )}

      {/* Sidebar */}
      <div className="fixed left-0 top-0 bottom-0 w-56 shadow-xl flex flex-col z-20" style={{ background: '#0f172a' }}>
        <div className="p-5 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-violet-600 flex items-center justify-center">
              <Shield className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="text-white font-black text-sm">PharmOptima</div>
              <div className="text-violet-400 text-xs">Admin Portal</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {[
            { key: 'dashboard', label: 'Dashboard', icon: BarChart3 },
            { key: 'register',  label: 'Register Customer', icon: UserPlus },
            { key: 'customers', label: 'All Customers', icon: Users },
          ].map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setView(key)}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all"
              style={{
                background: view === key ? '#7c3aed' : 'transparent',
                color: view === key ? '#fff' : '#94a3b8',
              }}
            >
              <Icon className="w-4 h-4" />
              <span className="text-sm font-semibold">{label}</span>
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-white/10">
          <button
            onClick={() => { sessionStorage.removeItem('pharmoptima_admin_key'); onExit(); }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-red-400 hover:bg-red-500/10 transition-all"
          >
            <LogOut className="w-4 h-4" />
            <span className="text-sm font-semibold">Exit Portal</span>
          </button>
        </div>
      </div>

      {/* Main content */}
      <div className="ml-56 p-8">

        {/* Dashboard */}
        {view === 'dashboard' && (
          <div>
            <h2 className="text-2xl font-black text-gray-900 mb-6">Dashboard</h2>
            {stats && (
              <div className="grid grid-cols-2 gap-4 mb-8 lg:grid-cols-4">
                <StatCard label="Total Customers" value={stats.total_customers} color="#7c3aed" icon={Users} />
                <StatCard label="Active" value={stats.active} color="#10b981" icon={CheckCircle2} />
                <StatCard label="Inactive" value={stats.inactive} color="#ef4444" icon={XCircle} />
                <StatCard label="Plans" value={Object.keys(stats.by_plan || {}).length} color="#f59e0b" icon={Activity} />
              </div>
            )}
            {stats?.by_role && (
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 mb-6">
                <h3 className="font-bold text-gray-700 mb-4">Customers by Role</h3>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  {Object.entries(ROLE_CONFIG).map(([role, cfg]) => {
                    const Icon = cfg.icon;
                    const count = stats.by_role[role] || 0;
                    return (
                      <div key={role} className="rounded-xl p-4 text-center" style={{ background: cfg.bg }}>
                        <Icon className="w-5 h-5 mx-auto mb-1" style={{ color: cfg.color }} />
                        <div className="text-2xl font-black" style={{ color: cfg.color }}>{count}</div>
                        <div className="text-xs text-gray-500 font-medium">{cfg.label.split('/')[0].trim()}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {stats?.by_plan && (
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
                <h3 className="font-bold text-gray-700 mb-4">Subscription Plans</h3>
                <div className="flex gap-4">
                  {Object.entries(stats.by_plan).map(([plan, count]) => (
                    <div key={plan} className="flex-1 rounded-xl bg-violet-50 p-4 text-center">
                      <div className="text-2xl font-black text-violet-700">{count}</div>
                      <div className="text-xs text-violet-500 font-bold">{plan}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Register Customer */}
        {view === 'register' && (
          <div className="max-w-2xl">
            <h2 className="text-2xl font-black text-gray-900 mb-6">Register New Customer</h2>
            <form onSubmit={handleRegister} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-4">

              {/* Role picker */}
              <div>
                <label className="block text-xs font-bold text-gray-500 mb-2">CUSTOMER ROLE *</label>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                  {Object.entries(ROLE_CONFIG).map(([role, cfg]) => {
                    const Icon = cfg.icon;
                    return (
                      <div
                        key={role}
                        onClick={() => setForm(f => ({ ...f, role_type: role }))}
                        className="flex items-center gap-2 p-3 rounded-xl border-2 cursor-pointer transition-all"
                        style={{
                          borderColor: form.role_type === role ? cfg.color : '#e5e7eb',
                          background: form.role_type === role ? `${cfg.color}12` : '#fff',
                        }}
                      >
                        <Icon className="w-4 h-4" style={{ color: cfg.color }} />
                        <span className="text-xs font-bold text-gray-700">{cfg.label.split('/')[0].trim()}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-gray-500 mb-1">ORGANISATION NAME *</label>
                  <input required value={form.org_name} onChange={e => setForm(f => ({ ...f, org_name: e.target.value.toUpperCase() }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="e.g. SENTHIL MEDICAL STORES" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">CONTACT PERSON</label>
                  <input value={form.contact_name} onChange={e => setForm(f => ({ ...f, contact_name: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="Name" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">PHONE</label>
                  <input value={form.contact_phone} onChange={e => setForm(f => ({ ...f, contact_phone: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="+91 ..." />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">EMAIL</label>
                  <input type="email" value={form.contact_email} onChange={e => setForm(f => ({ ...f, contact_email: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="contact@example.com" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">GSTIN</label>
                  <input value={form.gstin} onChange={e => setForm(f => ({ ...f, gstin: e.target.value.toUpperCase() }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="27AAACX..." />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">CITY</label>
                  <input value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="Chennai" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">STATE</label>
                  <input value={form.state} onChange={e => setForm(f => ({ ...f, state: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400"
                    placeholder="Tamil Nadu" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 mb-1">SUBSCRIPTION PLAN</label>
                  <select value={form.subscription_plan} onChange={e => setForm(f => ({ ...f, subscription_plan: e.target.value }))}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-violet-400">
                    {PLANS.map(p => <option key={p}>{p}</option>)}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-gray-500 mb-1">NOTES</label>
                  <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                    rows={2}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400 resize-none"
                    placeholder="Optional notes..." />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button type="submit" disabled={registering || !form.org_name.trim()}
                  className="flex-1 py-3 rounded-xl text-white font-bold transition-all disabled:opacity-40"
                  style={{ background: 'linear-gradient(135deg, #7c3aed, #4c1d95)' }}>
                  {registering ? 'Registering...' : 'Register Customer & Generate License Key'}
                </button>
                <button type="button" onClick={() => setView('customers')}
                  className="px-6 py-3 rounded-xl border border-gray-200 text-gray-600 font-bold hover:bg-gray-50 transition-all">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Customer list */}
        {view === 'customers' && (
          <div>
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-black text-gray-900">All Customers</h2>
              <div className="flex gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
                  <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                    className="pl-9 pr-4 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-400 w-52"
                    placeholder="Search org / contact..." />
                </div>
                <select value={filterRole} onChange={e => setFilterRole(e.target.value)}
                  className="border border-gray-200 rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-violet-400">
                  <option value="">All Roles</option>
                  {Object.keys(ROLE_CONFIG).map(r => <option key={r} value={r}>{ROLE_CONFIG[r].label}</option>)}
                </select>
                <label className="flex items-center gap-2 text-sm text-gray-600 font-semibold cursor-pointer select-none">
                  <input type="checkbox" checked={filterActive} onChange={e => setFilterActive(e.target.checked)} className="rounded" />
                  Active only
                </label>
                <button onClick={loadCustomers} className="p-2 border border-gray-200 rounded-xl hover:bg-gray-50 transition-all">
                  <RefreshCw className={`w-4 h-4 text-gray-500 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button onClick={() => setView('register')}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-white font-bold text-sm"
                  style={{ background: '#7c3aed' }}>
                  <Plus className="w-4 h-4" /> Register
                </button>
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="bg-white rounded-2xl border border-gray-100 p-16 text-center text-gray-400">
                <Users className="w-12 h-12 mx-auto mb-4 opacity-30" />
                <p className="font-semibold">No customers found</p>
                <p className="text-sm mt-1">Register your first customer to get started</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filtered.map(c => {
                  const cfg = ROLE_CONFIG[c.role_type] || ROLE_CONFIG.pharmacy;
                  const Icon = cfg.icon;
                  return (
                    <div key={c.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5"
                      style={{ borderLeft: `4px solid ${c.is_active ? cfg.color : '#d1d5db'}` }}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-center gap-4 flex-1">
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                            style={{ background: c.is_active ? `${cfg.color}15` : '#f3f4f6' }}>
                            <Icon className="w-5 h-5" style={{ color: c.is_active ? cfg.color : '#9ca3af' }} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-3 flex-wrap">
                              <span className="font-black text-gray-900">{c.org_name}</span>
                              <span className="text-xs px-2 py-0.5 rounded-full font-bold"
                                style={{ background: `${cfg.color}15`, color: cfg.color }}>
                                {cfg.label}
                              </span>
                              <span className={`text-xs px-2 py-0.5 rounded-full font-bold ${
                                c.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'
                              }`}>
                                {c.is_active ? '● ACTIVE' : '○ INACTIVE'}
                              </span>
                              <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-violet-50 text-violet-700">
                                {c.subscription_plan}
                              </span>
                            </div>
                            <div className="flex items-center gap-4 mt-1 flex-wrap">
                              {c.contact_name && <span className="text-sm text-gray-500">{c.contact_name}</span>}
                              {c.contact_phone && <span className="text-sm text-gray-500">{c.contact_phone}</span>}
                              {c.city && <span className="text-sm text-gray-500">{c.city}{c.state ? `, ${c.state}` : ''}</span>}
                            </div>
                            <div className="flex items-center mt-1.5">
                              <Key className="w-3 h-3 text-gray-300 mr-1" />
                              <span className="font-mono text-xs text-gray-400">{c.license_key}</span>
                              <CopyButton text={c.license_key} />
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <button onClick={() => regenerateKey(c)} title="Regenerate license key"
                            className="p-2 rounded-xl border border-gray-200 hover:bg-amber-50 hover:border-amber-300 transition-all">
                            <Key className="w-4 h-4 text-amber-500" />
                          </button>
                          <button onClick={() => toggleActive(c)} title={c.is_active ? 'Deactivate' : 'Reactivate'}
                            className={`p-2 rounded-xl border transition-all ${
                              c.is_active
                                ? 'border-gray-200 hover:bg-red-50 hover:border-red-300'
                                : 'border-gray-200 hover:bg-emerald-50 hover:border-emerald-300'
                            }`}>
                            {c.is_active
                              ? <XCircle className="w-4 h-4 text-red-500" />
                              : <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                          </button>
                        </div>
                      </div>
                      {c.last_login_at && (
                        <div className="mt-2 text-xs text-gray-400">
                          Last login: {new Date(c.last_login_at).toLocaleString('en-IN')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
