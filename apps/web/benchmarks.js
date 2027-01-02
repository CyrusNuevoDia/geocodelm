// The two pages share counts so changing direction always changes the denominator too.
(() => {
  // Each pair counts correct answers at rank one and anywhere in the first five.
  const publicQueries = { address: 4363, gps: 6000 }
  const tests = {
    matched: {
      totals: publicQueries,
      note: "We ran Capillary’s queries on the same address export. Geocodelm and Capillary tied on reverse lookup at 27 misses each.",
      method: "We used the 4,363 complete addresses in Capillary’s 12,000 forward queries and all 6,000 GPS points. We supplied no extra city hints. The queries and address export both draw from OpenStreetMap.",
      rows: [
        { name: "geocodelm", version: "Local server", address: [4321, 4354], gps: [5973, 5991] },
        { name: "Capillary", version: "0.14.0", address: [4292, 4323], gps: [5973, 5987] },
        { name: "Tachyon", version: "0.2.22", address: [4262, 4291], gps: [5931, 5984] },
        { name: "Photon", version: "1.3.0", address: [4247, 4318], gps: [5927, 5986] },
      ],
    },
    published: {
      totals: publicQueries,
      note: "We scored the responses in Capillary’s December 31 report alongside our own run. Each index used its own map, so coverage affects the results.",
      method: "We used the same 4,363 full addresses and 6,000 GPS points. Our first prototype used a December 8 map with node updates through December 20. The report used an earlier release of Tachyon.",
      rows: [
        { name: "geocodelm", version: "Prototype", address: [4329, 4358], gps: [5985, 5997] },
        { name: "Capillary", version: "0.14.0", address: [4292, 4323], gps: [5973, 5987] },
        { name: "Photon", version: "1.3.0", address: [4249, 4318], gps: [5926, 5987] },
        { name: "Tachyon", version: "0.2.21", address: [3978, 4047], gps: [5764, 5948] },
      ],
    },
    geographic: {
      totals: { address: 147159, gps: 147159 },
      note: "We sampled one mapped address near each of 147,159 town centres. Geocodelm led on typed addresses. Capillary found 114 more houses from GPS.",
      method: "We assigned each address to the nearest GeoNames centre within 5 km and sampled one per centre with data. For 53,161 addresses missing a town, every engine received the centre’s name in the text query. GPS queries got coordinates alone.",
      rows: [
        { name: "geocodelm", version: "Earlier prototype", address: [141827, 143361], gps: [144545, 144847] },
        { name: "Capillary", version: "0.14.0", address: [133416, 134554], gps: [144659, 144845] },
        { name: "Tachyon", version: "0.2.22", address: [129326, 132317], gps: [144440, 144708] },
        { name: "Photon", version: "1.3.0", address: [133161, 136746], gps: [142707, 143285] },
      ],
    },
    noise: {
      totals: { address: 146810, gps: 147159 },
      note: "We introduced one typo per street name or added 10 metres of GPS noise per axis. Geocodelm and Tachyon finished just 19 houses apart on GPS.",
      method: "We sampled one address per town. We skipped 349 street names without two adjacent, different letters for the typo test. Geocodelm used a spelling correction for text and its earlier reader for GPS. We checked distance from the original location.",
      rows: [
        { name: "geocodelm", version: "Prototype", address: [138295, 138295], gps: [116364, 142088] },
        { name: "Capillary", version: "0.14.0", address: [125234, 126688], gps: [112944, 141923] },
        { name: "Tachyon", version: "0.2.22", address: [98017, 101093], gps: [116345, 141864] },
        { name: "Photon", version: "1.3.0", address: [108148, 120349], gps: [111254, 140314] },
      ],
    },
    fresh: {
      totals: { address: 165821, gps: 165821 },
      note: "We tested addresses added to OpenStreetMap in the ten days after the shared map cutoff. Every engine missed most of them.",
      method: "We used new OpenStreetMap nodes from December 21–30, 2026 with a street, house number and city. A new map record can describe an existing building. Estimated numbers count if they match within 100 metres.",
      rows: [
        { name: "geocodelm", version: "Earlier prototype", address: [26998, 27237], gps: [15497, 23696] },
        { name: "Capillary", version: "0.14.0", address: [31561, 32083], gps: [14875, 23512] },
        { name: "Tachyon", version: "0.2.22", address: [27344, 27838], gps: [15388, 23547] },
        { name: "Photon", version: "1.3.0", address: [28040, 29000], gps: [14638, 23246] },
      ],
    },
    january: {
      totals: { address: 1635, gps: 1635 },
      note: "We froze the engines before these addresses appeared on OpenStreetMap. Capillary found the most houses from text. Geocodelm led on GPS by six houses.",
      method: "We used 1,635 complete addresses added from 03:00 to 15:00 UTC on January 1, 2027. They span 209 locality names. In a separate run, adding address registers to geocodelm raised the first-result count from 198 to 874 for text and from 182 to 980 for GPS.",
      rows: [
        { name: "geocodelm", version: "Earlier prototype", address: [198, 205], gps: [182, 232] },
        { name: "Capillary", version: "0.14.0", address: [267, 276], gps: [171, 226] },
        { name: "Tachyon", version: "0.2.22", address: [195, 198], gps: [176, 227] },
        { name: "Photon", version: "1.3.0", address: [206, 214], gps: [170, 225] },
      ],
    },
    schools: {
      totals: { address: 91163, gps: 91163 },
      note: "We checked 91,163 US public school addresses. Capillary led on postal addresses and geocodelm led on GPS. A campus can span several buildings, so a listed point can be far from the entrance.",
      method: "We used 2025–26 National Center for Education Statistics records, keeping one school per distinct qualifying address across the 50 states and DC. Text included the street, number, city, state and ZIP. GPS queries used only the school’s published coordinates.",
      rows: [
        { name: "geocodelm", version: "Earlier prototype", address: [32677, 34171], gps: [42914, 44392] },
        { name: "Capillary", version: "0.14.0", address: [40549, 41066], gps: [39660, 44295] },
        { name: "Tachyon", version: "0.2.22", address: [40105, 41234], gps: [41651, 44343] },
        { name: "Photon", version: "1.3.0", address: [39831, 42777], gps: [39635, 44266] },
      ],
    },
  }
  const format = n => n.toLocaleString("en-US")
  const percent = (hits, total) => (100 * hits / total).toFixed(2) + "%"
  drawOverview()

  function drawOverview() {
    const sizes = [
      ["geocodelm", 7231140781],
      ["Tachyon", 10794213170],
      ["Capillary", 15720372880],
      ["Photon", 106907115315],
    ]
    const smaller = bytes => Math.round(100 * (1 - sizes[0][1] / bytes))
    document.getElementById("overview").insertAdjacentHTML("afterbegin", `
    <figure id="disk-space" class="disk" aria-labelledby="disk-title">
      <figcaption>
        <h2 id="disk-title">${smaller(sizes[1][1])}%–${smaller(sizes.at(-1)[1])}% smaller</h2>
        <p>We counted <strong>all ${(sizes[0][1] / 1e9).toFixed(2)} GB</strong> in our R2 bucket, including the offline download. The other bars show local indexes built from the same worldwide address data.</p>
        <a href="benchmarks.html#resources">What’s included →</a>
      </figcaption>
      <ul aria-label="Total geocodelm storage on R2 and local index sizes for the other engines">
        ${sizes.map(([name, bytes]) => `<li>
          <span>${name}</span>
          <i aria-hidden="true" style="width:${100 * bytes / sizes.at(-1)[1]}%"></i>
          <strong>${(bytes / 1e9).toFixed(2)} GB</strong>
        </li>`).join("")}
      </ul>
    </figure>
    <figure class="deployment" id="on-demand">
      <figcaption>
        <h2>On demand</h2>
        <p>We ran 10,363 lookups over HTTPS using the public Node reader. The median search in either direction fetched <strong>20 KB in one request</strong>.</p>
        <a href="https://github.com/CyrusNuevoDia/geocodelm/blob/main/evals/streets/RESULTS.md#deployed-geocoding">Reproduce the test ↗</a>
      </figcaption>
      <div>
        <table class="data">
          <caption>geocodelm over HTTPS</caption>
          <thead><tr><th scope="col">Lookup</th><th scope="col">Median</th><th scope="col">p95</th><th scope="col">Correct</th></tr></thead>
          <tbody>
            <tr><th scope="row">Address → GPS</th><td>34 ms</td><td>200 ms</td><td>99.04%</td></tr>
            <tr><th scope="row">GPS → Address</th><td>35 ms</td><td>119 ms</td><td>99.55%</td></tr>
          </tbody>
        </table>
        <p class="fine">We reused connections and checked the first result for the right house number within 100 m. In a separate test with new connections, medians rose to 172 ms for text and 173 ms for GPS.</p>
      </div>
    </figure>
    <div class="plot-header">
      <h2 id="plot-title">Local speed vs. accuracy</h2>
      <div class="switch" role="group" aria-label="Benchmark metric">
        <button value="both" aria-pressed="true">Composite</button>
        <button value="address" aria-pressed="false">Text</button>
        <button value="gps" aria-pressed="false">GPS</button>
      </div>
    </div>
    <p class="fine">We ran four servers on the same Mac with local data. Geocodelm used its preloaded offline index, so these times exclude R2 requests.</p>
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
    `)
    // Scheduled p95 in milliseconds on macOS, text at 200/s and GPS at 100/s.
    const [geo, capillary, tachyon, photon] = tests.matched.rows
    const series = [
      [geo, "#d94a12", [2.949, 3.507458]],
      [capillary, "#8451a1", [29.286292, 5.146167]],
      [tachyon, "#1766ae", [9.911875, 6.050333]],
      [photon, "#9a6800", [28.379333, 7.058916]],
    ]
    const notes = {
      both: "Composite gives text and GPS equal weight. We average their accuracy scores and their p95 response times separately.",
      address: "Accuracy covers 4,363 full addresses. We measured p95 response time separately with a mix of 36,000 text searches at 200 per second.",
      gps: "We ran 6,000 GPS lookups at 100 per second. Geocodelm and Capillary tied with 5,973 correct first results.",
    }
    const controls = document.querySelectorAll("#overview button")
    function render(mode) {
      for (const button of controls) button.setAttribute("aria-pressed", String(button.value === mode))
      document.getElementById("plot-note").textContent = notes[mode]
      const combine = ([text, gps]) => mode === "both" ? (text + gps) / 2 : mode === "gps" ? gps : text
      const slowest = Math.max(...series.map(([, , times]) => combine(times)))
      const ticks = [2]
      while (ticks.at(-1) < slowest) ticks.push(ticks.at(-1) * 2)
      const x = ms => 100 * Math.log2(ms / ticks[0]) / (ticks.length - 1)
      const floor = mode === "gps" ? 98.5 : mode === "both" ? 98 : 97
      const y = score => 100 * (score - floor) / (100 - floor)
      let plot = ticks.map(ms => `<div class="grid-x" style="left:${x(ms)}%"><span>${ms}</span></div>`).join("")
      for (let score = floor; score <= 100; score += 0.5)
        plot += `<div class="grid-y" style="bottom:${y(score)}%"><span>${score}%</span></div>`
      document.querySelector("#series tbody").innerHTML = series.map(([row, color, times]) => {
        const score = combine([row.address[0] / publicQueries.address, row.gps[0] / publicQueries.gps]) * 100
        const ms = combine(times)
        const title = `${row.name} · ${score.toFixed(2)}% · ${ms.toFixed(2)} ms`
        plot += `<i class="marker" title="${title}" style="--series:${color};left:${x(ms)}%;bottom:${y(score)}%">${row === geo ? `<b>${row.name}</b>` : ""}</i>`
        return `<tr style="--series:${color}"><th scope="row"><i class="marker"></i>${row.name}</th><td>${score.toFixed(2)}%</td><td>${ms.toFixed(2)} ms</td></tr>`
      }).join("")
      document.querySelector(".plane").innerHTML = plot
    }
    for (const button of controls) button.onclick = () => render(button.value)
    render("both")
  }
  const chart = document.getElementById("house-chart")
  if (!chart) return
  const resources = document.getElementById("resources")
  if (location.hash === "#resources") resources.open = true
  document.querySelector("#disk-space a").onclick = () => { resources.open = true }
  const snapshot = document.getElementById("snapshot")
  const details = document.getElementById("house-counts")
  chart.innerHTML = `
    <div class="switch" role="group" aria-label="Query direction">
      <button value="address">Address → GPS</button>
      <button value="gps">GPS → Address</button>
    </div>
    <table>
      <caption aria-live="polite"></caption>
      <thead><tr><th scope="col">Geocoder</th><th scope="col">Misses <span>· fewer is better</span></th><th scope="col">Correct</th></tr></thead>
      <tbody></tbody>
    </table>`
  const buttons = chart.querySelectorAll("button")
  let direction = location.hash === "#gps" ? "gps" : "address"

  function draw() {
    const { totals, rows, note, method } = tests[snapshot?.value ?? "matched"]
    const gps = direction === "gps"
    const total = totals[direction]
    const count = format(total) + (gps ? " GPS points" : " addresses")
    const mostMisses = Math.max(...rows.map(row => total - row[direction][0]))
    chart.style.setProperty("--miss-width", format(mostMisses).length + "ch")
    for (const button of buttons) button.setAttribute("aria-pressed", button.value === direction)
    chart.querySelector("caption").textContent = "First result · " + count
    chart.querySelector("tbody").innerHTML = rows.map(row => {
      const [hits] = row[direction]
      const misses = total - hits
      return `<tr>
        <th scope="row">${row.name}</th>
        <td><div class="bar"><i style="width:${100 * misses / mostMisses}%"></i>${format(misses)}</div></td>
        <td>${percent(hits, total)}</td>
      </tr>`
    }).join("")
    if (details) {
      details.querySelector("caption").textContent = "Correct results out of " + count
      details.querySelector("tbody").innerHTML = rows.map(row => {
        const [first, five] = row[direction]
        return `<tr><th scope="row">${row.name} <small>${row.version}</small></th><td>${format(first)}</td><td>${format(five)}</td></tr>`
      }).join("")
      document.getElementById("comparison-note").textContent = note
      document.getElementById("method").textContent = method
    }
  }
  for (const button of buttons) button.onclick = () => {
    direction = button.value
    draw()
  }
  if (snapshot) snapshot.onchange = draw
  draw()
})()
