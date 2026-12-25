// Dev-only switchboard: TUNE='{"crowd":0.7}' node dev/eval.ts
export const tune = <T>(name: string, value: T): T => (globalThis as any).TUNE?.[name] ?? value
