import pytest
import os
import sys

# Add project_pharm path to sys to ensure pharmoptima_core is discoverable
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')))
