use anyhow::{Context, Result, ensure};

fn main() -> Result<()> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(std::path::Path::parent)
        .context("Could not locate workspace root")?;
    let image = "protovalidate-extensions-buf:local";
    let status = std::process::Command::new("docker")
        .args(["build", "--tag", image, "--file"])
        .arg(root.join("packages/buf/Dockerfile"))
        .arg(root)
        .status()
        .context("Failed to build Buf container")?;
    ensure!(
        status.success(),
        "docker build failed with status: {status}"
    );

    let status = std::process::Command::new("docker")
        .args(["run", "--rm", "--volume"])
        .arg(format!("{}:/workspace", root.display()))
        .args(["--workdir", "/workspace", image])
        .args(std::env::args_os().skip(1))
        .status()
        .context("Failed to run Buf container")?;
    ensure!(status.success(), "docker run failed with status: {status}");
    Ok(())
}
