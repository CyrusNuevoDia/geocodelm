// Never answers. Right only on the texts without a place.
export const open = () => ({ places: () => [], forward: () => null, candidates: () => [] })
