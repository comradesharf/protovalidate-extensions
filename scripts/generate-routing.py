"""Regenerate the Protobuf-ES options and routing fixture with local Buf plugins."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


root = Path(__file__).resolve().parents[1]
package = root / "packages/protovalidate-lingui"
if len(sys.argv) != 2:
    sys.exit("Usage: python3 scripts/generate-routing.py /path/to/buf/validate/validate.proto")

with tempfile.TemporaryDirectory() as tmp:
    source = Path(tmp).resolve() / "proto"
    shutil.copytree(package / "proto", source)
    (source / "buf/validate").mkdir(parents=True)
    shutil.copyfile(sys.argv[1], source / "buf/validate/validate.proto")
    shutil.copyfile(package / "test/proto/routing.proto", source / "routing.proto")
    template = {
        "version": "v2",
        "plugins": [
            {"local": "protoc-gen-es", "out": tmp, "opt": ["target=ts", "import_extension=js"]},
            {"local": str(root / "target/debug/protoc-gen-protovalidate-lingui"), "out": tmp},
        ],
    }
    subprocess.run([
        "buf", "generate", str(source), "--exclude-path", str(source / "buf"),
        "--template", json.dumps(template),
    ], check=True)
    options = Path("protovalidate/lingui/v1/options_pb.ts")
    output = package / "src/gen" / options
    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(Path(tmp) / options, output)
    # Reuse the installed validation descriptors and the library's options.
    fixture = package / "test/routing_pb.ts"
    fixture.write_text((Path(tmp) / fixture.name).read_text()
                       .replace('"./buf/validate/', '"@bufbuild/protovalidate/gen/buf/validate/')
                       .replace('"./protovalidate/', '"../src/gen/protovalidate/'))
    subprocess.run([root / "node_modules/.bin/bun", "fmt", output, fixture], check=True)
