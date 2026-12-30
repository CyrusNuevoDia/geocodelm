# Runtime benchmarks

Run `just verify-memory` after `just build` to measure the SDK in workerd. The probe reports isolate memory, including WASM, for mixed queries, cold starts and standalone reverse maps. The full benchmark reads `datasets/addresses/tuning.jsonl`. Use `just smoke` to exercise both Worker layouts with the release inputs alone.

- `node evals/runtime/measure-local.ts` compares the built SDK in Node, workerd and Chromium. Its process RSS includes the runtime itself.
- `node evals/runtime/measure.ts models/reverse/5mb` measures startup, query latency and retained memory for a standalone engine on Linux with workerd and Playwright installed.
- `node evals/runtime/same.ts models/reverse/5mb /path/to/previous/dist` compares answers from two builds on development points and seeded samples.
- `node evals/runtime/profile.mjs /path/to/profiles` summarizes a Node CPU profile by function.
