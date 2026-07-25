from pydantic import BaseModel
from sqlmodel import Session, select
from models.schema import ReturnManifest
from crypto.ledger import BlockchainLedger

class AdherenceResponse(BaseModel):
    patient_id: str
    manifest_id: int
    intent: str  # e.g., "YES", "NO"

class ADILController:
    def __init__(self, session: Session):
        self.session = session
        self.ledger = BlockchainLedger()

    def process_intent(self, response: AdherenceResponse) -> dict:
        """
        Rule-based intent recognition to deterministically lock or release physical data blocks.
        If intent is negative (e.g., patient won't refill), we lock the stock and mint a blockchain manifest.
        """
        manifest = self.session.get(ReturnManifest, response.manifest_id)
        if not manifest:
            return {"status": "error", "message": "Manifest not found"}

        # Basic rule-based intent mapping
        positive_intents = ["yes", "yep", "sure", "refill", "need it"]
        negative_intents = ["no", "nope", "cancel", "stop", "don't need"]

        intent_lower = response.intent.lower().strip()

        if intent_lower in positive_intents:
            # Patient will refill. Release any locks if evaluating future logic.
            manifest.status = "REJECTED" # We reject the automatic return suggestion
            self.session.add(manifest)
            self.session.commit()
            return {"status": "success", "action": "RELEASED_INVENTORY", "message": "Patient confirmed refill."}
            
        elif intent_lower in negative_intents:
            # Patient won't refill. Stock is confirmed dead. Lock and send to blockchain.
            manifest.status = "APPROVED"
            
            # Zero-Touch Cryptographic Audit Trail
            block_receipt = self.ledger.mint_return_manifest(manifest.batch_id, manifest.reason)
            manifest.crypto_hash = block_receipt["tx_hash"]
            
            self.session.add(manifest)
            self.session.commit()
            
            return {
                "status": "success", 
                "action": "LOCKED_INVENTORY", 
                "message": "Stock securely locked and blockchain manifest minted.",
                "receipt": block_receipt
            }
        else:
             return {"status": "pending", "message": "Intent ambiguous, awaiting manual override."}
