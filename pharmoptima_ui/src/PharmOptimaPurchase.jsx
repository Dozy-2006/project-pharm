import React, { useState, useEffect, useRef } from 'react';

const EMPTY_ROW = () => ({
    product: '',
    brand: '',
    pack: '',
    medicine_id: null,
    batchNo: '',
    expiry: '',
    qty: '',
    free: '',
    mrp: '',
    prate: '',
    dis: '',
    tax: '',
    amount: '',
    metadata: null,
    // Batch management
    existingBatches: [],    // All known batches for this medicine
    showBatchPicker: false, // Dropdown open?
    batchMode: 'new',       // 'new' | 'restock'
});

const INITIAL_ROWS = Array(15).fill(null).map((_, i) => ({ id: i, ...EMPTY_ROW() }));

function calcAmount(qty, prate, dis) {
    const q = parseFloat(qty) || 0;
    const r = parseFloat(prate) || 0;
    const d = parseFloat(dis) || 0;
    if (!r || !q) return '';
    return (q * r * (1 - d / 100)).toFixed(2);
}

// ────────────────────────────────────────────────────────────
// Create New Medicine Modal
// ────────────────────────────────────────────────────────────
function CreateMedicineModal({ onClose, onCreated }) {
    const [form, setForm] = useState({ name: '', brand: '', category: 'Tablet', schedule: 'H', composition: '', hsn_code: '' });
    const [saving, setSaving] = useState(false);

    const handleSave = () => {
        if (!form.name || !form.brand) { alert('Name and Brand are required!'); return; }
        setSaving(true);
        fetch('http://localhost:8000/api/medicines', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(form)
        })
            .then(r => r.json())
            .then(med => { onCreated(med); onClose(); })
            .catch(() => {
                // Optimistic close — backend may not yet have POST /api/medicines
                onCreated({ id: null, ...form });
                onClose();
            })
            .finally(() => setSaving(false));
    };

    const f = (key, val) => setForm(p => ({ ...p, [key]: val }));

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100]" onClick={onClose}>
            <div className="bg-white rounded-xl shadow-2xl p-6 w-[480px]" onClick={e => e.stopPropagation()}>
                <div className="flex justify-between items-center mb-4">
                    <h2 className="text-lg font-bold text-[#1b4f3b]">➕ Create New Medicine</h2>
                    <button onClick={onClose} className="text-gray-400 hover:text-red-500 text-xl font-bold">✕</button>
                </div>
                <div className="space-y-3 text-sm">
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs text-gray-500 mb-1">Medicine Name *</label>
                            <input value={form.name} onChange={e => f('name', e.target.value)}
                                className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm font-bold focus:outline-none focus:border-blue-500"
                                placeholder="e.g. Paracetamol 500mg Tablet" />
                        </div>
                        <div>
                            <label className="block text-xs text-gray-500 mb-1">Brand / Company *</label>
                            <input value={form.brand} onChange={e => f('brand', e.target.value)}
                                className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500"
                                placeholder="e.g. Cipla Ltd" />
                        </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <div>
                            <label className="block text-xs text-gray-500 mb-1">Category</label>
                            <select value={form.category} onChange={e => f('category', e.target.value)}
                                className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500">
                                {['Tablet', 'Capsule', 'Syrup', 'Injection', 'Ointment', 'Drops', 'Inhaler', 'Powder', 'Suspension', 'Other'].map(c => <option key={c}>{c}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs text-gray-500 mb-1">Schedule</label>
                            <select value={form.schedule} onChange={e => f('schedule', e.target.value)}
                                className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500">
                                {['H', 'H1', 'G', 'OTC', 'X'].map(s => <option key={s}>{s}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs text-gray-500 mb-1">HSN Code</label>
                            <input value={form.hsn_code} onChange={e => f('hsn_code', e.target.value)}
                                className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500"
                                placeholder="3004" />
                        </div>
                    </div>
                    <div>
                        <label className="block text-xs text-gray-500 mb-1">Salt / Composition</label>
                        <input value={form.composition} onChange={e => f('composition', e.target.value)}
                            className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-blue-500"
                            placeholder="e.g. Paracetamol 500mg" />
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-5">
                    <button onClick={onClose} className="px-4 py-1.5 rounded border border-gray-300 text-sm hover:bg-gray-50">Cancel</button>
                    <button onClick={handleSave} disabled={saving}
                        className="px-5 py-1.5 rounded bg-[#1b4f3b] text-white text-sm font-bold hover:bg-[#103a29] disabled:opacity-50">
                        {saving ? 'Saving...' : 'Create & Add'}
                    </button>
                </div>
            </div>
        </div>
    );
}

// ────────────────────────────────────────────────────────────
// Main Component
// ────────────────────────────────────────────────────────────
export default function PharmOptimaPurchase({ isActiveTab = true }) {
    const [rows, setRows] = useState(INITIAL_ROWS);
    const [activeRowIndex, setActiveRowIndex] = useState(0);
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [batchQuery, setBatchQuery] = useState({}); // { [rowIndex]: query string }

    const [ocrUploading, setOcrUploading] = useState(false);
    const ocrInputRef = useRef(null);
    const [ocrReviewOpen, setOcrReviewOpen] = useState(false);
    const [ocrReviewItems, setOcrReviewItems] = useState([]);

    // --- Purchase Header Meta States ---
    const [supplierName, setSupplierName] = useState('Kumar Medical Centre');
    const [suppliers, setSuppliers] = useState([]);
    const [supplierSpend, setSupplierSpend] = useState(0);
    const [billNo, setBillNo] = useState('');
    const [billDate, setBillDate] = useState(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    });

    useEffect(() => {
        if (!isActiveTab) return;
        fetch('http://localhost:8000/api/suppliers')
            .then(res => res.json())
            .then(data => setSuppliers(data))
            .catch(() => setSuppliers([]));
    }, [isActiveTab]);

    useEffect(() => {
        const found = suppliers.find(s => s.name.toLowerCase() === supplierName.toLowerCase());
        setSupplierSpend(found ? (found.total_spend || 0) : 0);
    }, [supplierName, suppliers]);

    const activeRow = rows[activeRowIndex];
    const activeMeta = activeRow?.metadata;

    useEffect(() => {
        if (!isActiveTab) return;
        const handleKeyDown = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                handleSubmit();
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [rows]);

    const updateRow = (index, fields) => {
        setRows(prev => {
            const next = [...prev];
            const row = { ...next[index], ...fields };
            if (Object.keys(fields).some(k => ['qty', 'prate', 'dis'].includes(k))) {
                row.amount = calcAmount(row.qty, row.prate, row.dis);
            }
            next[index] = row;
            return next;
        });
    };

    // ── Search handlers ──────────────────────────────────────
    const handleSearchChange = (e) => {
        const val = e.target.value;
        setSearchQuery(val);
        if (val.length > 1) {
            fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(val)}`)
                .then(res => res.json())
                .then(data => setSearchResults(data))
                .catch(() => setSearchResults([]));
        } else {
            setSearchResults([]);
        }
    };

    const handleSelectMedicine = async (med) => {
        setShowSearch(false);
        setSearchQuery('');
        setSearchResults([]);

        // Fetch all batches FEFO
        let batches = [];
        try {
            const res = await fetch(`http://localhost:8000/api/medicines/${med.id}/batches`);
            if (res.ok) batches = await res.json();
        } catch { }

        updateRow(activeRowIndex, {
            product: med.name,
            brand: med.brand,
            pack: med.pack || '10\'S', // Use existing pack from DB
            medicine_id: med.id,
            batchNo: '',
            expiry: '',
            qty: '',
            free: '',
            mrp: med.mrp ? parseFloat(med.mrp).toFixed(2) : '',
            prate: med.p_rate ? parseFloat(med.p_rate).toFixed(2) : '',
            dis: '',
            tax: med.gst_percentage ? `${med.gst_percentage}%` : '0%',
            amount: '',
            existingBatches: batches,
            showBatchPicker: false,
            batchMode: 'new',
            metadata: {
                medicine_id: med.id,
                mrp: med.mrp ? parseFloat(med.mrp).toFixed(2) : '0.00',
                company: med.brand || '---',
                composition: med.composition || 'N/A',
                hsn: med.hsn_code || '---',
                cgst: med.cgst ? `${med.cgst}%` : '0%',
                sgst: med.sgst ? `${med.sgst}%` : '0%',
                gst: med.gst_percentage ? `${med.gst_percentage}%` : '0%',
            }
        });
        setTimeout(() => document.getElementById(`batch-input-${activeRowIndex}`)?.focus(), 60);
    };

    // When user created a new medicine via modal
    const handleMedicineCreated = (med) => {
        updateRow(activeRowIndex, {
            product: med.name,
            brand: med.brand,
            pack: '10\'S',
            medicine_id: med.id,
            batchNo: '', expiry: '', qty: '', free: '', mrp: '', prate: '', dis: '',
            tax: '0%', amount: '',
            existingBatches: [],
            showBatchPicker: false,
            batchMode: 'new',
            metadata: { medicine_id: med.id, mrp: '0.00', company: med.brand, composition: med.composition || '', hsn: med.hsn_code || '', cgst: '0%', sgst: '0%', gst: '0%' }
        });
        setTimeout(() => document.getElementById(`batch-input-${activeRowIndex}`)?.focus(), 60);
    };

    // ── Batch input change — check for existing batch auto-fill ──
    const handleBatchInput = (index, val) => {
        const row = rows[index];
        const matched = row.existingBatches?.find(b => b.batch_id.toLowerCase() === val.toLowerCase());

        if (matched) {
            // Restock: existing batch found — auto-fill expiry, flag as restock
            updateRow(index, {
                batchNo: val,
                expiry: matched.expiry_date,
                batchMode: 'restock',
                showBatchPicker: false,
            });
        } else {
            // New batch — clear expiry so user types it
            updateRow(index, {
                batchNo: val,
                expiry: row.batchMode === 'restock' ? '' : row.expiry,
                batchMode: val ? 'new' : 'new',
                showBatchPicker: val.length >= 1 && (row.existingBatches?.length > 0),
            });
        }
    };

    // When user picks a batch from the dropdown
    const selectExistingBatch = (rowIndex, batch) => {
        updateRow(rowIndex, {
            batchNo: batch.batch_id,
            expiry: batch.expiry_date,
            prate: batch.p_rate ? parseFloat(batch.p_rate).toFixed(2) : rows[rowIndex].prate,
            batchMode: 'restock',
            showBatchPicker: false,
        });
        setTimeout(() => document.getElementById(`qty-${rowIndex}`)?.focus(), 60);
    };

    const handleOcrUpload = async (file) => {
        if (!file) return;
        setOcrUploading(true);
        try {
            const form = new FormData();
            form.append("file", file);
            const res = await fetch("http://localhost:8000/api/ocr/ingest", {
                method: "POST",
                body: form
            });
            if (!res.ok) throw new Error("OCR ingestion failed");
            const items = await res.json();
            if (!items || items.length === 0) {
                alert("No readable items found in OCR. Please try a clearer scan.");
                setOcrUploading(false);
                return;
            }
            const reviewed = items.map((item, idx) => ({
                id: `${Date.now()}-${idx}`,
                include: true,
                medicine_name: item.medicine_name || "",
                batch_no: item.batch_no || "",
                expiry: item.expiry || "",
                quantity: item.quantity || 0,
                mrp: item.mrp || 0,
                p_rate: item.price || 0, // Map "price" from OCR to p_rate
                pack: item.pack || "",
                confidence: item.confidence ?? 0
            }));
            setOcrReviewItems(reviewed);
            setOcrReviewOpen(true);
        } catch (e) {
            alert(`OCR failed: ${e.message}`);
        } finally {
            setOcrUploading(false);
        }
    };

    const validateOcrItem = (item) => {
        const errors = [];
        if (!item.medicine_name || item.medicine_name.trim().length < 3) errors.push("Name missing");
        if (!item.quantity || Number(item.quantity) <= 0) errors.push("Qty invalid");
        return errors;
    };

    const insertOcrItems = async (itemsToInsert) => {
        let rowIndex = activeRowIndex;
        for (const item of itemsToInsert) {
            if (rowIndex >= rows.length) break;
            try {
                const searchRes = await fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(item.medicine_name)}`);
                const matches = searchRes.ok ? await searchRes.json() : [];
                if (matches && matches.length > 0) {
                    const med = matches[0];
                    updateRow(rowIndex, {
                        product: med.name,
                        brand: med.brand,
                        pack: item.pack || med.pack || '',
                        medicine_id: med.id,
                        batchNo: item.batch_no || '',
                        expiry: item.expiry || '',
                        qty: String(item.quantity || ''),
                        mrp: item.mrp ? parseFloat(item.mrp).toFixed(2) : (med.mrp ? parseFloat(med.mrp).toFixed(2) : ''),
                        prate: med.p_rate ? parseFloat(med.p_rate).toFixed(2) : '',
                        tax: med.gst_percentage ? `${med.gst_percentage}%` : '0%',
                        metadata: {
                            medicine_id: med.id,
                            mrp: med.mrp ? parseFloat(med.mrp).toFixed(2) : '0.00',
                            company: med.brand || '---',
                            composition: med.composition || 'N/A',
                            hsn: med.hsn_code || '---',
                            gst: med.gst_percentage ? `${med.gst_percentage}%` : '0%',
                        }
                    });
                } else {
                    updateRow(rowIndex, {
                        product: item.medicine_name,
                        pack: item.pack || '',
                        batchNo: item.batch_no || '',
                        expiry: item.expiry || '',
                        qty: String(item.quantity || ''),
                        mrp: item.mrp ? parseFloat(item.mrp).toFixed(2) : '',
                        prate: item.p_rate ? parseFloat(item.p_rate).toFixed(2) : '',
                    });
                }
            } catch { }
            rowIndex += 1;
        }
        setActiveRowIndex(Math.min(rowIndex, rows.length - 1));
    };

    // ── Submit ───────────────────────────────────────────────
    const handleSubmit = async () => {
        const items = rows.filter(r => r.product && r.qty && r.batchNo);
        if (!items.length) { alert('No complete purchase entries!'); return; }
        if (!supplierName || !billNo) { alert('Supplier Name and Supplier Bill No are rigidly required by the DB schema.'); return; }
        if (items.some(r => !r.prate || !r.mrp)) { alert('Please enter both P.Rate and MRP for all items.'); return; }

        try {
            const res = await fetch('http://localhost:8000/api/purchase/invoice', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    supplier_name: supplierName,
                    bill_no: billNo,
                    bill_date: billDate,
                    invoice_type: 'CREDIT',
                    cash_paid: 0.0,
                    items: items.map(r => {
                        // Standardize string MM/YYYY to ISO "YYYY-MM-01"
                        let expiryISO = new Date().toISOString().split('T')[0];
                        if (r.expiry && r.expiry.includes('/')) {
                            const parts = r.expiry.split('/');
                            let year = parts[1];
                            if (year.length === 2) year = '20' + year;
                            expiryISO = `${year}-${parts[0].padStart(2, '0')}-01`;
                        } else if (r.expiry && r.expiry.includes('-')) {
                            expiryISO = r.expiry; // Already ISO-like
                        }

                        return {
                            medicine_id: (r.medicine_id && r.medicine_id > 0) ? r.medicine_id : 0,
                            medicine_name: r.product, // Always send the name — backend uses this for auto-creation if ID is 0
                            pack: r.pack || undefined,
                            batch_id: r.batchNo,
                            expiry_date: expiryISO,
                            quantity: parseInt(r.qty) || 0,
                            free_qty: parseInt(r.free) || 0,
                            p_rate: parseFloat(r.prate) || 0,
                            dis1_pct: parseFloat(r.dis) || 0,
                            dis2_pct: 0.0,
                            mrp: parseFloat(r.mrp || r.metadata?.mrp) || 0,
                            gst_pct: parseFloat((r.tax || '').replace('%', '')) || 0
                        };
                    })
                })
            });

            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.detail || 'Server validation failed');
            }

            const d = await res.json();
            alert(`✅ ${d.message}`);
            fetch('http://localhost:8000/api/suppliers')
                .then(r => r.json())
                .then(data => setSuppliers(data))
                .catch(() => { });

            // Wipe Table and Keep Same Supplier Info
            setRows(INITIAL_ROWS);
            setActiveRowIndex(0);
            setBillNo('');
        } catch (e) {
            alert(`❌ Purchase Submission Failed:\n${e.message}`);
        }
    };

    const calculateTotal = () => rows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);

    // ── Render ───────────────────────────────────────────────
    return (
        <div className="flex flex-col flex-1 w-full font-mono text-sm bg-gray-50 border shadow-lg">
            {showCreateModal && (
                <CreateMedicineModal onClose={() => setShowCreateModal(false)} onCreated={handleMedicineCreated} />
            )}

            {ocrReviewOpen && (
                <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100]" onClick={() => setOcrReviewOpen(false)}>
                    <div className="bg-white rounded-xl shadow-2xl p-5 w-[880px] max-h-[80vh] overflow-hidden" onClick={e => e.stopPropagation()}>
                        <div className="flex justify-between items-center mb-3">
                            <h3 className="text-lg font-bold text-[#1b4f3b]">OCR Review (Purchase)</h3>
                            <button onClick={() => setOcrReviewOpen(false)} className="text-gray-400 hover:text-red-500 text-xl font-bold">✕</button>
                        </div>
                        <div className="text-xs text-gray-600 mb-2">
                            Review OCR lines before inserting into Purchase Grid. Fix name/qty/MRP as needed.
                        </div>
                        <div className="border rounded max-h-[50vh] overflow-auto">
                            <table className="w-full text-xs">
                                <thead className="bg-[#1b4f3b] text-white sticky top-0">
                                    <tr>
                                        <th className="p-2 text-left">Use</th>
                                        <th className="p-2 text-left">Medicine</th>
                                        <th className="p-2 text-left">Pack</th>
                                        <th className="p-2 text-left">Batch</th>
                                        <th className="p-2 text-left">Expiry</th>
                                        <th className="p-2 text-right">Qty</th>
                                        <th className="p-2 text-right">Price (PRate)</th>
                                        <th className="p-2 text-right">MRP</th>
                                        <th className="p-2 text-right">Conf</th>
                                        <th className="p-2 text-left">Issues</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {ocrReviewItems.map((row, idx) => {
                                        const errors = validateOcrItem(row);
                                        return (
                                            <tr key={row.id} className={`border-b ${errors.length ? 'bg-red-50' : 'bg-white'}`}>
                                                <td className="p-2">
                                                    <input type="checkbox" checked={row.include}
                                                        onChange={e => {
                                                            const include = e.target.checked;
                                                            setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, include } : r));
                                                        }} />
                                                </td>
                                                <td className="p-2">
                                                    <input value={row.medicine_name}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, medicine_name: e.target.value } : r))}
                                                        className="w-full border rounded px-1 py-0.5" />
                                                </td>
                                                <td className="p-2">
                                                    <input value={row.pack}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, pack: e.target.value } : r))}
                                                        className="w-20 border rounded px-1 py-0.5" />
                                                </td>
                                                <td className="p-2">
                                                    <input value={row.batch_no}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, batch_no: e.target.value } : r))}
                                                        className="w-full border rounded px-1 py-0.5" />
                                                </td>
                                                <td className="p-2">
                                                    <input value={row.expiry}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, expiry: e.target.value } : r))}
                                                        className="w-full border rounded px-1 py-0.5" />
                                                </td>
                                                <td className="p-2 text-right">
                                                    <input type="number" min="0" value={row.quantity}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, quantity: e.target.value } : r))}
                                                        className="w-20 border rounded px-1 py-0.5 text-right" />
                                                </td>
                                                <td className="p-2 text-right">
                                                    <input type="number" min="0" step="0.01" value={row.p_rate}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, p_rate: e.target.value } : r))}
                                                        className="w-20 border rounded px-1 py-0.5 text-right font-bold text-blue-600" />
                                                </td>
                                                <td className="p-2 text-right">
                                                    <input type="number" min="0" step="0.01" value={row.mrp}
                                                        onChange={e => setOcrReviewItems(prev => prev.map((r, i) => i === idx ? { ...r, mrp: e.target.value } : r))}
                                                        className="w-20 border rounded px-1 py-0.5 text-right" />
                                                </td>
                                                <td className="p-2 text-right">{Number(row.confidence || 0).toFixed(2)}</td>
                                                <td className="p-2 text-red-600">{errors.join(", ")}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <div className="flex justify-end gap-2 mt-3">
                            <button onClick={() => setOcrReviewOpen(false)} className="px-4 py-1.5 rounded border border-gray-300 text-sm">Cancel</button>
                            <button
                                onClick={() => {
                                    const valid = ocrReviewItems.filter(r => r.include && validateOcrItem(r).length === 0);
                                    if (valid.length === 0) { alert("No valid OCR rows to insert."); return; }
                                    setOcrReviewOpen(false);
                                    insertOcrItems(valid);
                                }}
                                className="px-4 py-1.5 rounded bg-[#1b4f3b] text-white text-sm font-bold hover:bg-[#103a29]">
                                Insert Selected
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Header */}
            <div className="bg-[#1b4f3b] text-white p-2 border-b-4 border-[#103a29]">
                <div className="flex justify-between font-bold mb-2">
                    <span className="bg-white text-black px-2 py-0.5 rounded text-xs tracking-wider">PURCHASE ENTRY</span>
                    <div className="flex items-center gap-3">
                        <span className="text-yellow-300">VALUE OF GOODS: ₹{calculateTotal().toFixed(2)}</span>
                        <input
                            ref={ocrInputRef}
                            type="file"
                            accept=".jpg,.jpeg,.png,.pdf"
                            className="hidden"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) handleOcrUpload(file);
                                if (e.target) e.target.value = '';
                            }}
                        />
                        <button
                            type="button"
                            onClick={() => ocrInputRef.current?.click()}
                            className={`px-3 py-1 rounded text-xs font-bold shadow ${ocrUploading ? 'bg-gray-500' : 'bg-green-600 text-white'}`}
                            disabled={ocrUploading}
                        >
                            {ocrUploading ? "Processing..." : "Scan/Upload Bill"}
                        </button>
                        <button
                            onClick={handleSubmit}
                            className="bg-yellow-400 text-black px-3 py-1 rounded text-xs font-bold shadow hover:bg-yellow-300"
                            title="Save Purchase (Ctrl+S)">
                            Save Purchase
                        </button>
                    </div>
                </div>
                <div className="grid grid-cols-4 gap-3 text-xs">
                    <div className="col-span-2">
                        <span className="text-indigo-200">Supplier Name</span>
                        <input
                            type="text"
                            list="supplier-list"
                            value={supplierName}
                            onChange={e => setSupplierName(e.target.value)}
                            className="bg-transparent border-b border-gray-400 w-60 px-1 outline-none text-white font-bold ml-1"
                            placeholder="Type Supplier Name"
                        />
                        <datalist id="supplier-list">
                            {suppliers.map(s => (
                                <option key={s.id} value={s.name} />
                            ))}
                        </datalist>
                        <span className="text-xs text-yellow-300 ml-2">Total Bought: ₹{supplierSpend.toFixed(2)}</span>
                    </div>
                    <div><span className="text-indigo-200">Entry No</span> <span className="px-1 text-white font-bold">PE-{Math.floor(Math.random() * 9000) + 1000}</span></div>
                    <div><span className="text-indigo-200">Date</span> <span className="px-1 text-white">{new Date().toLocaleDateString('en-GB')}</span></div>
                    <div>
                        <span className="text-yellow-300 font-bold">Supplier Bill No-*</span>
                        <input type="text" value={billNo} onChange={e => setBillNo(e.target.value)} className="bg-transparent border-b border-white w-40 px-1 outline-none tracking-widest text-white ml-1 font-bold" placeholder="INV/..." />
                    </div>
                    <div>
                        <span className="text-indigo-200">Bill Dt</span>
                        <input type="date" value={billDate} onChange={e => setBillDate(e.target.value)} className="bg-transparent border-b border-gray-400 w-28 px-1 outline-none text-white ml-1" />
                    </div>
                </div>
            </div>

            {/* Grid */}
            <div className="flex-1 overflow-auto bg-white">
                <table className="w-full text-left whitespace-nowrap border-collapse text-xs">
                    <thead className="bg-[#e9ecef] border-b-2 border-gray-400 sticky top-0 text-[#1b4f3b] font-bold uppercase z-10">
                        <tr>
                            <th className="px-1 border-r border-gray-300 text-center w-6">#</th>
                            <th className="px-2 border-r border-gray-300 w-48">PRODUCT</th>
                            <th className="px-2 border-r border-gray-300 w-14">PACK</th>
                            <th className="px-2 border-r border-gray-300 w-28">BATCH NO.</th>
                            <th className="px-2 border-r border-gray-300 w-20">EXPIRY</th>
                            <th className="px-2 border-r border-gray-300 w-16 text-center">QTY</th>
                            <th className="px-2 border-r border-gray-300 w-14 text-center text-red-700">FREE</th>
                            <th className="px-2 border-r border-gray-300 w-20 text-right">MRP</th>
                            <th className="px-2 border-r border-gray-300 w-20 text-right">P.RATE /S</th>
                            <th className="px-2 border-r border-gray-300 w-14 text-right">DIS%</th>
                            <th className="px-2 border-r border-gray-300 w-14 text-center">TAX</th>
                            <th className="px-2 w-22 text-right">AMOUNT</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, index) => {
                            const isActive = index === activeRowIndex;
                            return (
                                <tr key={row.id}
                                    className={`border-b border-gray-100 ${isActive ? 'bg-[#cce5ff]' : 'hover:bg-gray-50'}`}
                                    onClick={() => { setActiveRowIndex(index); if (!row.product) setShowSearch(true); }}>
                                    <td className="px-1 border-r border-gray-200 text-center text-gray-400">{index + 1}</td>

                                    {/* ── PRODUCT ── */}
                                    <td className="px-1 border-r border-gray-200 font-bold relative">
                                        {isActive && showSearch ? (
                                            <div className="relative">
                                                <input autoFocus value={searchQuery} onChange={handleSearchChange}
                                                    onBlur={() => setTimeout(() => { setShowSearch(false); setSearchResults([]); }, 220)}
                                                    onKeyDown={e => { if (e.key === 'Escape') { setShowSearch(false); setSearchResults([]); } }}
                                                    className="w-full bg-yellow-100 text-black px-1 border border-blue-400 outline-none h-5"
                                                    placeholder="Find Medicine..." />
                                                {/* Dropdown */}
                                                <div className="absolute top-full left-0 bg-white border border-gray-400 shadow-2xl z-50 min-w-[540px] max-h-72 overflow-y-auto">
                                                    {searchResults.length > 0 ? (
                                                        <table className="w-full text-xs">
                                                            <thead className="bg-[#1b4f3b] text-white sticky top-0">
                                                                <tr>
                                                                    <th className="p-1 text-left">Name</th>
                                                                    <th className="p-1 text-left">Pack</th>
                                                                    <th className="p-1 text-right">P.Rate</th>
                                                                    <th className="p-1 text-right">MRP</th>
                                                                    <th className="p-1 text-left">Composition</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {searchResults.map((res, i) => (
                                                                    <tr key={i} className="hover:bg-blue-600 hover:text-white cursor-pointer border-b"
                                                                        onMouseDown={() => handleSelectMedicine(res)}>
                                                                        <td className="p-1 font-bold">{res.name}</td>
                                                                        <td className="p-1 text-gray-400">{res.pack || '10\'S'}</td>
                                                                        <td className="p-1 text-right">{res.p_rate ? parseFloat(res.p_rate).toFixed(2) : '—'}</td>
                                                                        <td className="p-1 text-right">{res.mrp ? parseFloat(res.mrp).toFixed(2) : '—'}</td>
                                                                        <td className="p-1 text-gray-500 truncate max-w-[140px]">{res.composition || '—'}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    ) : searchQuery.length > 1 ? (
                                                        <div className="p-3 text-center text-gray-500">
                                                            <div className="mb-2">No medicine found for "<strong>{searchQuery}</strong>"</div>
                                                            <button
                                                                onMouseDown={(e) => { e.preventDefault(); setShowSearch(false); setSearchResults([]); setShowCreateModal(true); }}
                                                                className="bg-[#1b4f3b] text-white px-3 py-1 rounded text-xs font-bold hover:bg-[#103a29]">
                                                                ➕ Create New Medicine
                                                            </button>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            </div>
                                        ) : (
                                            <span className={row.product ? 'text-[#004085]' : 'text-gray-300'}
                                                onClick={() => { setActiveRowIndex(index); if (!row.product) setShowSearch(true); }}>
                                                {row.product || (isActive ? '▶ Type to search...' : '')}
                                            </span>
                                        )}
                                    </td>

                                    {/* ── PACK — editable ── */}
                                    <td className="border-r border-gray-200 p-0">
                                        {row.product ? (
                                            <input
                                                value={row.pack}
                                                onChange={e => updateRow(index, { pack: e.target.value })}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-center bg-white border-0 outline-none h-5 text-gray-600 font-bold"
                                                title="Pack size — click to edit" />
                                        ) : null}
                                    </td>

                                    {/* ── BATCH NO — with picker ── */}
                                    <td className="border-r border-gray-200 p-0 relative">
                                        {row.product ? (
                                            <div className="relative flex items-center">
                                                {/* Restock/New badge */}
                                                {row.batchNo && (
                                                    <span className={`absolute -top-1.5 left-1 text-[8px] font-bold px-0.5 rounded z-10 ${row.batchMode === 'restock' ? 'text-orange-600 bg-orange-50' : 'text-green-700 bg-green-50'}`}>
                                                        {row.batchMode === 'restock' ? '↩ RESTOCK' : '★ NEW'}
                                                    </span>
                                                )}
                                                <input
                                                    id={`batch-input-${index}`}
                                                    type="text"
                                                    value={row.batchNo}
                                                    onChange={e => handleBatchInput(index, e.target.value)}
                                                    onFocus={() => {
                                                        // Show picker when focused if there are existing batches
                                                        if (row.existingBatches?.length > 0 && !row.batchNo) {
                                                            updateRow(index, { showBatchPicker: true });
                                                        }
                                                    }}
                                                    onBlur={() => setTimeout(() => updateRow(index, { showBatchPicker: false }), 200)}
                                                    onKeyDown={e => {
                                                        if (e.key === 'Enter' || e.key === 'Tab') {
                                                            e.preventDefault();
                                                            updateRow(index, { showBatchPicker: false });
                                                            document.getElementById(`expiry-${index}`)?.focus();
                                                        }
                                                        if (e.key === 'ArrowDown' && row.showBatchPicker) e.preventDefault();
                                                    }}
                                                    onClick={e => { e.stopPropagation(); if (row.existingBatches?.length > 0) updateRow(index, { showBatchPicker: true }); }}
                                                    className={`w-full border-0 outline-none h-5 px-1 font-bold pt-1.5 ${row.batchMode === 'restock' ? 'text-orange-700' : 'text-blue-700'} bg-transparent`}
                                                    placeholder={row.existingBatches?.length > 0 ? `▼ ${row.existingBatches.length} batches` : 'New batch no.'} />

                                                {/* Batch picker dropdown */}
                                                {row.showBatchPicker && row.existingBatches?.length > 0 && (
                                                    <div className="absolute top-full left-0 bg-white border border-gray-400 shadow-2xl z-50 min-w-[320px] max-h-48 overflow-y-auto">
                                                        <div className="bg-[#f1f3f5] px-2 py-1 text-[10px] text-gray-500 font-bold border-b flex justify-between">
                                                            <span>EXISTING BATCHES (click to restock)</span>
                                                            <span className="text-blue-600 cursor-pointer" onMouseDown={() => updateRow(index, { showBatchPicker: false, batchNo: '', expiry: '', batchMode: 'new' })}>+ NEW BATCH</span>
                                                        </div>
                                                        <table className="w-full text-xs">
                                                            <thead className="bg-[#1b4f3b] text-white">
                                                                <tr>
                                                                    <th className="p-1 text-left">Batch No.</th>
                                                                    <th className="p-1 text-center">Expiry</th>
                                                                    <th className="p-1 text-right text-green-300">In Stock</th>
                                                                    <th className="p-1 text-right">P.Rate</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {row.existingBatches.map((b, bi) => (
                                                                    <tr key={bi}
                                                                        className="hover:bg-orange-100 cursor-pointer border-b"
                                                                        onMouseDown={() => selectExistingBatch(index, b)}>
                                                                        <td className="p-1 font-bold text-blue-700">{b.batch_id}</td>
                                                                        <td className="p-1 text-center">{b.expiry_date}</td>
                                                                        <td className={`p-1 text-right font-bold ${b.quantity > 0 ? 'text-green-600' : 'text-red-500'}`}>{b.quantity}</td>
                                                                        <td className="p-1 text-right">{parseFloat(b.p_rate || 0).toFixed(2)}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </div>
                                        ) : null}
                                    </td>

                                    {/* ── EXPIRY — auto-filled for restock, editable for new ── */}
                                    <td className="border-r border-gray-200 p-0">
                                        {row.product ? (
                                            <input id={`expiry-${index}`}
                                                type="text"
                                                value={row.expiry}
                                                onChange={e => updateRow(index, { expiry: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`qty-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                readOnly={row.batchMode === 'restock'}
                                                className={`w-full border-0 outline-none h-5 px-1 ${row.batchMode === 'restock' ? 'text-orange-700 bg-orange-50 cursor-not-allowed' : 'text-gray-700 bg-white'}`}
                                                placeholder="MM/YYYY" />
                                        ) : null}
                                    </td>

                                    {/* ── QTY ── */}
                                    <td className="border-r border-gray-200 text-center p-0">
                                        {row.product ? (
                                            <input id={`qty-${index}`}
                                                type="number" min="0"
                                                value={row.qty}
                                                onChange={e => updateRow(index, { qty: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`free-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-center bg-blue-50 border-0 outline-none h-5 font-bold text-blue-800"
                                                placeholder="0" />
                                        ) : null}
                                    </td>

                                    {/* ── FREE ── */}
                                    <td className="border-r border-gray-200 text-center p-0">
                                        {row.product ? (
                                            <input id={`free-${index}`}
                                                type="number" min="0"
                                                value={row.free}
                                                onChange={e => updateRow(index, { free: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`prate-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-center bg-red-50 border-0 outline-none h-5 font-bold text-red-700"
                                                placeholder="0" />
                                        ) : null}
                                    </td>

                                    {/* ── MRP ── */}
                                    <td className="border-r border-gray-200 text-right p-0">
                                        {row.product ? (
                                            <input id={`mrp-${index}`}
                                                type="number" min="0" step="0.01"
                                                value={row.mrp}
                                                onChange={e => updateRow(index, { mrp: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`prate-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-right bg-white border-0 outline-none h-5 pr-1 font-bold"
                                                placeholder="0.00" />
                                        ) : null}
                                    </td>

                                    {/* ── P.RATE ── */}
                                    <td className="border-r border-gray-200 text-right p-0">
                                        {row.product ? (
                                            <input id={`prate-${index}`}
                                                type="number" min="0" step="0.01"
                                                value={row.prate}
                                                onChange={e => updateRow(index, { prate: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`dis-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-right bg-white border-0 outline-none h-5 pr-1 font-bold"
                                                placeholder="0.00" />
                                        ) : null}
                                    </td>

                                    {/* ── DIS% ── */}
                                    <td className="border-r border-gray-200 text-right p-0">
                                        {row.product ? (
                                            <input id={`dis-${index}`}
                                                type="number" min="0" max="100" step="0.5"
                                                value={row.dis}
                                                onChange={e => updateRow(index, { dis: e.target.value })}
                                                onKeyDown={e => {
                                                    if (e.key === 'Enter' || e.key === 'Tab') {
                                                        e.preventDefault();
                                                        setActiveRowIndex(index + 1);
                                                        setTimeout(() => setShowSearch(true), 30);
                                                    }
                                                }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-right bg-white border-0 outline-none h-5 pr-1"
                                                placeholder="0" />
                                        ) : null}
                                    </td>

                                    <td className="border-r border-gray-200 text-center text-[#e74c3c] font-bold">{row.tax}</td>
                                    <td className="px-1 text-right font-bold text-green-800">{row.amount || ''}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {/* Tri-Column Footer */}
            <div className="bg-[#1b4f3b] text-[#ecf0f1] p-2 text-xs grid grid-cols-3 gap-4 border-t-2 border-[#153a2b]">
                <div className="flex flex-col gap-0.5 border-r border-[#2c5f47] pr-2">
                    <div className="text-yellow-300 font-bold pb-1 mb-1 border-b border-[#2c5f47]">Inbound Details</div>
                    <div className="flex justify-between">
                        <span>Batch No:</span>
                        <span className={`font-bold ${activeRow?.batchMode === 'restock' ? 'text-orange-300' : 'text-white'}`}>
                            {activeRow?.batchNo || '---'}
                            {activeRow?.batchMode === 'restock' && <span className="ml-1 text-[9px] text-orange-400">↩ RESTOCK</span>}
                        </span>
                    </div>
                    <div className="flex justify-between"><span>Expiry:</span> <span className="text-yellow-100">{activeRow?.expiry || '---'}</span></div>
                    <div className="flex justify-between"><span>Free (Scheme):</span> <span className="text-red-300 font-bold">{activeRow?.free || '0'}</span></div>
                    <div className="flex justify-between"><span>Known Batches:</span> <span className="text-blue-300">{activeRow?.existingBatches?.length ?? 0}</span></div>
                </div>
                <div className="flex flex-col gap-0.5 border-r border-[#2c5f47] px-2">
                    <div className="text-yellow-300 font-bold pb-1 mb-1 border-b border-[#2c5f47]">Pricing Matrix</div>
                    <div className="flex justify-between"><span>M.R.P:</span> <span className="font-bold">{activeRow?.mrp || activeMeta?.mrp || '0.00'}</span></div>
                    <div className="flex justify-between"><span>P.Rate:</span> <span className="text-white">{activeRow?.prate || '---'}</span></div>
                    <div className="flex justify-between"><span>GST:</span> <span className="text-[#e74c3c]">{activeRow?.tax || '0%'}</span></div>
                    <div className="flex justify-between"><span>CGST / SGST:</span> <span className="text-[#e74c3c]">{activeMeta?.cgst || '—'} / {activeMeta?.sgst || '—'}</span></div>
                </div>
                <div className="flex flex-col gap-0.5 pl-2">
                    <div className="text-yellow-300 font-bold pb-1 mb-1 border-b border-[#2c5f47]">Compliance</div>
                    <div className="flex justify-between"><span>Company:</span> <span className="text-gray-300 truncate max-w-[110px]">{activeMeta?.company || '---'}</span></div>
                    <div className="flex justify-between"><span>Salt:</span> <span className="text-white font-bold truncate max-w-[140px]">{activeMeta?.composition || '---'}</span></div>
                    <div className="flex justify-between"><span>HSN:</span> <span className="text-purple-300 font-bold">{activeMeta?.hsn || '---'}</span></div>
                </div>
            </div>
        </div>
    );
}
