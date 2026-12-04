FROM rust:1.100.0-alpine AS plugin
RUN apk add --no-cache build-base
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY packages/buf/Cargo.toml packages/buf/Cargo.toml
COPY packages/buf/src packages/buf/src
COPY packages/protoc-gen-protovalidate-lingui/Cargo.toml packages/protoc-gen-protovalidate-lingui/Cargo.toml
COPY packages/protoc-gen-protovalidate-lingui/src packages/protoc-gen-protovalidate-lingui/src
RUN cargo build --locked --release --package protoc-gen-protovalidate-lingui

FROM bufbuild/buf:latest
COPY --from=plugin /build/target/release/protoc-gen-protovalidate-lingui /usr/local/bin/protoc-gen-protovalidate-lingui
