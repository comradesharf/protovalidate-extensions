use anyhow::{Context, Result, ensure};

fn run_command(cmd: &str, args: &[&str], dir: Option<&str>) -> Result<()> {
    let mut command = std::process::Command::new(cmd);
    command.args(args);
    if let Some(dir) = dir {
        command.current_dir(dir);
    }
    let status = command
        .status()
        .with_context(|| format!("Failed to execute {} {}", cmd, args.join(" ")))?;

    ensure!(status.success(), "{} failed with status: {}", cmd, status);
    Ok(())
}

fn main() -> Result<()> {
    let buf_args: Vec<String> = std::env::args().skip(1).collect();
    let mut args = vec![
        "run",
        "--rm",
        "-ti",
        "-v",
        "./:/workspace",
        "--workdir",
        "/workspace",
        "bufbuild/buf:latest",
    ];
    args.extend(buf_args.iter().map(String::as_str));

    run_command("docker", &args, None)
        .with_context(|| format!("Failed to run container {}", "bufbuild/buf:latest"))?;

    Ok(())
}
