import hashlib
import time
import json

class BlockchainLedger:
    """
    Stub for the Hyperledger Fabric blockchain integration.
    Simulates writing an immutable audit trail manifest.
    """
    def __init__(self):
        # We use a simple in-memory list to represent the ledger for the prototype
        self.chain = []

    def _hash_payload(self, payload: dict) -> str:
        payload_str = json.dumps(payload, sort_keys=True).encode()
        return hashlib.sha256(payload_str).hexdigest()

    def mint_return_manifest(self, batch_id: int, reason: str) -> dict:
        """
        Autonomously generates and broadcasts an immutable audit trail manifest.
        """
        timestamp = time.time()
        
        payload = {
            "batch_local_id": batch_id,
            "reason": reason,
            "timestamp": timestamp,
            "action": "INVENTORY_LOCKED_FOR_RETURN"
        }
        
        tx_hash = self._hash_payload(payload)
        
        block = {
            "tx_hash": tx_hash,
            "payload": payload,
            "previous_hash": self.chain[-1]["tx_hash"] if self.chain else "0" * 64
        }
        
        self.chain.append(block)
        print(f"📦 [BLOCKCHAIN] Minted return manifest for Batch {batch_id}. Tx: {tx_hash[:10]}...")
        
        return block
