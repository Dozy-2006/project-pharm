"""
Public product catalog — no auth required.
GET /api/catalog/search?q=
GET /api/catalog/categories
GET /api/catalog/category/{name}
GET /api/catalog/medicine/{id}
GET /api/catalog/featured
"""
from fastapi import APIRouter, Query, HTTPException
from services.inventory import search_medicines, get_medicine, get_categories, list_by_category

router = APIRouter()

@router.get("/search")
def search(q: str = Query(..., min_length=2, description="Medicine name or composition")):
    results = search_medicines(q, limit=24)
    return {"query": q, "count": len(results), "results": results}

@router.get("/categories")
def categories():
    return {"categories": get_categories()}

@router.get("/category/{category_name}")
def by_category(
    category_name: str,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
):
    offset = (page - 1) * per_page
    items = list_by_category(category_name, limit=per_page, offset=offset)
    return {"category": category_name, "page": page, "per_page": per_page,
            "count": len(items), "results": items}

@router.get("/medicine/{medicine_id}")
def medicine_detail(medicine_id: int):
    med = get_medicine(medicine_id)
    if not med:
        raise HTTPException(status_code=404, detail="Medicine not found or out of stock")
    return med

@router.get("/featured")
def featured():
    """Returns a curated sample — fast movers from each category."""
    cats = get_categories()[:6]
    featured = []
    for cat in cats:
        items = list_by_category(cat, limit=4)
        featured.extend(items)
    return {"count": len(featured), "results": featured}
