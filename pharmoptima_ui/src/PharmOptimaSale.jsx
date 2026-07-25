import React, { useState, useEffect, useRef } from 'react';

const EMPTY_ROW = () => ({
    product: '',
    brand: '',
    pack: '',
    batch: '',
    batchDbId: null,
    expiry: '',
    strips: '',
    tabs: '',
    mrp: '',
    dis: '',
    amount: '',
    stock: '',
    metadata: null,
    batches: [],       // Available batches for this medicine
    showBatches: false // Batch picker open?
});

const INITIAL_ROWS = Array(15).fill(null).map((_, i) => ({ id: i, ...EMPTY_ROW() }));

// Auto-compute amount from strips, mrp, discount
function calcAmount(strips, tabs, mrp, dis) {
    const s = parseFloat(strips) || 0;
    const t = parseFloat(tabs) || 0;
    const r = parseFloat(mrp) || 0;
    const d = parseFloat(dis) || 0;
    if (!r) return '';
    const qty = s + (t / 10); // fractional strips: 10 tabs = 1 strip
    return (qty * r * (1 - d / 100)).toFixed(2);
}

export default function PharmOptimaSale({ isActiveTab = true }) {
    const [rows, setRows] = useState(INITIAL_ROWS);
    const [activeRowIndex, setActiveRowIndex] = useState(0);
    const [showSearch, setShowSearch] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [focusedResultIndex, setFocusedResultIndex] = useState(-1);
    const searchRef = useRef(null);
    const [quickInput, setQuickInput] = useState('');
    const [isListening, setIsListening] = useState(false);
    const [useSarvamVoice, setUseSarvamVoice] = useState(true);
    const mediaRecorderRef = useRef(null);
    const audioChunksRef = useRef([]);

    // --- POS Header Metadata States ---
    const [patientName, setPatientName] = useState('WALK-IN');
    const [doctorName, setDoctorName] = useState('SELF');
    const [invoiceDate, setInvoiceDate] = useState(() => new Date().toLocaleDateString('en-GB'));
    const [billNo, setBillNo] = useState('SI001');

    const activeRow = rows[activeRowIndex];
    const activeMeta = activeRow?.metadata;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = SpeechRecognition ? new SpeechRecognition() : null;
    if (recognition) {
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = 'en-IN';
    }

    useEffect(() => {
        if (!isActiveTab) return;
        const handleKeyDown = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                handleBill();
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleBill();
            }
            if (e.key === 'F8') {
                e.preventDefault();
                if (activeMeta?.composition) {
                    fetch(`http://localhost:8000/api/billing/search/substitutes?composition=${encodeURIComponent(activeMeta.composition)}`)
                        .then(r => r.json()).then(data => alert(`Substitutes: ${data.map(d => d.name).join(', ')}`));
                }
            }

            // Auto trigger search input when typing characters on an empty row
            if (!showSearch && e.key.length === 1 && /[a-zA-Z0-9]/.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
                if (activeRow && !activeRow.product) {
                    setShowSearch(true);
                    setSearchQuery(e.key);
                }
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [activeRowIndex, activeMeta, showSearch, activeRow]);

    // Update a single field on a row
    const updateRow = (index, field, value) => {
        setRows(prev => {
            const next = [...prev];
            const row = { ...next[index], [field]: value };
            // Recalculate amount whenever relevant fields change
            if (['strips', 'tabs', 'mrp', 'dis'].includes(field)) {
                row.amount = calcAmount(row.strips, row.tabs, row.mrp, row.dis);
            }
            next[index] = row;
            return next;
        });
    };

    // When selecting batch from batch picker
    const selectBatch = (rowIndex, batch) => {
        setRows(prev => {
            const next = [...prev];
            const row = { ...next[rowIndex] };
            row.batch = batch.batch_id;
            row.batchDbId = batch.id ?? null;
            row.expiry = batch.expiry_date;
            row.mrp = parseFloat(batch.mrp || 0).toFixed(2);
            row.stock = batch.quantity;
            row.showBatches = false;
            row.amount = calcAmount(row.strips, row.tabs, row.mrp, row.dis);
            if (row.metadata) {
                row.metadata = { ...row.metadata, mrp: row.mrp, batch: batch.batch_id, expiry: batch.expiry_date, stock: batch.quantity, batchDbId: batch.id ?? null };
            }
            next[rowIndex] = row;
            return next;
        });
        // Focus the STRI input next
        setTimeout(() => document.getElementById(`stri-${rowIndex}`)?.focus(), 50);
    };

    // Search handler
    const handleSearchChange = (e) => {
        const val = e.target.value;
        setSearchQuery(val);
        setFocusedResultIndex(-1);
        if (val.length > 1) {
            fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(val)}`)
                .then(res => res.json())
                .then(data => setSearchResults(data))
                .catch(() => setSearchResults([]));
        } else {
            setSearchResults([]);
        }
    };

    const wordToNumber = (text) => {
        const map = {
            "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4,
            "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
            "ten": 10
        };
        return text.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi, (m) => map[m.toLowerCase()].toString());
    };

    const parseQuickCommand = (input) => {
        const raw = input.trim();
        // Normalize: remove ₹ and Rs. symbols before parsing
        const normalized = raw.replace(/₹|Rs\.?/gi, '').replace(/\s+/g, ' ').trim();
        const lower = wordToNumber(normalized.toLowerCase());
        if (!lower) return null;

        const mrpMatch = lower.match(/(?:mrp|rate|price)\s*[:=]?\s*([0-9]+(\.[0-9]+)?)/);
        const qtyMatch = lower.match(/([0-9]+(\.[0-9]+)?)\s*(strips?|stri|tabs?|tab|scripts?|scrip)\b/);

        const qty = qtyMatch ? parseFloat(qtyMatch[1]) : 1;
        const unitToken = qtyMatch ? qtyMatch[3].toLowerCase() : "strips";
        const unit = (unitToken.startsWith("tab")) ? "tabs" : "strips";
        const mrp = mrpMatch ? parseFloat(mrpMatch[1]) : null;

        let nameQuery = lower;
        if (mrpMatch) nameQuery = nameQuery.replace(mrpMatch[0], "");
        if (qtyMatch) nameQuery = nameQuery.replace(qtyMatch[0], "");
        nameQuery = nameQuery.replace(/\b(mrp|rate|price)\b/g, "").trim();
        nameQuery = nameQuery.replace(/[,./\\s]+$/g, "").replace(/\s+/g, " ").trim();

        if (!nameQuery) {
            nameQuery = raw;
        }

        return { nameQuery, qty, unit, mrp };
    };

    const handleQuickAdd = async () => {
        const parsed = parseQuickCommand(quickInput);
        if (!parsed) return;
        
        // Always use the parsed name — never send the full raw string to search
        const queryToUse = parsed.nameQuery;

        try {
            const res = await fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(queryToUse)}`);
            if (!res.ok) throw new Error("Search failed");
            const data = await res.json();
            
            if (!data || data.length === 0) {
                const fallback = await fetch(`http://localhost:8000/api/search?query=${encodeURIComponent(queryToUse)}`);
                const alt = fallback.ok ? await fallback.json() : [];
                if (!alt || alt.length === 0) {
                    alert(`No medicine match found for: "${queryToUse}"`);
                    return;
                }
                const best = alt[0];
                await applyMedicineToRow(best, { qty: best.qty || parsed.qty, mrp: parsed.mrp || best.mrp, unit: best.unit || parsed.unit }, activeRowIndex);
                setQuickInput('');
                return;
            }
            
            const best = data[0];
            await applyMedicineToRow(best, { qty: best.qty || parsed.qty, mrp: parsed.mrp || best.mrp, unit: best.unit || parsed.unit }, activeRowIndex);
            setQuickInput('');
            setActiveRowIndex(prev => Math.min(prev + 1, rows.length - 1));
        } catch (e) {
            alert(`Quick add failed: ${e.message}`);
        }
    };

    const handleVoiceTranscript = async (transcript) => {
        const text = (transcript || '').trim();
        if (!text) return;
        setQuickInput(text);
        try {
            const ir = await fetch("http://localhost:8000/api/voice/interpret", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ transcript: text })
            });
            const items = ir.ok ? await ir.json() : [];
            if (items && items.length > 0) {
                let rowIndex = activeRowIndex;
                let inserted = 0;
                const numHint = (text.match(/\b\d{2,4}\b/) || [])[0];
                for (const it of items) {
                    if (rowIndex >= rows.length) break;
                    let query = (it.name || '').trim() || text;
                    if (numHint && query && !/\d/.test(query)) {
                        query = `${query} ${numHint}`;
                    }
                    const pr = await fetch(`http://localhost:8000/api/search/predict?query=${encodeURIComponent(query)}`);
                    const matches = pr.ok ? await pr.json() : [];
                    let chosen = matches?.[0];
                    if (!chosen) {
                        const fb = await fetch(`http://localhost:8000/api/search?query=${encodeURIComponent(query)}`);
                        const alt = fb.ok ? await fb.json() : [];
                        chosen = alt?.[0];
                    }
                    if (chosen) {
                        await applyMedicineToRow(chosen, { qty: it.qty, unit: it.unit, mrp: it.mrp, discount: it.discount }, rowIndex);
                        rowIndex += 1;
                        inserted += 1;
                    }
                }
                if (inserted > 0) return;
            }
        } catch { }
        // Fallback: existing quick parser
        setTimeout(() => handleQuickAdd(), 0);
    };

    const toggleListening = async () => {
        if (useSarvamVoice) {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
                mediaRecorderRef.current.stop();
                setIsListening(false);
                return;
            }
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                const recorder = new MediaRecorder(stream);
                audioChunksRef.current = [];
                recorder.ondataavailable = (e) => {
                    if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
                };
                recorder.onstop = async () => {
                    const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
                    const form = new FormData();
                    form.append("file", blob, "voice.webm");
                    try {
                        const res = await fetch("http://localhost:8000/api/voice/transcribe", {
                            method: "POST",
                            body: form
                        });
                        if (!res.ok) throw new Error("Voice transcription failed");
                        const data = await res.json();
                        if (data.transcript) {
                            await handleVoiceTranscript(data.transcript);
                        }
                    } catch (e) {
                        alert(`Voice transcription failed: ${e.message}`);
                    }
                    stream.getTracks().forEach(t => t.stop());
                };
                recorder.start();
                mediaRecorderRef.current = recorder;
                setIsListening(true);
            } catch (e) {
                alert("Microphone access denied or unavailable.");
            }
            return;
        }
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
                    setIsListening(false);
                    setTimeout(() => handleVoiceTranscript(transcript), 0);
                };
            recognition.onerror = () => setIsListening(false);
            recognition.onend = () => setIsListening(false);
        }
    };

    const applyMedicineToRow = async (med, override, rowIndex) => {
        // Fetch all batches for this medicine (FEFO: sorted by expiry)
        let batches = [];
        try {
            const res = await fetch(`http://localhost:8000/api/medicines/${med.id}/batches`);
            if (res.ok) batches = await res.json();
        } catch { }

        // Auto-select batch only if there is exactly one choice; otherwise force picker
        const inStock = batches.filter(b => b.quantity > 0);
        const bestBatch = inStock.length > 0 ? inStock[0] : batches[0];
        const autoPick = batches.length === 1;

        setRows(prev => {
            const next = [...prev];
            const appliedMrp = override?.mrp ? override.mrp : (bestBatch?.mrp ? parseFloat(bestBatch.mrp).toFixed(2) : med.mrp ? parseFloat(med.mrp).toFixed(2) : '');
            const qtyStrips = override?.unit === "strips" ? String(override.qty || '') : '';
            const qtyTabs = override?.unit === "tabs" ? String(override.qty || '') : '';
            const dis = (override?.discount !== undefined && override?.discount !== null) ? String(override.discount) : '';
            next[rowIndex] = {
                ...next[rowIndex],
                product: med.name,
                brand: med.brand,
                pack: '10\'S',
                batch: autoPick ? (bestBatch?.batch_id || '') : '',
                batchDbId: autoPick ? (bestBatch?.id ?? null) : null,
                expiry: autoPick ? (bestBatch?.expiry_date || '') : '',
                mrp: appliedMrp,
                stock: autoPick ? (bestBatch?.quantity ?? med.stock ?? 0) : (med.stock ?? 0),
                strips: qtyStrips,
                tabs: qtyTabs,
                dis,
                amount: calcAmount(qtyStrips, qtyTabs, appliedMrp, dis),
                batches: batches,
                showBatches: !autoPick && batches.length > 1,
                metadata: {
                    medicine_id: med.id,
                    batch: autoPick ? (bestBatch?.batch_id || '') : '',
                    batchDbId: autoPick ? (bestBatch?.id ?? null) : null,
                    expiry: autoPick ? (bestBatch?.expiry_date || '---') : '---',
                    stock: autoPick ? (bestBatch?.quantity ?? med.stock ?? 0) : (med.stock ?? 0),
                    mrp: appliedMrp ? parseFloat(appliedMrp).toFixed(2) : '',
                    purRate: med.p_rate ? parseFloat(med.p_rate).toFixed(2) : '0.00',
                    margin: med.mrp && med.p_rate && med.p_rate > 0
                        ? `${(((med.mrp - med.p_rate) / med.mrp) * 100).toFixed(1)}%`
                        : '0.0%',
                    tax: med.gst_percentage ? `${med.gst_percentage}%` : '0%',
                    cgst: med.cgst ? `${med.cgst}%` : '0%',
                    sgst: med.sgst ? `${med.sgst}%` : '0%',
                    company: med.brand || '---',
                    composition: med.composition || 'N/A',
                    hsn: med.hsn_code || '---',
                }
            };
            return next;
        });
        return { batchesCount: batches.length };
    };

    // On picking a medicine from search dropdown
    const handleSelectMedicine = async (med, override = null) => {
        setShowSearch(false);
        setSearchQuery('');
        setSearchResults([]);
        const { batchesCount } = await applyMedicineToRow(med, override, activeRowIndex);

        // Cursor → batch picker (if multiple batches) or STRI directly
        if (batchesCount > 1) {
            setTimeout(() => {
                setRows(prev => { const n = [...prev]; n[activeRowIndex] = { ...n[activeRowIndex], showBatches: true }; return n; });
            }, 50);
        } else {
            setTimeout(() => document.getElementById(`stri-${activeRowIndex}`)?.focus(), 50);
        }
    };

    const handleBill = async () => {
        const items = rows.filter(r => r.product && r.amount);
        if (!items.length) { alert('No items to bill!'); return; }
        if (items.some(r => !r.batchDbId && !r.batch)) { alert('Please pick a batch for all items before saving.'); return; }

        // Front-end Mechanical Stock Block Enforcement
        for (let i = 0; i < items.length; i++) {
            const row = items[i];
            const fractionalQty = (parseFloat(row.strips) || 0) + ((parseFloat(row.tabs) || 0) / 10);
            if (fractionalQty > parseFloat(row.stock || 0)) {
                alert(`[ERROR] Cannot bill ${row.product} (Batch: ${row.batch})! Requested ${fractionalQty} STR, but only +${row.stock} STR physically in stock.`);
                return;
            }
        }

        try {
            const res = await fetch(`http://localhost:8000/api/sales/create`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    bill_no: billNo,
                    patient_name: patientName,
                    doctor_name: doctorName,
                    sale_date: new Date().toISOString(),
                    items: items.map(r => ({
                        batch_id: r.batchDbId ?? r.batch,
                        quantity: (parseFloat(r.strips) || 0) + ((parseFloat(r.tabs) || 0) / 10),
                        rate: parseFloat(r.mrp) || 0,
                        discount: parseFloat(r.dis) || 0
                    }))
                })
            });

            if (!res.ok) {
                const raw = await res.text();
                let detail = raw || `HTTP ${res.status}`;
                try {
                    const parsed = JSON.parse(raw || "{}");
                    if (parsed && parsed.detail !== undefined) {
                        if (typeof parsed.detail === "string") detail = parsed.detail;
                        else detail = JSON.stringify(parsed.detail, null, 2);
                    }
                } catch (_) {
                    // keep raw text
                }
                throw new Error(detail || `HTTP ${res.status}`);
            }

            const d = await res.json();
            alert(`✅ ${d.message}\nTotal: ₹${calculateTotal().toFixed(2)}`);

            // Auto-increment bill number and wipe grid on success
            setBillNo(prev => {
                const match = prev.match(/^([A-Za-z]*)(\d+)$/);
                if (match) return match[1] + String(parseInt(match[2], 10) + 1).padStart(match[2].length, '0');
                return prev;
            });
            setRows(INITIAL_ROWS);
            setActiveRowIndex(0);
        } catch (e) {
            alert(`❌ Error saving bill transaction:\n${e.message}\n\nPlease check your internet connection or DB credentials.`);
        }
    };



    const calculateTotal = () => rows.reduce((sum, r) => sum + (parseFloat(r.amount) || 0), 0);

    const handleRowClick = (index) => {
        setActiveRowIndex(index);
        if (!rows[index].product) {
            setShowSearch(true);
        }
    };

    return (
        <div className="flex flex-col flex-1 w-full min-h-0 font-mono text-sm bg-gray-50 border shadow-lg">

            {/* Header */}
            <div className="bg-[#1b4f3b] text-white p-2">
                <div className="flex justify-between font-bold mb-2">
                    <span className="bg-white text-black px-2 py-0.5 rounded text-xs tracking-wider">SALE ENTRY</span>
                    <span className="text-yellow-300">Invoice Value: ₹{calculateTotal().toFixed(2)}</span>
                </div>
                <div className="grid grid-cols-5 gap-4 text-xs items-center">
                    <div><span className="text-indigo-200">Bill No.</span> <input type="text" value={billNo} onChange={e => setBillNo(e.target.value)} className="bg-transparent border-b border-gray-400 w-16 px-1 outline-none text-white font-bold" /></div>
                    <div><span className="text-indigo-200">Date</span> <input type="text" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} className="bg-transparent border-b border-gray-400 w-24 px-1 outline-none text-white" /></div>
                    <div><span className="text-yellow-300 font-bold">Patient F2:</span> <input type="text" value={patientName} onChange={e => setPatientName(e.target.value)} className="bg-transparent border-b border-white w-32 px-1 outline-none text-white font-bold" placeholder="WALK-IN" /></div>
                    <div><span className="text-yellow-300 font-bold">Doctor F1:</span> <input type="text" value={doctorName} onChange={e => setDoctorName(e.target.value)} className="bg-transparent border-b border-gray-400 w-32 px-1 outline-none text-white font-bold" placeholder="SELF" /></div>
                    <div className="text-right">
                        <button onClick={handleBill} className="bg-yellow-400 text-black px-3 py-1 rounded font-bold">Save Bill</button>
                    </div>
                </div>
            </div>

            {/* Quick Billing Bar: Text / Scan / Voice */}
            <div className="bg-[#233a2d] text-white p-2 flex items-center gap-2 border-t border-[#153a2b]">
                <span className="text-xs font-bold uppercase tracking-widest text-yellow-300">Quick Bill</span>
                <input
                    value={quickInput}
                    onChange={(e) => setQuickInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleQuickAdd(); } }}
                    className="flex-1 bg-[#1b4f3b] border border-[#2c5f47] text-white px-3 py-1 rounded text-sm outline-none"
                    placeholder="Type/scan/voice: dolo 650 5 strips mrp 34.5"
                />
                <button
                    type="button"
                    onClick={toggleListening}
                    className={`px-3 py-1 rounded text-xs font-bold ${isListening ? 'bg-red-600' : 'bg-yellow-500 text-black'}`}
                >
                    {isListening ? "Listening..." : "Voice"}
                </button>
                <button
                    type="button"
                    onClick={() => setUseSarvamVoice(v => !v)}
                    className={`px-3 py-1 rounded text-xs font-bold ${useSarvamVoice ? 'bg-purple-600' : 'bg-gray-600'}`}
                    title="Toggle Sarvam voice transcription"
                >
                    {useSarvamVoice ? "Sarvam On" : "Sarvam Off"}
                </button>

                <button
                    type="button"
                    onClick={handleQuickAdd}
                    className="px-3 py-1 rounded text-xs font-bold bg-blue-500"
                >
                    Add
                </button>
            </div>

            {/* Grid */}
            <div className="flex-1 overflow-auto bg-white min-h-0">
                <table className="w-full text-left whitespace-nowrap border-collapse text-xs">
                    <thead className="bg-[#e9ecef] border-y-2 border-gray-400 sticky top-0 text-[#1b4f3b] font-bold uppercase z-10">
                        <tr>
                            <th className="px-1 border-r border-gray-300 text-center w-6">#</th>
                            <th className="px-2 border-r border-gray-300 w-52">PRODUCT</th>
                            <th className="px-2 border-r border-gray-300 w-12">PACK</th>
                            <th className="px-2 border-r border-gray-300 w-24">BATCH</th>
                            <th className="px-2 border-r border-gray-300 w-20">EXPIRY</th>
                            <th className="px-2 border-r border-gray-300 w-14 text-center">STK</th>
                            <th className="px-2 border-r border-gray-300 w-16 text-center">STRI</th>
                            <th className="px-2 border-r border-gray-300 w-16 text-center">TAB.</th>
                            <th className="px-2 border-r border-gray-300 w-20 text-right">M.R.P /S</th>
                            <th className="px-2 border-r border-gray-300 w-14 text-right">DIS%</th>
                            <th className="px-2 w-20 text-right">AMOUNT</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, index) => {
                            const isActive = index === activeRowIndex;
                            return (
                                <tr key={row.id}
                                    className={`border-b border-gray-100 ${isActive ? 'bg-[#cce5ff]' : 'hover:bg-gray-50'}`}
                                    onClick={() => handleRowClick(index)}>
                                    <td className="px-1 border-r border-gray-200 text-center text-gray-400">{index + 1}</td>

                                    {/* PRODUCT — search input or display */}
                                    <td className="px-1 border-r border-gray-200 font-bold relative">
                                        {isActive && showSearch ? (
                                            <div className="relative">
                                                <input ref={searchRef} autoFocus value={searchQuery} onChange={handleSearchChange}
                                                    onBlur={() => setTimeout(() => { setShowSearch(false); setSearchResults([]); setFocusedResultIndex(-1); }, 200)}
                                                    onKeyDown={e => {
                                                        if (e.key === 'Escape') { setShowSearch(false); setSearchResults([]); setFocusedResultIndex(-1); }
                                                        else if (e.key === 'ArrowDown') { e.preventDefault(); setFocusedResultIndex(prev => prev < searchResults.length - 1 ? prev + 1 : prev); }
                                                        else if (e.key === 'ArrowUp') { e.preventDefault(); setFocusedResultIndex(prev => prev > 0 ? prev - 1 : prev); }
                                                        else if (e.key === 'Enter') { e.preventDefault(); if (focusedResultIndex >= 0 && searchResults[focusedResultIndex]) { handleSelectMedicine(searchResults[focusedResultIndex]); } }
                                                    }}
                                                    className="w-full bg-yellow-100 text-black px-1 border border-blue-400 outline-none h-5" placeholder="Find Name..." />
                                                {searchResults.length > 0 && (
                                                    <div className="absolute top-full left-0 bg-white border border-gray-400 shadow-2xl z-50 min-w-[520px] max-h-64 overflow-y-auto">
                                                        <table className="w-full text-xs">
                                                            <thead className="bg-[#1b4f3b] text-white sticky top-0">
                                                                <tr><th className="p-1 text-left">Name</th><th className="p-1 text-right">MRP</th><th className="p-1 text-right">Stock</th><th className="p-1 text-left">Composition</th></tr>
                                                            </thead>
                                                            <tbody>
                                                                {searchResults.map((res, i) => (
                                                                    <tr key={i} className={`cursor-pointer border-b ${i === focusedResultIndex ? 'bg-blue-600 text-white' : 'hover:bg-blue-600 hover:text-white'}`} onMouseDown={() => handleSelectMedicine(res)}>
                                                                        <td className="p-1 font-bold">{res.name}</td>
                                                                        <td className="p-1 text-right">{res.mrp ? parseFloat(res.mrp).toFixed(2) : '—'}</td>
                                                                        <td className="p-1 text-right font-bold text-yellow-300">{res.stock ?? 0}</td>
                                                                        <td className="p-1 text-gray-300 truncate max-w-[160px]">{res.composition || '—'}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <span className={row.product ? 'text-[#004085]' : 'text-gray-300'}
                                                onClick={() => { setActiveRowIndex(index); if (!row.product) setShowSearch(true); }}>
                                                {row.product || (isActive ? '▶ Type to search...' : '')}
                                            </span>
                                        )}
                                    </td>

                                    <td className="border-r border-gray-200 text-center p-0">
                                        {row.product ? (
                                            <input value={row.pack} onChange={e => updateRow(index, 'pack', e.target.value)}
                                                onClick={e => e.stopPropagation()} className="w-full text-center bg-white border-0 outline-none h-5 text-gray-600 font-bold" />
                                        ) : null}
                                    </td>

                                    {/* BATCH — clickable to open batch picker */}
                                    <td className="px-1 border-r border-gray-200 relative">
                                        {row.product ? (
                                            <div className="relative">
                                                <button
                                                    className={`w-full text-left font-bold text-xs px-1 h-5 ${row.batch ? 'text-blue-700' : 'text-red-400 italic'} bg-transparent`}
                                                    onClick={(e) => { e.stopPropagation(); setActiveRowIndex(index); updateRow(index, 'showBatches', !row.showBatches); }}>
                                                    {row.batch || '— pick batch —'}
                                                </button>
                                                {row.showBatches && row.batches.length > 0 && (
                                                    <div className="absolute top-full left-0 bg-white border border-gray-400 shadow-2xl z-50 min-w-[320px] max-h-48 overflow-y-auto">
                                                        <table className="w-full text-xs">
                                                            <thead className="bg-[#1b4f3b] text-white"><tr><th className="p-1">Batch</th><th className="p-1">Expiry</th><th className="p-1 text-right">Stock</th><th className="p-1 text-right">MRP</th></tr></thead>
                                                            <tbody>
                                                                {row.batches.map((b, bi) => (
                                                                    <tr key={bi} className="hover:bg-blue-600 hover:text-white cursor-pointer border-b" onMouseDown={() => selectBatch(index, b)}>
                                                                        <td className="p-1 font-bold">{b.batch_id}</td>
                                                                        <td className="p-1">{b.expiry_date}</td>
                                                                        <td className={`p-1 text-right font-bold ${b.quantity > 0 ? 'text-green-700' : 'text-red-600'}`}>{b.quantity}</td>
                                                                        <td className="p-1 text-right">{parseFloat(b.mrp || 0).toFixed(2)}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </div>
                                        ) : null}
                                    </td>

                                    <td className="border-r border-gray-200 p-0">
                                        {row.product ? (
                                            <input value={row.expiry} onChange={e => updateRow(index, 'expiry', e.target.value)}
                                                onClick={e => e.stopPropagation()} className="w-full px-1 bg-white border-0 outline-none h-5 text-xs text-gray-500" />
                                        ) : null}
                                    </td>
                                    <td className="px-1 border-r border-gray-200 text-center text-xs text-blue-600 font-bold">{row.stock !== '' ? row.stock : ''}</td>

                                    {/* STRI — editable */}
                                    <td className="border-r border-gray-200 text-center p-0">
                                        {row.product ? (
                                            <input id={`stri-${index}`}
                                                type="number" min="0"
                                                value={row.strips}
                                                onChange={e => updateRow(index, 'strips', e.target.value)}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`tabs-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-center bg-white border-0 outline-none h-5 text-blue-800 font-bold"
                                                placeholder="0" />
                                        ) : null}
                                    </td>

                                    {/* TAB — editable */}
                                    <td className="border-r border-gray-200 text-center p-0">
                                        {row.product ? (
                                            <input id={`tabs-${index}`}
                                                type="number" min="0"
                                                value={row.tabs}
                                                onChange={e => updateRow(index, 'tabs', e.target.value)}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); document.getElementById(`dis-${index}`)?.focus(); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-center bg-white border-0 outline-none h-5 text-blue-800 font-bold"
                                                placeholder="0" />
                                        ) : null}
                                    </td>

                                    {/* MRP — editable override */}
                                    <td className="border-r border-gray-200 text-right p-0">
                                        {row.product ? (
                                            <input type="number" step="0.01" value={row.mrp} onChange={e => updateRow(index, 'mrp', e.target.value)}
                                                onClick={e => e.stopPropagation()} className="w-full text-right bg-white border-0 outline-none h-5 text-xs pr-1 font-bold" />
                                        ) : null}
                                    </td>

                                    {/* DIS% — editable */}
                                    <td className="border-r border-gray-200 text-right p-0">
                                        {row.product ? (
                                            <input id={`dis-${index}`}
                                                type="number" min="0" max="100" step="0.5"
                                                value={row.dis}
                                                onChange={e => updateRow(index, 'dis', e.target.value)}
                                                onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); setActiveRowIndex(index + 1); setShowSearch(true); } }}
                                                onClick={e => e.stopPropagation()}
                                                className="w-full text-right bg-white border-0 outline-none h-5 pr-1"
                                                placeholder="0" />
                                        ) : null}
                                    </td>

                                    <td className="px-1 text-right font-bold text-green-800">{row.amount ? `${row.amount}` : ''}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {/* Tri-Column Footer */}
            <div className="bg-[#1b4f3b] text-[#ecf0f1] p-2 text-xs grid grid-cols-3 gap-4 border-t-2 border-[#153a2b]">
                <div className="flex flex-col gap-0.5 border-r border-[#2c5f47] pr-2">
                    <div className="text-yellow-300 font-bold pb-1 mb-1 border-b border-[#2c5f47]">Item Details</div>
                    <div className="flex justify-between"><span>Batch:</span> <span className="font-bold">{activeMeta?.batch || activeRow?.batch || '---'}</span></div>
                    <div className="flex justify-between"><span>Stock:</span> <span className="text-blue-300 font-bold">{activeRow?.stock ?? '0'}</span></div>
                    <div className="flex justify-between"><span>Expiry:</span> <span>{activeMeta?.expiry || activeRow?.expiry || '---'}</span></div>
                </div>
                <div className="flex flex-col gap-0.5 border-r border-[#2c5f47] px-2">
                    <div className="text-yellow-300 font-bold pb-1 mb-1 border-b border-[#2c5f47]">Tax & Rates</div>
                    <div className="flex justify-between"><span>M.R.P:</span> <span className="font-bold">{activeRow?.mrp || '0.00'}</span></div>
                    <div className="flex justify-between"><span>GST:</span> <span className="text-[#e74c3c] font-bold">{activeMeta?.tax || '0%'}</span></div>
                    <div className="flex justify-between"><span>CGST/SGST:</span> <span className="text-[#e74c3c]">{activeMeta?.cgst || '—'} / {activeMeta?.sgst || '—'}</span></div>
                    <div className="flex justify-between"><span>Margin:</span> <span className="text-[#2ecc71]">{activeMeta?.margin || '0.0%'}</span></div>
                </div>
                <div className="flex flex-col gap-0.5 pl-2">
                    <div className="text-yellow-300 font-bold pb-1 mb-1 border-b border-[#2c5f47]">Compliance & Chemistry</div>
                    <div className="flex justify-between"><span>Company:</span> <span className="text-gray-300 truncate max-w-[120px]">{activeMeta?.company || '---'}</span></div>
                    <div className="flex justify-between"><span>Salt <span className="text-yellow-400">[F8]</span>:</span> <span className="text-white font-bold underline truncate max-w-[150px]">{activeMeta?.composition || '---'}</span></div>
                    <div className="flex justify-between"><span>HSN:</span> <span className="text-purple-300 font-bold">{activeMeta?.hsn || '---'}</span></div>
                </div>
            </div>
        </div>
    );
}
