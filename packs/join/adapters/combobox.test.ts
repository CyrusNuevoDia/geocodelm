// node packs/join/adapters/combobox.test.ts
import assert from "node:assert/strict"
import test from "node:test"
import { createGeocoder, suggest } from "../dist/index.js"
import type { SuggestOptions, Suggestion } from "../dist/index.js"
import { createLocationPicker } from "./combobox.ts"
import type { GeolocationLike, PickerKeyEvent, PickerSource, PickerState } from "./combobox.ts"

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function makeSuggestion(id: string, name: string, overrides: Partial<Suggestion> = {}): Suggestion {
  return {
    id,
    name,
    formatted: `${name}, Testland`,
    region: "Test Region",
    country: "US",
    timezone: "America/Los_Angeles",
    matchCode: {
      country: "exact",
      region: "inferred",
      locality: "exact",
      postcode: "not_applicable",
      edits: 0,
    },
    kind: "town",
    lat: 37.77,
    lng: -122.42,
    viewport: [-122.5, 37.7, -122.3, 37.85],
    score: 10,
    matchedBy: "global",
    ...overrides,
  }
}

function waitFor(picker: { getState(): PickerState; subscribe(fn: () => void): () => void },
  predicate: (state: PickerState) => boolean, timeoutMs = 2000): Promise<PickerState> {
  if (predicate(picker.getState())) return Promise.resolve(picker.getState())
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub()
      reject(new Error(`Timed out waiting for picker state: ${JSON.stringify(picker.getState())}`))
    }, timeoutMs)
    const unsub = picker.subscribe(() => {
      const s = picker.getState()
      if (predicate(s)) {
        clearTimeout(timer)
        unsub()
        resolve(s)
      }
    })
  })
}

function keyEvent(key: string): PickerKeyEvent & { prevented: boolean } {
  const ev = {
    key,
    prevented: false,
    preventDefault() { ev.prevented = true },
  }
  return ev
}

function assertAriaInvariants(picker: ReturnType<typeof createLocationPicker>) {
  const state = picker.getState()
  const input = picker.getInputProps()
  const listbox = picker.getListboxProps()
  assert.equal(input.role, "combobox")
  assert.equal(input["aria-autocomplete"], "list")
  assert.equal(input["aria-expanded"], state.open)
  assert.equal(input["aria-controls"], listbox.id)
  assert.equal(input.value, state.query)
  assert.equal(listbox.role, "listbox")
  assert.equal(listbox["aria-busy"], state.loading)
  if (state.open && state.activeIndex >= 0 && state.activeIndex < state.items.length) {
    assert.equal(input["aria-activedescendant"], picker.getOptionProps(state.activeIndex).id)
  } else {
    assert.equal(input["aria-activedescendant"], undefined)
  }
  for (let i = 0; i < state.items.length; i++) {
    const opt = picker.getOptionProps(i)
    assert.equal(opt.role, "option")
    assert.equal(opt["aria-selected"], state.open && i === state.activeIndex)
  }
}

test("out-of-order async race cancels superseded AbortSignals and keeps newest result", async () => {
  const delays: Record<string, number> = { s: 80, sa: 40, san: 5 }
  const signals = new Map<string, AbortSignal | undefined>()
  const resolvedOrder: string[] = []

  const source: PickerSource = {
    async suggest(prefix, opts) {
      signals.set(prefix, opts?.signal)
      // Deliberately ignore AbortSignal and still resolve out of order to test seq guard too.
      await sleep(delays[prefix] ?? 0)
      resolvedOrder.push(prefix)
      return [makeSuggestion(`id:${prefix}`, `Hit ${prefix}`)]
    },
  }

  const picker = createLocationPicker(source)
  let notifications = 0
  picker.subscribe(() => { notifications++ })

  picker.setQuery("s")
  picker.setQuery("sa")
  picker.setQuery("san")

  assert.equal(signals.get("s")?.aborted, true, '"s" signal must be aborted')
  assert.equal(signals.get("sa")?.aborted, true, '"sa" signal must be aborted')
  assert.equal(signals.get("san")?.aborted, false, '"san" signal must remain active')

  const settled = await waitFor(picker, s => !s.loading)
  assert.equal(settled.query, "san")
  assert.equal(settled.items.length, 1)
  assert.equal(settled.items[0].id, "id:san")
  assert.equal(settled.error, null)

  const snapshotAtSettle = picker.getState()
  const countAtSettle = notifications

  // Wait for slower "sa" (40 ms) and "s" (80 ms) promises to finish.
  await sleep(110)
  assert.deepEqual(resolvedOrder, ["san", "sa", "s"])
  assert.equal(picker.getState(), snapshotAtSettle, "stale resolutions must not touch snapshot")
  assert.equal(notifications, countAtSettle, "stale resolutions must not notify listeners")
  assert.equal(picker.getState().items[0].id, "id:san")
  picker.destroy()
})

test("stale rejection is ignored while active error is captured and later cleared", async () => {
  const source: PickerSource = {
    async suggest(prefix) {
      if (prefix === "stale-err") {
        await sleep(50)
        throw new Error("stale failure")
      }
      if (prefix === "boom") {
        await sleep(5)
        throw new Error("network down")
      }
      await sleep(5)
      return [makeSuggestion(`ok:${prefix}`, prefix)]
    },
  }

  const picker = createLocationPicker(source)
  picker.setQuery("stale-err")
  picker.setQuery("good")
  await waitFor(picker, s => !s.loading)
  await sleep(70)
  assert.equal(picker.getState().error, null)
  assert.equal(picker.getState().items[0].id, "ok:good")

  picker.setQuery("boom")
  const failed = await waitFor(picker, s => !s.loading)
  assert.equal(failed.error?.message, "network down")
  assert.deepEqual(failed.items, [])

  picker.setQuery("recovered")
  const recovered = await waitFor(picker, s => !s.loading)
  assert.equal(recovered.error, null)
  assert.equal(recovered.items[0].id, "ok:recovered")
  picker.destroy()
})

test("debounceMs coalesces 5 rapid keystrokes into 1 suggest() call and cancels on clear/destroy", async () => {
  const calls: string[] = []
  const source: PickerSource = {
    async suggest(prefix) {
      calls.push(prefix)
      return [makeSuggestion(`id:${prefix}`, prefix)]
    },
  }

  const picker = createLocationPicker(source, { debounceMs: 25, minChars: 2 })
  for (const text of ["s", "sa", "san", "san ", "san f"]) {
    picker.setQuery(text)
    await sleep(3)
  }
  assert.equal(calls.length, 0, "no suggest call should fire before debounce elapses")
  assert.equal(picker.getState().loading, true)

  const state = await waitFor(picker, s => !s.loading)
  assert.deepEqual(calls, ["san f"])
  assert.equal(state.items[0].id, "id:san f")

  // Shortening below minChars during debounce cancels the scheduled request.
  picker.setQuery("new york")
  picker.setQuery("n")
  await sleep(40)
  assert.deepEqual(calls, ["san f"])
  assert.equal(picker.getState().open, false)
  assert.equal(picker.getState().loading, false)

  // destroy() cancels pending debounce timer and aborts in-flight work.
  picker.setQuery("tokyo")
  picker.destroy()
  await sleep(40)
  assert.deepEqual(calls, ["san f"])
})

test("keyboard navigation wraps cleanly and preserves all WAI-ARIA 1.2 invariants", async () => {
  const hits = [
    makeSuggestion("a", "Alpha"),
    makeSuggestion("b", "Beta"),
    makeSuggestion("c", "Gamma"),
  ]
  const selectedLog: Suggestion[] = []
  let clearedCount = 0
  const picker = createLocationPicker(
    { async suggest() { return hits } },
    {
      id: "loc",
      onSelect: item => selectedLog.push(item),
      onClear: () => { clearedCount++ },
    },
  )

  assertAriaInvariants(picker)
  picker.setQuery("al")
  await waitFor(picker, s => !s.loading)
  assert.equal(picker.getState().activeIndex, -1)
  assertAriaInvariants(picker)

  // Enter with activeIndex === -1 and autoHighlight: false does nothing.
  const ignoredEnter = keyEvent("Enter")
  picker.onKeyDown(ignoredEnter)
  assert.equal(ignoredEnter.prevented, false)
  assert.equal(picker.getState().selected, null)

  // ArrowDown: -1 -> 0 -> 1 -> 2 -> 0 (wrap)
  for (const expected of [0, 1, 2, 0]) {
    const ev = keyEvent("ArrowDown")
    picker.onKeyDown(ev)
    assert.equal(ev.prevented, true)
    assert.equal(picker.getState().activeIndex, expected)
    assertAriaInvariants(picker)
  }

  // ArrowUp wraps: 0 -> 2 -> 1
  for (const expected of [2, 1]) {
    const ev = keyEvent("ArrowUp")
    picker.onKeyDown(ev)
    assert.equal(ev.prevented, true)
    assert.equal(picker.getState().activeIndex, expected)
    assertAriaInvariants(picker)
  }

  // Home -> 0, End -> 2
  const home = keyEvent("Home")
  picker.onKeyDown(home)
  assert.equal(home.prevented, true)
  assert.equal(picker.getState().activeIndex, 0)
  assertAriaInvariants(picker)

  const end = keyEvent("End")
  picker.onKeyDown(end)
  assert.equal(end.prevented, true)
  assert.equal(picker.getState().activeIndex, 2)
  assertAriaInvariants(picker)

  // Enter selects active option ("Gamma")
  const enter = keyEvent("Enter")
  picker.onKeyDown(enter)
  assert.equal(enter.prevented, true)
  assert.equal(picker.getState().selected?.id, "c")
  assert.equal(picker.getState().query, "Gamma, Testland")
  assert.equal(picker.getState().open, false)
  assert.equal(selectedLog.length, 1)
  assertAriaInvariants(picker)

  // Home/End when closed do not intercept input cursor movement
  const closedHome = keyEvent("Home")
  picker.onKeyDown(closedHome)
  assert.equal(closedHome.prevented, false)

  // Escape when open closes; second Escape when closed clears
  picker.open()
  assert.equal(picker.getState().open, true)
  const esc1 = keyEvent("Escape")
  picker.onKeyDown(esc1)
  assert.equal(esc1.prevented, true)
  assert.equal(picker.getState().open, false)
  assert.equal(picker.getState().query, "Gamma, Testland")

  const esc2 = keyEvent("Escape")
  picker.onKeyDown(esc2)
  assert.equal(esc2.prevented, true)
  assert.equal(picker.getState().query, "")
  assert.equal(picker.getState().selected, null)
  assert.equal(clearedCount, 1)
  assertAriaInvariants(picker)

  // Tab closes without preventing default focus movement
  picker.open()
  assert.equal(picker.getState().open, true)
  const tab = keyEvent("Tab")
  picker.onKeyDown(tab)
  assert.equal(tab.prevented, false)
  assert.equal(picker.getState().open, false)
  assertAriaInvariants(picker)
  picker.destroy()
})

test("autoHighlight highlights first item and Enter selects it immediately", async () => {
  const hits = [makeSuggestion("first", "First"), makeSuggestion("second", "Second")]
  const picker = createLocationPicker({ async suggest() { return hits } }, { autoHighlight: true })

  picker.setQuery("f")
  await waitFor(picker, s => !s.loading)
  assert.equal(picker.getState().activeIndex, 0)
  assertAriaInvariants(picker)

  // Even if activeIndex is manually cleared, autoHighlight Enter selects index 0.
  picker.setActiveIndex(-1)
  assert.equal(picker.getState().activeIndex, -1)
  const enter = keyEvent("Enter")
  picker.onKeyDown(enter)
  assert.equal(enter.prevented, true)
  assert.equal(picker.getState().selected?.id, "first")
  picker.destroy()
})

test("near-me setNear, locateMe success/denied/timeout, and setFilter re-rank open results", async () => {
  const seenOptions: SuggestOptions[] = []
  const sf = makeSuggestion("sf", "San Francisco", { lat: 37.77, lng: -122.42 })
  const nyc = makeSuggestion("nyc", "New York", { lat: 40.71, lng: -74.0 })

  const source: PickerSource = {
    async suggest(_prefix, opts) {
      seenOptions.push({ ...opts })
      if (opts?.near && opts.near.lng < -100) return [sf, nyc]
      return [nyc, sf]
    },
  }

  const picker = createLocationPicker(source, { debounceMs: 50, locateTimeoutMs: 30 })

  // setNear while closed updates state without calling suggest.
  picker.setNear({ lat: 40.71, lng: -74.0 })
  assert.deepEqual(picker.getState().near, { lat: 40.71, lng: -74.0 })
  assert.equal(seenOptions.length, 0)

  // Open query -> returns NYC first.
  picker.setQuery("city")
  await waitFor(picker, s => !s.loading)
  assert.equal(picker.getState().items[0].id, "nyc")
  assert.deepEqual(seenOptions.at(-1)?.near, { lat: 40.71, lng: -74.0 })

  // locateMe success immediately re-ranks open results to SF first (no debounce wait).
  const geoSuccess: GeolocationLike = {
    getCurrentPosition(ok) {
      ok({ coords: { latitude: 37.78, longitude: -122.41 } })
    },
  }
  const point = await picker.locateMe(geoSuccess)
  assert.deepEqual(point, { lat: 37.78, lng: -122.41 })
  await waitFor(picker, s => !s.loading)
  assert.deepEqual(picker.getState().near, { lat: 37.78, lng: -122.41 })
  assert.equal(picker.getState().items[0].id, "sf")
  assert.equal(picker.getState().error, null)

  // locateMe permission denied sets error and preserves existing near point.
  const geoDenied: GeolocationLike = {
    getCurrentPosition(_ok, err) {
      err?.({ code: 1, message: "User denied Geolocation" })
    },
  }
  await assert.rejects(() => picker.locateMe(geoDenied), /User denied Geolocation/)
  assert.equal(picker.getState().error?.message, "User denied Geolocation")
  assert.deepEqual(picker.getState().near, { lat: 37.78, lng: -122.41 })

  // locateMe timeout guard rejects even if mock never calls back.
  const geoHang: GeolocationLike = { getCurrentPosition() {} }
  await assert.rejects(() => picker.locateMe(geoHang, { timeout: 20 }), /timed out/i)
  assert.match(picker.getState().error?.message ?? "", /timed out/i)

  // setFilter updates options and re-ranks open query; undefined clears field.
  picker.setFilter({ country: "US", kinds: ["town"], limit: 3 })
  await waitFor(picker, s => !s.loading)
  assert.equal(seenOptions.at(-1)?.country, "US")
  assert.deepEqual(seenOptions.at(-1)?.kinds, ["town"])
  assert.equal(seenOptions.at(-1)?.limit, 3)

  picker.setFilter({ country: undefined, near: undefined })
  await waitFor(picker, s => !s.loading)
  assert.equal(seenOptions.at(-1)?.country, undefined)
  assert.equal(seenOptions.at(-1)?.near, undefined)
  assert.equal(picker.getState().near, null)
  assert.equal(picker.getState().items[0].id, "nyc")
  picker.destroy()
})

test("recent picks deduplicate by id, enforce recentLimit, and recall on empty query", async () => {
  const [a, b, c, d] = [
    makeSuggestion("a", "Austin"),
    makeSuggestion("b", "Boston"),
    makeSuggestion("c", "Chicago"),
    makeSuggestion("d", "Denver"),
  ]
  const picker = createLocationPicker(
    { async suggest() { return [a, b, c, d] } },
    { recentLimit: 3 },
  )

  picker.select(a)
  picker.select(b)
  picker.select(c)
  picker.select(d)
  assert.deepEqual(picker.getState().recent.map(x => x.id), ["d", "c", "b"])

  // Selecting an already-recent item moves it to the front without duplicates.
  picker.select(b)
  assert.deepEqual(picker.getState().recent.map(x => x.id), ["b", "d", "c"])

  // Clearing query recalls recent picks when opened.
  picker.clear()
  assert.equal(picker.getState().open, false)
  assert.deepEqual(picker.getState().items, [])

  // ArrowDown from closed empty input opens and highlights first recent pick in 1 notification.
  let notifyCount = 0
  const unsub = picker.subscribe(() => { notifyCount++ })
  picker.onKeyDown(keyEvent("ArrowDown"))
  assert.equal(notifyCount, 1)
  assert.equal(picker.getState().open, true)
  assert.deepEqual(picker.getState().items.map(x => x.id), ["b", "d", "c"])
  assert.equal(picker.getState().activeIndex, 0)
  assertAriaInvariants(picker)

  // Navigate to second recent pick ("d") and select with Enter.
  picker.onKeyDown(keyEvent("ArrowDown"))
  picker.onKeyDown(keyEvent("Enter"))
  assert.equal(picker.getState().selected?.id, "d")
  assert.deepEqual(picker.getState().recent.map(x => x.id), ["d", "b", "c"])

  // Typing query back to "" shows recent picks immediately.
  picker.setQuery("")
  assert.equal(picker.getState().open, true)
  assert.deepEqual(picker.getState().items.map(x => x.id), ["d", "b", "c"])
  unsub()
  picker.destroy()
})

test("useSyncExternalStore snapshot referential stability and listener semantics", async () => {
  const hit = makeSuggestion("sf", "San Francisco")
  const picker = createLocationPicker({ async suggest() { return [hit] } })
  // Destructured references must work without `this` binding (React useSyncExternalStore).
  const { getState, subscribe } = picker

  const s0 = getState()
  assert.equal(getState(), s0)

  const snapshots: PickerState[] = []
  const unsub = subscribe(() => snapshots.push(getState()))

  // No-op operations must preserve exact snapshot reference and emit 0 notifications.
  picker.close()
  picker.clear()
  picker.setQuery("")
  picker.setNear(null)
  picker.setActiveIndex(-1)
  assert.equal(picker.select(99), null)
  assert.equal(getState(), s0)
  assert.equal(snapshots.length, 0)

  // Real transitions produce new snapshot references every time.
  picker.setQuery("San")
  const s1 = getState()
  assert.notEqual(s1, s0)
  assert.equal(getState(), s1)

  await waitFor(picker, s => !s.loading)
  const s2 = getState()
  assert.notEqual(s2, s1)
  assert.equal(getState(), s2)

  // Opening when already open is a no-op.
  const countBefore = snapshots.length
  picker.open()
  assert.equal(getState(), s2)
  assert.equal(snapshots.length, countBefore)

  // Unsubscribe stops further notifications and is idempotent.
  unsub()
  unsub()
  picker.select(0)
  assert.equal(snapshots.length, countBefore)
  picker.destroy()
})

test("end-to-end offline integration with packs/join/dist/index.js suggest & near-me re-ranking", async () => {
  const picker = createLocationPicker({ suggest })

  picker.setQuery("San Fr")
  const loaded = await waitFor(picker, s => !s.loading)
  assert.ok(loaded.items.length > 0)
  assert.equal(loaded.items[0].name, "San Francisco")
  assert.equal(loaded.activeIndex, -1)
  assertAriaInvariants(picker)

  // ArrowDown highlights San Francisco, Enter selects it.
  picker.onKeyDown(keyEvent("ArrowDown"))
  assert.equal(picker.getState().activeIndex, 0)
  assert.equal(picker.getInputProps()["aria-activedescendant"], picker.getOptionProps(0).id)

  picker.onKeyDown(keyEvent("Enter"))
  const picked = picker.getState()
  assert.equal(picked.open, false)
  assert.equal(picked.selected?.name, "San Francisco")
  assert.equal(picked.selected?.timezone, "America/Los_Angeles")
  assert.equal(picked.selected?.country, "US")
  assert.equal(picked.recent[0]?.id, picked.selected?.id)
  assertAriaInvariants(picker)
  picker.destroy()

  // Also verify direct createGeocoder() compatibility and live near-me re-ranking on Springfield.
  const geocoder = createGeocoder()
  const nearPicker = createLocationPicker(geocoder)
  nearPicker.setQuery("Springfield")
  await waitFor(nearPicker, s => !s.loading)

  nearPicker.setNear({ lat: 42.1015, lng: -72.5898 }) // Springfield, MA
  const nearMA = await waitFor(nearPicker, s => !s.loading)
  assert.equal(nearMA.items[0].region, "Massachusetts")

  nearPicker.setNear({ lat: 37.209, lng: -93.2923 }) // Springfield, MO
  const nearMO = await waitFor(nearPicker, s => !s.loading)
  assert.equal(nearMO.items[0].region, "Missouri")
  nearPicker.destroy()
})

test("stale suggestions cannot be selected while a new query is debouncing or loading", async () => {
  const paris = makeSuggestion("paris", "Paris")
  const tokyo = makeSuggestion("tokyo", "Tokyo")
  const picker = createLocationPicker(
    {
      async suggest(prefix) {
        await sleep(20)
        return prefix === "Paris" ? [paris] : [tokyo]
      },
    },
    { autoHighlight: true, debounceMs: 25 },
  )

  picker.setQuery("Paris")
  await waitFor(picker, s => !s.loading)
  assert.equal(picker.getState().items[0].id, "paris")
  assert.equal(picker.getState().activeIndex, 0)

  // Transition to "Tokyo": items clear immediately, Enter and select(0) must NOT pick stale Paris.
  picker.setQuery("Tokyo")
  assert.equal(picker.getState().loading, true)
  assert.deepEqual(picker.getState().items, [])
  assert.equal(picker.getState().activeIndex, -1)

  const staleEnter = keyEvent("Enter")
  picker.onKeyDown(staleEnter)
  assert.equal(staleEnter.prevented, false)
  assert.equal(picker.getState().selected, null)
  assert.equal(picker.select(0), null)

  // Once Tokyo resolves, Enter selects Tokyo.
  await waitFor(picker, s => !s.loading)
  assert.equal(picker.getState().items[0].id, "tokyo")
  const okEnter = keyEvent("Enter")
  picker.onKeyDown(okEnter)
  assert.equal(okEnter.prevented, true)
  assert.equal(picker.getState().selected?.id, "tokyo")
  picker.destroy()
})

test("closed setNear and setFilter invalidate cached items and re-fetch on open", async () => {
  const paris = makeSuggestion("paris", "Paris", { country: "FR" })
  const tokyo = makeSuggestion("tokyo", "Tokyo", { country: "JP" })
  const calls: SuggestOptions[] = []
  const picker = createLocationPicker({
    async suggest(_prefix, opts) {
      calls.push({ ...opts })
      if (opts?.country === "JP" || (opts?.near && opts.near.lng > 100)) return [tokyo]
      return [paris]
    },
  })

  // Load Paris results, then close dropdown.
  picker.setQuery("city")
  await waitFor(picker, s => !s.loading)
  assert.equal(picker.getState().items[0].id, "paris")
  picker.close()
  assert.equal(calls.length, 1)

  // Move near point to Tokyo while closed: must invalidate stale Paris items without querying yet.
  picker.setNear({ lat: 35.68, lng: 139.69 })
  assert.equal(calls.length, 1)
  assert.deepEqual(picker.getState().items, [])

  // Reopening re-fetches with Tokyo proximity and never surfaces stale Paris.
  picker.open()
  assert.equal(picker.getState().loading, true)
  assert.deepEqual(picker.getState().items, [])
  await waitFor(picker, s => !s.loading)
  assert.equal(calls.length, 2)
  assert.equal(picker.getState().items[0].id, "tokyo")

  // Reset near and change filter while closed: also invalidates and re-fetches on open.
  picker.close()
  picker.setNear(null)
  picker.setFilter({ country: "JP" })
  assert.equal(calls.length, 2)
  assert.deepEqual(picker.getState().items, [])
  picker.open()
  await waitFor(picker, s => !s.loading)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].country, "JP")
  assert.equal(picker.getState().items[0].id, "tokyo")

  // Updating near while open on empty query preserves recalled recent picks.
  picker.select(0)
  picker.clear()
  picker.open()
  assert.deepEqual(picker.getState().items.map(x => x.id), ["tokyo"])
  picker.setNear({ lat: 48.85, lng: 2.35 })
  assert.deepEqual(picker.getState().items.map(x => x.id), ["tokyo"])
  picker.destroy()
})

test("locateMe race guards against slower callbacks and settles cleanly on destroy", async () => {
  const picker = createLocationPicker({ async suggest() { return [] } })

  // Overlapping locateMe: slower #1 (60 ms) must NEVER overwrite faster #2 (10 ms).
  const slowGeo: GeolocationLike = {
    getCurrentPosition(ok) {
      setTimeout(() => ok({ coords: { latitude: 48.85, longitude: 2.35 } }), 60)
    },
  }
  const fastGeo: GeolocationLike = {
    getCurrentPosition(ok) {
      setTimeout(() => ok({ coords: { latitude: 35.68, longitude: 139.69 } }), 10)
    },
  }

  const pSlow = picker.locateMe(slowGeo)
  const pFast = picker.locateMe(fastGeo)
  await pFast
  assert.deepEqual(picker.getState().near, { lat: 35.68, lng: 139.69 })
  await pSlow
  assert.deepEqual(picker.getState().near, { lat: 35.68, lng: 139.69 })

  // Manual setNear supersedes an in-flight locateMe success AND an in-flight locateMe failure.
  const pSuperseded = picker.locateMe(slowGeo)
  const failingGeo: GeolocationLike = {
    getCurrentPosition(_ok, err) {
      setTimeout(() => err?.({ code: 1, message: "late denied" }), 40)
    },
  }
  const pLateFail = picker.locateMe(failingGeo)
  picker.setNear({ lat: 40.71, lng: -74.0 })
  await Promise.all([
    pSuperseded,
    assert.rejects(() => pLateFail, /late denied/),
  ])
  assert.deepEqual(picker.getState().near, { lat: 40.71, lng: -74.0 })
  assert.equal(picker.getState().error, null)

  // destroy() immediately rejects a pending locateMe instead of hanging.
  const hangingGeo: GeolocationLike = { getCurrentPosition() {} }
  const started = Date.now()
  const pending = picker.locateMe(hangingGeo, { timeout: 5000 })
  picker.destroy()
  await assert.rejects(() => pending, /LocationPicker destroyed/)
  assert.ok(Date.now() - started < 500, "pending locateMe must settle immediately on destroy")
})
