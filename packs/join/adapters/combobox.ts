import type { SuggestOptions, Suggestion } from "../dist/index.js"

export type PickerPoint = { lat: number; lng: number }
export type PickerSource = {
  suggest(prefix: string, options?: SuggestOptions): Promise<Suggestion[]>
}
export type PickerFilter = Omit<SuggestOptions, "signal">
export type GeolocationLike = {
  getCurrentPosition(
    success: (position: { coords: { latitude: number; longitude: number } }) => void,
    error?: (err: { code?: number; message?: string }) => void,
    options?: LocateOptions,
  ): void
}
export type LocateOptions = {
  enableHighAccuracy?: boolean
  timeout?: number
  maximumAge?: number
}
export type PickerKeyEvent = {
  key: string
  preventDefault?: () => void
}
export type PickerState = {
  readonly query: string
  readonly open: boolean
  readonly loading: boolean
  readonly items: readonly Suggestion[]
  readonly activeIndex: number
  readonly selected: Suggestion | null
  readonly near: PickerPoint | null
  readonly error: Error | null
  readonly recent: readonly Suggestion[]
}
export type PickerOptions = {
  /** Base id prefix for WAI-ARIA input, listbox, and option elements. */
  id?: string
  /** Milliseconds to wait before querying. Defaults to 0 for instant local suggest. */
  debounceMs?: number
  /** Minimum trimmed characters before querying. Defaults to 1. */
  minChars?: number
  /** Automatically highlight the first option and allow Enter to select it. Defaults to false. */
  autoHighlight?: boolean
  /** Maximum number of recent selections to retain. Defaults to 5; 0 disables recent history. */
  recentLimit?: number
  initialRecent?: readonly Suggestion[]
  initialQuery?: string
  initialSelected?: Suggestion | null
  near?: PickerPoint | null
  filter?: PickerFilter
  formatSelected?: (item: Suggestion) => string
  onSelect?: (item: Suggestion) => void
  onClear?: () => void
  /** Timeout in milliseconds for locateMe(). Defaults to 10000. */
  locateTimeoutMs?: number
}
export type PickerInputProps = {
  id: string
  role: "combobox"
  "aria-autocomplete": "list"
  "aria-expanded": boolean
  "aria-controls": string
  "aria-activedescendant": string | undefined
  "aria-haspopup": "listbox"
  autoComplete: "off"
  value: string
}
export type PickerListboxProps = {
  id: string
  role: "listbox"
  "aria-busy": boolean
}
export type PickerOptionProps = {
  id: string
  role: "option"
  "aria-selected": boolean
}
export type PickerListener = () => void
export type LocationPicker = {
  getState(): PickerState
  subscribe(listener: PickerListener): () => void
  setQuery(text: string): void
  select(itemOrIndex: Suggestion | number): Suggestion | null
  clear(): void
  open(): void
  close(): void
  setNear(point: PickerPoint | null): void
  locateMe(geolocation?: GeolocationLike, options?: LocateOptions): Promise<PickerPoint>
  setFilter(filter: PickerFilter): void
  setActiveIndex(index: number): void
  onKeyDown(event: PickerKeyEvent): void
  getInputProps(): PickerInputProps
  getListboxProps(): PickerListboxProps
  getOptionProps(index: number): PickerOptionProps
  destroy(): void
}

export function createLocationPicker(source: PickerSource, options?: PickerOptions): LocationPicker {
  const opts = options ?? {}
  const baseId = opts.id ?? `geocodelm-picker-${++nextId}`
  const debounceMs = Math.max(0, opts.debounceMs ?? 0)
  const minChars = Math.max(1, opts.minChars ?? 1)
  const autoHighlight = opts.autoHighlight ?? false
  const recentLimit = Math.max(0, opts.recentLimit ?? 5)
  const locateTimeoutMs = Math.max(0, opts.locateTimeoutMs ?? 10_000)
  const formatSelected = opts.formatSelected ?? (item => item.formatted)

  const filter: PickerFilter = { ...opts.filter }
  const initialPoint = opts.near !== undefined ? opts.near : filter.near ?? null
  delete filter.near

  const initialRecent = dedupeRecent(opts.initialRecent ?? EMPTY, recentLimit)
  let state: PickerState = {
    query: opts.initialQuery ?? "",
    open: false,
    loading: false,
    items: EMPTY,
    activeIndex: -1,
    selected: opts.initialSelected ?? null,
    near: initialPoint ? { lat: initialPoint.lat, lng: initialPoint.lng } : null,
    error: null,
    recent: initialRecent,
  }

  const listeners = new Set<PickerListener>()
  let seq = 0
  let locateSeq = 0
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const pendingLocates = new Set<(err: Error) => void>()
  let destroyed = false

  const inputId = `${baseId}-input`
  const listboxId = `${baseId}-listbox`
  const optionId = (index: number) => `${baseId}-option-${index}`

  function update(patch: Partial<PickerState>): boolean {
    let changed = false
    for (const key in patch) {
      const k = key as keyof PickerState
      if (!Object.is(state[k], patch[k])) {
        changed = true
        break
      }
    }
    if (!changed) return false
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
    return true
  }

  function cancelPending() {
    seq++
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (controller) {
      controller.abort()
      controller = null
    }
  }

  function handleSearchError(token: number, ac: AbortController, err: unknown) {
    if (destroyed || token !== seq || ac.signal.aborted) return
    controller = null
    update({
      loading: false,
      items: EMPTY,
      activeIndex: -1,
      error: toError(err, "Failed to fetch suggestions"),
    })
  }

  function runSearch(token: number, query: string) {
    if (destroyed || token !== seq) return
    const ac = new AbortController()
    controller = ac
    const suggestOptions: SuggestOptions = { ...filter, signal: ac.signal }
    if (state.near) suggestOptions.near = state.near
    let pending: Promise<Suggestion[]>
    try {
      pending = Promise.resolve(source.suggest(query, suggestOptions))
    } catch (err) {
      handleSearchError(token, ac, err)
      return
    }
    pending.then(
      results => {
        if (destroyed || token !== seq || ac.signal.aborted) return
        controller = null
        const items = results.length ? results : EMPTY
        update({
          loading: false,
          items,
          activeIndex: autoHighlight && items.length > 0 ? 0 : -1,
          error: null,
        })
      },
      err => handleSearchError(token, ac, err),
    )
  }

  function scheduleSearch(token: number, query: string, immediate: boolean) {
    if (!immediate && debounceMs > 0) {
      timer = setTimeout(() => {
        timer = null
        runSearch(token, query)
      }, debounceMs)
      return
    }
    runSearch(token, query)
  }

  function setQuery(text: string) {
    if (destroyed || text === state.query) return
    cancelPending()
    const trimmed = text.trim()
    if (!trimmed) {
      if (state.recent.length > 0) {
        update({
          query: text,
          open: true,
          loading: false,
          items: state.recent,
          activeIndex: autoHighlight ? 0 : -1,
          selected: null,
          error: null,
        })
      } else {
        update({
          query: text,
          open: false,
          loading: false,
          items: EMPTY,
          activeIndex: -1,
          selected: null,
          error: null,
        })
      }
      return
    }
    if (trimmed.length < minChars) {
      update({
        query: text,
        open: false,
        loading: false,
        items: EMPTY,
        activeIndex: -1,
        selected: null,
        error: null,
      })
      return
    }
    const token = seq
    update({
      query: text,
      open: true,
      loading: true,
      items: EMPTY,
      activeIndex: -1,
      selected: null,
      error: null,
    })
    scheduleSearch(token, trimmed, false)
  }

  function select(itemOrIndex: Suggestion | number): Suggestion | null {
    if (destroyed) return null
    if (typeof itemOrIndex === "number" && state.loading) return null
    const item = typeof itemOrIndex === "number" ? state.items[itemOrIndex] : itemOrIndex
    if (!item) return null
    cancelPending()
    const recent = recentLimit > 0
      ? [item, ...state.recent.filter(entry => entry.id !== item.id)].slice(0, recentLimit)
      : EMPTY
    update({
      query: formatSelected(item),
      open: false,
      loading: false,
      activeIndex: -1,
      selected: item,
      error: null,
      recent,
    })
    opts.onSelect?.(item)
    return item
  }

  function clear() {
    if (destroyed) return
    cancelPending()
    const changed = update({
      query: "",
      open: false,
      loading: false,
      items: EMPTY,
      activeIndex: -1,
      selected: null,
      error: null,
    })
    if (changed) opts.onClear?.()
  }

  function openWith(highlight?: "first" | "last") {
    if (destroyed || state.open) return
    const trimmed = state.query.trim()
    if (!trimmed) {
      const items = state.recent.length > 0 ? state.recent : EMPTY
      const activeIndex = !items.length ? -1
        : highlight === "last" ? items.length - 1
        : highlight === "first" || autoHighlight ? 0 : -1
      update({ open: true, items, activeIndex })
      return
    }
    if (trimmed.length >= minChars && state.items.length === 0 && !state.loading) {
      cancelPending()
      const token = seq
      update({ open: true, loading: true, activeIndex: -1, error: null })
      scheduleSearch(token, trimmed, true)
      return
    }
    const activeIndex = !state.items.length ? -1
      : highlight === "last" ? state.items.length - 1
      : highlight === "first" || autoHighlight ? 0 : -1
    update({ open: true, activeIndex })
  }

  function open() {
    openWith()
  }

  function close() {
    if (destroyed || !state.open) return
    cancelPending()
    update({
      open: false,
      loading: false,
      activeIndex: -1,
      items: state.query.trim() ? state.items : EMPTY,
    })
  }

  function applyNear(next: PickerPoint | null) {
    if (samePoint(state.near, next)) {
      if (state.error !== null) update({ error: null })
      return
    }
    const trimmed = state.query.trim()
    if (state.open && trimmed.length >= minChars) {
      cancelPending()
      const token = seq
      update({ near: next, loading: true, items: EMPTY, activeIndex: -1, error: null })
      scheduleSearch(token, trimmed, true)
      return
    }
    const nextItems = state.open && !trimmed ? state.items : EMPTY
    const nextActive = nextItems === state.items ? state.activeIndex : -1
    update({ near: next, items: nextItems, activeIndex: nextActive, error: null })
  }

  function setNear(point: PickerPoint | null) {
    if (destroyed) return
    locateSeq++
    applyNear(point ? { lat: point.lat, lng: point.lng } : null)
  }

  function locateMe(geolocation?: GeolocationLike, locateOptions?: LocateOptions): Promise<PickerPoint> {
    if (destroyed) return Promise.reject(new Error("LocationPicker destroyed"))
    const geo = geolocation ?? (typeof navigator !== "undefined" ? navigator.geolocation : undefined)
    if (!geo || typeof geo.getCurrentPosition !== "function") {
      const err = new Error("Geolocation is not available")
      update({ error: err })
      return Promise.reject(err)
    }
    const token = ++locateSeq
    const effectiveTimeout = locateOptions?.timeout ?? locateTimeoutMs
    const geoOptions: LocateOptions = { ...locateOptions, timeout: effectiveTimeout }
    return new Promise<PickerPoint>((resolve, reject) => {
      let settled = false
      let guard: ReturnType<typeof setTimeout> | null = null
      const fail = (err: Error) => {
        if (settled) return
        finish()
        if (!destroyed && token === locateSeq) update({ error: err })
        reject(err)
      }
      const finish = () => {
        settled = true
        pendingLocates.delete(fail)
        if (guard !== null) {
          clearTimeout(guard)
          guard = null
        }
      }
      pendingLocates.add(fail)
      if (effectiveTimeout > 0) {
        guard = setTimeout(() => fail(geoError(3)), effectiveTimeout)
      }
      try {
        geo.getCurrentPosition(
          pos => {
            if (settled) return
            finish()
            const lat = pos?.coords?.latitude
            const lng = pos?.coords?.longitude
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
              const err = new Error("Invalid coordinates returned by geolocation")
              if (!destroyed && token === locateSeq) update({ error: err })
              reject(err)
              return
            }
            const point: PickerPoint = { lat, lng }
            if (!destroyed && token === locateSeq) applyNear(point)
            resolve(point)
          },
          err => fail(err instanceof Error ? err : geoError(err?.code, err?.message)),
          geoOptions,
        )
      } catch (err) {
        fail(toError(err, "Failed to determine location"))
      }
    })
  }

  function setFilter(partial: PickerFilter) {
    if (destroyed) return
    let nextNear = state.near
    let nearChanged = false
    let filterChanged = false
    for (const [key, value] of Object.entries(partial)) {
      if (key === "near") {
        locateSeq++
        const point = value as PickerPoint | undefined
        nextNear = point ? { lat: point.lat, lng: point.lng } : null
        nearChanged = !samePoint(state.near, nextNear)
        continue
      }
      const k = key as keyof PickerFilter
      if (value === undefined) {
        if (k in filter) {
          delete filter[k]
          filterChanged = true
        }
      } else if (!Object.is(filter[k], value)) {
        ;(filter as Record<string, unknown>)[k] = value
        filterChanged = true
      }
    }
    if (!filterChanged && !nearChanged) return
    const trimmed = state.query.trim()
    if (state.open && trimmed.length >= minChars) {
      cancelPending()
      const token = seq
      update({
        ...(nearChanged ? { near: nextNear } : {}),
        loading: true,
        items: EMPTY,
        activeIndex: -1,
        error: null,
      })
      scheduleSearch(token, trimmed, true)
      return
    }
    const nextItems = state.open && !trimmed ? state.items : EMPTY
    const nextActive = nextItems === state.items ? state.activeIndex : -1
    update({
      ...(nearChanged ? { near: nextNear } : {}),
      items: nextItems,
      activeIndex: nextActive,
      error: null,
    })
  }

  function setActiveIndex(index: number) {
    if (destroyed) return
    const next = index >= 0 && index < state.items.length ? index : -1
    update({ activeIndex: next })
  }

  function onKeyDown(event: PickerKeyEvent) {
    if (destroyed) return
    const { key } = event
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault?.()
      const down = key === "ArrowDown"
      if (!state.open) {
        openWith(down ? "first" : "last")
        return
      }
      const len = state.items.length
      if (!len) return
      const next = down
        ? (state.activeIndex < 0 || state.activeIndex >= len - 1 ? 0 : state.activeIndex + 1)
        : (state.activeIndex <= 0 ? len - 1 : state.activeIndex - 1)
      update({ activeIndex: next })
      return
    }
    if (key === "Home" || key === "End") {
      if (!state.open || !state.items.length) return
      event.preventDefault?.()
      update({ activeIndex: key === "Home" ? 0 : state.items.length - 1 })
      return
    }
    if (key === "Enter") {
      if (!state.open || state.loading) return
      const target = state.activeIndex >= 0 && state.activeIndex < state.items.length
        ? state.activeIndex
        : (autoHighlight && state.items.length > 0 ? 0 : -1)
      if (target < 0) return
      event.preventDefault?.()
      select(target)
      return
    }
    if (key === "Escape") {
      if (state.open) {
        event.preventDefault?.()
        close()
      } else if (state.query !== "" || state.selected !== null || state.error !== null || state.items.length > 0) {
        event.preventDefault?.()
        clear()
      }
      return
    }
    if (key === "Tab" && state.open) close()
  }

  function getInputProps(): PickerInputProps {
    const activeId = state.open && state.activeIndex >= 0 && state.activeIndex < state.items.length
      ? optionId(state.activeIndex)
      : undefined
    return {
      id: inputId,
      role: "combobox",
      "aria-autocomplete": "list",
      "aria-expanded": state.open,
      "aria-controls": listboxId,
      "aria-activedescendant": activeId,
      "aria-haspopup": "listbox",
      autoComplete: "off",
      value: state.query,
    }
  }

  function getListboxProps(): PickerListboxProps {
    return { id: listboxId, role: "listbox", "aria-busy": state.loading }
  }

  function getOptionProps(index: number): PickerOptionProps {
    return {
      id: optionId(index),
      role: "option",
      "aria-selected": state.open && state.activeIndex === index,
    }
  }

  function subscribe(listener: PickerListener): () => void {
    if (destroyed) return () => {}
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    locateSeq++
    cancelPending()
    const err = new Error("LocationPicker destroyed")
    for (const cancel of [...pendingLocates]) cancel(err)
    pendingLocates.clear()
    listeners.clear()
  }

  return {
    getState: () => state,
    subscribe,
    setQuery,
    select,
    clear,
    open,
    close,
    setNear,
    locateMe,
    setFilter,
    setActiveIndex,
    onKeyDown,
    getInputProps,
    getListboxProps,
    getOptionProps,
    destroy,
  }
}

let nextId = 0
const EMPTY: readonly Suggestion[] = Object.freeze([])

function samePoint(a: PickerPoint | null, b: PickerPoint | null): boolean {
  return a === b || (a !== null && b !== null && a.lat === b.lat && a.lng === b.lng)
}

function dedupeRecent(items: readonly Suggestion[], limit: number): readonly Suggestion[] {
  if (!limit || !items.length) return EMPTY
  const seen = new Set<string>()
  const out: Suggestion[] = []
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
    if (out.length >= limit) break
  }
  return out.length ? out : EMPTY
}

function toError(err: unknown, fallback: string): Error {
  return err instanceof Error ? err : new Error(typeof err === "string" && err ? err : fallback)
}

function geoError(code?: number, message?: string): Error & { code?: number } {
  const text = message || (
    code === 1 ? "Location permission denied"
      : code === 2 ? "Location unavailable"
      : code === 3 ? "Location request timed out"
      : "Failed to determine location"
  )
  const err: Error & { code?: number } = new Error(text)
  if (typeof code === "number") err.code = code
  return err
}
