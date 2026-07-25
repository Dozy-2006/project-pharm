import React, { useState, useEffect, useCallback } from 'react';
import {
  Package, Truck, Building2, Factory, CheckCircle2, MapPin,
  RefreshCw, ArrowRight, Clock, ShieldCheck, ChevronDown,
  ChevronUp, AlertTriangle, RotateCcw, IndianRupee, Hash,
  CircleDot, Zap, ArrowLeftRight, Filter
} from 'lucide-react';

const API = 'http://localhost:8000/api/returns';

function getHeaders(extra = {}) {
  return {
    'Authorization': `Bearer ${localStorage.getItem('pharmoptima_token') || ''}`,
    'X-ACTOR-NAME': localStorage.getItem('pharmoptima_actor') || '',
    'X-ACTOR-TYPE': (localStorage.getItem('pharmoptima_role') || '').toLowerCase(),
    ...extra,
  };
}

const withActorHeaders = (opts = {}) => ({
  ...opts,
  headers: { ...getHeaders(), ...(opts.headers || {}) },
});

// Which action buttons each role can see at a given stage/status
function allowedActions(role, stage, status, tamperFlag) {
  if (tamperFlag) return [];
  const actions = [];
  if ((role === 'pharmacy' || role === 'company') && status === 'PENDING') actions.push('approve');
  if ((role === 'wholesale' || role === 'company') && ['INITIATED', 'WHOLESALER_PICKUP', 'WHOLESALER_RECEIVED'].includes(stage) && status !== 'PENDING') actions.push('advance');
  if ((role === 'supplier' || role === 'company') && ['SUPPLIER_TRANSIT', 'SUPPLIER_RECEIVED'].includes(stage)) actions.push('advance');
  if ((role === 'manufacturer' || role === 'company') && ['MANUFACTURER_TRANSIT', 'MANUFACTURER_RECEIVED'].includes(stage)) actions.push('advance');
  if ((role === 'supplier' || role === 'wholesale' || role === 'manufacturer' || role === 'company') && ['SENT', 'APPROVED'].includes(status)) actions.push('confirm');
  if ((role === 'supplier' || role === 'wholesale' || role === 'manufacturer' || role === 'company') && stage !== 'COMPLETED' && !tamperFlag) actions.push('tamper');
  return actions;
}

// ─────────────────────────────────────────────
// Pipeline Stage Config
// ─────────────────────────────────────────────
const STAGE_ICONS = {
  INITIATED: Package,
  WHOLESALER_PICKUP: Truck,
  WHOLESALER_RECEIVED: Building2,
  SUPPLIER_TRANSIT: Truck,
  SUPPLIER_RECEIVED: Building2,
  MANUFACTURER_TRANSIT: Truck,
  MANUFACTURER_RECEIVED: Factory,
  COMPLETED: CheckCircle2,
};

const STAGE_COLORS = {
  INITIATED: '#6366f1',
  WHOLESALER_PICKUP: '#f59e0b',
  WHOLESALER_RECEIVED: '#10b981',
  SUPPLIER_TRANSIT: '#f59e0b',
  SUPPLIER_RECEIVED: '#10b981',
  MANUFACTURER_TRANSIT: '#f59e0b',
  MANUFACTURER_RECEIVED: '#7c3aed',
  COMPLETED: '#22c55e',
};

const STAGE_LABELS = {
  INITIATED: 'Initiated',
  WHOLESALER_PICKUP: 'Wholesaler Pickup',
  WHOLESALER_RECEIVED: 'Wholesaler Received',
  SUPPLIER_TRANSIT: 'Supplier Transit',
  SUPPLIER_RECEIVED: 'Supplier Received',
  MANUFACTURER_TRANSIT: 'Manufacturer Transit',
  MANUFACTURER_RECEIVED: 'Manufacturer Received',
  COMPLETED: 'Completed',
};

// Supply chain: Pharmacy → Wholesaler → Supplier (C&F) → Manufacturer (HQ)
const PIPELINE_STAGES = [
  'INITIATED', 'WHOLESALER_PICKUP', 'WHOLESALER_RECEIVED',
  'SUPPLIER_TRANSIT', 'SUPPLIER_RECEIVED',
  'MANUFACTURER_TRANSIT', 'MANUFACTURER_RECEIVED', 'COMPLETED'
];

const REASON_LABELS = {
  EXPIRY_RISK: 'Expiry Risk',
  EXPIRED: 'Expired',
  DAMAGED: 'Damaged',
  RECALL: 'Product Recall',
};

const REASON_COLORS = {
  EXPIRY_RISK: { bg: '#fef3c7', text: '#92400e', border: '#fcd34d' },
  EXPIRED: { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5' },
  DAMAGED: { bg: '#fce7f3', text: '#9d174d', border: '#f9a8d4' },
  RECALL: { bg: '#ede9fe', text: '#5b21b6', border: '#c4b5fd' },
};


// ═══════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════
export default function ReverseLogistics() {
  const [view, setView] = useState('dashboard'); // dashboard | tracking | initiate
  const [shipments, setShipments] = useState([]);
  const [stats, setStats] = useState(null);
  const [selectedShipment, setSelectedShipment] = useState(null);
  const [loading, setLoading] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [pipelineInfo, setPipelineInfo] = useState(null);
  const [stageFilter, setStageFilter] = useState('ALL');
  const [sealInfo, setSealInfo] = useState(null);
  const [consignments, setConsignments] = useState([]);
  const currentRole = localStorage.getItem('pharmoptima_role') || 'pharmacy';

  const fetchShipments = useCallback(() => {
    setLoading(true);
    fetch(`${API}/`, withActorHeaders())
      .then(r => {
        if (!r.ok) throw new Error('Failed to fetch shipments');
        return r.json();
      })
      .then(data => {
        if (Array.isArray(data)) {
          setShipments(data);
        } else {
          setShipments([]);
        }
        setLoading(false);
      })
      .catch(() => {
        setShipments([]);
        setLoading(false);
      });
  }, []);

  const fetchStats = useCallback(() => {
    fetch(`${API}/stats`, withActorHeaders()).then(r => r.json()).then(setStats).catch(() => {});
  }, []);

  const fetchAlerts = useCallback(() => {
    fetch('http://localhost:8000/api/alerts')
      .then(r => r.json())
      .then(setAlerts)
      .catch(() => {});
  }, []);

  const fetchPipeline = useCallback(() => {
    fetch(`${API}/pipeline`, withActorHeaders()).then(r => r.json()).then(setPipelineInfo).catch(() => {});
  }, []);

  useEffect(() => {
    fetchShipments();
    fetchStats();
    fetchAlerts();
    fetchPipeline();
  }, [fetchShipments, fetchStats, fetchAlerts, fetchPipeline]);

  const handleViewShipment = (id) => {
    fetch(`${API}/${id}`, withActorHeaders())
      .then(r => r.json())
      .then(data => {
        setSelectedShipment(data);
        setView('tracking');
      })
      .catch(err => console.error(err));
  };

  const handleAdvance = (id) => {
    const seal = window.prompt(
      'SCAN-TO-ADVANCE\n\nScan or type the seal code printed on the parcel label\n(format: XXXX-XXXX-XXXX):'
    );
    if (seal === null) return; // cancelled
    fetch(`${API}/${id}/advance`, withActorHeaders({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seal: seal.trim() })
    }))
      .then(r => r.ok ? r.json() : r.json().then(e => { throw new Error(e.detail || 'Advance failed'); }))
      .then(data => {
        if (data.next_seal_code) {
          setSealInfo({
            manifest_id: id,
            seal_code: data.next_seal_code,
            qr_payload: data.next_qr_payload,
            current_stage: data.current_stage,
            just_advanced: true,
          });
        }
        fetchShipments();
        fetchStats();
        if (selectedShipment && selectedShipment.id === id) {
          handleViewShipment(id);
        }
      })
      .catch(err => alert(`⛔ ${err.message}`));
  };

  const handleShowSeal = (id) => {
    fetch(`${API}/${id}/seal`, withActorHeaders())
      .then(r => r.ok ? r.json() : r.json().then(e => { throw new Error(e.detail || 'Seal fetch failed'); }))
      .then(data => setSealInfo({ ...data, just_advanced: false }))
      .catch(err => alert(`Seal unavailable: ${err.message}`));
  };

  const fetchConsignments = useCallback(() => {
    fetch(`${API}/consignments`, withActorHeaders())
      .then(r => r.json())
      .then(d => setConsignments(Array.isArray(d) ? d : []))
      .catch(() => setConsignments([]));
  }, []);

  useEffect(() => { fetchConsignments(); }, [fetchConsignments]);

  const handleShowCartonSeal = (c) => {
    setSealInfo({
      manifest_id: c.consignment_no,
      current_stage: c.current_stage,
      seal_code: c.seal_code,
      qr_payload: c.qr_payload,
      just_advanced: false,
      is_carton: true,
      item_count: c.item_count,
    });
  };

  const handleCartonAdvance = (c) => {
    const seal = window.prompt(
      `SCAN CARTON ${c.consignment_no}\n\nOne scan accepts all ${c.item_count} items inside.\nScan or type the seal on the carton label:`
    );
    if (seal === null) return;
    fetch(`${API}/consignments/${c.id}/advance`, withActorHeaders({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seal: seal.trim() })
    }))
      .then(r => r.ok ? r.json() : r.json().then(e => { throw new Error(e.detail || 'Advance failed'); }))
      .then(data => {
        setSealInfo({
          manifest_id: data.consignment_no,
          current_stage: data.current_stage,
          seal_code: data.next_seal_code,
          qr_payload: data.next_qr_payload,
          just_advanced: true,
          is_carton: true,
          item_count: data.items_advanced,
        });
        fetchConsignments();
        fetchShipments();
        fetchStats();
      })
      .catch(err => alert(`⛔ ${err.message}`));
  };

  const handleApprove = (id) => {
    fetch(`${API}/${id}/approve`, withActorHeaders({ method: 'POST' }))
      .then(r => r.ok ? r.json() : r.json().then(e => { throw new Error(e.detail); }))
      .then(() => { fetchShipments(); fetchStats(); if (selectedShipment?.id === id) handleViewShipment(id); })
      .catch(err => alert(`Approve failed: ${err.message}`));
  };

  const handleConfirm = (id) => {
    fetch(`${API}/${id}/confirm`, withActorHeaders({ method: 'POST' }))
      .then(r => r.ok ? r.json() : r.json().then(e => { throw new Error(e.detail); }))
      .then(() => { fetchShipments(); fetchStats(); if (selectedShipment?.id === id) handleViewShipment(id); })
      .catch(err => alert(`Confirm failed: ${err.message}`));
  };

  const handleMarkTampered = (id) => {
    if (!confirm('Mark this shipment as TAMPERED? This cannot be undone.')) return;
    fetch(`${API}/${id}/mark-tampered`, withActorHeaders({ method: 'POST' }))
      .then(r => r.ok ? r.json() : r.json().then(e => { throw new Error(e.detail); }))
      .then(() => { fetchShipments(); fetchStats(); if (selectedShipment?.id === id) handleViewShipment(id); })
      .catch(err => alert(`Mark tampered failed: ${err.message}`));
  };

  const handleInitiateReturn = (alert) => {
    fetch(`${API}/initiate`, withActorHeaders({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        batch_id: alert.id,
        medicine_name: alert.med,
        quantity: alert.stock,
        reason: alert.urgency === 'Critical' ? 'EXPIRED' : 'EXPIRY_RISK',
      })
    }))
      .then(r => {
        if (!r.ok) return r.json().then(e => { throw new Error(e.detail); });
        return r.json();
      })
      .then(() => {
        fetchShipments();
        fetchStats();
        fetchAlerts();
      })
      .catch(err => alert(`Return already exists or error: ${err.message}`));
  };

  const filteredShipments = Array.isArray(shipments)
    ? (stageFilter === 'ALL' ? shipments : shipments.filter(s => s.current_stage === stageFilter))
    : [];

  return (
    <div className="space-y-8">
      {/* ── Tamper-evident seal modal ── */}
      {sealInfo && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 100,
            background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(2px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
          onClick={() => setSealInfo(null)}
        >
          <div
            className="clay-card"
            style={{ background: '#fff', maxWidth: 380, width: '100%', padding: 28, textAlign: 'center' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 2, color: '#6366f1', textTransform: 'uppercase', marginBottom: 6 }}>
              {sealInfo.just_advanced ? 'Custody accepted — new seal issued' : sealInfo.is_carton ? 'Carton Seal (covers all items)' : 'Tamper-Evident Seal'}
            </div>
            <div style={{ fontSize: 13, color: '#64748b', marginBottom: 16 }}>
              {sealInfo.is_carton ? `Carton ${sealInfo.manifest_id} · ${sealInfo.item_count} items` : `Manifest #${sealInfo.manifest_id}`} · {sealInfo.current_stage}
            </div>
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(sealInfo.qr_payload || '')}`}
              alt="Seal QR"
              width={180} height={180}
              style={{ margin: '0 auto 16px', border: '1px solid #e2e8f0', borderRadius: 12, padding: 8 }}
            />
            <div style={{
              fontFamily: 'monospace', fontSize: 26, fontWeight: 800, letterSpacing: 2,
              color: '#0f172a', background: '#f1f5f9', borderRadius: 12, padding: '12px 8px', marginBottom: 12,
            }}>
              {sealInfo.seal_code}
            </div>
            <p style={{ fontSize: 11.5, color: '#94a3b8', lineHeight: 1.5, marginBottom: 16 }}>
              Print this label and affix it to the parcel before hand-off.
              The receiving tier must scan or enter this exact code to accept custody —
              it is derived from the custody chain and cannot be forged.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <button
                onClick={() => { navigator.clipboard?.writeText(sealInfo.seal_code); }}
                style={{ padding: '9px 18px', borderRadius: 10, border: '1px solid #e2e8f0', background: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer', color: '#334155' }}
              >
                Copy code
              </button>
              <button
                onClick={() => window.print()}
                style={{ padding: '9px 18px', borderRadius: 10, border: 'none', background: '#4338ca', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}
              >
                Print label
              </button>
              <button
                onClick={() => setSealInfo(null)}
                style={{ padding: '9px 18px', borderRadius: 10, border: 'none', background: '#f1f5f9', fontWeight: 700, fontSize: 12, cursor: 'pointer', color: '#64748b' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="clay-card p-8" style={{
        background: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #4338ca 100%)',
        color: '#fff',
        position: 'relative',
        overflow: 'hidden'
      }}>
        <div style={{
          position: 'absolute', top: -40, right: -40,
          width: 200, height: 200, borderRadius: '50%',
          background: 'rgba(255,255,255,0.05)'
        }} />
        <div style={{
          position: 'absolute', bottom: -60, left: '30%',
          width: 300, height: 300, borderRadius: '50%',
          background: 'rgba(255,255,255,0.03)'
        }} />

        <div style={{ position: 'relative', zIndex: 1 }}>
          <div className="flex justify-between items-start flex-wrap gap-4">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <div style={{
                  width: 48, height: 48, borderRadius: 16,
                  background: 'rgba(255,255,255,0.15)',
                  backdropFilter: 'blur(10px)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}>
                  <RotateCcw className="w-6 h-6" />
                </div>
                <h1 style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em' }}>
                  Reverse Logistics
                </h1>
              </div>
              <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 14, maxWidth: 500 }}>
                Track expired medicine returns through the supply chain:
                Pharmacy → Wholesaler → Supplier → Head Office
              </p>
            </div>

            {/* View Toggle */}
            <div style={{
              display: 'flex', gap: 4, padding: 4, borderRadius: 16,
              background: 'rgba(255,255,255,0.1)', backdropFilter: 'blur(10px)'
            }}>
              {[
                { key: 'dashboard', label: 'Dashboard', icon: ArrowLeftRight },
                ...((['pharmacy', 'company'].includes(currentRole)) ? [{ key: 'initiate', label: 'Initiate Return', icon: Zap }] : []),
              ].map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => setView(key)}
                  style={{
                    padding: '10px 20px', borderRadius: 12, border: 'none',
                    fontWeight: 700, fontSize: 13, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: 8,
                    background: view === key ? '#fff' : 'transparent',
                    color: view === key ? '#312e81' : 'rgba(255,255,255,0.7)',
                    transition: 'all 0.2s ease'
                  }}
                >
                  <Icon className="w-4 h-4" />{label}
                </button>
              ))}
            </div>
          </div>

          {/* Stats Row */}
          {stats && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mt-8">
              {[
                { label: 'Total Returns', value: stats.total, color: '#818cf8' },
                { label: 'Active', value: stats.active, color: '#fbbf24' },
                { label: 'In Transit', value: stats.in_transit, color: '#f97316' },
                { label: 'Completed', value: stats.completed, color: '#34d399' },
                { label: 'Credit Pending', value: `₹${stats.credit_notes?.pending || 0}`, color: '#f43f5e' },
              ].map((s, i) => (
                <div key={i} style={{
                  padding: '16px 20px', borderRadius: 16,
                  background: 'rgba(255,255,255,0.08)',
                  backdropFilter: 'blur(10px)',
                  border: '1px solid rgba(255,255,255,0.1)'
                }}>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: 1, marginBottom: 4 }}>
                    {s.label}
                  </div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: s.color }}>
                    {s.value}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* View Content */}
      {view === 'tracking' && selectedShipment ? (
        <TrackingView
          shipment={selectedShipment}
          role={currentRole}
          onBack={() => { setView('dashboard'); setSelectedShipment(null); }}
          onAdvance={handleAdvance}
          onShowSeal={handleShowSeal}
          onApprove={handleApprove}
          onConfirm={handleConfirm}
          onMarkTampered={handleMarkTampered}
          onRefresh={() => handleViewShipment(selectedShipment.id)}
        />
      ) : view === 'initiate' ? (
        <InitiateView alerts={alerts} onInitiate={handleInitiateReturn} pipelineInfo={pipelineInfo} role={currentRole} />
      ) : (
        <>
        {consignments.length > 0 && (
          <div className="clay-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 style={{ fontSize: 17, fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Package className="w-5 h-5" style={{ color: '#4338ca' }} />
                Consignments (Cartons)
              </h2>
              <span style={{ fontSize: 11, color: '#94a3b8' }}>
                One carton = one QR seal covering every item inside
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {consignments.map(c => (
                <div key={c.id} style={{
                  border: '1px solid #e2e8f0', borderRadius: 14, padding: 16,
                  background: c.tampered_items > 0 ? '#fef2f2' : '#fafafa',
                }}>
                  <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
                    <div>
                      <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: 14, color: '#1e293b' }}>{c.consignment_no}</span>
                      {c.parent_id && (
                        <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 700, background: '#ede9fe', color: '#6d28d9', padding: '2px 8px', borderRadius: 99 }}>
                          SPLIT FROM #{c.parent_id}
                        </span>
                      )}
                    </div>
                    <span style={{
                      fontSize: 10, fontWeight: 800, padding: '3px 10px', borderRadius: 99,
                      background: `${STAGE_COLORS[c.current_stage] || '#6366f1'}18`,
                      color: STAGE_COLORS[c.current_stage] || '#6366f1',
                    }}>
                      {STAGE_LABELS[c.current_stage] || c.current_stage}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
                    → {c.destination || 'Unassigned'} · {c.item_count} item{c.item_count !== 1 ? 's' : ''}
                    {c.tampered_items > 0 && <span style={{ color: '#dc2626', fontWeight: 700 }}> · {c.tampered_items} tampered</span>}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 10 }}>
                    {(c.items || []).slice(0, 3).map(i => i.medicine_name).filter(Boolean).join(' · ')}
                    {c.item_count > 3 ? ` +${c.item_count - 3} more` : ''}
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <button onClick={() => handleShowCartonSeal(c)} style={{
                      padding: '7px 14px', borderRadius: 10, border: '1px solid #c7d2fe',
                      background: '#eef2ff', color: '#4338ca', fontWeight: 700, fontSize: 11,
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5,
                    }}>
                      <ShieldCheck className="w-3.5 h-3.5" /> Carton Seal
                    </button>
                    {c.current_stage !== 'COMPLETED' && (
                      <button onClick={() => handleCartonAdvance(c)} style={{
                        padding: '7px 14px', borderRadius: 10, border: 'none',
                        background: '#4338ca', color: '#fff', fontWeight: 700, fontSize: 11,
                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5,
                      }}>
                        <ArrowRight className="w-3.5 h-3.5" /> Scan Carton to Advance
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <DashboardView
          shipments={filteredShipments}
          allShipments={shipments}
          loading={loading}
          onView={handleViewShipment}
          onAdvance={handleAdvance}
          onShowSeal={handleShowSeal}
          onApprove={handleApprove}
          onConfirm={handleConfirm}
          onMarkTampered={handleMarkTampered}
          onRefresh={() => { fetchShipments(); fetchStats(); }}
          stageFilter={stageFilter}
          setStageFilter={setStageFilter}
          stats={stats}
          role={currentRole}
        />
        </>
      )}
    </div>
  );
}


// ═══════════════════════════════════════════════
// PIPELINE STEPPER VISUALIZATION
// ═══════════════════════════════════════════════
function PipelineStepper({ currentStage, compact = false }) {
  const currentIdx = PIPELINE_STAGES.indexOf(currentStage);

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 0,
      padding: compact ? '12px 0' : '20px 0',
      overflowX: 'auto',
    }}>
      {PIPELINE_STAGES.map((stage, i) => {
        const Icon = STAGE_ICONS[stage];
        const isCompleted = i < currentIdx;
        const isCurrent = i === currentIdx;
        const isFuture = i > currentIdx;
        const color = isCompleted ? '#22c55e' : isCurrent ? STAGE_COLORS[stage] : '#d1d5db';

        return (
          <React.Fragment key={stage}>
            {/* Node */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: compact ? 60 : 80 }}>
              <div style={{
                width: compact ? 36 : 48,
                height: compact ? 36 : 48,
                borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: isCurrent
                  ? `linear-gradient(135deg, ${color}, ${color}dd)`
                  : isCompleted ? '#dcfce7' : '#f3f4f6',
                border: `3px solid ${color}`,
                boxShadow: isCurrent ? `0 0 0 4px ${color}33, 0 4px 16px ${color}44` : 'none',
                transition: 'all 0.4s ease',
                animation: isCurrent ? 'pulse-ring 2s ease-in-out infinite' : 'none',
                position: 'relative',
              }}>
                <Icon style={{
                  width: compact ? 16 : 22,
                  height: compact ? 16 : 22,
                  color: isCurrent ? '#fff' : isCompleted ? '#22c55e' : '#9ca3af',
                }} />
                {isCurrent && (
                  <div style={{
                    position: 'absolute', top: -4, right: -4,
                    width: 12, height: 12, borderRadius: '50%',
                    background: '#22c55e',
                    border: '2px solid #fff',
                    animation: 'pulse-dot 1.5s ease-in-out infinite',
                  }} />
                )}
              </div>
              {!compact && (
                <span style={{
                  fontSize: 10, fontWeight: 700, marginTop: 8,
                  color: isCurrent ? STAGE_COLORS[stage] : isCompleted ? '#22c55e' : '#9ca3af',
                  textAlign: 'center', lineHeight: 1.2,
                  maxWidth: 80, textTransform: 'uppercase', letterSpacing: 0.5,
                }}>
                  {STAGE_LABELS[stage]}
                </span>
              )}
            </div>

            {/* Connector Line */}
            {i < PIPELINE_STAGES.length - 1 && (
              <div style={{
                flex: 1, height: 3, minWidth: compact ? 12 : 20,
                borderRadius: 2,
                background: i < currentIdx
                  ? 'linear-gradient(90deg, #22c55e, #22c55e)'
                  : i === currentIdx
                    ? `linear-gradient(90deg, ${STAGE_COLORS[stage]}, #e5e7eb)`
                    : '#e5e7eb',
                transition: 'all 0.4s ease',
                position: 'relative',
                overflow: 'hidden',
              }}>
                {i === currentIdx && (
                  <div style={{
                    position: 'absolute', top: 0, left: 0,
                    width: '40%', height: '100%',
                    background: `linear-gradient(90deg, transparent, ${STAGE_COLORS[stage]}, transparent)`,
                    animation: 'shimmer-line 2s ease-in-out infinite',
                    borderRadius: 2,
                  }} />
                )}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}


// ═══════════════════════════════════════════════
// DASHBOARD VIEW
// ═══════════════════════════════════════════════
function DashboardView({ shipments, allShipments, loading, onView, onAdvance, onShowSeal, onApprove, onConfirm, onMarkTampered, onRefresh, stageFilter, setStageFilter, stats, role }) {
  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="clay-card p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-4 h-4 text-gray-400" />
          <button
            onClick={() => setStageFilter('ALL')}
            style={{
              padding: '6px 16px', borderRadius: 20, border: 'none', cursor: 'pointer',
              fontWeight: 700, fontSize: 12,
              background: stageFilter === 'ALL' ? '#312e81' : '#f3f4f6',
              color: stageFilter === 'ALL' ? '#fff' : '#6b7280',
              transition: 'all 0.2s',
            }}
          >
            All ({Array.isArray(allShipments) ? allShipments.length : 0})
          </button>
          {['INITIATED', 'WHOLESALER_PICKUP', 'WHOLESALER_RECEIVED', 'SUPPLIER_TRANSIT', 'SUPPLIER_RECEIVED', 'MANUFACTURER_TRANSIT', 'MANUFACTURER_RECEIVED', 'COMPLETED'].map(stage => {
            const count = Array.isArray(allShipments) ? allShipments.filter(s => s.current_stage === stage).length : 0;
            if (count === 0 && stageFilter !== stage) return null;
            return (
              <button
                key={stage}
                onClick={() => setStageFilter(stage === stageFilter ? 'ALL' : stage)}
                style={{
                  padding: '6px 14px', borderRadius: 20, border: 'none', cursor: 'pointer',
                  fontWeight: 700, fontSize: 11,
                  background: stageFilter === stage ? STAGE_COLORS[stage] : `${STAGE_COLORS[stage]}15`,
                  color: stageFilter === stage ? '#fff' : STAGE_COLORS[stage],
                  transition: 'all 0.2s',
                }}
              >
                {STAGE_LABELS[stage]} ({count})
              </button>
            );
          })}
        </div>

        <button
          onClick={onRefresh}
          className="clay-button px-4 py-2 text-sm flex items-center gap-2"
          style={{ fontSize: 13 }}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Shipment Cards */}
      {shipments.length === 0 ? (
        <div className="clay-card p-16 text-center">
          <RotateCcw className="w-16 h-16 mx-auto text-gray-200 mb-4" />
          <h3 style={{ fontSize: 20, fontWeight: 700, color: '#374151', marginBottom: 8 }}>No Return Shipments</h3>
          <p style={{ color: '#9ca3af', maxWidth: 400, margin: '0 auto' }}>
            Initiate a return from the "Initiate Return" tab to start tracking expired medicine through the supply chain.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {shipments.map(s => (
            <ShipmentCard key={s.id} shipment={s} role={role} onView={onView} onAdvance={onAdvance} onShowSeal={onShowSeal} onApprove={onApprove} onConfirm={onConfirm} onMarkTampered={onMarkTampered} />
          ))}
        </div>
      )}
    </div>
  );
}


// ═══════════════════════════════════════════════
// SHIPMENT CARD
// ═══════════════════════════════════════════════
function ShipmentCard({ shipment, role, onView, onAdvance, onShowSeal, onApprove, onConfirm, onMarkTampered }) {
  const [expanded, setExpanded] = useState(false);
  const reasonStyle = REASON_COLORS[shipment.reason] || REASON_COLORS.EXPIRY_RISK;
  const isCompleted = shipment.current_stage === 'COMPLETED';
  const actions = allowedActions(role, shipment.current_stage, shipment.status, shipment.tamper_flag);

  return (
    <div
      className="clay-card overflow-hidden transition-all"
      style={{
        borderLeft: `4px solid ${STAGE_COLORS[shipment.current_stage]}`,
      }}
    >
      {/* Main Row */}
      <div className="p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3 mb-2 flex-wrap">
            <span style={{
              padding: '4px 12px', borderRadius: 20, fontSize: 11, fontWeight: 800,
              background: reasonStyle.bg, color: reasonStyle.text,
              border: `1px solid ${reasonStyle.border}`, textTransform: 'uppercase', letterSpacing: 0.5,
            }}>
              {REASON_LABELS[shipment.reason] || shipment.reason}
            </span>
            <span style={{
              padding: '4px 12px', borderRadius: 20, fontSize: 11, fontWeight: 700,
              background: `${STAGE_COLORS[shipment.current_stage]}18`,
              color: STAGE_COLORS[shipment.current_stage],
            }}>
              {shipment.stage_label}
            </span>
            {isCompleted && (
              <span style={{
                padding: '4px 12px', borderRadius: 20, fontSize: 11, fontWeight: 700,
                background: '#dcfce7', color: '#166534',
              }}>
                ✓ Return Complete
              </span>
            )}
          </div>

          <h3 style={{ fontSize: 18, fontWeight: 800, color: '#1f2937', marginBottom: 4 }}>
            {shipment.medicine_name}
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 13, color: '#6b7280' }}>
            <span><strong>Batch:</strong> {shipment.batch_id}</span>
            <span><strong>Qty:</strong> {shipment.quantity}</span>
            <span><strong>Credit:</strong> ₹{shipment.credit_note_amount?.toFixed(2) || '0.00'}</span>
            <span><strong>Route:</strong> {shipment.wholesaler_name?.split(' ')[0] || 'Wholesaler'} → {shipment.supplier_name?.split(' ')[0] || 'Supplier'} → {shipment.manufacturer_name?.split(' ')[0] || 'Manufacturer'}</span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {actions.includes('approve') && (
            <button onClick={() => onApprove(shipment.id)} style={{
              padding: '10px 18px', borderRadius: 12, border: 'none',
              background: 'linear-gradient(135deg, #059669, #047857)',
              color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 6,
              boxShadow: '0 4px 14px rgba(5,150,105,0.3)',
            }}>
              <CheckCircle2 className="w-4 h-4" /> Approve & Send
            </button>
          )}
          {actions.includes('advance') && (
            <button onClick={() => onAdvance(shipment.id)} style={{
              padding: '10px 18px', borderRadius: 12, border: 'none',
              background: `linear-gradient(135deg, ${STAGE_COLORS[shipment.current_stage]}, ${STAGE_COLORS[shipment.current_stage]}cc)`,
              color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 6,
              boxShadow: `0 4px 14px ${STAGE_COLORS[shipment.current_stage]}44`,
            }}>
              <ArrowRight className="w-4 h-4" /> Scan to Advance
            </button>
          )}
          {shipment.current_stage !== 'COMPLETED' && !shipment.tamper_flag && (
            <button onClick={() => onShowSeal(shipment.id)} style={{
              padding: '10px 18px', borderRadius: 12, border: '1px solid #c7d2fe',
              background: '#eef2ff', color: '#4338ca', fontWeight: 700, fontSize: 12,
              cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
            }}>
              <ShieldCheck className="w-4 h-4" /> Seal Label
            </button>
          )}
          {actions.includes('confirm') && (
            <button onClick={() => onConfirm(shipment.id)} style={{
              padding: '10px 18px', borderRadius: 12, border: 'none',
              background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
              color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 6,
              boxShadow: '0 4px 14px rgba(37,99,235,0.3)',
            }}>
              <ShieldCheck className="w-4 h-4" /> Confirm Receipt
            </button>
          )}
          {actions.includes('tamper') && (
            <button onClick={() => onMarkTampered(shipment.id)} style={{
              padding: '8px 14px', borderRadius: 10, border: '2px solid #ef4444',
              background: '#fff', color: '#ef4444', fontWeight: 700, fontSize: 11, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 4,
            }}>
              <AlertTriangle className="w-3 h-3" /> Tampered
            </button>
          )}
          <button onClick={() => onView(shipment.id)} style={{
            padding: '10px 18px', borderRadius: 12,
            border: '2px solid #e5e7eb', background: '#fff',
            fontWeight: 700, fontSize: 12, cursor: 'pointer',
            color: '#374151', display: 'flex', alignItems: 'center', gap: 6,
          }}>
            <MapPin className="w-4 h-4" /> Track
          </button>
          <button onClick={() => setExpanded(!expanded)} style={{
            width: 38, height: 38, borderRadius: 10,
            border: '1px solid #e5e7eb', background: '#f9fafb',
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
          }}>
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expanded Pipeline */}
      {expanded && (
        <div style={{
          padding: '0 24px 24px', borderTop: '1px solid #f3f4f6',
          background: '#fafbfc'
        }}>
          <div style={{ padding: '16px 0' }}>
            <PipelineStepper currentStage={shipment.current_stage} />
          </div>

          {/* Progress Bar */}
          <div style={{
            height: 8, borderRadius: 4,
            background: '#e5e7eb', overflow: 'hidden', marginTop: 8,
          }}>
            <div style={{
              height: '100%', borderRadius: 4,
              width: `${shipment.progress}%`,
              background: `linear-gradient(90deg, #6366f1, ${STAGE_COLORS[shipment.current_stage]})`,
              transition: 'width 0.6s ease',
            }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11, color: '#9ca3af' }}>
            <span>Return Progress</span>
            <span style={{ fontWeight: 700 }}>{shipment.progress}%</span>
          </div>
        </div>
      )}
    </div>
  );
}


// ═══════════════════════════════════════════════
// TRACKING VIEW (DETAILED)
// ═══════════════════════════════════════════════
function TrackingView({ shipment, role, onBack, onAdvance, onShowSeal, onApprove, onConfirm, onMarkTampered, onRefresh }) {
  const isCompleted = shipment.current_stage === 'COMPLETED';
  const actions = allowedActions(role, shipment.current_stage, shipment.status, shipment.tamper_flag);

  return (
    <div className="space-y-6">
      {/* Back Button */}
      <button
        onClick={onBack}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '10px 20px', borderRadius: 12,
          border: '2px solid #e5e7eb', background: '#fff',
          fontWeight: 700, fontSize: 13, cursor: 'pointer',
          color: '#374151',
        }}
      >
        ← Back to Dashboard
      </button>

      {/* Shipment Header */}
      <div className="clay-card p-8">
        <div className="flex flex-col md:flex-row justify-between items-start gap-6">
          <div>
            <h2 style={{ fontSize: 24, fontWeight: 800, color: '#1f2937', marginBottom: 4 }}>
              {shipment.medicine_name}
            </h2>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13, color: '#6b7280', marginBottom: 16 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Hash className="w-3 h-3" /> Batch: <strong>{shipment.batch_id}</strong>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Package className="w-3 h-3" /> Qty: <strong>{shipment.quantity}</strong>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <IndianRupee className="w-3 h-3" /> Credit: <strong>₹{shipment.credit_note_amount?.toFixed(2)}</strong>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Clock className="w-3 h-3" /> Started: <strong>{new Date(shipment.initiated_at).toLocaleDateString('en-IN')}</strong>
              </span>
            </div>

            {/* Supply Chain Route */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '12px 16px', borderRadius: 12,
              background: '#f8fafc', border: '1px solid #e2e8f0',
              fontSize: 13, fontWeight: 600, color: '#475569',
              flexWrap: 'wrap',
            }}>
              <span style={{ color: '#1b4f3b' }}>🏪 Pharmacy</span>
              <ArrowRight className="w-4 h-4 text-gray-300" />
              <span style={{ color: '#92400e' }}>🏢 {shipment.wholesaler_name || 'Wholesaler'}</span>
              <ArrowRight className="w-4 h-4 text-gray-300" />
              <span style={{ color: '#1e3a8a' }}>🚚 {shipment.supplier_name || 'Supplier'}</span>
              <ArrowRight className="w-4 h-4 text-gray-300" />
              <span style={{ color: '#7c3aed' }}>🏭 {shipment.manufacturer_name || 'Manufacturer'}</span>
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            {actions.includes('approve') && (
              <button onClick={() => onApprove(shipment.id)} style={{
                padding: '12px 22px', borderRadius: 12, border: 'none',
                background: 'linear-gradient(135deg, #059669, #047857)',
                color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 8,
                boxShadow: '0 4px 14px rgba(5,150,105,0.35)',
              }}>
                <CheckCircle2 className="w-5 h-5" /> Approve & Send
              </button>
            )}
            {actions.includes('advance') && (
              <button onClick={() => onAdvance(shipment.id)} style={{
                padding: '12px 22px', borderRadius: 12, border: 'none',
                background: `linear-gradient(135deg, ${STAGE_COLORS[shipment.current_stage]}, ${STAGE_COLORS[shipment.current_stage]}cc)`,
                color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 8,
                boxShadow: `0 4px 14px ${STAGE_COLORS[shipment.current_stage]}44`,
              }}>
                <ArrowRight className="w-5 h-5" /> Scan to Advance
              </button>
            )}
            {shipment.current_stage !== 'COMPLETED' && !shipment.tamper_flag && (
              <button onClick={() => onShowSeal(shipment.id)} style={{
                padding: '12px 22px', borderRadius: 12, border: '1px solid #c7d2fe',
                background: '#eef2ff', color: '#4338ca', fontWeight: 700, fontSize: 14,
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8,
              }}>
                <ShieldCheck className="w-5 h-5" /> Seal Label
              </button>
            )}
            {actions.includes('confirm') && (
              <button onClick={() => onConfirm(shipment.id)} style={{
                padding: '12px 22px', borderRadius: 12, border: 'none',
                background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 8,
                boxShadow: '0 4px 14px rgba(37,99,235,0.35)',
              }}>
                <ShieldCheck className="w-5 h-5" /> Confirm Receipt
              </button>
            )}
            {actions.includes('tamper') && (
              <button onClick={() => onMarkTampered(shipment.id)} style={{
                padding: '12px 18px', borderRadius: 12,
                border: '2px solid #ef4444', background: '#fff',
                color: '#ef4444', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 6,
              }}>
                <AlertTriangle className="w-5 h-5" /> Mark Tampered
              </button>
            )}
            <button onClick={onRefresh} className="clay-button px-4 py-2 flex items-center gap-2" style={{ fontSize: 13 }}>
              <RefreshCw className="w-4 h-4" /> Refresh
            </button>
          </div>
        </div>

        {/* Full Pipeline Stepper */}
        <div style={{ marginTop: 32, padding: '16px', background: '#f8fafc', borderRadius: 16 }}>
          <PipelineStepper currentStage={shipment.current_stage} />
          <div style={{
            height: 10, borderRadius: 5,
            background: '#e5e7eb', overflow: 'hidden', marginTop: 16,
          }}>
            <div style={{
              height: '100%', borderRadius: 5,
              width: `${shipment.progress}%`,
              background: `linear-gradient(90deg, #6366f1, #8b5cf6, ${STAGE_COLORS[shipment.current_stage]})`,
              transition: 'width 0.8s cubic-bezier(.4,0,.2,1)',
              boxShadow: `0 2px 8px ${STAGE_COLORS[shipment.current_stage]}66`,
            }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 12, fontWeight: 700 }}>
            <span style={{ color: '#6b7280' }}>
              {isCompleted ? '🎉 Return journey completed!' : `Currently: ${STAGE_LABELS[shipment.current_stage]}`}
            </span>
            <span style={{ color: STAGE_COLORS[shipment.current_stage] }}>{shipment.progress}% Complete</span>
          </div>
        </div>
      </div>

      {/* Tracking Events Timeline */}
      <div className="clay-card p-8">
        <h3 style={{ fontSize: 20, fontWeight: 800, color: '#1f2937', marginBottom: 24, display: 'flex', alignItems: 'center', gap: 10 }}>
          <Clock className="w-6 h-6 text-indigo-500" />
          Live Tracking Timeline
          <span style={{
            fontSize: 12, fontWeight: 700, padding: '4px 12px', borderRadius: 20,
            background: '#eef2ff', color: '#4338ca',
          }}>
            {shipment.tracking_events?.length || 0} events
          </span>
        </h3>

        <div style={{ position: 'relative', paddingLeft: 32 }}>
          {/* Timeline Line */}
          <div style={{
            position: 'absolute', left: 15, top: 0, bottom: 0, width: 2,
            background: 'linear-gradient(180deg, #6366f1, #e5e7eb)',
          }} />

          {shipment.tracking_events?.map((event, i) => {
            const Icon = STAGE_ICONS[event.stage] || CircleDot;
            const color = STAGE_COLORS[event.stage] || '#6b7280';
            const isLatest = i === shipment.tracking_events.length - 1;

            return (
              <div key={event.id} style={{
                position: 'relative', paddingBottom: 32, paddingLeft: 32,
              }}>
                {/* Timeline Dot */}
                <div style={{
                  position: 'absolute', left: -24, top: 4,
                  width: 32, height: 32, borderRadius: '50%',
                  background: isLatest ? color : '#fff',
                  border: `3px solid ${color}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: isLatest ? `0 0 0 4px ${color}22` : 'none',
                  animation: isLatest ? 'pulse-ring 2s ease-in-out infinite' : 'none',
                  zIndex: 1,
                }}>
                  <Icon style={{ width: 14, height: 14, color: isLatest ? '#fff' : color }} />
                </div>

                {/* Event Card */}
                <div style={{
                  padding: 20, borderRadius: 16,
                  background: isLatest ? `${color}08` : '#fafbfc',
                  border: `1px solid ${isLatest ? `${color}30` : '#f3f4f6'}`,
                  transition: 'all 0.2s',
                }}>
                  <div className="flex justify-between items-start flex-wrap gap-2 mb-2">
                    <div>
                      <span style={{
                        fontWeight: 800, fontSize: 15, color: '#1f2937',
                        display: 'flex', alignItems: 'center', gap: 8,
                      }}>
                        {event.stage_label || STAGE_LABELS[event.stage]}
                        <span style={{
                          padding: '2px 10px', borderRadius: 12,
                          fontSize: 10, fontWeight: 700,
                          background: event.status === 'IN_TRANSIT' ? '#fef3c7' : event.status === 'RECEIVED' ? '#dcfce7' : '#eef2ff',
                          color: event.status === 'IN_TRANSIT' ? '#92400e' : event.status === 'RECEIVED' ? '#166534' : '#4338ca',
                        }}>
                          {event.status}
                        </span>
                      </span>
                    </div>
                    <span style={{ fontSize: 12, color: '#9ca3af', fontWeight: 600 }}>
                      {new Date(event.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </div>

                  <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 8 }}>{event.notes}</p>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: '#9ca3af' }}>
                    {event.location && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <MapPin className="w-3 h-3" /> {event.location}
                      </span>
                    )}
                    {event.handler_name && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        👤 {event.handler_name}
                      </span>
                    )}
                    {event.crypto_hash && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontFamily: 'monospace', fontSize: 11 }}>
                        <ShieldCheck className="w-3 h-3 text-green-500" /> TX: {event.crypto_hash}
                      </span>
                    )}
                  </div>

                  {/* GPS Coordinates */}
                  {event.lat && event.lng && (
                    <div style={{
                      marginTop: 8, padding: '6px 12px', borderRadius: 8,
                      background: '#f0fdf4', border: '1px solid #bbf7d0',
                      fontSize: 11, fontFamily: 'monospace', color: '#166534',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                    }}>
                      📍 GPS: {event.lat.toFixed(4)}°N, {event.lng.toFixed(4)}°E
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Blockchain Verification */}
        {shipment.crypto_hash && (
          <div style={{
            marginTop: 16, padding: 16, borderRadius: 12,
            background: '#fffbeb', border: '1px solid #fde68a',
            display: 'flex', alignItems: 'center', gap: 12,
          }}>
            <ShieldCheck className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#92400e', marginBottom: 2 }}>
                Blockchain Verified Return Manifest
              </div>
              <code style={{ fontSize: 11, color: '#78716c' }}>
                SHA-256: {shipment.crypto_hash}
              </code>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════
// INITIATE RETURN VIEW
// ═══════════════════════════════════════════════
function InitiateView({ alerts, onInitiate, pipelineInfo }) {
  const [initiatingId, setInitiatingId] = useState(null);

  const handleInit = (alert) => {
    setInitiatingId(alert.id);
    onInitiate(alert);
    setTimeout(() => setInitiatingId(null), 1500);
  };

  return (
    <div className="space-y-6">
      {/* Info Banner */}
      <div className="clay-card p-6" style={{
        background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
        borderLeft: '4px solid #f59e0b',
      }}>
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 800, color: '#78350f', marginBottom: 4 }}>
              DROP Engine Flagged Batches
            </h3>
            <p style={{ fontSize: 13, color: '#92400e' }}>
              These batches have been identified by the AI prediction engine as unlikely to sell before their return credit window closes.
              Click "Initiate Return" to begin the reverse logistics process.
            </p>
          </div>
        </div>
      </div>

      {/* Flagged Batches */}
      {alerts.length === 0 ? (
        <div className="clay-card p-16 text-center">
          <CheckCircle2 className="w-16 h-16 mx-auto text-green-200 mb-4" />
          <h3 style={{ fontSize: 20, fontWeight: 700, color: '#374151', marginBottom: 8 }}>All Clear!</h3>
          <p style={{ color: '#9ca3af', maxWidth: 400, margin: '0 auto' }}>
            No batches currently flagged for return. The DROP engine will automatically flag batches when their predicted sell time exceeds the return window.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {alerts.map((alert, i) => (
            <div key={i} className="clay-card p-6 hover:shadow-lg transition-all" style={{
              borderLeft: `4px solid ${alert.urgency === 'Critical' ? '#ef4444' : '#f59e0b'}`,
            }}>
              <div className="flex justify-between items-start mb-3">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span style={{
                      padding: '3px 10px', borderRadius: 12, fontSize: 10, fontWeight: 800,
                      textTransform: 'uppercase', letterSpacing: 0.5,
                      background: alert.urgency === 'Critical' ? '#fef2f2' : '#fefce8',
                      color: alert.urgency === 'Critical' ? '#991b1b' : '#854d0e',
                    }}>
                      {alert.urgency}
                    </span>
                  </div>
                  <h4 style={{ fontSize: 18, fontWeight: 800, color: '#1f2937' }}>{alert.med}</h4>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 12, fontSize: 13, color: '#6b7280', marginBottom: 16 }}>
                <span><strong>Batch:</strong> {alert.id}</span>
                <span><strong>Stock:</strong> {alert.stock}</span>
              </div>

              <div style={{
                display: 'flex', gap: 16, padding: '12px', borderRadius: 12,
                background: '#f8fafc', marginBottom: 16, fontSize: 12,
              }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ color: '#9ca3af', fontSize: 10, textTransform: 'uppercase', fontWeight: 700, marginBottom: 2 }}>Est. Sell</div>
                  <div style={{ fontWeight: 800, color: '#1f2937' }}>{alert.eta}</div>
                </div>
                <div style={{ width: 1, background: '#e5e7eb' }} />
                <div style={{ textAlign: 'center' }}>
                  <div style={{ color: '#9ca3af', fontSize: 10, textTransform: 'uppercase', fontWeight: 700, marginBottom: 2 }}>SLA Window</div>
                  <div style={{ fontWeight: 800, color: '#ef4444' }}>{alert.window}</div>
                </div>
              </div>

              <button
                onClick={() => handleInit(alert)}
                disabled={initiatingId === alert.id}
                style={{
                  width: '100%', padding: '12px 20px', borderRadius: 12, border: 'none',
                  background: initiatingId === alert.id
                    ? '#22c55e'
                    : 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                  color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  boxShadow: '0 4px 14px rgba(99, 102, 241, 0.3)',
                  transition: 'all 0.3s',
                  opacity: initiatingId === alert.id ? 0.8 : 1,
                }}
              >
                {initiatingId === alert.id ? (
                  <><CheckCircle2 className="w-5 h-5" /> Return Initiated!</>
                ) : (
                  <><RotateCcw className="w-5 h-5" /> Initiate Return</>
                )}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Supply Chain Info */}
      {pipelineInfo && (
        <div className="clay-card p-6">
          <h3 style={{ fontSize: 16, fontWeight: 800, color: '#374151', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Truck className="w-5 h-5 text-indigo-500" />
            Supply Chain Network
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <h4 style={{ fontSize: 12, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', marginBottom: 8 }}>Registered Wholesalers</h4>
              {pipelineInfo.wholesalers?.map((w, i) => (
                <div key={i} style={{
                  padding: '8px 12px', borderRadius: 8,
                  background: i % 2 === 0 ? '#f8fafc' : '#fff',
                  fontSize: 13, color: '#374151', fontWeight: 600,
                  display: 'flex', alignItems: 'center', gap: 8,
                }}>
                  <Building2 className="w-4 h-4 text-amber-500" /> {w}
                </div>
              ))}
            </div>
            <div>
              <h4 style={{ fontSize: 12, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', marginBottom: 8 }}>Registered Suppliers</h4>
              {pipelineInfo.suppliers?.map((s, i) => (
                <div key={i} style={{
                  padding: '8px 12px', borderRadius: 8,
                  background: i % 2 === 0 ? '#f8fafc' : '#fff',
                  fontSize: 13, color: '#374151', fontWeight: 600,
                  display: 'flex', alignItems: 'center', gap: 8,
                }}>
                  <Factory className="w-4 h-4 text-emerald-500" /> {s}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
