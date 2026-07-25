import hashlib
from typing import Tuple

from sqlmodel import Session
from models.schema import ReturnManifest, LedgerEntry

class LedgerProvider:
    def __init__(self, session: Session, provider_name: str = "sqlite_mock"):
        self.session = session
        self.provider_name = provider_name

    def _payload(self, manifest: ReturnManifest) -> str:
        # Deterministic payload so we can verify tampering later.
        created_at = manifest.created_at.isoformat() if getattr(manifest, "created_at", None) else ""
        return "|".join([
            str(manifest.id),
            str(manifest.batch_id),
            str(getattr(manifest, "supplier_id", "") or ""),
            str(getattr(manifest, "created_by", "") or ""),
            str(manifest.predicted_return_date),
            str(manifest.reason),
            created_at,
        ])

    def write_manifest(self, manifest: ReturnManifest) -> Tuple[str, str]:
        payload = self._payload(manifest)
        hash_val = hashlib.sha256(payload.encode("utf-8")).hexdigest()
        tx_id = f"TX-{manifest.id}-{hash_val[:8]}"

        entry = LedgerEntry(
            manifest_id=manifest.id,
            provider=self.provider_name,
            tx_id=tx_id,
            hash=hash_val
        )
        self.session.add(entry)
        self.session.commit()

        return tx_id, hash_val

    def verify_manifest(self, manifest: ReturnManifest) -> bool:
        if not manifest.crypto_hash:
            return True
        expected = hashlib.sha256(self._payload(manifest).encode("utf-8")).hexdigest()
        return expected == manifest.crypto_hash
