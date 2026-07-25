from datetime import datetime
from typing import Optional, Dict, Any
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlmodel import Session

from database import get_session
from models.schema import FLUpdate

router = APIRouter()

class FLSyncPayload(BaseModel):
    node_id: str
    weights: Dict[str, Any]

@router.post("/sync")
def sync_weights(payload: FLSyncPayload, session: Session = Depends(get_session)):
    update = FLUpdate(
        node_id=payload.node_id,
        payload=str(payload.weights),
        received_at=datetime.utcnow()
    )
    session.add(update)
    session.commit()
    return {"status": "received", "received_at": update.received_at.isoformat()}
