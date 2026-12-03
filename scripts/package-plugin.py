"""Package a built plugin binary for its GitHub release."""

import os
from pathlib import Path
import tarfile
import tomllib
import zipfile


def main():
    root = Path(__file__).resolve().parent.parent
    version = os.environ["RELEASE_VERSION"]
    target = os.environ["RELEASE_TARGET"]
    with (root / "Cargo.toml").open("rb") as file:
        manifest = tomllib.load(file)
    if version != manifest["workspace"]["package"]["version"]:
        raise ValueError("Release version does not match plugin version")

    name = "protoc-gen-protovalidate-lingui"
    windows = target.endswith("-windows-msvc")
    executable = name + (".exe" if windows else "")
    binary = root / "target" / target / "release" / executable
    if not binary.is_file():
        raise FileNotFoundError(binary)

    output = root / "artifacts"
    output.mkdir(exist_ok=True)
    archive = output / f"{name}-{version}-{target}"
    if windows:
        archive = archive.with_name(archive.name + ".zip")
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as file:
            file.write(binary, executable)
    else:
        archive = archive.with_name(archive.name + ".tar.gz")
        with tarfile.open(archive, "w:gz") as file:
            file.add(binary, arcname=executable)
    print(archive)


if __name__ == "__main__":
    main()
