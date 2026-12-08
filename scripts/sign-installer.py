"""Sign the desktop installer for the update button. Run by the release workflow.

Usage: sign-installer.py <installer.exe> <version> <out-dir>. The key is SUNNY_OS_UPDATE_KEY:
the base64 of a raw 32-byte Ed25519 private key.
"""

import base64
import json
import os
import shutil
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

installer, version, out = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
key = Ed25519PrivateKey.from_private_bytes(base64.b64decode(os.environ["SUNNY_OS_UPDATE_KEY"]))
out.mkdir(parents=True, exist_ok=True)
shutil.copyfile(installer, out / "sunny-os-setup.exe")
signature = key.sign(installer.read_bytes()).hex()
latest = {"version": version, "signature": signature, "file": "sunny-os-setup.exe"}
(out / "latest.json").write_text(json.dumps(latest), encoding="utf-8")
print(f"signed {installer.name} as {version}")
