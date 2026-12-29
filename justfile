set shell := ["bash", "-euo", "pipefail", "-c"]

# List available recipes.
default:
    @just --list

# Run the full local verification gate (frozen eval hashes, strict typecheck, tests, package smoke, and offline Workers if cached).
check: eval-integrity typecheck test smoke verify-workers

# Build the SDK and all four publishable @geocodelm/* packages into packs/join/dist/.
build:
    bun packs/join/build/build.ts

# Verify frozen product-eval fixtures have not been modified.
eval-integrity:
    shasum -c bench/product-evals.sha256

# Run strict TypeScript checking over SDK, adapters, CLI, build/fit scripts, and site builder.
typecheck:
    @if [[ ! -x node_modules/.bin/tsc ]]; then bun add --no-save --ignore-scripts typescript@5.9.3 @types/node@24; fi
    node_modules/.bin/tsc --strict --noEmit --target ESNext --module ESNext --moduleResolution bundler --allowImportingTsExtensions --skipLibCheck \
        packs/join/*.ts \
        packs/join/adapters/*.ts \
        packs/join/cli/*.ts \
        packs/join/build/cdn-export.ts \
        packs/join/build/fit-abstention.ts \
        packs/join/build/fit-weights.ts \
        packs/sights/build/rare-index.ts \
        page/build.ts

# Run all SDK, adapter, CLI, sights, and R2 sync tests.
test:
    bun packs/join/timezone.test.ts
    bun packs/join/suggest-engine.test.ts
    bun packs/join/sdk.test.ts
    bun packs/join/reverse.test.ts
    bun packs/join/adapters/compat.test.ts
    bun packs/join/adapters/adapters.test.ts
    bun packs/join/cli/cli.test.ts
    bun packs/sights/sights.test.ts
    node .github/scripts/r2-sync.test.mjs

# Pack all four @geocodelm/* tarballs with bun pm pack and run consumer smoke tests across Node, Bun, TypeScript, and workerd.
smoke:
    node packs/join/build/pack-smoke.ts

# Build the interactive demo and how-it-works site into data/page/site/.
site:
    bun page/build.ts packs/join/dist reverse/2mb/dist data/page/site

# Verify both standalone Cloudflare Workers in local offline ARM64 workerd (skips if darwin-arm64 workerd is absent).
verify-workers:
    @if compgen -G "$HOME/.bun/install/cache/@cloudflare/workerd-darwin-arm64@*/bin/workerd" >/dev/null; then \
        node workers/verify.mjs; \
    else \
        echo "Skipping verify-workers: cached darwin-arm64 workerd not found."; \
    fi

# Measure SDK isolate memory across single and split Cloudflare Workers in local workerd.
verify-memory:
    node bench/runtime/workerd-isolate-mem.ts packs/join/dist --worker-only

# Run tuning-split product evals (safe to iterate on).
eval-tuning:
    node bench/precision-recall.ts packs/join/dist
    node bench/crm-real.ts packs/join/dist
    node bench/picker-real.ts packs/join/dist
    node bench/reverse-edge.ts packs/join/dist
    node bench/abstention.ts packs/join/dist
    node bench/autocomplete.ts packs/join/dist
