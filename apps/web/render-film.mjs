// Run after just site. See apps/README.md for the audio source and prerequisites.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { launch } from "./browser.mjs"
import { serve } from "./serve.ts"

const out = "datasets/launch"
await mkdir(out, { recursive: true })
const preview = process.argv.includes("--preview")
const browser = await launch()
const server = serve(0)
const FPS = 30
try {
  await once(server, "listening")
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 })
  const errors = [], requests = []
  page.on("pageerror", error => errors.push(error))
  await page.goto("http://127.0.0.1:" + server.address().port)
  await page.locator(".lookup[data-ready=true]").waitFor()
  const art = await readFile("apps/web/mascot.svg", "utf8")
  const film = await readFile("apps/web/film.html", "utf8")
  await page.evaluate(async ({ art, film }) => {
    const sdk = await import("./geocodelm.js")
    sdk.setOffline(false)
    await sdk.preload({ countries: ["CA", "GB", "JP"], router: true, reverse: true })
    sdk.setOffline(true)
    for (const selector of ["main", "footer", ".pitch", ".links"]) document.querySelector(selector).remove()
    document.querySelector(".pip").innerHTML = art
    document.querySelector(".hero").insertAdjacentHTML("beforeend",
      '<div id="tag">Free offline geocoding.</div><div id="call">npm install @geocodelm/reverse</div>')
    document.body.insertAdjacentHTML("beforeend", film)
    await Promise.all(["alps.webp", "world.png", "pin.svg"].map(src => {
      const image = new Image()
      image.src = src
      return image.decode()
    }))
    await document.fonts.ready
  }, { art, film })

  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  page.on("request", request => requests.push(request.url()))
  const results = await page.evaluate(async () => {
    const sdk = await import("./geocodelm.js")
    const gps = [48.8584, 2.2945]
    const city = await sdk.reverseGeocode(...gps)
    const [toronto, london, tokyo, town] = await sdk.geocodeBatch([
      { text: "Toronto", options: { country: "CA" } },
      { text: "London", options: { country: "GB" } },
      { text: "Tokyo", options: { country: "JP" } },
      { text: "Banff", options: { country: "CA" } },
    ])
    return { gps, city, contacts: [toronto, london, tokyo], town, blocked: sdk.getNetworkStats().blocked }
  })
  const { city, contacts, town, blocked } = results
  assert.equal(city.name, "Paris")
  assert.deepEqual(contacts.map(place => place.timezone), ["America/Toronto", "Europe/London", "Asia/Tokyo"])
  assert.equal(town.name, "Banff")
  assert.ok(Math.abs(town.lat - 51.18) < .01 && Math.abs(town.lng + 115.56) < .01)
  assert.equal(blocked, 0)
  console.log(city.formatted, contacts.map(hit => hit.timezone), town.formatted, town.lat, town.lng)

  await page.evaluate(({ gps, city, contacts, town }) => {
    const $ = selector => document.querySelector(selector)
    const country = new Intl.DisplayNames(["en"], {type: "region"})
    $("#gps").textContent = gps.join(", ")
    $("#resultCity div").textContent = city.name
    $("#resultCity small").textContent = country.of(city.country)
    $("#townCard span").textContent = town.name + ", " + country.of(town.country)
    $("#coordinates b").textContent = town.lat.toFixed(4)
    $("#coordinates b:last-child").textContent = town.lng.toFixed(4)
    for (const [i, place] of contacts.entries()) {
      const name = ["Maya", "Alex", "Ren"][i]
      const color = ["#ffac77", "#ffdb7d", "#91d8c3"][i]
      $("#records").insertAdjacentHTML("beforeend", `
        <div class="record">
          <span class="contact"><i style="background:${color}">${name[0]}</i>${name}</span>
          <span>${place.name}</span>
          <span class="zone">
            <svg viewBox="0 0 44 44" stroke="currentColor" stroke-width="3.5" fill="none" stroke-linecap="round">
              <circle cx="22" cy="22" r="19"/><path d="M22 10V22L31 27"/>
            </svg>${place.timezone}
          </span>
        </div>`)
    }
    const animations = document.getAnimations()
    for (const animation of animations) animation.pause()
    window.draw = t => {
      const ramp = (start, duration) => Math.max(0, Math.min(1, (t - start) / duration))
      const smooth = (start, duration) => {
        const x = ramp(start, duration)
        return x*x*(3-2*x)
      }
      const pop = (start, duration = .48) => {
        const x = ramp(start,duration)-1
        return 1 + 2.5*x*x*x + 1.5*x*x
      }
      const lift = (selector, start, distance = 55) => {
        const el = typeof selector === "string" ? $(selector) : selector
        el.style.opacity = ramp(start, .2)
        el.style.transform = `translateY(${distance*(1-pop(start))}px)`
      }
      const crm = 7.5, townStart = 11.5, runtime = 15.5, end = 20
      $("#film").hidden = t >= end
      $("#photos").hidden = t >= crm
      $("#crm").hidden = t < crm || t >= townStart
      $("#town").hidden = t < townStart || t >= runtime
      $("#runtime").hidden = t < runtime
      const edge = Math.max(...[crm, townStart, runtime, end].map(at => smooth(at-.25,.25) - smooth(at,.27)))
      $("#wipe").style.clipPath = `circle(${80*edge}% at 50% 50%)`
      if (t >= end) {
        const elapsed = t - end
        for (const animation of animations) animation.currentTime = elapsed*1000
        $(".pip").style.transform = `translateY(${-33*Math.sin(Math.PI*ramp(end,.55))}px) rotate(${5*Math.sin(elapsed*4)*Math.exp(-elapsed)}deg)`
        $(".route path").style.clipPath = `inset(${100*(1-smooth(end+.2,.86))}% 0 0)`
        $(".route image").style.opacity = ramp(end+1,.2)
        lift("#tag", end+.22)
        lift("#call", end+.54)
        return
      }
      lift("#offline", 3.26)
      const trail = $(".trail")
      trail.style.width = t < 3 ? "176px" : "197px"
      trail.style.opacity = t < crm || t >= townStart ? 1 : 0
      trail.style.clipPath = `inset(0 ${100*(1-smooth(t<3 ? .3 : t<townStart ? 3.5 : townStart+.55,.55))}% 0 0)`
      if (t < crm) {
        const swap = smooth(2.9, .43)
        $("#question").style.opacity = 1-smooth(2.8,.3)
        $("#question").style.transform = `translateY(${-55*swap}px)`
        lift("#answer", 3.13)
        $("#photo").style.transform = `rotate(${-5 + 2*Math.sin(t*.95)}deg) scale(${.94+.06*pop(-.05)+.04*swap})`
        $("#birds").style.transform = `translate(${t*7}px,${-t*3}px)`
        $("#bill").style.transform = `translateY(${25*(1-pop(0))-570*swap}px) rotate(${4-15*swap}deg)`
        $("#bill").style.opacity = 1-smooth(2.84,.28)
        $("#requests").textContent = Math.round(100000*smooth(0,1.85)).toLocaleString("en") + " requests"
        $("#bill strong").style.transform = `scale(${1+1.3*(1-pop(1.97,.32))})`
        $("#bill strong").style.opacity = ramp(1.97,.11)
        lift("#resultCity", 3.87)
        $("#resultCity img").style.transform = `translateY(${-12*Math.sin((t-4)*3)}px) scale(${pop(3.85)})`
        lift("#resultCity small", 4.18, 22)
        $("#free").style.opacity = ramp(4.78,.12)
        $("#free").style.transform = `scale(${1+.55*(1-pop(4.78,.32))})`
      } else if (t < townStart) {
        lift("#crm h2", crm-.15)
        lift("#records", crm)
        document.querySelectorAll(".zone").forEach((el,i) => lift(el,crm+.62+i*.51,38))
      } else if (t < runtime) {
        lift("#town h2", townStart-.15)
        lift("#townCard", townStart)
        $("#townCard div").style.backgroundSize = (140+(t-townStart)*4) + "% auto"
        lift("#coordinates", townStart+.82)
        lift("#coordinates b", townStart+1.03, 22)
        lift("#coordinates b:last-child", townStart+1.37, 22)
      } else {
        lift("#runtime h2", runtime-.14)
        lift("#device", runtime+.16)
        lift("#runtime em", runtime+.72)
        lift("#cloud", runtime+1.06)
        $("#marker").style.transform = `translateY(${-12*Math.sin(3*(t-runtime))}px)`
        $("#code").style.strokeDasharray = 130
        $("#code").style.strokeDashoffset = 130*(1-smooth(runtime+1.29,.52))
      }
    }
  }, results)
  const encoder = preview ? null : spawn("ffmpeg", [
    "-y","-loglevel","error","-f","image2pipe","-vcodec","mjpeg","-framerate",String(FPS),"-i","-",
    "-i",process.argv[2] ?? "apps/web/launch.mp4","-map","0:v","-map","1:a","-c:v","libx264",
    "-crf","17","-preset","fast","-pix_fmt","yuv420p","-movflags","+faststart",...(process.argv[2] ? ["-c:a","aac","-b:a","192k"] : ["-c:a","copy"]),"-t","24",out+"/film.mp4",
  ], { stdio:["pipe","inherit","inherit"] })
  const done = encoder && once(encoder, "close")
  page.on("close", () => encoder?.stdin.end())
  const stills = [0, 40, 79, 108, 146, 158, 250, 313, 365, 436, 493, 562, 656]
  for (let frame = 0; frame < 24*FPS; frame++) {
    if (preview && !stills.includes(frame)) continue
    await page.evaluate(t => window.draw(t), frame/FPS)
    const jpg = await page.screenshot({ type: "jpeg", quality: 96 })
    if (preview) await writeFile(out+"/shot-"+frame+".jpg",jpg)
    else if (!encoder.stdin.write(jpg)) await once(encoder.stdin,"drain")
    if (frame % 90 === 0) console.log("Rendered", frame/FPS, "seconds")
  }
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
  if (encoder) {
    encoder.stdin.end()
    assert.equal((await done)[0],0)
  }
  console.log("Verified all five lookups in offline Chromium with zero requests")
} finally {
  await browser.close()
  server.close()
}
