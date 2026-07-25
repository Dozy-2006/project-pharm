"""
Prescription upload and verification.
POST /api/prescriptions/upload   → upload image/pdf
GET  /api/prescriptions/         → patient's prescriptions
GET  /api/prescriptions/{id}
POST /api/prescriptions/pharmacy/{id}/verify
POST /api/prescriptions/pharmacy/{id}/reject
"""
import os, shutil, uuid
from datetime import datetime
from fastapi import APIRouter, Depends, File, UploadFile, HTTPException, Request
from fastapi.responses import FileResponse
from sqlmodel import Session, select

from models.schema import PrescriptionUpload, get_session
from routers.auth import get_current_patient
from routers.staff_auth import get_current_staff
from models.schema import Patient

router = APIRouter()
_UPLOAD_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "uploads", "prescriptions"))
os.makedirs(_UPLOAD_DIR, exist_ok=True)


@router.post("/upload")
async def upload_prescription(
    file: UploadFile = File(...),
    patient: Patient = Depends(get_current_patient),
    session: Session = Depends(get_session),
):
    allowed = {".jpg", ".jpeg", ".png", ".pdf"}
    ext = os.path.splitext(file.filename or "")[-1].lower()
    if ext not in allowed:
        raise HTTPException(status_code=400, detail="Only JPG, PNG, PDF allowed")

    # random name: the filename must not leak whose prescription it is
    filename = f"{uuid.uuid4().hex}{ext}"
    dest = os.path.join(_UPLOAD_DIR, filename)
    with open(dest, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # Basic OCR extraction (optional — PaddleOCR if available)
    ocr_text = None
    try:
        if ext == ".pdf":
            import PyPDF2
            with open(dest, "rb") as f:
                reader = PyPDF2.PdfReader(f)
                ocr_text = " ".join(page.extract_text() or "" for page in reader.pages)
        else:
            from PIL import Image
            img = Image.open(dest)
            try:
                import pytesseract
                ocr_text = pytesseract.image_to_string(img)
            except Exception:
                pass
    except Exception:
        pass

    rx = PrescriptionUpload(
        patient_id=patient.id,
        file_path=dest,
        ocr_text=ocr_text,
        status="PENDING",
    )
    session.add(rx)
    session.commit()
    session.refresh(rx)
    return {
        "id": rx.id, "status": rx.status, "uploaded_at": rx.uploaded_at.isoformat(),
        "ocr_preview": (ocr_text or "")[:300] if ocr_text else None,
    }


@router.get("")
def my_prescriptions(patient: Patient = Depends(get_current_patient), session: Session = Depends(get_session)):
    rxs = session.exec(
        select(PrescriptionUpload).where(PrescriptionUpload.patient_id == patient.id)
        .order_by(PrescriptionUpload.uploaded_at.desc())
    ).all()
    return [_rx_dict(r) for r in rxs]


@router.get("/{rx_id}")
def get_prescription(rx_id: int, patient: Patient = Depends(get_current_patient), session: Session = Depends(get_session)):
    rx = session.get(PrescriptionUpload, rx_id)
    if not rx or rx.patient_id != patient.id:
        raise HTTPException(status_code=404, detail="Prescription not found")
    return _rx_dict(rx)


def _serve_rx_file(rx: PrescriptionUpload) -> FileResponse:
    if not rx.file_path or not os.path.exists(rx.file_path):
        raise HTTPException(status_code=404, detail="Prescription file no longer available")
    media = "application/pdf" if rx.file_path.lower().endswith(".pdf") else "image/jpeg"
    return FileResponse(rx.file_path, media_type=media)


@router.get("/{rx_id}/file")
def get_prescription_file(rx_id: int, patient: Patient = Depends(get_current_patient),
                          session: Session = Depends(get_session)):
    """Owner's own prescription image — replaces the old public /uploads mount."""
    rx = session.get(PrescriptionUpload, rx_id)
    if not rx or rx.patient_id != patient.id:
        raise HTTPException(status_code=404, detail="Prescription not found")
    return _serve_rx_file(rx)


@router.get("/pharmacy/{rx_id}/file")
def staff_prescription_file(rx_id: int, staff: tuple = Depends(get_current_staff),
                            session: Session = Depends(get_session)):
    """Pharmacist view for verification (staff JWT)."""
    rx = session.get(PrescriptionUpload, rx_id)
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    return _serve_rx_file(rx)


@router.get("/pharmacy/pending")
def pharmacy_pending(staff: tuple = Depends(get_current_staff),
                     session: Session = Depends(get_session)):
    pending = session.exec(
        select(PrescriptionUpload).where(PrescriptionUpload.status == "PENDING")
        .order_by(PrescriptionUpload.uploaded_at.asc()).limit(50)
    ).all()
    return [_rx_dict(r) for r in pending]


@router.post("/pharmacy/{rx_id}/verify")
def pharmacy_verify(rx_id: int, staff: tuple = Depends(get_current_staff),
                    session: Session = Depends(get_session)):
    rx = session.get(PrescriptionUpload, rx_id)
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    rx.status = "VERIFIED"
    rx.verified_by = staff[0]           # pharmacist's org from the staff token
    rx.ocr_text = None                  # purpose served — don't retain extracted health text
    session.add(rx)
    session.commit()
    return {"status": "verified"}


@router.post("/pharmacy/{rx_id}/reject")
def pharmacy_reject(rx_id: int, staff: tuple = Depends(get_current_staff),
                    session: Session = Depends(get_session)):
    rx = session.get(PrescriptionUpload, rx_id)
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    rx.status = "REJECTED"
    rx.ocr_text = None                  # purpose served — don't retain extracted health text
    session.add(rx)
    session.commit()
    return {"status": "rejected"}


def _rx_dict(r: PrescriptionUpload) -> dict:
    return {
        "id": r.id, "status": r.status,
        "doctor_name": r.doctor_name, "hospital_name": r.hospital_name,
        "valid_until": str(r.valid_until) if r.valid_until else None,
        "uploaded_at": r.uploaded_at.isoformat(),
    }
