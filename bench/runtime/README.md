# Runtime benchmarks

Run `npm run verify:memory` after `npm run build` to measure the SDK in workerd. The probe reports isolate memory, including WASM, for mixed queries, cold starts and standalone reverse maps.

- `node bench/runtime/measure-local.ts` compares the built SDK in Node, workerd and Chromium. Its process RSS includes the runtime itself.
- `node bench/runtime/measure.ts reverse/5mb` measures startup, query latency and retained memory for a standalone engine on Linux with workerd and Playwright installed.
- `node bench/runtime/same.ts reverse/5mb /path/to/previous/dist` compares answers from two builds on development points and seeded samples.
- `node bench/runtime/profile.mjs /path/to/profiles` summarizes a Node CPU profile by function.
