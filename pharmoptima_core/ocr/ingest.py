import io
import os
import re
import sqlite3
from difflib import SequenceMatcher
from typing import List, Dict, Optional

import numpy as np
import PyPDF2
from PIL import Image, ImageOps, ImageFilter

try:
    from paddleocr import PaddleOCR
except Exception:
    PaddleOCR = None

try:
    import pytesseract
    _tess_cmd = os.getenv("TESSERACT_CMD")
    if _tess_cmd:
        pytesseract.pytesseract.tesseract_cmd = _tess_cmd
except Exception:
    pytesseract = None

try:
    from pdf2image import convert_from_bytes
except Exception:
    convert_from_bytes = None

_DESC_BLACKLIST = ("GSTIN", "INVOICE", "TAX", "PAN", "FSSAI", "PHONE", "EMAIL", "STATE",
                   "TOTAL", "ACK", "SIGNATURE", "SUBTOTAL", "GRAND", "ROUND", "FREIGHT",
                   "WORDS", "CHEQUE", "BANK", "IFSC", "TERMS", "CONDITION", "AUTHORISED",
                   "AUTHORIZED", "E&OE", "CGST", "SGST", "IGST", "TAXABLE", "DL NO", "DL.NO")

_paddle_instance = None

def _get_paddle():
    global _paddle_instance
    if _paddle_instance is None and PaddleOCR is not None:
        try:
            _paddle_instance = PaddleOCR(use_angle_cls=True, lang="en")
        except Exception:
            _paddle_instance = None
    return _paddle_instance

def _preprocess(image: Image.Image) -> Image.Image:
    """
    Clean up phone photos of invoices before OCR:
    grayscale → autocontrast (kills shadows) → upscale small scans →
    mild sharpen. Roughly halves character-error rate on handheld shots.
    """
    img = image.convert("L")
    img = ImageOps.autocontrast(img, cutoff=1)
    w, h = img.size
    if max(w, h) < 1600:               # low-res photo — upscale for OCR
        scale = 1600 / max(w, h)
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    img = img.filter(ImageFilter.UnsharpMask(radius=1.2, percent=90))
    return img

def _rows_from_fragments(frags: list) -> str:
    """
    Rebuild invoice table ROWS from positioned OCR fragments.
    PaddleOCR returns one fragment per detected text region — emitting each on
    its own line destroys the table structure (name, batch, qty and MRP of the
    same row end up on 4 different lines). Instead, group fragments whose
    vertical centers overlap into one row and sort each row left-to-right.
    """
    if not frags:
        return ""
    heights = sorted(f[2] for f in frags)
    med_h = heights[len(heights) // 2] or 10
    frags.sort(key=lambda f: f[1])          # by y-center
    rows, cur, cur_y = [], [], 0.0
    for x, yc, h, text in frags:
        if cur and abs(yc - cur_y) > med_h * 0.7:
            rows.append(cur)
            cur = []
        cur.append((x, text))
        cur_y = yc if len(cur) == 1 else cur_y + (yc - cur_y) / len(cur)
    if cur:
        rows.append(cur)
    lines = []
    for row in rows:
        row.sort(key=lambda t: t[0])        # left → right
        lines.append("  ".join(t for _, t in row))
    return "\n".join(lines)

def _extract_text_from_image(image: Image.Image) -> str:
    image = _preprocess(image)
    engine = os.getenv("OCR_ENGINE", "paddle").lower()
    if engine == "paddle" and PaddleOCR is not None:
        try:
            ocr = _get_paddle()
            if ocr:
                img = np.array(image.convert("RGB"))
                result = ocr.ocr(img, cls=True) or []
                frags = []
                for page in result:
                    for item in page or []:
                        box, text = item[0], item[1][0]
                        if not text:
                            continue
                        xs = [p[0] for p in box]
                        ys = [p[1] for p in box]
                        frags.append((min(xs), (min(ys) + max(ys)) / 2,
                                      max(ys) - min(ys), text))
                return _rows_from_fragments(frags)
        except Exception:
            pass
    if pytesseract:
        try:
            return pytesseract.image_to_string(image)
        except Exception:
            return ""
    return ""

def extract_text(file_bytes: bytes, filename: str) -> str:
    name = (filename or "").lower()
    if name.endswith(".pdf"):
        try:
            reader = PyPDF2.PdfReader(io.BytesIO(file_bytes))
            return "\n".join((page.extract_text() or "") for page in reader.pages)
        except Exception:
            pass
        if not convert_from_bytes:
            return ""
        pages = convert_from_bytes(file_bytes, dpi=200)
        texts = []
        for page in pages:
            texts.append(_extract_text_from_image(page))
        return "\n".join(texts)
    image = Image.open(io.BytesIO(file_bytes))
    return _extract_text_from_image(image)

# ═══════════════════════════════════════════════════════════════════════════════
# Structure-aware invoice parsing.
# Every distributor prints a different table — different column names, different
# order, extra columns (HSN, Disc%, Free, Rate vs MRP vs Amount). Instead of one
# fixed regex per format:
#   1. find the header row via a synonym vocabulary → learn THIS bill's column order
#   2. classify each row token by TYPE (expiry / money / qty / batch / hsn / text),
#      so field position doesn't matter; use the learned order only to break ties
#      (e.g. which money column is the MRP)
#   3. no header found → pure type-based parsing still works
# ═══════════════════════════════════════════════════════════════════════════════

_HEADER_SYNONYMS = {
    "name":   {"PRODUCT", "PRODUCTS", "ITEM", "ITEMS", "DESCRIPTION", "PARTICULARS",
               "MEDICINE", "GOODS", "DRUG", "DESC", "ITEMNAME", "PRODUCTNAME",
               "ITEMDESCRIPTION", "PRODUCTDESCRIPTION"},
    "pack":   {"PACK", "PACKING", "PKG", "PCK", "UOM", "SIZE", "UNIT", "PACKSIZE"},
    "batch":  {"BATCH", "BATCHNO", "BNO", "LOT", "LOTNO", "BATCHNUMBER", "BATCHN"},
    "expiry": {"EXP", "EXPIRY", "EXPDT", "EXPDATE", "EXPIRYDATE", "EXPD"},
    "qty":    {"QTY", "QNTY", "QUANTITY", "NOS", "UNITS", "QT"},
    "free":   {"FREE", "FR", "SCH", "SCHEME", "FREEQTY"},
    "mrp":    {"MRP"},
    "rate":   {"RATE", "PRICE", "PTR", "PTS", "PURRATE", "SRATE", "PRATE"},
    "hsn":    {"HSN", "HSNCODE", "HSNSAC", "SAC"},
    "disc":   {"DISC", "DIS", "DISCOUNT", "DISCP"},
    "gst":    {"GST", "GSTP", "TAXP", "CGST", "SGST", "IGST"},
    "amount": {"AMOUNT", "AMT", "VALUE", "NETAMT", "NETAMOUNT", "TOTAL", "NETVALUE"},
    "sno":    {"SNO", "SRNO", "SLNO", "SN", "SR", "SL"},
}

_EXPIRY_TOK = re.compile(r"^(0?[1-9]|1[0-2])[-/](\d{2}|\d{4})$")
# dot-separated expiry ("03.26") collides with money ("5.00") — only accept it
# with a leading-zero/2-digit month and a year that reads as 20xx
_EXPIRY_DOT = re.compile(r"^(0[1-9]|1[0-2])\.(2\d|20\d{2})$")
_EXPIRY_MON = re.compile(r"^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[-/. ]?(\d{2}|\d{4})$", re.I)
_MONEY_TOK  = re.compile(r"^\d{1,5}\.\d{1,3}$")
_QTY_TOK    = re.compile(r"^(\d{1,4})(?:\+(\d{1,3}))?$")     # "10" or scheme "10+2"
_PACK_TOK   = re.compile(r"^\d+\s?(?:'?S|X\d+|ML|MG|GM|TAB|CAP|NOS)$", re.I)
_BATCH_TOK  = re.compile(r"^[A-Z0-9][A-Z0-9\-/]{2,11}$")
_HSN_TOK    = re.compile(r"^3\d{3}(?:\d{2})?(?:\d{2})?$")     # pharma HSN: 3004, 300490…


def _is_expiry(tok: str) -> bool:
    return bool(_EXPIRY_TOK.match(tok) or _EXPIRY_DOT.match(tok) or _EXPIRY_MON.match(tok))


def _is_batch(tok: str) -> bool:
    if not _BATCH_TOK.match(tok) or not any(c.isdigit() for c in tok):
        return False
    if _is_expiry(tok) or _MONEY_TOK.match(tok) or _PACK_TOK.match(tok) or _HSN_TOK.match(tok):
        return False
    if tok.isdigit():
        # pure-numeric batches exist, but short ints are qty/sno and 4/6/8-digit
        # numbers are HSN codes — only trust odd lengths ≥ 5
        return len(tok) in (5, 7, 9)
    return True


def _detect_header(lines: List[str]):
    """
    Find the table header row and learn the column order.
    Tries token bigrams first so 'B. No', 'Exp Dt', 'Product Name' resolve
    as one column each. Returns (line_index, [field, …]) or (None, None).
    """
    for i, line in enumerate(lines[:40]):
        toks = line.split()
        fields, j = [], 0
        while j < len(toks):
            hit = None
            if j + 1 < len(toks):
                key2 = re.sub(r"[^A-Z]", "", (toks[j] + toks[j + 1]).upper())
                hit = next((f for f, names in _HEADER_SYNONYMS.items() if key2 in names), None)
                if hit:
                    fields.append(hit)
                    j += 2
                    continue
            key1 = re.sub(r"[^A-Z]", "", toks[j].upper())
            hit = next((f for f, names in _HEADER_SYNONYMS.items() if key1 in names), None)
            fields.append(hit)
            j += 1
        known = []
        for f in fields:                     # drop gaps + consecutive dupes
            if f and (not known or known[-1] != f):
                known.append(f)
        core = {"batch", "expiry", "qty", "mrp"} & set(known)
        if len(known) >= 4 and len(core) >= 2:
            return i, known
    return None, None


_CONFUSION = str.maketrans({"O": "0", "I": "1", "L": "1"})

def _repair_token(t: str) -> str:
    """Fix OCR digit confusion inside numeric tokens: 5OO→500, 1OO→100, 65O→650.
    Only rewrites when the repaired token is fully numeric/strength-shaped, so
    genuine batch codes like A5O0X are left untouched."""
    if any(c.isdigit() for c in t) and any(c in "OIL" for c in t):
        fixed = t.translate(_CONFUSION)
        if re.fullmatch(r"\d+(?:MG|ML|GM|MCG)?", fixed):
            return fixed
    return t

def _classify_tokens(tokens: List[str]) -> List[tuple]:
    """[(kind, token, index), …] — kind ∈ expiry|money|hsn|int|pack|batch|text."""
    slots = []
    for idx, raw in enumerate(tokens):
        t = _repair_token(raw.upper().strip(",;:"))
        if _is_expiry(t):
            kind = "expiry"
        elif _MONEY_TOK.match(t):
            kind = "money"
        elif _HSN_TOK.match(t):
            kind = "hsn"
        elif _QTY_TOK.match(t):
            kind = "int"
        elif _PACK_TOK.match(t):
            kind = "pack"
        elif _is_batch(t):
            kind = "batch"
        else:
            kind = "text"
        slots.append((kind, t, idx))
    return slots


def _extract_item(slots: List[tuple], field_order: Optional[List[str]]) -> Optional[Dict]:
    """Turn one classified row into an invoice item, using the header order
    (when known) to resolve which int is the qty and which money is the MRP."""
    exp = next((s for s in slots if s[0] == "expiry"), None)
    if not exp:
        return None
    exp_i = exp[2]

    # name span: leading tokens up to the first structured field. A strength
    # number stays inside the name when more words follow it ("DOLO 650 TAB"),
    # but a trailing int right before batch/expiry is a qty, not a strength.
    n = len(slots)
    j = 1 if (n > 1 and slots[0][0] == "int" and slots[1][0] == "text") else 0  # skip sno
    name_toks = []
    while j < n:
        kind, tok, _ = slots[j]
        if kind == "text":
            name_toks.append(tok)
        elif kind == "int" and j + 1 < n and slots[j + 1][0] == "text":
            name_toks.append(tok)
        else:
            break
        j += 1
    name = " ".join(name_toks).strip(".- ")
    name_end = slots[j][2] if j < n else n            # structured fields start here

    # batch: nearest batch-shaped token after the name, preferring pre-expiry
    batches = [s for s in slots if s[0] == "batch" and s[2] >= name_end]
    batch = min(batches, key=lambda s: (abs(s[2] - exp_i), s[2] > exp_i))[1] if batches else ""

    # qty: int nearest the expiry (name-region ints like "650" excluded),
    # on the side of the expiry the header says the qty column lives on
    ints = [s for s in slots if s[0] == "int" and s[2] >= name_end]
    if field_order and "qty" in field_order and "expiry" in field_order:
        qty_before = field_order.index("qty") < field_order.index("expiry")
        side = [s for s in ints if (s[2] < exp_i) == qty_before]
        if side:
            ints = side
    qty, free = 0, 0
    if ints:
        pick = min(ints, key=lambda s: abs(s[2] - exp_i))
        m = _QTY_TOK.match(pick[1])
        qty, free = int(m.group(1)), int(m.group(2) or 0)

    # MRP: with a header, align the row's money tokens against the bill's own
    # money-shaped columns (MRP/Rate/Amount/Disc/GST in whatever order it prints)
    moneys = [s for s in slots if s[0] == "money" and s[2] >= name_end]
    mrp = 0.0
    if moneys:
        mrp = None
        if field_order:
            money_cols = [f for f in field_order if f in ("mrp", "rate", "amount", "disc", "gst")]
            after = [s for s in moneys if s[2] > exp_i] or moneys
            if "mrp" in money_cols and len(after) == len(money_cols):
                mrp = float(after[money_cols.index("mrp")][1])
        if mrp is None:
            mrp = max(float(s[1]) for s in moneys)   # MRP ≥ rate on pharma bills

    if not batch and not qty and not mrp:
        return None
    return {
        "medicine_name": name,
        "batch_no": batch,
        "expiry": exp[1],
        "quantity": qty,
        "free_qty": free,
        "mrp": mrp,
    }


def parse_invoice_text(text: str) -> List[Dict]:
    lines = []
    for raw in text.splitlines():
        line = re.sub(r"\s+", " ", raw.strip())
        if line:
            lines.append(line)

    header_idx, field_order = _detect_header(lines)
    start = header_idx + 1 if header_idx is not None else 0

    results = []
    for i in range(start, len(lines)):
        line = lines[i]
        item = _extract_item(_classify_tokens(line.split()), field_order)
        if not item:
            continue
        # a blacklisted word (TOTAL, GSTIN, invoice-date lines…) only kills the
        # line when it is NOT a strong item row — "PAN 40 TAB" with batch+qty+MRP
        # is a medicine, not a PAN number
        if any(bad in line.upper() for bad in _DESC_BLACKLIST):
            if not (item["batch_no"] and item["quantity"] and item["mrp"]):
                continue

        # name missing or junk → the product name is often on its own line
        # above (narrow thermal prints / wrapped rows): borrow it
        if sum(c.isalpha() for c in item["medicine_name"]) < 3:
            for k in range(i - 1, max(i - 4, -1), -1):
                cand = lines[k]
                if any(bad in cand.upper() for bad in _DESC_BLACKLIST):
                    continue
                if any(s[0] == "expiry" for s in _classify_tokens(cand.split())):
                    break                             # previous row, not a name
                letters = sum(c.isalpha() for c in cand)
                if letters >= 4 and letters >= sum(c.isdigit() for c in cand):
                    item["medicine_name"] = cand.lstrip(". ").strip()
                    break
        if sum(c.isalpha() for c in item["medicine_name"]) < 3:
            continue

        item["confidence"] = 88.0 if field_order else 78.0
        results.append(item)

    return _dedupe_results(results)

def _dedupe_results(items: List[Dict]) -> List[Dict]:
    seen = set()
    deduped = []
    for it in items:
        key = (it.get("medicine_name"), it.get("batch_no"), it.get("expiry"), it.get("quantity"), it.get("mrp"))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(it)
    return deduped


# ═══════════════════════════════════════════════════════════════════════════════
# Catalogue matching — correct raw OCR names against the 250k medicine master
# ═══════════════════════════════════════════════════════════════════════════════
_DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "database.db"))

# Common OCR character confusions in printed invoices
_OCR_FIXES = str.maketrans({"0": "O"})
_NOISE_TOKENS = {"TAB", "TABS", "TABLET", "CAP", "CAPS", "CAPSULE", "SYP", "SYR",
                 "SUSP", "INJ", "OINT", "GEL", "CRM", "DROPS", "STRIP", "NOS", "S"}

def _norm_ocr(name: str) -> str:
    s = re.sub(r"[^A-Z0-9 ]", " ", (name or "").upper())
    s = re.sub(r"\s+", " ", s).strip()
    # OCR confusion inside numeric tokens: 5OO→500, 1OO→100, I0→10, 65O→650
    def fix_numeric(tok: str) -> str:
        if any(c.isdigit() for c in tok) and any(c in "OIL" for c in tok):
            fixed = tok.translate(str.maketrans({"O": "0", "I": "1", "L": "1"}))
            if fixed.isdigit() or re.fullmatch(r"\d+(MG|ML|GM|MCG)?", fixed):
                return fixed
        return tok
    return " ".join(fix_numeric(t) for t in s.split())

def _sim(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b).ratio()

def match_catalog(raw_name: str, conn: Optional[sqlite3.Connection] = None) -> Optional[Dict]:
    """
    Fuzzy-match a raw OCR line description against the medicine catalogue.
    Strategy: exact prefix → token-prefix LIKE → OCR-confusion variants,
    then rank the narrowed candidate set with difflib similarity.
    Returns {medicine_id, matched_name, composition, hsn_code, score} or None.
    """
    q = _norm_ocr(raw_name)
    if len(q) < 3:
        return None
    own = conn is None
    if own:
        conn = sqlite3.connect(_DB_PATH)
    try:
        cur = conn.cursor()
        tokens = [t for t in q.split() if t not in _NOISE_TOKENS]
        if not tokens:
            return None
        first = tokens[0]

        candidates: list[tuple] = []
        seen_ids: set[int] = set()

        def add(rows):
            for r in rows:
                if r[0] not in seen_ids:
                    seen_ids.add(r[0])
                    candidates.append(r)

        # 1. whole-string prefix
        add(cur.execute(
            "SELECT id, name, composition, hsn_code FROM medicine WHERE name LIKE ? LIMIT 40",
            (q[:12] + "%",)).fetchall())
        # 2. first-token prefix (handles trailing junk in OCR line)
        if len(first) >= 3:
            add(cur.execute(
                "SELECT id, name, composition, hsn_code FROM medicine WHERE name LIKE ? LIMIT 120",
                (first + "%",)).fetchall())
        # 3. OCR digit/letter confusion variant (DOL0 → DOLO)
        variant = first.translate(_OCR_FIXES)
        if variant != first and len(variant) >= 3:
            add(cur.execute(
                "SELECT id, name, composition, hsn_code FROM medicine WHERE name LIKE ? LIMIT 120",
                (variant + "%",)).fetchall())
        # 4. two-token search when first token is generic ("NEW", "THE"…)
        if len(tokens) >= 2 and len(candidates) < 5:
            add(cur.execute(
                "SELECT id, name, composition, hsn_code FROM medicine WHERE name LIKE ? LIMIT 120",
                ("%" + tokens[1] + "%",)).fetchall())

        if not candidates:
            return None

        # Rank by similarity of normalized names; prefer strength match (650, 40MG…)
        strengths = set(re.findall(r"\d+", q))
        best, best_score = None, 0.0
        for mid, name, composition, hsn in candidates:
            cand_norm = _norm_ocr(name)
            score = _sim(q, cand_norm)
            cand_strengths = set(re.findall(r"\d+", cand_norm))
            if strengths and strengths & cand_strengths:
                score += 0.08                    # same dosage strength bonus
            elif strengths and cand_strengths and not (strengths & cand_strengths):
                score -= 0.10                    # conflicting strength penalty
            if score > best_score:
                best_score, best = score, (mid, name, composition, hsn)

        if not best or best_score < 0.55:
            return None
        return {
            "medicine_id": best[0],
            "matched_name": best[1],
            "composition": best[2] or "",
            "hsn_code": best[3] or "3004",
            "score": round(min(1.0, best_score), 3),
        }
    finally:
        if own:
            conn.close()


_MONTHS = {"JAN": 1, "FEB": 2, "MAR": 3, "APR": 4, "MAY": 5, "JUN": 6,
           "JUL": 7, "AUG": 8, "SEP": 9, "OCT": 10, "NOV": 11, "DEC": 12}

def _normalize_expiry(raw: str) -> str:
    """Normalize expiry variants (03/26, 3-2026, 03.26, MAR-26) → MM/YYYY."""
    s = (raw or "").strip().upper()
    mon = re.match(r"^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[-/. ]?(\d{2,4})$", s)
    if mon:
        year = int(mon.group(2))
        if year < 100:
            year += 2000
        return f"{_MONTHS[mon.group(1)]:02d}/{year}"
    m = re.match(r"^\s*(\d{1,2})\s*[-/.]\s*(\d{2,4})\s*$", s)
    if not m:
        return raw or ""
    mm, yy = int(m.group(1)), m.group(2)
    if not 1 <= mm <= 12:
        return raw
    year = int(yy)
    if year < 100:
        year += 2000
    return f"{mm:02d}/{year}"


def enrich_with_catalog(items: List[Dict]) -> List[Dict]:
    """
    Post-process parsed invoice lines:
    - sanity-check qty / MRP (drop absurd values from misreads)
    - normalize expiry to MM/YYYY
    - fuzzy-match each name against the medicine catalogue and attach
      medicine_id, canonical name, composition and HSN
    - replace the fake constant confidence with parse × match quality
    """
    out = []
    conn = sqlite3.connect(_DB_PATH) if os.path.exists(_DB_PATH) else None
    try:
        for it in items:
            qty = int(it.get("quantity") or 0)
            mrp = float(it.get("mrp") or 0.0)
            if not (1 <= qty <= 9999):          # OCR misread → drop line
                continue
            if not (0.5 <= mrp <= 50000):
                mrp = 0.0

            it["quantity"] = qty
            it["mrp"] = mrp
            it["expiry"] = _normalize_expiry(it.get("expiry", ""))

            match = match_catalog(it.get("medicine_name", ""), conn) if conn else None
            parse_conf = float(it.get("confidence") or 75.0) / 100.0
            if match:
                it["medicine_id"] = match["medicine_id"]
                it["matched_name"] = match["matched_name"]
                it["composition"] = match["composition"]
                it["hsn_code"] = match["hsn_code"]
                it["match_score"] = match["score"]
                it["confidence"] = round(100 * (0.45 * parse_conf + 0.55 * match["score"]), 1)
            else:
                it["medicine_id"] = None
                it["matched_name"] = None
                it["composition"] = None
                it["hsn_code"] = None
                it["match_score"] = 0.0
                it["confidence"] = round(100 * parse_conf * 0.6, 1)  # unmatched → low trust
            out.append(it)
    finally:
        if conn:
            conn.close()
    return out
