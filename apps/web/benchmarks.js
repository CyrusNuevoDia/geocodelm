(() => {
  const publicQueries = { address: 4363, gps: 6000 }
  // Scheduled p95 in milliseconds on macOS, text at 200/s and GPS at 100/s.
  const series = [
    { name: "geocodelm", color: "#d94a12", hits: [4321, 5973], strictHits: [4253, 5971], times: [2.949, 3.507458] },
    { name: "Capillary", color: "#8451a1", hits: [4292, 5973], strictHits: [4228, 5960], times: [29.286292, 5.146167] },
    { name: "Tachyon", color: "#1766ae", hits: [4262, 5931], strictHits: [4200, 5919], times: [9.911875, 6.050333] },
    { name: "Photon", color: "#9a6800", hits: [4247, 5927], strictHits: [4181, 5922], times: [28.379333, 7.058916] },
  ]
  const comparison = document.getElementById("comparison")
  if (comparison) {
    // macOS, one four-worker server at a time. Bytes at readiness and peak
    // across 12,000 text and 6,000 GPS requests. See RESULTS.md for counters.
    const memory = {
      geocodelm: { footprint: [4548517144, 4647231368], resident: [5040766976, 5139464192] },
      Tachyon: { footprint: [7064432, 53059600], resident: [19021824, 8365981696] },
      Capillary: { footprint: [6755272, 262844192], resident: [2562064384, 33829699584] },
      Photon: { footprint: [512139640, 3004818960], resident: [550453248, 35007217664] },
    }
    const ram = document.getElementById("memory")
    const units = bytes => bytes < 2 ** 30
      ? Math.round(bytes / 2 ** 20) + " MiB"
      : (bytes / 2 ** 30).toFixed(2) + " GiB"
    function renderMemory(metric) {
      const rows = series.map(({ name, color }) => {
        const [start, peak] = memory[name][metric]
        return { name, color, start, peak }
      }).sort((a, b) => a.peak - b.peak)
      for (const button of ram.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.value === metric))
      ram.querySelector("tbody").innerHTML = rows.map(({ name, color, start, peak }) =>
        `<tr style="--series:${color}" class="${name === "geocodelm" ? "ours" : ""}">
          <th scope="row">${name}</th><td>${units(start)}</td>
          <td><div class="peak"><span class="bar" aria-hidden="true"><i style="width:${100 * peak / rows.at(-1).peak}%"></i></span>${units(peak)}</div></td>
        </tr>`
      ).join("")
      ram.querySelector("#memory-note").textContent = metric === "footprint"
        ? "Footprint is the memory macOS charges to the server. It excludes read-only map pages that macOS can reload from disk."
        : "Resident size includes map pages in RAM. Capillary maps the same file in four workers, so a shared page can count up to four times."
    }
    for (const button of ram.querySelectorAll("button")) button.onclick = () => renderMemory(button.value)
    renderMemory("footprint")

    const controls = comparison.querySelectorAll("button")
    const render = direction => {
      const i = direction === "address" ? 0 : 1
      const total = publicQueries[direction]
      const percent = hits => (hits[i] * 100 / total).toFixed(2) + "%"
      for (const button of controls) button.setAttribute("aria-pressed", String(button.value === direction))
      comparison.querySelector("caption").textContent = i === 0 ? "4,363 addresses" : "6,000 GPS points"
      comparison.querySelector("tbody").innerHTML = series.map(({ name, color, hits, strictHits, times }) =>
        `<tr><th scope="row"><i class="marker" style="--series:${color}"></i>${name}</th>
        <td>${percent(hits)}</td><td>${percent(strictHits)}</td><td>${times[i].toFixed(2)} ms</td></tr>`
      ).join("")
    }
    for (const button of controls) button.onclick = () => render(button.value)
    render("address")
    return
  }
  const sizes = [
    ["geocodelm", 7276262012],
    ["Tachyon", 10794213170],
    ["Capillary", 15720372880],
    ["Photon", 106907115315],
  ]
  const smaller = bytes => Math.round(100 * (1 - sizes[0][1] / bytes))
  document.getElementById("overview").insertAdjacentHTML("afterbegin", `
  <figure class="deployment" id="lookup-results">
    <figcaption>
      <h2>Benchmarks</h2>
      <p>We tested 4,363 addresses and 6,000 GPS points. A result counted as correct if the first match had the right house number and was within 100 metres.</p>
      <a href="https://github.com/CyrusNuevoDia/geocodelm/blob/main/evals/streets/RESULTS.md#deployed-geocoding">Reproduce the test ↗</a>
    </figcaption>
    <div>
      <table class="data">
        <caption>10,363 lookups</caption>
        <thead><tr><th scope="col">Lookup</th><th scope="col">Median</th><th scope="col">p95</th><th scope="col">Correct</th></tr></thead>
        <tbody>
          <tr><th scope="row">Address → GPS</th><td>34 ms</td><td>200 ms</td><td>99.04%</td></tr>
          <tr><th scope="row">GPS → Address</th><td>35 ms</td><td>119 ms</td><td>99.55%</td></tr>
        </tbody>
      </table>
      <p class="fine">Times include the network round trip over a reused HTTPS connection.</p>
    </div>
  </figure>
  <figure id="disk-space" class="disk" aria-labelledby="disk-title">
    <figcaption>
      <h2 id="disk-title">${smaller(sizes[1][1])}%–${smaller(sizes.at(-1)[1])}% smaller</h2>
      <p>Our public R2 bucket holds <strong>${(sizes[0][1] / 1e9).toFixed(2)} GB</strong> in total, including the offline download. The other bars show local indexes built from the same worldwide address data.</p>
      <a href="https://github.com/CyrusNuevoDia/geocodelm/blob/main/evals/streets/RESULTS.md#deployed-geocoding">What’s included →</a>
    </figcaption>
    <ul aria-label="Total geocodelm storage on R2 and local index sizes for the other engines">
      ${sizes.map(([name, bytes]) => `<li>
        <span>${name}</span>
        <i aria-hidden="true" style="width:${100 * bytes / sizes.at(-1)[1]}%"></i>
        <strong>${(bytes / 1e9).toFixed(2)} GB</strong>
      </li>`).join("")}
    </ul>
  </figure>
  <div class="plot-header">
    <h2 id="plot-title">Speed vs. accuracy</h2>
    <div class="switch" role="group" aria-label="Benchmark metric">
      <button value="both" aria-pressed="true">Composite</button>
      <button value="address" aria-pressed="false">Text</button>
      <button value="gps" aria-pressed="false">GPS</button>
    </div>
  </div>
  <p class="fine">All four servers ran on the same Mac. We preloaded geocodelm’s offline index, so these times exclude requests to R2.</p>
  <div class="plot-body">
    <div id="scatter" aria-hidden="true">
      <div class="axis">First result correct ↑</div>
      <div class="plane"></div>
      <div class="axis">← Faster · Response time (ms)</div>
    </div>
    <table id="series" class="data">
      <thead><tr><th scope="col">Geocoder</th><th scope="col">Accuracy</th><th scope="col">Time</th></tr></thead>
      <tbody></tbody>
    </table>
  </div>
  <p id="plot-note" class="fine" aria-live="polite"></p>
  <p class="fine">A match needs the correct house number within 100 metres, even if the street name differs. Faster, more accurate results sit in the green upper left. Response time doubles at each tick.</p>
  <p><a href="comparison.html">Compare hosting, RAM and address accuracy →</a></p>
  `)
  const notes = {
    both: "Composite weights text and GPS equally, averaging accuracy and p95 response time separately.",
    address: "Accuracy covers 4,363 full addresses. Response time at p95 comes from 36,000 mixed text lookups at 200 per second.",
    gps: "We ran 6,000 GPS lookups at 100 per second. Geocodelm and Capillary tied with 5,973 correct first results.",
  }
  const controls = document.querySelectorAll("#overview button")
  function render(mode) {
    for (const button of controls) button.setAttribute("aria-pressed", String(button.value === mode))
    document.getElementById("plot-note").textContent = notes[mode]
    const combine = ([text, gps]) => mode === "both" ? (text + gps) / 2 : mode === "gps" ? gps : text
    const slowest = Math.max(...series.map(({ times }) => combine(times)))
    const ticks = [2]
    while (ticks.at(-1) < slowest) ticks.push(ticks.at(-1) * 2)
    const x = ms => 100 * Math.log2(ms / ticks[0]) / (ticks.length - 1)
    const floor = mode === "gps" ? 98.5 : mode === "both" ? 98 : 97
    const y = score => 100 * (score - floor) / (100 - floor)
    let plot = ticks.map(ms => `<div class="grid-x" style="left:${x(ms)}%"><span>${ms}</span></div>`).join("")
    for (let score = floor; score <= 100; score += 0.5)
      plot += `<div class="grid-y" style="bottom:${y(score)}%"><span>${score}%</span></div>`
    document.querySelector("#series tbody").innerHTML = series.map(({ name, color, hits, times }) => {
      const score = combine([hits[0] / publicQueries.address, hits[1] / publicQueries.gps]) * 100
      const ms = combine(times)
      const title = `${name} · ${score.toFixed(2)}% · ${ms.toFixed(2)} ms`
      plot += `<i class="marker" title="${title}" style="--series:${color};left:${x(ms)}%;bottom:${y(score)}%">${name === "geocodelm" ? `<b>${name}</b>` : ""}</i>`
      return `<tr style="--series:${color}"><th scope="row"><i class="marker"></i>${name}</th><td>${score.toFixed(2)}%</td><td>${ms.toFixed(2)} ms</td></tr>`
    }).join("")
    document.querySelector(".plane").innerHTML = plot
  }
  for (const button of controls) button.onclick = () => render(button.value)
  render("both")
})()
