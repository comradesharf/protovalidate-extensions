use std::io::{Read, Write};

use anyhow::{Context, Result};
use buffa::Message;
use protoc_gen_protovalidate_lingui::{CodeGeneratorRequest, generate};

fn main() -> Result<()> {
    let mut input = Vec::new();
    std::io::stdin()
        .read_to_end(&mut input)
        .context("reading CodeGeneratorRequest from stdin")?;
    let request = CodeGeneratorRequest::decode_from_slice(input.as_slice())
        .context("decoding CodeGeneratorRequest")?;
    let response = generate(request);
    std::io::stdout()
        .write_all(&response.encode_to_vec())
        .context("writing CodeGeneratorResponse to stdout")?;
    Ok(())
}
