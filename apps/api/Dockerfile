# syntax=docker/dockerfile:1.7
# Build context must be the repository root so include_str!("../tobari-docs/schemas/...") resolves.

FROM lukemathwalker/cargo-chef:latest-rust-1-bookworm AS chef
WORKDIR /workspace

FROM chef AS planner
COPY apps/api/Cargo.toml apps/api/Cargo.lock ./apps/api/
COPY apps/api/src ./apps/api/src
COPY tobari-docs/schemas ./tobari-docs/schemas
WORKDIR /workspace/apps/api
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS builder
COPY --from=planner /workspace/apps/api/recipe.json ./apps/api/recipe.json
WORKDIR /workspace/apps/api
RUN cargo chef cook --release --recipe-path recipe.json

COPY tobari-docs/schemas /workspace/tobari-docs/schemas
COPY apps/api /workspace/apps/api
RUN cargo build --release --locked --bin tobari-api

FROM gcr.io/distroless/cc-debian12:nonroot AS runtime
COPY --from=builder /workspace/apps/api/target/release/tobari-api /usr/local/bin/tobari-api

USER nonroot:nonroot
ENV HOST=0.0.0.0 \
    PORT=8080 \
    RUST_LOG=tobari_api=info,tower_http=warn

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/tobari-api"]
