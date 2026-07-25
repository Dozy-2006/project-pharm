import json
import re
import jellyfish
from typing import List, Dict, Optional, Tuple
from sqlmodel import Session, select
from models.schema import Medicine, MedicineAlias
import redis
from rapidfuzz import fuzz, distance

# Use an in-memory dictionary as a fallback if Redis is unavailable during testing
class DummyRedis:
    def __init__(self):
        self.cache = {}
    def get(self, key):
        return self.cache.get(key)
    def set(self, key, value):
        self.cache[key] = value

# Persist dummy cache across requests (FastAPI creates engine per request)
_DUMMY_REDIS_SINGLETON = DummyRedis()

class VernacularAcousticEngine:
    def __init__(self, session: Session, redis_host: str = 'localhost', redis_port: int = 6379):
        self.session = session
        self._redis_available = True
        try:
            self.redis = redis.Redis(host=redis_host, port=redis_port, decode_responses=True)
            self.redis.ping() # Test connection
        except redis.ConnectionError:
            print("Warning: Redis not reachable, falling back to in-memory DummyRedis")
            self.redis = _DUMMY_REDIS_SINGLETON
            self._redis_available = False
            
    def _double_metaphone(self, text: str) -> Tuple[str, str]:
        """
        Calculates primary+secondary Double Metaphone codes.
        """
        try:
            primary, secondary = jellyfish.double_metaphone(text)
        except Exception:
            primary = jellyfish.metaphone(text)
            secondary = ""
        return primary or "", secondary or ""

    def _normalize(self, text: str) -> str:
        if not text:
            return ""
        normalized = "".join(ch.lower() if ch.isalnum() else " " for ch in text)
        normalized = " ".join(normalized.split())
        # Remove common strength/unit patterns (mg, ml, mcg, iu, %, etc.)
        normalized = re.sub(r"\b\d+(\.\d+)?\s*(mg|ml|mcg|g|iu|%|mcg\/ml|mg\/ml)\b", " ", normalized)
        # Remove pack/form words that add noise
        normalized = re.sub(r"\b(tab|tabs|tablet|tablets|cap|caps|capsule|syrup|drops|injection|inj|ointment|cream|gel|suspension|powder)\b", " ", normalized)
        normalized = " ".join(normalized.split())
        return normalized

    def _levenshtein(self, source: str, target: str) -> int:
        """
        Calculates Levenshtein distance
        """
        return distance.Levenshtein.distance(source, target)

    def cache_dictionary(self):
        """
        Pre-computes Double Metaphone for all medicines and caches to Redis to emulate edge-node zero-latency.
        """
        medicines = self.session.exec(select(Medicine)).all()
        phonetic_dict = []
        for med in medicines:
            primary, secondary = self._double_metaphone(med.name)
            phonetic_dict.append({
                "id": med.id,
                "name": med.name,
                "brand": med.brand,
                "composition": med.composition or "",
                "primary": primary,
                "secondary": secondary
            })
        self.redis.set("phonetic_dictionary", json.dumps(phonetic_dict))
        print(f"Cached {len(phonetic_dict)} phonetic mappings to Redis.")

    def _load_bucket(self, codes: List[str]) -> List[Dict]:
        candidates = []
        for code in codes:
            if not code:
                continue
            key = f"phonetic_bucket:{code}"
            cached = self.redis.get(key)
            if cached:
                try:
                    candidates.extend(json.loads(cached))
                    continue
                except Exception:
                    pass

            statement = select(Medicine).where(
                (Medicine.phonetic_primary == code) | (Medicine.phonetic_secondary == code)
            )
            meds = self.session.exec(statement).all()
            for med in meds:
                candidates.append({
                    "id": med.id,
                    "name": med.name,
                    "brand": med.brand,
                    "composition": med.composition or "",
                    "primary": med.phonetic_primary or "",
                    "secondary": med.phonetic_secondary or "",
                    "match_type": "phonetic"
                })

            aliases = self.session.exec(select(MedicineAlias).where(MedicineAlias.alias_phonetic == code)).all()
            if aliases:
                med_ids = list({a.medicine_id for a in aliases})
                alias_meds = self.session.exec(select(Medicine).where(Medicine.id.in_(med_ids))).all()
                alias_map = {a.medicine_id: a.alias for a in aliases}
                for med in alias_meds:
                    candidates.append({
                        "id": med.id,
                        "name": med.name,
                        "brand": med.brand,
                        "composition": med.composition or "",
                        "primary": med.phonetic_primary or "",
                        "secondary": med.phonetic_secondary or "",
                        "match_type": "alias",
                        "search_name": alias_map.get(med.id, med.name)
                    })

            if candidates:
                self.redis.set(key, json.dumps(candidates))

        return candidates

    def search_medicine(self, query: str, max_distance: int = 3) -> List[Dict]:
        """
        Takes raw phonetic/vernacular token, finds the closest match using
        Double Metaphone + Levenshtein distance on the cached dictionary or DB.
        """
        query_norm = self._normalize(query)
        if not query_norm:
            return []
        q_primary, q_secondary = self._double_metaphone(query)

        # Try bucketed phonetic cache first
        dictionary = self._load_bucket([q_primary, q_secondary])
        if not dictionary:
            # If Redis isn't available, avoid full-dictionary rebuild (too slow per request).
            # Use DB-only fallbacks: prefix/contains + alias text.
            if self._redis_available:
                cached_data = self.redis.get("phonetic_dictionary")
                if not cached_data:
                    self.cache_dictionary()
                    cached_data = self.redis.get("phonetic_dictionary")
                if cached_data:
                    dictionary = json.loads(cached_data)
            if not dictionary:
                # Prefix + contains fallback from DB
                statement = select(Medicine).where(Medicine.normalized_name.like(f"{query_norm}%")).limit(50)
                meds = self.session.exec(statement).all()
                if not meds:
                    statement = select(Medicine).where(Medicine.normalized_name.like(f"%{query_norm}%")).limit(50)
                    meds = self.session.exec(statement).all()
                for med in meds:
                    dictionary.append({
                        "id": med.id,
                        "name": med.name,
                        "brand": med.brand,
                        "composition": med.composition or "",
                        "primary": med.phonetic_primary or "",
                        "secondary": med.phonetic_secondary or "",
                        "match_type": "prefix"
                    })

                aliases = self.session.exec(select(MedicineAlias).where(MedicineAlias.alias.like(f"%{query}%"))).all()
                if aliases:
                    med_ids = list({a.medicine_id for a in aliases})
                    alias_meds = self.session.exec(select(Medicine).where(Medicine.id.in_(med_ids))).all()
                    alias_map = {a.medicine_id: a.alias for a in aliases}
                    for med in alias_meds:
                        dictionary.append({
                            "id": med.id,
                            "name": med.name,
                            "brand": med.brand,
                            "composition": med.composition or "",
                            "primary": med.phonetic_primary or "",
                            "secondary": med.phonetic_secondary or "",
                            "match_type": "alias_text",
                            "search_name": alias_map.get(med.id, med.name)
                        })

        results = []
        seen_ids = set()
        for item in dictionary:
            name = item.get("name") or ""
            search_name = item.get("search_name") or name
            name_norm = self._normalize(search_name)
            dist = self._levenshtein(query_norm, name_norm)
            ratio = fuzz.ratio(query_norm, name_norm)
            token_ratio = fuzz.token_set_ratio(query_norm, name_norm)

            match_type = item.get("match_type", "phonetic")
            base = 70
            if item.get("primary") == q_primary and q_primary:
                base = 92
                match_type = "phonetic_primary"
            elif item.get("secondary") == q_secondary and q_secondary:
                base = 88
                match_type = "phonetic_secondary"
            elif match_type in ("alias", "alias_text"):
                base = 86
            elif name_norm.startswith(query_norm):
                base = 82
                match_type = "prefix"

            score = min(100, base + (ratio * 0.15) + (token_ratio * 0.15))
            if dist <= max_distance or match_type in ("phonetic_primary", "phonetic_secondary", "alias", "alias_text", "prefix"):
                if item.get("id") in seen_ids:
                    continue
                seen_ids.add(item.get("id"))
                results.append({
                    "id": item.get("id"),
                    "name": name,
                    "brand": item.get("brand", ""),
                    "composition": item.get("composition", ""),
                    "score": round(score, 2),
                    "distance": dist,
                    "match_type": match_type,
                    "phonetic_code": q_primary or q_secondary
                })

        results.sort(key=lambda x: (-x["score"], x["distance"], x["name"]))
        return results[:10]
