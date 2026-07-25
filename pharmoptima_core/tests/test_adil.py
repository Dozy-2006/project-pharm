import pytest
from sqlmodel import Session, create_engine, SQLModel, select
from datetime import date
from pharmoptima_core.models.schema import Batch, Medicine, ReturnManifest
from pharmoptima_core.adil.controller import ADILController, AdherenceResponse

@pytest.fixture(name="session")
def session_fixture():
    engine = create_engine("sqlite:///:memory:")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        med = Medicine(name="Test Med", brand="B", category="C")
        session.add(med)
        session.commit()
        session.refresh(med)
        
        b1 = Batch(batch_id="B001", medicine_id=med.id, quantity=100, purchase_date=date.today(), expiry_date=date.today())
        session.add(b1)
        session.commit()
        session.refresh(b1)
        
        manifest = ReturnManifest(batch_id=b1.id, reason="Testing ADIL", predicted_return_date=date.today())
        session.add(manifest)
        session.commit()
        yield session

def test_adil_intent_processing(session: Session):
    controller = ADILController(session)
    
    # Get the manifest
    manifest = session.exec(select(ReturnManifest)).first()
    
    # Test 1: Positive Intent (Patient wants refill) -> Should release inventory
    resp_positive = AdherenceResponse(patient_id="P1", manifest_id=manifest.id, intent="yes please")
    result_pos = controller.process_intent(resp_positive)
    
    assert result_pos["status"] == "success"
    assert result_pos["action"] == "RELEASED_INVENTORY"
    
    # Refresh manifest
    session.refresh(manifest)
    assert manifest.status == "REJECTED" # Automatic return was rejected
    
    # Test 2: Negative Intent (Patient won't refill) -> Should lock inventory and mint block
    resp_negative = AdherenceResponse(patient_id="P1", manifest_id=manifest.id, intent="no need")
    result_neg = controller.process_intent(resp_negative)
    
    assert result_neg["status"] == "success"
    assert result_neg["action"] == "LOCKED_INVENTORY"
    assert "receipt" in result_neg
    
    # Check block
    session.refresh(manifest)
    assert manifest.status == "APPROVED"
    assert manifest.crypto_hash is not None
    assert len(manifest.crypto_hash) == 64 # SHA-256 length
