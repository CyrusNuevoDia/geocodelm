/** Runs `load` on the first call and shares its result with later ones. A load that failed is tried again by the next call. */
export function once<T>(load: () => Promise<T>) {
  let loading: Promise<T> | undefined
  return () => (loading ??= load().catch((error) => {
    loading = undefined
    throw error
  }))
}
