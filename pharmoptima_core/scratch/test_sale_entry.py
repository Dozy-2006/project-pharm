import requests
import json
from datetime import datetime

url = "http://localhost:8000/api/sales/create"

payload = {
    "bill_no": "SI001",
    "patient_name": "WALK-IN",
    "doctor_name": "SELF",
    "sale_date": datetime.utcnow().isoformat(),
    "items": [
        {
            "batch_id": "A2b1",
            "quantity": 1.4,
            "rate": 60.0,
            "discount": 2.0
        }
    ]
}

try:
    response = requests.post(url, json=payload)
    print(f"Status Code: {response.status_code}")
    print("Response JSON:")
    print(json.dumps(response.json(), indent=2))
except Exception as e:
    print(f"Error: {e}")
