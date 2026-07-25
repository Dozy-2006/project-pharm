from sqlmodel import SQLModel, create_engine, Session
import jellyfish

from models.schema import Medicine
from engine.acoustic import VernacularAcousticEngine

def test_acoustic_search_basic_match():
    engine = create_engine("sqlite://", echo=False)
    SQLModel.metadata.create_all(engine)

    with Session(engine) as session:
        primary, secondary = jellyfish.double_metaphone("Dolo 650 Tablet")
        med = Medicine(
            name="Dolo 650 Tablet",
            brand="Micro Labs",
            category="Tablet",
            composition="Paracetamol (650mg)",
            normalized_name="dolo 650 tablet",
            phonetic_primary=primary,
            phonetic_secondary=secondary
        )
        session.add(med)
        session.commit()

        acoustic = VernacularAcousticEngine(session)
        results = acoustic.search_medicine("Dolo 650 Tablet")
        assert any(r["name"] == "Dolo 650 Tablet" for r in results)
