"""Compatibility entry point for existing repository installations."""
from pathlib import Path
import sys

base = Path(__file__).resolve().parent
sys.path.insert(0, str(base.parent / "inference-server"))
from server import main

if __name__ == "__main__":
    main(base)
