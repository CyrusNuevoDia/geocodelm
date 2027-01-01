set shell := ["bash", "-euo", "pipefail", "-c"]

# List available recipes.
default:
    @just --list

# Run the full local verification gate (frozen eval hashes, strict typecheck, tests, package smoke, and offline Workers if cached).
check: eval-integrity typecheck test smoke verify-workers

# Restore the model files and datasets needed for a fresh checkout.
restore-inputs:
    bash scripts/restore-inputs.sh

# Build the combined SDK and each public workspace’s dist/ directory.
build:
    # Reuse the restored maps and their calibration with the current reverse engine.
    bun build models/reverse/src/index.ts --target=browser --external node:fs --minify --define NAMES=false --define CITY_RIGHT=0.98 --define REGION_RIGHT=0.99 --outfile=models/reverse/2mb/dist/index.js
    bun build models/reverse/src/index.ts --target=browser --external node:fs --minify --define NAMES=true --define CITY_RIGHT=1 --define REGION_RIGHT=1 --outfile=models/reverse/5mb/dist/index.js
    bun scripts/build.ts

# Verify frozen product-eval fixtures have not been modified.
eval-integrity:
    shasum -c evals/product-evals.sha256

# Run strict TypeScript checking over SDK, adapters, CLI, build/fit scripts, and site builder.
typecheck:
    node_modules/.bin/tsc -p tsconfig.json

# Run all SDK, adapter, CLI, sights, and R2 sync tests.
test:
    bun packages/core/test/timezone.test.ts
    bun packages/autocomplete/test/suggest-engine.test.ts
    bun packages/forward/test/sdk.test.ts
    bun packages/reverse/test/reverse.test.ts
    bun packages/forward/test/compat.test.ts
    bun packages/forward/test/adapters.test.ts
    bun packages/forward/test/cli.test.ts
    bun models/landmarks/sights.test.ts
    node .github/scripts/r2-sync.test.mjs

# Pack all three @geocodelm/* tarballs with bun pm pack and run consumer smoke tests across Node, Bun, TypeScript, and workerd.
smoke:
    node scripts/smoke.ts

# Build the interactive demo and how-it-works site into datasets/page/site/.
site:
    bun apps/web/build.ts dist models/reverse/2mb/dist datasets/page/site

# Verify both standalone Cloudflare Workers in local offline ARM64 workerd (skips if darwin-arm64 workerd is absent).
verify-workers:
    @if compgen -G "$HOME/.bun/install/cache/@cloudflare/workerd-darwin-arm64@*/bin/workerd" >/dev/null; then \
        node apps/verify-workers.mjs; \
    else \
        echo "Skipping verify-workers: cached darwin-arm64 workerd not found."; \
    fi

# Measure SDK isolate memory across single and split Cloudflare Workers in local workerd.
verify-memory:
    node evals/runtime/workerd-isolate-mem.ts dist --worker-only

# Run tuning-split product evals (safe to iterate on).
eval-tuning:
    node evals/forward/precision-recall.ts dist
    node evals/forward/crm-real.ts dist
    node evals/autocomplete/picker-real.ts packages/autocomplete/dist
    node evals/reverse/reverse-edge.ts dist
    node evals/forward/abstention.ts dist
    node evals/autocomplete/autocomplete.ts dist
