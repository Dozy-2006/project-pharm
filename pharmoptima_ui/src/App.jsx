import React, { useState, useEffect } from 'react';
import {
  Activity, Search, ShieldCheck, Database, Server, RefreshCw, Layers, Mic,
  UploadCloud, TrendingUp, TrendingDown, Minus, ShoppingCart, Boxes,
  BookOpenCheck, Undo2, ShoppingBag, LogOut, Menu, X
} from 'lucide-react';
import PharmOptimaPOS from './PharmOptimaPOS';
import ReverseLogistics from './ReverseLogistics';
import AdminPortal from './AdminPortal';
import OnlineOrders from './OnlineOrders';
import { login as apiLogin, logout as apiLogout } from './api';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '20px', color: 'red', backgroundColor: '#fff', zIndex: 9999, position: 'relative' }}>
          <h1>React Crashed!</h1>
          <pre>{this.state.error && this.state.error.toString()}</pre>
          <pre>{this.state.errorInfo && this.state.errorInfo.componentStack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const ROLE_CONFIG = {
  pharmacy:     { label: 'Pharmacy / Retail',        icon: '🏪', color: '#1b4f3b', desc: 'Sales billing, inventory, initiate returns' },
  wholesale:    { label: 'Wholesaler / Distributor', icon: '🏢', color: '#92400e', desc: 'Pickup returns from pharmacy, forward to supplier' },
  supplier:     { label: 'Supplier / C&F Agent',     icon: '🚚', color: '#1e3a8a', desc: 'Regional distributor — receive and forward to manufacturer' },
  manufacturer: { label: 'Drug Manufacturer (HQ)',   icon: '🏭', color: '#7c3aed', desc: 'Brand owner — final receipt, QC & credit note issuance' },
  company:      { label: 'PharmOptima Solutions',    icon: '🏛️', color: '#4c1d95', desc: 'Platform operator — full audit trail & network visibility' },
};

function LoginScreen({ onLogin, onOpenAdmin }) {
  const [role, setRole] = useState('pharmacy');
  const [name, setName] = useState('');
  const [orgList, setOrgList] = useState([]);
  const [showSupplierList, setShowSupplierList] = useState(false);
  const [validating, setValidating] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Secret admin portal key combo: Ctrl+Shift+Alt+P
  React.useEffect(() => {
    const handler = (e) => {
      if (e.ctrlKey && e.shiftKey && e.altKey && e.key === 'P') {
        e.preventDefault();
        onOpenAdmin();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onOpenAdmin]);

  React.useEffect(() => {
    setName('');
    setOrgList([]);
    setLoginError('');
    if (role === 'wholesale' || role === 'supplier') {
      fetch('http://localhost:8000/api/suppliers')
        .then(r => r.json())
        .then(data => setOrgList(Array.isArray(data) ? data : []))
        .catch(() => setOrgList([]));
    } else if (role === 'manufacturer') {
      fetch('http://localhost:8000/api/manufacturers')
        .then(r => r.json())
        .then(data => setOrgList(Array.isArray(data) ? data : []))
        .catch(() => setOrgList([]));
    }
  }, [role]);

  const filteredSuppliers = orgList.filter(s =>
    !name || s.name.toLowerCase().includes(name.toLowerCase())
  );
  const needsOrgPicker = role === 'wholesale' || role === 'supplier' || role === 'manufacturer';

  const handleLoginClick = async () => {
    const trimmedName = name.trim().toUpperCase();
    if (!trimmedName) return;
    setValidating(true);
    setLoginError('');
    try {
      const result = await apiLogin(trimmedName, role);
      if (result.ok) {
        onLogin(result.data.role_type, result.data.org_name);
      } else {
        setLoginError(result.error || 'Access denied. Please contact PharmOptima Solutions.');
      }
    } catch {
      setLoginError('Cannot reach PharmOptima server. Check that the backend is running.');
    } finally {
      setValidating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--color-clay-bg)] flex items-center justify-center p-6">
      <div className="w-full max-w-lg clay-card p-8">
        <div className="flex items-center gap-3 mb-8">
          <div className="w-12 h-12 clay-card flex items-center justify-center">
            <Activity className="text-[var(--color-clay-primary)] w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-clay-text)] tracking-tight">PharmOptima™</h1>
            <p className="text-sm text-gray-500">Zero-Waste Edge ERP — Select your role to continue</p>
          </div>
        </div>

        <div className="space-y-3 mb-6">
          {Object.entries(ROLE_CONFIG).map(([key, cfg]) => (
            <div
              key={key}
              onClick={() => setRole(key)}
              className="flex items-center gap-4 p-4 rounded-2xl border-2 cursor-pointer transition-all"
              style={{
                borderColor: role === key ? cfg.color : '#e5e7eb',
                background: role === key ? `${cfg.color}10` : '#fff',
              }}
            >
              <span className="text-2xl">{cfg.icon}</span>
              <div className="flex-1">
                <div className="font-bold text-gray-800">{cfg.label}</div>
                <div className="text-xs text-gray-500">{cfg.desc}</div>
              </div>
              <div className="w-5 h-5 rounded-full border-2 flex items-center justify-center" style={{ borderColor: cfg.color }}>
                {role === key && <div className="w-3 h-3 rounded-full" style={{ background: cfg.color }} />}
              </div>
            </div>
          ))}
        </div>

        <div className="relative mb-4">
          <input
            value={name}
            onChange={e => { setName(e.target.value); setShowSupplierList(true); }}
            onFocus={() => setShowSupplierList(true)}
            onBlur={() => setTimeout(() => setShowSupplierList(false), 150)}
            onKeyDown={e => e.key === 'Enter' && name.trim() && onLogin(role, name.trim().toUpperCase())}
            className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-bold focus:outline-none focus:ring-2"
            placeholder={
              needsOrgPicker
                ? 'Select or type your company name...'
                : 'Organisation / Store name (e.g. SENTHIL MEDICAL STORES)'
            }
          />
          {needsOrgPicker && showSupplierList && filteredSuppliers.length > 0 && (
            <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto mt-1">
              {filteredSuppliers.map(s => (
                <div
                  key={s.id}
                  onMouseDown={() => { setName(s.name); setShowSupplierList(false); }}
                  className="px-4 py-2.5 hover:bg-blue-50 cursor-pointer text-sm font-bold text-gray-800 border-b border-gray-50 last:border-0"
                >
                  {s.name}
                  {s.total_spend > 0 && (
                    <span className="ml-2 text-xs text-gray-400 font-normal">₹{s.total_spend.toFixed(0)} spend</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {loginError && (
          <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 font-medium">
            {loginError}
          </div>
        )}

        <button
          onClick={handleLoginClick}
          disabled={!name.trim() || validating}
          className="w-full py-3 rounded-xl text-white font-bold text-lg transition-all disabled:opacity-40"
          style={{ background: `linear-gradient(135deg, ${ROLE_CONFIG[role].color}, ${ROLE_CONFIG[role].color}cc)` }}
        >
          {validating ? 'Verifying...' : `Login as ${ROLE_CONFIG[role].label}`}
        </button>

        <p className="text-center text-xs text-gray-400 mt-4">
          Access is restricted to registered PharmOptima customers.
        </p>
      </div>
    </div>
  );
}

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(() => !!(
    localStorage.getItem("pharmoptima_token") &&
    localStorage.getItem("pharmoptima_role") &&
    localStorage.getItem("pharmoptima_actor")
  ));
  const [showAdmin, setShowAdmin] = useState(() => new URLSearchParams(window.location.search).has('admin'));
  const [activeTab, setActiveTab] = useState('pos');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const roles = ["pharmacy", "wholesale", "supplier", "manufacturer", "company"];
  const [currentRole, setCurrentRole] = useState(() => localStorage.getItem("pharmoptima_role") || "pharmacy");
  const [actorName, setActorName] = useState(() => localStorage.getItem("pharmoptima_actor") || "");
  
  // Lifted state for tab persistence (Caching)
  const [salesCart, setSalesCart] = useState([]);
  const [purchaseItems, setPurchaseItems] = useState([
    { name: "Amlodipine 5mg", batch: "TX-91", mrp: 45.0, prate: 22.5, gst: "12%" },
    { name: "Cetirizine 10mg", batch: "CT-110", mrp: 15.0, prate: 8.0, gst: "12%" }
  ]);
  const [acousticQuery, setAcousticQuery] = useState('');
  const [acousticResults, setAcousticResults] = useState([]);
  
  // NEW STATE: Bill History and Financial Stats
  const [billHistory, setBillHistory] = useState([]);
  const [salesStats, setSalesStats] = useState({ invoices: 0, revenue: 0 });
  const [legacyInventory, setLegacyInventory] = useState([]);
  const [dashboardAlerts, setDashboardAlerts] = useState([]);
  const [adilRequests, setAdilRequests] = useState([]);
  const [adilLocks, setAdilLocks] = useState([]);
  const [dashboardStatus, setDashboardStatus] = useState({
    xgboost_precision: 94.2,
    federated_learning: "Ready",
    sync_status: "Synchronised"
  });

  const allowedTabsByRole = {
    pharmacy:     ["pos", "online", "inventory", "ledger", "reverse"],
    wholesale:    ["inventory", "ledger", "reverse"],
    supplier:     ["ledger", "reverse"],
    manufacturer: ["ledger", "reverse"],
    company:      ["pos", "online", "inventory", "ledger", "reverse"],
  };

  useEffect(() => {
    const allowed = allowedTabsByRole[currentRole] || ["pos"];
    if (!allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [currentRole]);

  const handleLogin = (role, name) => {
    // Token already stored by apiLogin(); just update UI state
    setCurrentRole(role);
    setActorName(name);
    setIsLoggedIn(true);
    const allowed = allowedTabsByRole[role] || ["pos"];
    setActiveTab(allowed[0]);
  };

  const handleLogout = () => {
    apiLogout();
    setIsLoggedIn(false);
    setActorName("");
  };

  useEffect(() => {
    if (actorName) localStorage.setItem("pharmoptima_actor", actorName);
  }, [actorName]);

  useEffect(() => {
    if (currentRole) localStorage.setItem("pharmoptima_role", currentRole);
  }, [currentRole]);

  if (showAdmin) {
    return <AdminPortal onExit={() => setShowAdmin(false)} />;
  }

  if (!isLoggedIn) {
    return (
      <ErrorBoundary>
        <LoginScreen onLogin={handleLogin} onOpenAdmin={() => setShowAdmin(true)} />
      </ErrorBoundary>
    );
  }

  const NAV_ITEMS = [
    { key: 'pos',       label: 'Point of Sale',     icon: ShoppingCart },
    { key: 'online',    label: 'Online Orders',     icon: ShoppingBag },
    { key: 'inventory', label: 'Inventory',         icon: Boxes },
    { key: 'ledger',    label: 'Returns Ledger',    icon: BookOpenCheck },
    { key: 'reverse',   label: 'Reverse Logistics', icon: Undo2 },
  ];
  const allowed = allowedTabsByRole[currentRole] || [];
  const activeLabel = NAV_ITEMS.find(n => n.key === activeTab)?.label || '';

  return (
    <ErrorBoundary>
    <div className="min-h-screen bg-[var(--color-clay-bg)] flex">
      {/* ── Sidebar ── */}
      <aside className={`fixed inset-y-0 left-0 z-40 w-64 bg-[var(--color-ent-sidebar)] flex flex-col transition-transform duration-200 md:translate-x-0 md:static md:shrink-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        {/* Brand */}
        <div className="h-16 flex items-center gap-3 px-5 border-b border-white/10">
          <div className="w-9 h-9 rounded-lg bg-[var(--color-clay-primary)] flex items-center justify-center">
            <Activity className="text-white w-5 h-5" />
          </div>
          <div>
            <div className="text-white font-bold tracking-tight leading-none">PharmOptima™</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Enterprise ERP</div>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-3 mb-2">Operations</div>
          {NAV_ITEMS.filter(n => allowed.includes(n.key)).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => { setActiveTab(key); setSidebarOpen(false); }}
              className={`ent-nav-item ${activeTab === key ? 'active' : ''}`}
            >
              <Icon size={17} />
              <span>{label}</span>
              {key === 'online' && (
                <span className="ml-auto text-[9px] font-bold bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded">LIVE</span>
              )}
            </button>
          ))}
        </nav>

        {/* User footer */}
        <div className="border-t border-white/10 p-4">
          <div className="flex items-center gap-3 mb-3">
            <span className="text-xl">{ROLE_CONFIG[currentRole]?.icon}</span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{actorName}</div>
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">{ROLE_CONFIG[currentRole]?.label}</div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 text-xs font-semibold text-slate-300 border border-white/15 rounded-lg py-2 hover:bg-white/10 hover:text-white transition-colors"
          >
            <LogOut size={13} /> Sign out
          </button>
        </div>
      </aside>

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/40 z-30 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* ── Main area ── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="h-16 bg-white border-b border-[var(--color-ent-border)] flex items-center gap-4 px-4 md:px-6 sticky top-0 z-20">
          <button className="md:hidden text-slate-500" onClick={() => setSidebarOpen(o => !o)}>
            {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div>
            <h1 className="text-base font-bold text-slate-800 leading-none">{activeLabel}</h1>
            <p className="text-[11px] text-slate-400 mt-0.5">Zero-Waste Edge ERP · Omnichannel ready</p>
          </div>
          <div className="ml-auto hidden sm:flex items-center gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Edge node synced
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 max-w-[1400px] w-full mx-auto">
          <div className={`w-full h-full flex-col flex-1 min-h-[700px] ${activeTab === 'pos' ? 'flex' : 'hidden'}`}>
            <PharmOptimaPOS />
          </div>
          <div className={activeTab === 'online' ? 'block' : 'hidden'}>
            <OnlineOrders />
          </div>
          <div className={activeTab === 'inventory' ? 'block' : 'hidden'}>
            <LegacyInventory inventory={legacyInventory} setInventory={setLegacyInventory} />
          </div>
          <div className={activeTab === 'ledger' ? 'block' : 'hidden'}>
            <CryptoLedger />
          </div>
          <div className={activeTab === 'reverse' ? 'block' : 'hidden'}>
            <ReverseLogistics />
          </div>
        </main>
      </div>
    </div>
    </ErrorBoundary>
  );
}

function Dashboard({ salesStats = {invoices: 0, revenue: 0}, alerts, setAlerts, status, setStatus, adilRequests, setAdilRequests, adilLocks, setAdilLocks }) {
  const [filterType, setFilterType] = useState('All');
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  useEffect(() => {
    // Only fetch once and cache the results 
    if (alerts.length === 0) {
      fetch('http://localhost:8000/api/dashboard/status')
        .then(res => res.json())
        .then(data => setStatus(data))
        .catch(err => console.error(err));

      fetch('http://localhost:8000/api/alerts')
        .then(res => res.json())
        .then(data => setAlerts(data))
        .catch(err => console.error(err));
    }
    if (adilRequests.length === 0) {
      fetch('http://localhost:8000/api/adil/requests')
        .then(res => res.json())
        .then(data => setAdilRequests(data))
        .catch(err => console.error(err));
    }
    if (adilLocks.length === 0) {
      fetch('http://localhost:8000/api/adil/locks')
        .then(res => res.json())
        .then(data => setAdilLocks(data))
        .catch(err => console.error(err));
    }
  }, [alerts.length, adilRequests.length, adilLocks.length, setAlerts, setStatus, setAdilRequests, setAdilLocks]);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
      {/* System Status */}
      <div className="col-span-1 flex flex-col gap-8">
        <div className="clay-card p-6 flex flex-col items-center text-center">
          <div className="w-20 h-20 rounded-full flex items-center justify-center clay-badge-success mb-4">
            <Server className="w-10 h-10" />
          </div>
          <h2 className="text-xl font-bold mb-1">Local Edge Node</h2>
          <p className="text-sm text-gray-500 flex items-center justify-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[var(--color-clay-success)] animate-pulse"></span>
            Synchronised
          </p>
        </div>

        <div className="clay-card p-6">
          <h3 className="font-bold flex items-center gap-2 mb-4 text-gray-700">
            <Layers className="w-5 h-5" /> XGBoost Model Status
          </h3>
          <div className="space-y-4">
            <div className="flex justify-between items-center text-sm">
              <span className="text-gray-500">Local Precision:</span>
              <span className="font-bold text-[var(--color-clay-success)]">{status.xgboost_precision}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-2 shadow-inner">
              <div className="bg-[var(--color-clay-success)] h-2 rounded-full" style={{ width: `${status.xgboost_precision}%` }}></div>
            </div>

            <div className="flex justify-between items-center text-sm mt-4">
              <span className="text-gray-500">FL Sync Readiness:</span>
              <span className="font-bold text-[var(--color-clay-primary)]">{status.federated_learning}</span>
            </div>
          </div>
        </div>

        <div className="clay-card p-6 bg-[var(--color-clay-primary)] text-white relative overflow-hidden shadow-lg">
          <div className="absolute top-0 right-0 -mr-4 -mt-4 bg-white/10 w-24 h-24 rounded-full"></div>
          <h3 className="font-bold flex items-center gap-2 mb-2 text-white/90">
            <TrendingUp className="w-5 h-5" /> Live Sales Matrix
          </h3>
          <div className="flex justify-between items-end mt-4">
            <div>
              <div className="text-white/70 text-sm">Revenue</div>
              <div className="text-2xl font-bold">₹{salesStats.revenue.toFixed(2)}</div>
            </div>
            <div className="text-right">
              <div className="text-white/70 text-sm">Invoices</div>
              <div className="text-xl font-bold">{salesStats.invoices}</div>
            </div>
          </div>
        </div>

        <div className="clay-card p-6">
          <h3 className="font-bold flex items-center gap-2 mb-4 text-gray-700">
            <ShieldCheck className="w-5 h-5" /> ADIL Lock Status
          </h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between text-gray-500">
              <span>Active Locks</span>
              <span className="font-bold text-[var(--color-clay-danger)]">{adilLocks.filter(l => l.status === "LOCKED").length}</span>
            </div>
            <div className="flex justify-between text-gray-500">
              <span>Recent Requests</span>
              <span className="font-bold text-[var(--color-clay-primary)]">{adilRequests.slice(0, 5).length}</span>
            </div>
            <div className="mt-3 max-h-32 overflow-y-auto border-t border-gray-100 pt-2">
              {adilRequests.length === 0 ? (
                <div className="text-xs text-gray-400">No ADIL requests yet.</div>
              ) : (
                adilRequests.slice(0, 5).map(r => (
                  <div key={r.id} className="text-xs text-gray-600 flex justify-between">
                    <span>Req #{r.id}</span>
                    <span className="font-bold">{r.status}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* DROP Alerts */}
      <div className="col-span-1 md:col-span-2 clay-card p-8 flex flex-col">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-2xl font-bold flex items-center gap-3">
            <Activity className="w-7 h-7 text-[var(--color-clay-danger)]" />
            DROP Alerts Matrix {alerts.length > 0 && <span className="ml-2 text-sm bg-red-100 text-red-600 px-2 py-1 rounded-full">{alerts.length}</span>}
          </h2>
          <button 
             onClick={() => {
               setIsAnalyzing(true);
               // Re-fetch simulated AI analytics securely
               fetch('http://localhost:8000/api/alerts')
                 .then(res => res.json())
                 .then(data => {
                   setAlerts(data);
                   setTimeout(() => setIsAnalyzing(false), 800);
                 })
                 .catch(err => {
                   console.error(err);
                   setIsAnalyzing(false);
                 });
             }}
             disabled={isAnalyzing}
             className="clay-button px-4 py-2 text-sm flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isAnalyzing ? 'animate-spin' : ''}`} /> 
            {isAnalyzing ? "Analyzing..." : "Run Analytics"}
          </button>
        </div>

        {/* Filters */}
        <div className="flex gap-2 mb-6 border-b border-gray-100 pb-4">
          <button onClick={() => setFilterType('All')} className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${filterType === 'All' ? 'bg-gray-800 text-white shadow-md' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>All</button>
          <button onClick={() => setFilterType('Critical')} className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${filterType === 'Critical' ? 'bg-red-600 text-white shadow-md' : 'bg-red-50 text-red-500 hover:bg-red-100'}`}>Critical</button>
          <button onClick={() => setFilterType('Warning')} className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${filterType === 'Warning' ? 'bg-orange-500 text-white shadow-md' : 'bg-orange-50 text-orange-500 hover:bg-orange-100'}`}>Warning</button>
        </div>

        <div className="space-y-4 max-h-[400px] overflow-y-auto pr-2">
          {alerts.length === 0 ? <p className="text-gray-500">No SLA alerts found.</p> : 
           alerts.filter(a => filterType === 'All' || a.urgency === filterType).length === 0 ? <p className="text-gray-500 text-center py-8">No alerts matching "{filterType}" category.</p> :
           alerts.filter(a => filterType === 'All' || a.urgency === filterType).map((alert, i) => (
            <div key={i} className="p-5 rounded-2xl bg-[var(--color-clay-surface)] border border-gray-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 transition-all hover:shadow-md">
              <div>
                <div className="flex items-center gap-3 mb-1">
                  <span className={`px-3 py-1 text-xs font-bold uppercase tracking-wider ${alert.urgency === 'Critical' ? 'clay-badge-danger' : 'text-orange-600 shadow-[var(--shadow-clay-out)] rounded-full'}`}>
                    {alert.urgency}
                  </span>
                  <span className="font-bold text-lg">{alert.med}</span>
                </div>
                <p className="text-sm text-gray-500 font-mono">Batch: {alert.id} | Expiry: {alert.expiry} | Stock: {alert.stock} units</p>
              </div>

              <div className="bg-[var(--color-clay-bg)] px-4 py-3 rounded-xl shadow-[var(--shadow-clay-in)] flex items-center gap-4 text-sm w-full md:w-auto">
                <div className="text-center">
                  <div className="text-gray-500 text-xs uppercase">Est. Sell</div>
                  <div className="font-bold text-gray-800">{alert.eta}</div>
                </div>
                <div className="h-8 w-px bg-gray-300"></div>
                <div className="text-center">
                  <div className="text-gray-500 text-xs uppercase">SLA Window</div>
                  <div className="font-bold text-[var(--color-clay-danger)]">{alert.window}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AcousticNode({ query, setQuery, results, setResults }) {
  const [isListening, setIsListening] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  // Predictive search effect
  useEffect(() => {
    if (query.length < 2) {
      setSuggestions([]);
      return;
    }

    const timeoutId = setTimeout(() => {
      fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(query)}`)
        .then(res => res.json())
        .then(data => {
          setSuggestions(data);
          setShowSuggestions(true);
        })
        .catch(err => console.error(err));
    }, 300); // 300ms debounce

    return () => clearTimeout(timeoutId);
  }, [query]);

  // Initialize Speech Recognition
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const recognition = SpeechRecognition ? new SpeechRecognition() : null;

  if (recognition) {
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-IN'; // Using Indian English layout for vernacular
  }

  const toggleListening = () => {
    if (!recognition) {
      alert("Browser does not support Speech API. Use Chrome or Edge.");
      return;
    }

    if (isListening) {
      recognition.stop();
      setIsListening(false);
    } else {
      recognition.start();
      setIsListening(true);
      recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        setQuery(transcript);
        setIsListening(false);
        // Auto trigger search using the recognized query
        executeSearch(transcript);
      };
      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);
    }
  };

  const executeSearch = (searchText) => {
    if (!searchText) {
      setResults([]);
      return;
    }

    fetch(`http://localhost:8000/api/search?query=${encodeURIComponent(searchText)}`)
      .then(res => res.json())
      .then(data => setResults(data))
      .catch(err => console.error(err));
  };

  const handleSearch = (e) => {
    e.preventDefault();
    executeSearch(query);
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
      <div className="clay-card p-8">
        <h2 className="text-2xl font-bold mb-6 flex items-center gap-3">
          <Database className="w-7 h-7 text-[var(--color-clay-primary)]" />
          Phonetic Vector Search
        </h2>
        <p className="text-gray-500 mb-8 leading-relaxed">
          Simulate an edge-node zero-latency search. The localized Redis cache maps vernacular audio variants to deterministic database nodes using Double Metaphone & Levenshtein.
        </p>

        <form onSubmit={handleSearch} className="relative mb-6">
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowSuggestions(true);
            }}
            onFocus={() => { if (suggestions.length > 0) setShowSuggestions(true); }}
            onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
            className="w-full clay-input py-4 pl-6 pr-[100px] text-lg font-medium text-gray-700"
            placeholder="e.g. 'Dollo', 'Azi-tral'"
          />

          {/* Autocomplete Dropdown */}
          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute top-16 left-0 right-0 bg-white border border-gray-100 rounded-2xl shadow-xl z-50 overflow-hidden max-h-64 overflow-y-auto">
              {suggestions.map((s, i) => (
                <div
                  key={i}
                  className="px-6 py-3 hover:bg-blue-50 cursor-pointer border-b border-gray-50 text-gray-700 transition-colors"
                  onClick={() => {
                    setQuery(s.name || s);
                    setShowSuggestions(false);
                    executeSearch(s.name || s);
                  }}
                >
                  <Search className="w-4 h-4 inline-block mr-2 text-gray-400" />
                  <span className="font-bold text-gray-800">{s.name || s}</span>
                  {s.composition && <span className="ml-2 text-xs text-gray-400 block pl-6">{s.composition}</span>}
                </div>
              ))}
            </div>
          )}

          <div className="absolute right-2 top-2 bottom-2 flex gap-2">
            <button
              type="button"
              onClick={toggleListening}
              className={`w-12 flex items-center justify-center rounded-xl shadow-md transition-colors ${isListening ? 'bg-red-500 text-white animate-pulse' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              title="Speak into Microphone"
            >
              <Mic className="w-5 h-5" />
            </button>
            <button type="submit" className="w-12 flex items-center justify-center rounded-xl bg-[var(--color-clay-primary)] text-white shadow-md hover:bg-blue-600 transition-colors">
              <Search className="w-5 h-5" />
            </button>
          </div>
        </form>

        <div className="bg-blue-50 text-blue-800 p-4 rounded-xl text-sm border border-blue-100 flex items-start gap-3">
          <Activity className="w-5 h-5 shrink-0 mt-0.5" />
          <p>
            <strong>Zero-Touch Acoustic Model:</strong> Click the microphone icon above and speak a highly colloquial or phonetically inaccurate medicine name. The browser's native Speech API will capture it, and our backend <code>Double Metaphone</code> engine will probabilistically correct and map it to the deterministic database entry instantly.
          </p>
        </div>
      </div>

      <div className="clay-card p-8 min-h-[350px]">
        <h3 className="text-xl font-bold mb-6 text-gray-700">Redis Cache Output</h3>

          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-gray-400">
              <Search className="w-12 h-12 mb-4 opacity-20" />
              <p>Enter a vernacular variant to map</p>
            </div>
          ) : (
            <div className="space-y-4">
              {results.map((r, i) => (
                <div key={i} className="bg-[var(--color-clay-bg)] p-5 rounded-2xl shadow-[var(--shadow-clay-in)]">
                  <div className="flex justify-between items-center mb-3">
                    <div>
                      <h4 className="text-xl font-bold text-[var(--color-clay-primary)]">{r.name}</h4>
                      {r.brand && <div className="text-xs text-gray-500 font-semibold">{r.brand}</div>}
                    </div>
                    <span className="clay-badge-success px-3 py-1 text-sm font-bold">Match: {r.score}%</span>
                  </div>
                  {r.composition && <div className="text-xs text-blue-600 font-bold mb-2 bg-blue-50/50 inline-block px-2 py-1 rounded">Salt: {r.composition}</div>}
                  <div className="flex gap-6 text-sm font-mono text-gray-600 border-t border-gray-200 pt-3">
                    <div><span className="font-bold text-gray-400">PHONETIC:</span> {r.phonetic_code || "—"}</div>
                    <div><span className="font-bold text-gray-400">DIST:</span> {r.distance}</div>
                    <div><span className="font-bold text-gray-400">TYPE:</span> {r.match_type}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}

function LegacyInventory({ inventory, setInventory }) {
  const [uploading, setUploading] = useState(false);
  const [ocrResult, setOcrResult] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [velocityFilter, setVelocityFilter] = useState('All');
  const [selectedFile, setSelectedFile] = useState(null);
  const [reorderSuggestions, setReorderSuggestions] = useState([]);
  const [editingHsn, setEditingHsn] = useState({});

  useEffect(() => {
    if (inventory.length === 0) {
      fetch('http://localhost:8000/api/inventory/velocity')
        .then(res => res.json())
        .then(data => setInventory(data))
        .catch(err => console.error(err));
    }
  }, [inventory.length, setInventory]);

  const refreshInventory = () => {
    fetch('http://localhost:8000/api/inventory/velocity')
      .then(res => res.json())
      .then(data => setInventory(data))
      .catch(err => console.error(err));
  };

  const filteredInventory = inventory.filter(row => {
    const matchesSearch = row.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          (row.hsn_code && row.hsn_code.toLowerCase().includes(searchQuery.toLowerCase())) || 
                          (row.id && row.id.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesVelocity = velocityFilter === 'All' || row.velocity === velocityFilter;
    return matchesSearch && matchesVelocity;
  });

  const handleOcrUpload = (e) => {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    const formData = new FormData();
    formData.append("file", selectedFile);
    
    // Upload actual bill to the OCR backend
    fetch('http://localhost:8000/api/ocr/ingest', { 
      method: 'POST',
      body: formData
    })
      .then(res => res.json())
      .then(data => {
        setOcrResult(data);
        setUploading(false);
        setSelectedFile(null); // Clear after upload
      })
      .catch(err => {
        console.error(err);
        setUploading(false);
      });
  };

  return (
    <div className="space-y-8">
      {/* OCR Ingestion Zone */}
      <div className="clay-card p-8 bg-[var(--color-clay-primary)] text-white">
        <h2 className="text-2xl font-bold mb-4 flex items-center gap-3">
          <UploadCloud className="w-7 h-7" /> OCR Wholesale Bill Ingestion
        </h2>

        {!ocrResult ? (
          <form onSubmit={handleOcrUpload} className="border-2 border-dashed border-blue-300 bg-blue-50/10 rounded-2xl p-8 text-center relative transition-colors focus-within:border-white hover:border-blue-100">
            <input 
               type="file" 
               className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" 
               accept=".jpg,.jpeg,.png,.pdf"
               onChange={(e) => setSelectedFile(e.target.files[0])}
            />
            <UploadCloud className="w-12 h-12 mx-auto mb-3 text-blue-200 pointer-events-none" />
            <p className="font-bold text-lg mb-1 pointer-events-none">Drag and drop vendor invoice</p>
            <p className="text-blue-200 text-sm mb-4 pointer-events-none">
               {selectedFile ? <span className="text-white font-bold bg-blue-600/50 px-2 py-1 rounded">{selectedFile.name}</span> : "Supported formats: JPG, PNG, PDF"}
            </p>
            <button type="submit" disabled={uploading || !selectedFile} className="bg-white text-[var(--color-clay-primary)] px-6 py-2 rounded-full font-bold shadow-lg shadow-blue-800/20 disabled:opacity-50 flex items-center gap-2 mx-auto relative z-10 transition-transform active:scale-95">
              {uploading ? <RefreshCw className="w-4 h-4 animate-spin" /> : (selectedFile ? "Process Uploaded Invoice" : "Select a File First")}
            </button>
          </form>
        ) : (
          <div className="bg-white text-gray-800 rounded-2xl p-6 shadow-inner">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 border-b pb-4 gap-4">
              <div className="flex items-center gap-3">
                <h3 className="font-bold text-lg flex items-center gap-2 text-[var(--color-clay-success)]"><ShieldCheck className="w-6 h-6" /> Ingested Invoice ({ocrResult.length} items)</h3>
                <span className="text-xs font-bold bg-green-100 text-green-800 px-3 py-1 rounded-full">Avg Confidence: {(ocrResult.reduce((sum, item) => sum + item.confidence, 0) / ocrResult.length).toFixed(1)}%</span>
              </div>
              
              <button
                onClick={() => {
                  setInventory([...inventory, ...ocrResult.map(r => ({
                    id: r.batch_no,
                    name: r.matched_name || r.medicine_name,
                    medicine_id: r.medicine_id,
                    stock: r.quantity,
                    expiry: r.expiry,
                    mrp: r.mrp || 0, pur_rate: 0, velocity: 'Normal',
                    hsn_code: r.hsn_code || '3004', gst: 12.0
                  }))]);
                  setOcrResult(null);
                }}
                className="bg-[var(--color-clay-success)] text-white text-sm font-bold px-4 py-2 rounded-xl shadow-[var(--shadow-clay-out)] hover:-translate-y-0.5 transition-all"
              >
                Accept All into Inventory
              </button>
            </div>
            
            <div className="space-y-3 max-h-[250px] overflow-y-auto pr-2">
              {ocrResult.map((item, i) => (
                <div key={i} className="grid grid-cols-2 md:grid-cols-5 gap-4 font-mono text-sm items-center p-4 rounded-xl border border-gray-100 bg-gray-50/50 hover:bg-gray-100 transition-colors">
                  <div className="md:col-span-2">
                    <span className="text-gray-400 block text-[10px] leading-tight mb-1 uppercase tracking-wider">Medicine Name</span>
                    <strong className="text-gray-800 text-base">{item.matched_name || item.medicine_name}</strong>
                    {item.matched_name && item.matched_name !== item.medicine_name && (
                      <span className="block text-[10px] text-gray-400 line-through">{item.medicine_name}</span>
                    )}
                    {item.composition && (
                      <span className="block text-[10px] text-blue-600">{item.composition}</span>
                    )}
                    {item.matched_name ? (
                      <span className={`inline-block mt-1 text-[9px] font-bold px-1.5 py-0.5 rounded ${item.match_score >= 0.8 ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                        ✓ CATALOGUE MATCH {(item.match_score * 100).toFixed(0)}%
                      </span>
                    ) : (
                      <span className="inline-block mt-1 text-[9px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-600">
                        ⚠ NO MATCH — verify manually
                      </span>
                    )}
                  </div>
                  <div><span className="text-gray-400 block text-[10px] leading-tight mb-1 uppercase tracking-wider">Batch No</span>{item.batch_no}</div>
                  <div>
                    <span className="text-gray-400 block text-[10px] leading-tight mb-1 uppercase tracking-wider">Expiry / HSN</span>
                    {item.expiry}
                    {item.hsn_code && <span className="block text-[10px] text-blue-500">{item.hsn_code}</span>}
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-400 block text-[10px] leading-tight mb-1 uppercase tracking-wider">Qty / MRP</span>
                    <span className="text-right">
                      <span className="font-bold text-[var(--color-clay-success)] text-lg block">+{item.quantity}</span>
                      {item.mrp > 0 && <span className="text-[10px] text-gray-500">₹{item.mrp.toFixed(2)}</span>}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <button onClick={() => setOcrResult(null)} className="mt-6 text-sm text-[var(--color-clay-primary)] font-bold decoration-2 underline hover:text-blue-800">Discard Scan</button>
          </div>
        )}
      </div>

      {/* Legacy Inventory Table with AI Additions */}
      <div className="clay-card p-0 overflow-hidden">
        <div className="p-6 border-b border-gray-100 flex flex-col md:flex-row justify-between items-start md:items-center bg-[var(--color-clay-surface)] gap-4">
          <div>
            <h2 className="text-xl font-bold text-gray-800">Legacy-Class Inventory Matrix</h2>
            <p className="text-sm text-gray-500">Enhanced with ML Velocity Categorization (Fast vs Slow Moving)</p>
          </div>
          
          <div className="flex flex-col md:flex-row gap-4 items-center w-full md:w-auto">
            <div className="relative w-full md:w-64">
              <Search className="absolute left-3 top-[50%] -translate-y-[50%] w-4 h-4 text-gray-400" />
              <input 
                type="text" 
                placeholder="Search medicines, HSN..." 
                className="w-full pl-10 pr-4 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-[var(--color-clay-primary)] text-sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            
              <div className="flex gap-2 text-sm bg-gray-50 p-1 rounded-lg shrink-0">
                <button onClick={() => setVelocityFilter(velocityFilter === 'Fast Moving' ? 'All' : 'Fast Moving')} className={`px-3 py-1 rounded transition-colors shadow-sm flex items-center gap-1 font-bold ${velocityFilter === 'Fast Moving' ? 'bg-[var(--color-clay-success)] text-white' : 'bg-white text-[var(--color-clay-success)]'}`}><TrendingUp className="w-4 h-4" /> Fast</button>
                <button onClick={() => setVelocityFilter(velocityFilter === 'Normal' ? 'All' : 'Normal')} className={`px-3 py-1 rounded transition-colors shadow-sm flex items-center gap-1 font-bold ${velocityFilter === 'Normal' ? 'bg-gray-500 text-white' : 'bg-white text-gray-500'}`}><Minus className="w-4 h-4" /> Normal</button>
                <button onClick={() => setVelocityFilter(velocityFilter === 'Slow Moving' ? 'All' : 'Slow Moving')} className={`px-3 py-1 rounded transition-colors shadow-sm flex items-center gap-1 font-bold ${velocityFilter === 'Slow Moving' ? 'bg-[var(--color-clay-danger)] text-white' : 'bg-white text-[var(--color-clay-danger)]'}`}><TrendingDown className="w-4 h-4" /> Slow</button>
                <button
                  onClick={() => {
                    fetch('http://localhost:8000/api/reorder/suggestions')
                      .then(res => res.json())
                      .then(data => setReorderSuggestions(data))
                      .catch(() => setReorderSuggestions([]));
                  }}
                  className="px-3 py-1 rounded transition-colors shadow-sm flex items-center gap-1 font-bold bg-yellow-400 text-black"
                >
                  Reorder ({reorderSuggestions.length})
                </button>
                <button
                  onClick={() => {
                    fetch('http://localhost:8000/api/medicines/hsn/backfill', { method: 'POST' })
                      .then(res => res.json())
                      .then(() => refreshInventory())
                      .catch(() => {});
                  }}
                  className="px-3 py-1 rounded transition-colors shadow-sm flex items-center gap-1 font-bold bg-blue-500 text-white"
                >
                  Auto-map HSN
                </button>
              </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-gray-50 text-gray-500 uppercase font-bold sticky top-0 border-b shadow-sm z-10">
              <tr>
                <th className="px-6 py-4">Item Name</th>
                <th className="px-6 py-4">HSN Code</th>
                <th className="px-6 py-4">Batch No.</th>
                <th className="px-6 py-4">Stock</th>
                <th className="px-6 py-4">Expiry</th>
                <th className="px-6 py-4">M.R.P.</th>
                <th className="px-6 py-4">Velocity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-[var(--color-clay-surface)]">
              {filteredInventory.map((row, i) => (
                <tr key={i} className="hover:bg-blue-50/50 transition-colors">
                  <td className="px-6 py-4 font-bold text-gray-800">{row.name}</td>
                  <td className="px-6 py-4 font-mono text-blue-600 font-bold">
                    {row.hsn_code ? (
                      row.hsn_code
                    ) : (
                      <div className="flex items-center gap-2">
                        <input
                          value={editingHsn[row.medicine_id] ?? ''}
                          onChange={(e) => setEditingHsn(prev => ({ ...prev, [row.medicine_id]: e.target.value }))}
                          className="w-24 px-2 py-1 text-xs border rounded"
                          placeholder="HSN"
                        />
                        <button
                          onClick={() => {
                            const hsn = editingHsn[row.medicine_id];
                            if (!hsn) return;
                            fetch(`http://localhost:8000/api/medicines/${row.medicine_id}/hsn?hsn_code=${encodeURIComponent(hsn)}`, { method: 'PATCH' })
                              .then(() => refreshInventory())
                              .catch(() => {});
                          }}
                          className="px-2 py-1 text-xs font-bold bg-green-600 text-white rounded"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4 font-mono text-gray-500">{row.id}</td>
                  <td className="px-6 py-4 font-mono">{row.stock}</td>
                  <td className="px-6 py-4 font-mono">{row.expiry}</td>
                  <td className="px-6 py-4 font-mono">₹{row.mrp.toFixed(2)}</td>
                  <td className="px-6 py-4">
                    {row.velocity === 'Fast Moving' && <span className="flex items-center gap-1 text-[var(--color-clay-success)] font-bold text-xs bg-green-50 px-2 py-1 rounded w-max"><TrendingUp className="w-3 h-3" /> {row.velocity}</span>}
                    {row.velocity === 'Normal' && <span className="flex items-center gap-1 text-gray-500 font-bold text-xs bg-gray-50 px-2 py-1 rounded w-max"><Minus className="w-3 h-3" /> {row.velocity}</span>}
                    {row.velocity === 'Slow Moving' && <span className="flex items-center gap-1 text-[var(--color-clay-danger)] font-bold text-xs bg-red-50 px-2 py-1 rounded w-max"><TrendingDown className="w-3 h-3" /> {row.velocity}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
            <div className="p-4 text-center text-sm text-gray-400 bg-gray-50 border-t">Showing {filteredInventory.length} matching out of {inventory.length} total records.</div>
          </div>
        </div>

        {reorderSuggestions.length > 0 && (
          <div className="clay-card p-6">
            <h3 className="text-lg font-bold mb-4">Reorder Suggestions</h3>
            <div className="space-y-2 text-sm">
              {reorderSuggestions.map((r, i) => (
                <div key={i} className="flex justify-between bg-gray-50 p-2 rounded">
                  <span className="font-bold">{r.medicine}</span>
                  <span>Qty: {r.suggested_reorder_qty}</span>
                  <span className="text-gray-500">Stock: {r.current_stock}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
  );
}

function CryptoLedger() {
  const [blocks, setBlocks] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState('');

  const withActorHeaders = (opts = {}) => ({
    ...opts,
    headers: {
      ...(opts.headers || {}),
      "X-ACTOR-NAME": localStorage.getItem("pharmoptima_actor") || "",
      "X-ACTOR-TYPE": (localStorage.getItem("pharmoptima_role") || "").toLowerCase(),
    }
  });

  const loadManifests = () => {
    fetch('http://localhost:8000/api/returns/manifests', withActorHeaders())
      .then(res => {
        if (!res.ok) throw new Error('Failed to load return manifests');
        return res.json();
      })
      .then(data => {
        if (Array.isArray(data)) {
          setBlocks(data);
        } else {
          setBlocks([]);
          setError('Invalid data format received');
        }
      })
      .catch(err => {
        console.error(err);
        setError('Failed to load return manifests');
        setBlocks([]);
      });
  };

  useEffect(() => {
    loadManifests();
  }, []);

  const runAnalysis = () => {
    setIsRunning(true);
    setError('');
    fetch('http://localhost:8000/api/returns/run', withActorHeaders({ method: 'POST' }))
      .then(res => res.json())
      .then(() => loadManifests())
      .catch(err => {
        console.error(err);
        setError('Return analysis failed');
      })
      .finally(() => setIsRunning(false));
  };

  const approveManifest = (id) => {
    fetch(`http://localhost:8000/api/returns/${id}/approve`, withActorHeaders({ method: 'POST' }))
      .then(res => {
        if (!res.ok) throw new Error('Approve failed');
        return res.json();
      })
      .then(() => loadManifests())
      .catch(err => {
        console.error(err);
        setError('Approve failed');
      });
  };

  const markReceived = (id) => {
    fetch(`http://localhost:8000/api/returns/${id}/mark-received`, withActorHeaders({ method: 'POST' }))
      .then(res => {
        if (!res.ok) throw new Error('Receive failed');
        return res.json();
      })
      .then(() => loadManifests())
      .catch(err => {
        console.error(err);
        setError('Mark received failed');
      });
  };

  const markTampered = (id) => {
    fetch(`http://localhost:8000/api/returns/${id}/mark-tampered`, withActorHeaders({ method: 'POST' }))
      .then(res => {
        if (!res.ok) throw new Error('Tamper flag failed');
        return res.json();
      })
      .then(() => loadManifests())
      .catch(err => {
        console.error(err);
        setError('Mark tampered failed');
      });
  };

  return (
    <div className="clay-card p-8 w-full max-w-4xl mx-auto">
      <div className="text-center mb-10">
        <div className="w-20 h-20 mx-auto clay-card flex items-center justify-center rounded-full mb-6">
          <ShieldCheck className="w-10 h-10 text-[var(--color-clay-primary)]" />
        </div>
        <h2 className="text-3xl font-bold mb-3 text-gray-800">Return Manifest Ledger</h2>
        <p className="text-gray-500 max-w-xl mx-auto">
          Hyperledger Fabric audit trail. These records are autonomously generated when the ADIL submodule deterministically locks inventory.
        </p>
        <div className="mt-4">
          <button
            onClick={runAnalysis}
            className="px-4 py-2 rounded-full text-sm font-bold bg-blue-600 text-white shadow-md hover:bg-blue-500 disabled:opacity-50"
            disabled={isRunning}
          >
            {isRunning ? "Analyzing..." : "Run Return Analysis"}
          </button>
        </div>
        {error && <div className="text-xs text-red-500 mt-3">{error}</div>}
      </div>

      <div className="space-y-6">
        {(!Array.isArray(blocks) || blocks.length === 0) ? <p className="text-center text-gray-500">No return manifests minted yet.</p> : blocks.map((b, i) => (
          <div key={i} className="relative pl-8 md:pl-0">
            {/* Timeline line */}
            <div className="hidden md:block absolute left-[50%] top-0 bottom-[-24px] w-px bg-gray-300 transform -translate-x-1/2"></div>

            <div className={`md:flex items-center justify-between w-full ${i % 2 === 0 ? 'md:flex-row-reverse' : ''}`}>
              <div className="mb-8 md:mb-0 md:w-5/12 clay-card p-6 border-l-4 border-[var(--color-clay-primary)]">
                <div className="flex justify-between items-center mb-2">
                  <div>
                    <div className="font-bold text-lg">{b.batch_id}</div>
                    <div className="text-xs text-gray-500">{b.medicine_name}</div>
                    <div className="text-[10px] text-blue-600 font-mono">HSN: {b.hsn_code || 'UNMAPPED'}</div>
                  </div>
                  <span className="text-xs font-bold text-gray-400 bg-gray-100 px-2 py-1 rounded-md">{b.tracking_status || b.status}</span>
                </div>
                <div className="text-sm font-mono bg-[var(--color-clay-bg)] p-3 rounded-lg shadow-[var(--shadow-clay-in)] text-gray-600 break-all">
                  TX: {b.ledger_tx_id || b.crypto_hash || "—"}
                </div>
                <div className="mt-3 text-xs text-gray-500">
                  Reason: {b.reason}
                </div>
                <div className="mt-2 text-[11px] text-gray-500">
                  From: <span className="font-bold">{b.created_by || "—"}</span> {b.supplier_name ? <>To: <span className="font-bold">{b.supplier_name}</span></> : null}
                </div>
                <div className="mt-1 text-[11px] text-gray-400 font-mono">
                  {b.created_at ? `Created: ${new Date(b.created_at).toLocaleString()}` : ""}
                </div>
                <div className="mt-3 flex items-center gap-2 text-sm font-bold">
                  <ShieldCheck className="w-4 h-4 text-[var(--color-clay-success)]" />
                  <span className={`${b.tamper_flag ? 'text-red-600' : 'text-[var(--color-clay-success)]'}`}>
                    {b.tamper_flag ? "TAMPERED" : b.status}
                  </span>
                  {b.hash_valid === false && (
                    <span className="text-red-600">HASH MISMATCH</span>
                  )}
                </div>
                <div className="mt-3 flex gap-2">
                  {b.status === "PENDING" && (
                    <button
                      onClick={() => approveManifest(b.id)}
                      className="px-3 py-1 rounded text-xs font-bold bg-green-600 text-white hover:bg-green-500"
                    >
                      Approve & Send
                    </button>
                  )}
                  {b.status === "SENT" && (
                    <button
                      onClick={() => markReceived(b.id)}
                      className="px-3 py-1 rounded text-xs font-bold bg-blue-600 text-white hover:bg-blue-500"
                    >
                      Mark Received
                    </button>
                  )}
                  {!b.tamper_flag && (
                    <button
                      onClick={() => markTampered(b.id)}
                      className="px-3 py-1 rounded text-xs font-bold bg-red-600 text-white hover:bg-red-500"
                    >
                      Mark Tampered
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SmartBilling({ salesCart, setSalesCart, purchaseItems, setPurchaseItems, salesStats, setSalesStats, billHistory, setBillHistory }) {
  const [mode, setMode] = useState('sales'); // sales or purchase

  return (
    <div className="clay-card p-6 md:p-8">
      <div className="flex justify-between items-center mb-8 border-b pb-4 border-gray-100">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-3 text-gray-800">
            <Layers className="w-6 h-6 text-[var(--color-clay-primary)]" />
            Intelligent ERP Entry
          </h2>
          <p className="text-gray-500 text-sm mt-1">AI-assisted retail POS and wholesale inbound ingestion</p>
        </div>

        <div className="bg-[var(--color-clay-surface)] p-1 rounded-full shadow-inner flex border border-gray-100">
          <button
            onClick={() => setMode('sales')}
            className={`px-6 py-2 rounded-full text-sm font-bold transition-colors ${mode === 'sales' ? 'bg-white text-[var(--color-clay-primary)] shadow-md' : 'text-gray-500 hover:text-gray-800'}`}
          >
            Sales Bill (POS)
          </button>
          <button
            onClick={() => setMode('purchase')}
            className={`px-6 py-2 rounded-full text-sm font-bold transition-colors ${mode === 'purchase' ? 'bg-white text-[var(--color-clay-success)] shadow-md' : 'text-gray-500 hover:text-gray-800'}`}
          >
            Purchase Entry
          </button>
        </div>
      </div>

      {mode === 'sales' ? <SalesEntry cart={salesCart} setCart={setSalesCart} salesStats={salesStats} setSalesStats={setSalesStats} billHistory={billHistory} setBillHistory={setBillHistory} /> : <PurchaseEntry items={purchaseItems} setItems={setPurchaseItems} />}
    </div>
  );
}

function SalesEntry({ cart, setCart, salesStats, setSalesStats, billHistory, setBillHistory }) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);

  // AI Substitution State
  const [substitutes, setSubstitutes] = useState([]);
  const [outOfStockItem, setOutOfStockItem] = useState(null);

  useEffect(() => {
    if (query.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      console.log("Fetching predictions for:", query);
      fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(query)}`)
        .then(res => {
          if (!res.ok) throw new Error("Backend unreachable");
          return res.json();
        })
        .then(data => {
          console.log("Suggestions received:", data.length);
          setSuggestions(data);
          setShowDropdown(true);
        })
        .catch(err => {
          console.error("Search fetch failed:", err);
          setSuggestions([]);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  const fetchSubstitute = (medId, medName, composition) => {
    fetch(`http://localhost:8000/api/billing/search/substitutes?medicine_id=${medId}`)
      .then(res => {
        if (!res.ok) throw new Error("Search failed");
        return res.json();
      })
      .then(data => {
        setOutOfStockItem({ name: medName, composition });
        setSubstitutes(data);
        setQuery('');
      })
      .catch(err => console.error("Substitute search failed", err));
  };

  const addItemToCart = (item) => {
    // Mock logic: if they pick "Dolo" we simulate out of stock and trigger AI
    if ((item.name || item).toUpperCase().includes("DOLO")) {
      fetchSubstitute(item.id, item.name, item.composition);
      setShowDropdown(false);
      return;
    }

    const existingIndex = cart.findIndex(c => c.name === item.name);
    if (existingIndex >= 0) {
      const updatedCart = [...cart];
      updatedCart[existingIndex].qty += 1;
      setCart(updatedCart);
      setQuery('');
      setSuggestions([]);
      return;
    }

    const hsnCode = item.hsn_code || item.hsn || "3004";
    let gstRate = 12; // Default for medicaments (3004)
    if (hsnCode.startsWith("33") || hsnCode.startsWith("2106")) gstRate = 18; // Cosmetics/Supplements
    else if (hsnCode.startsWith("3002")) gstRate = 5; // Vaccines

    const packsConfig = ["10's Strip", "15's Strip", "Bottle 100ml", "1's Tube", "30's Bottle"];
    const randomPack = packsConfig[Math.floor(Math.random() * packsConfig.length)];

    const newItem = {
      id: cart.length + 1,
      name: item.name,
      pack: randomPack,
      batch_id: `BN-${Math.floor(Math.random()*10000)}`,
      mrp: item.mrp || 0,
      p_rate: (item.mrp * 0.7).toFixed(2) || 0,
      gst: gstRate,
      cgst: gstRate / 2,
      sgst: gstRate / 2,
      hsn: hsnCode,
      qty: 1
    };
    setCart([...cart, newItem]);
    setQuery('');
    setSuggestions([]);
  };

  const updateQty = (index, newQty) => {
    const updatedCart = [...cart];
    updatedCart[index].qty = parseInt(newQty) || 1; // Prevent NaN or 0
    setCart(updatedCart);
  };

  const totalAmount = cart.reduce((sum, item) => sum + (item.mrp * item.qty), 0);

  // Dynamic GST calculation (Backward approach from inclusive MRP)
  const calcBillTotals = () => {
    let gross = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    cart.forEach(item => {
      const itemNet = item.mrp * item.qty;
      const taxFraction = item.gst / 100;
      const itemTaxable = itemNet / (1 + taxFraction);
      gross += itemTaxable;
      totalCgst += itemTaxable * (item.cgst / 100);
      totalSgst += itemTaxable * (item.sgst / 100);
    });
    return { gross, totalCgst, totalSgst, net: totalAmount };
  };

  const generateBill = () => {
    if (cart.length === 0) return;
    const { gross, totalCgst: cgst, totalSgst: sgst, net } = calcBillTotals();

    if (setSalesStats) {
      setSalesStats(prev => ({ invoices: prev.invoices + 1, revenue: prev.revenue + net }));
    }

    const invoiceId = `INV-${Math.floor(Math.random() * 100000)}`;
    if (setBillHistory) {
      setBillHistory(prev => [{ id: invoiceId, date: new Date().toLocaleString(), amount: net, items: cart.length }, ...prev]);
    }

    const printWindow = window.open('', '_blank');
    const tableRows = cart.map(item => `
      <tr>
        <td style="padding: 8px; border-bottom: 1px solid #ddd;">
          <strong>${item.name}</strong><br/>
          <span style="font-size: 11px; color: #555;">Pack: ${item.pack}</span>
        </td>
        <td style="padding: 8px; border-bottom: 1px solid #ddd;">
          ${item.hsn_code || item.hsn}<br/>
          <span style="font-size: 11px; color: #777;">Batch: ${item.batch_id}</span>
        </td>
        <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: center;">${item.qty}</td>
        <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: right;">Rs. ${item.mrp.toFixed(2)}</td>
        <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: right;">${item.gst}%</td>
        <td style="padding: 8px; border-bottom: 1px solid #ddd; text-align: right;">Rs. ${(item.mrp * item.qty).toFixed(2)}</td>
      </tr>
    `).join('');

    printWindow.document.write(`
      <html>
        <head>
          <title>Invoice ${invoiceId}</title>
          <style>
            body { font-family: 'Courier New', Courier, monospace; padding: 20px; color: #333; }
            h1 { text-align: center; color: #2c3e50; margin-bottom: 5px; }
            p { text-align: center; margin-top: 0; color: #7f8c8d; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th { text-align: left; padding: 10px; background-color: #f4f6f9; border-bottom: 2px solid #ccc; font-weight: bold; }
            .totals { margin-top: 20px; display: flex; justify-content: flex-end; }
            .totals table { width: 300px; }
            .totals td { padding: 5px; }
          </style>
        </head>
        <body>
          <h1>PharmOptima&trade; Edge ERP</h1>
          <p>Tax Invoice: ${invoiceId} | Date: ${new Date().toLocaleString()}</p>
          <table>
            <thead>
              <tr><th>Description</th><th>HSN/Batch</th><th style="text-align: center;">Qty</th><th style="text-align: right;">Rate</th><th style="text-align: right;">GST%</th><th style="text-align: right;">Amount</th></tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
          <div class="totals">
            <table>
              <tr><td>Gross Value (Taxable):</td><td style="text-align: right;">Rs. ${gross.toFixed(2)}</td></tr>
              <tr><td>Total CGST:</td><td style="text-align: right;">Rs. ${cgst.toFixed(2)}</td></tr>
              <tr><td>Total SGST:</td><td style="text-align: right;">Rs. ${sgst.toFixed(2)}</td></tr>
              <tr><td style="font-weight: bold; border-top: 1px solid #ccc; padding-top: 5px;">Net Payable:</td><td style="font-weight: bold; text-align: right; border-top: 1px solid #ccc; padding-top: 5px;">Rs. ${net.toFixed(2)}</td></tr>
            </table>
          </div>
          <p style="text-align: center; margin-top: 40px; font-size: 12px;">Thank you for your business!</p>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    setCart([]);
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        generateBill();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cart, totalAmount]);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
      {/* Sales Core Panel */}
      <div className="col-span-2 space-y-6">

        {/* Search Bar */}
        <div className="relative z-20">
          <Search className="absolute left-4 top-4 text-gray-400 w-5 h-5" />
          <input
            type="text"
            autoFocus
            className="w-full clay-input pl-12 pr-4 py-4 font-bold text-gray-800 text-lg"
            placeholder="Search by Brand Name or Salt (e.g., Paracetamol)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {showDropdown && suggestions.length > 0 && (
            <div className="absolute top-16 left-0 right-0 bg-white border border-gray-100 shadow-xl rounded-2xl overflow-hidden max-h-80 overflow-y-auto">
              {suggestions.map((s, i) => (
                <div
                  key={i}
                  className="px-6 py-3 cursor-pointer hover:bg-blue-50 border-b border-gray-50 flex items-center justify-between transition-colors"
                  onClick={() => addItemToCart(s)}
                >
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-gray-800 block">{s.name}</span>
                      {(s.hsn_code || s.hsn) && (
                        <span className="text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded border border-gray-200 font-mono">
                          HSN: {s.hsn_code || s.hsn}
                        </span>
                      )}
                    </div>
                    {s.composition && <span className="text-[11px] text-blue-600 font-medium bg-blue-50/50 px-2 py-0.5 rounded-full border border-blue-100/50">{s.composition}</span>}
                  </div>
                  <span className="text-xs font-bold text-gray-400 shrink-0">Add Item</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* AI Substitution Banner */}
        {outOfStockItem && (
          <div className="p-6 bg-orange-50 border border-orange-200 rounded-2xl animate-fade-in shadow-inner">
            <h3 className="text-orange-800 font-bold text-lg flex items-center gap-2 mb-2">
              <Activity className="w-5 h-5" /> Out of Stock: {outOfStockItem.name}
            </h3>
            <p className="text-sm text-orange-700 mb-4">
              AI Substitution Engine found <strong>{substitutes.length}</strong> available medicines with the exact same chemical composition: <span className="font-mono bg-white px-1 rounded">{outOfStockItem.composition}</span>
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {substitutes.length > 0 ? substitutes.map((sub, i) => (
                <div key={i} className="flex justify-between items-center bg-white p-3 rounded-xl border border-orange-100 shadow-sm hover:shadow-md transition-shadow cursor-pointer" onClick={() => {
                  addItemToCart(sub);
                  setOutOfStockItem(null);
                }}>
                  <div>
                    <div className="font-bold text-gray-800">{sub.name}</div>
                    <div className="text-xs text-gray-400 font-mono">Stock: {sub.total_stock} | ₹{sub.mrp}</div>
                  </div>
                  <button className="text-orange-500 hover:text-orange-700 font-bold">Pick</button>
                </div>
              )) : (
                <p className="text-sm text-gray-500 bg-white p-3 rounded-xl border">No direct substitutes found in inventory.</p>
              )}
            </div>
          </div>
        )}

        {/* Billing Matrix */}
        <div className="bg-[var(--color-clay-surface)] rounded-2xl overflow-hidden border border-gray-100">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-gray-100 text-gray-500 uppercase font-bold text-xs">
              <tr>
                <th className="px-4 py-3">Item Description</th>
                <th className="px-4 py-3">Batch/HSN</th>
                <th className="px-4 py-3 w-20 text-center">Qty</th>
                <th className="px-4 py-3 text-right">M.R.P</th>
                <th className="px-4 py-3 text-right">Tax (CG/SG)</th>
                <th className="px-4 py-3 text-right">Net Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {cart.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-4 py-12 text-center text-gray-400">Scan barcode or search for medicine to append line items.</td>
                </tr>
              ) : cart.map((item, i) => (
                <tr key={i} className="hover:bg-gray-50/50">
                  <td className="px-4 py-3 cursor-pointer hover:line-through hover:text-red-500 hover:decoration-red-500"
                    onClick={() => {
                      const newCart = [...cart];
                      newCart.splice(i, 1);
                      setCart(newCart);
                    }}
                    title="Click to remove item"
                  >
                    <div className="font-bold text-gray-800">{item.name}</div>
                    <div className="text-[10px] text-gray-400 font-mono tracking-widest uppercase">{item.pack}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    <span className="block text-gray-600">{item.batch_id}</span>
                    <span className="block text-blue-500 font-bold">{item.hsn_code || item.hsn}</span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <input 
                      type="number" 
                      min="1" 
                      value={item.qty} 
                      onChange={(e) => updateQty(i, e.target.value)} 
                      className="w-16 p-1 border rounded text-center font-bold" 
                    />
                  </td>
                  <td className="px-4 py-3 text-right font-mono">₹{item.mrp.toFixed(2)}</td>
                  <td className="px-4 py-3 text-right font-mono text-xs text-green-600">
                    <div>{item.cgst}%</div>
                    <div>{item.sgst}%</div>
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-[var(--color-clay-primary)]">₹{(item.mrp * item.qty).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Checkout Sidebar */}
      <div className="col-span-1">
        <div className="clay-card p-6 sticky top-6">
          <h3 className="font-bold text-gray-400 uppercase tracking-widest text-xs mb-4">Invoice Summary</h3>

          {(() => {
            const { gross, totalCgst, totalSgst } = calcBillTotals();
            return (
              <div className="space-y-3 font-mono text-sm border-b border-gray-100 pb-4 mb-4">
                <div className="flex justify-between text-gray-600">
                  <span>Gross Total:</span>
                  <span>₹{gross.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-green-600">
                  <span>Total CGST:</span>
                  <span>₹{totalCgst.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-green-600">
                  <span>Total SGST:</span>
                  <span>₹{totalSgst.toFixed(2)}</span>
                </div>
              </div>
            );
          })()}

          <div className="flex justify-between items-end mb-8">
            <span className="font-bold text-gray-500">NET PAYABLE:</span>
            <span className="text-3xl font-bold text-[var(--color-clay-primary)]">₹{totalAmount.toFixed(2)}</span>
          </div>

          <button onClick={generateBill} className="w-full py-4 rounded-xl bg-[var(--color-clay-primary)] text-white font-bold text-lg shadow-lg hover:shadow-xl hover:-translate-y-1 transition-all disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none" disabled={cart.length === 0}>
            Generate Bill G
          </button>
        </div>
      </div>
    </div>
  );
}

function PurchaseEntry({ items, setItems }) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);

  useEffect(() => {
    // Exactly 2 letters trigger the search filter
    if (query.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(query)}`)
        .then(res => {
          if (!res.ok) throw new Error("Backend unavailable");
          return res.json();
        })
        .then(data => setSuggestions(data))
        .catch(err => console.error("Search failed:", err));
    }, 200); // Snappy debounce
    return () => clearTimeout(timer);
  }, [query]);

  const addPurchaseItem = (med) => {
    const newItem = {
      name: med.name,
      batch: med.batch_id || `NEW-${Math.floor(Math.random() * 1000)}`,
      mrp: med.mrp || 60.0,
      prate: med.p_rate || 42.0,
      gst: med.gst_percentage ? `${med.gst_percentage}%` : "12%"
    };
    setItems([newItem, ...items]);
    setQuery('');
    setSuggestions([]);
  };

  return (
    <div className="bg-[var(--color-clay-surface)] border border-gray-100 rounded-2xl p-8 min-h-[400px]">
      <div className="text-center mb-10">
        <div className="w-16 h-16 bg-white shadow-[var(--shadow-clay-out)] rounded-full flex items-center justify-center mx-auto mb-4">
          <Database className="w-8 h-8 text-[var(--color-clay-primary)]" />
        </div>
        <h3 className="text-2xl font-bold text-gray-800 mb-2">Wholesale Inbound Entry</h3>
        <p className="max-w-md mx-auto text-gray-500">Add new stock to inventory via dynamic medicine lookup.</p>
      </div>

      {/* Global Search for Purchase */}
      <div className="max-w-2xl mx-auto mb-10 relative">
        <div className="relative">
          <Search className="absolute left-4 top-4 text-gray-400 w-5 h-5" />
          <input
            type="text"
            className="w-full clay-input pl-12 pr-4 py-4 font-bold text-gray-800 text-lg"
            placeholder="Type at least 2 letters to filter medicines..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {suggestions.length > 0 && (
          <div className="absolute top-20 left-0 right-0 bg-white border border-gray-100 shadow-2xl rounded-2xl overflow-hidden z-50 animate-fade-in max-h-80 overflow-y-auto">
            <div className="bg-gray-50 px-4 py-2 text-xs font-bold text-gray-400 uppercase tracking-widest border-b">Search Results</div>
            {suggestions.map((s, i) => (
              <div
                key={i}
                className="px-6 py-4 cursor-pointer hover:bg-blue-50 border-b border-gray-50 flex justify-between items-center transition-colors"
                onClick={() => addPurchaseItem(s)}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-800 block text-lg">{s.name}</span>
                    {(s.hsn_code || s.hsn) && <span className="text-[10px] bg-gray-200 text-gray-600 px-2 py-0.5 rounded font-mono">HSN: {s.hsn_code || s.hsn}</span>}
                  </div>
                  {s.composition && <span className="text-xs text-blue-600 font-medium">{s.composition}</span>}
                </div>
                <div className="bg-blue-600 text-white px-4 py-1.5 rounded-full text-xs font-bold shadow-md shrink-0">Add to Invoice</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="w-full max-w-4xl mx-auto border rounded-xl overflow-hidden shadow-inner bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-100 font-bold border-b text-gray-500 uppercase text-xs tracking-wider">
            <tr>
              <th className="p-4">Item Description</th>
              <th className="p-4">Batch</th>
              <th className="p-4 text-right">M.R.P</th>
              <th className="p-4 text-right">P.Rate</th>
              <th className="p-4 text-right">GST%</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {items.map((item, idx) => (
              <tr key={idx} className="hover:bg-blue-50/30 transition-colors">
                <td className="p-4 font-bold text-gray-800">{item.name}</td>
                <td className="p-4 font-mono text-gray-400 text-xs">{item.batch}</td>
                <td className="p-4 text-right font-mono text-gray-600">₹{parseFloat(item.mrp).toFixed(2)}</td>
                <td className="p-4 text-right font-mono text-gray-600">₹{parseFloat(item.prate).toFixed(2)}</td>
                <td className="p-4 text-right text-green-600 font-bold">{item.gst}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default App;
