"""Build the standalone source distribution without collecting local state."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
FILES = (
    "standby.py", "check_polystrata.py",
    "server.py", "tasks.py", "engine.py", "speech.py", "index.html", "favicon.svg", "ui.css", "ui.js",
    "start.ps1", "requirements.txt", "requirements-asr.txt", "Dockerfile", ".dockerignore",
    "compose.yaml", "compose.cpu-asr.yaml", "compose.gpu.yaml", "compose.gpu-asr.yaml", "README.md",
)


def build():
    output = ROOT.parent / "dist" / "inference-server.zip"
    output.parent.mkdir(exist_ok=True)
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for name in FILES:
            archive.write(ROOT / name, name)
        archive.write(ROOT.parent / "LICENSE", "LICENSE")
    print(output)


if __name__ == "__main__":
    build()
