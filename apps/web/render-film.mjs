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
  const requests = [], errors = []
  page.on("pageerror", error => errors.push(error))
  // Hold the first map response for the opening shot. Let the app do its own loading and lookups.
  const gate = Promise.withResolvers()
  await page.route("**/reverse-map.bin", async route => {
    await gate.promise
    await route.continue()
  })
  await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "domcontentloaded" })
  const art = await readFile("apps/web/mascot.svg", "utf8")
  await page.evaluate(async art => {
    await document.fonts.ready
    const $ = selector => document.querySelector(selector)
    // Use the launch page itself as the set, with the real form and SDK attached.
    $(".pip").innerHTML = art
    $(".hero").insertAdjacentHTML("beforeend", '<div id="tag">Offline geocoding for JavaScript</div><div id="call">bun add @geocodelm/reverse</div>')
    document.body.insertAdjacentHTML("beforeend", `
      <div id="stage">
        <div id="headline"></div>
        <div id="connection">
          <svg viewBox="0 0 48 48" width="34" height="34" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round">
            <path d="M4 17Q24 0 44 17M11 25Q24 13 37 25M18 32Q24 26 30 32M24 39v1"/>
            <path id="slash" d="M5 4L43 44" stroke="#ff753e" stroke-width="6"/>
          </svg>
          <span></span>
        </div>
        <div id="demo"></div>
        <svg id="cursor" width="50" height="55" viewBox="0 0 50 55"><path d="M4 3L43 31L25 33L15 50Z" fill="#ff6d31" stroke="#0c3032" stroke-width="4" stroke-linejoin="round"/></svg>
      </div>
      <div id="wipe"></div>`)
    $("#demo").append($(".lookup"))
    $("h1").innerHTML="<div>Geocoding,</div><div>even offline.</div>"
    $(".pitch p").remove()
    $(".actions").remove()
    $(".links").remove()
    $("main").remove()
    $("footer").remove()
    document.head.insertAdjacentHTML("beforeend", `<style>
      body{overflow:hidden}
      .hero{height:720px}
      .brand{font-size:45px}
      .wrap{width:87%}
      nav{height:auto;position:absolute;left:6.5%;top:130px}
      .pitch{top:222px}
      .pip{width:470px;left:54%;bottom:36px}
      .pip svg{display:block;width:100%}
      .route{top:14%}
      #tag,#call{position:absolute;left:6.5%;top:454px;font-size:30px;font-weight:580}
      #call{top:434px;font:26px var(--mono);background:var(--ink);padding:18px 24px;border-radius:14px;color:var(--paper)}
      #stage,#wipe{position:fixed;inset:0}
      #stage{background:#cdeef5 url(world.png) center/cover no-repeat;background-blend-mode:soft-light}
      #stage::after{content:"";position:absolute;inset:0;background:linear-gradient(#fffbef44,#fffbef11);z-index:-1}
      #headline{position:absolute;left:0;width:100%;text-align:center;top:54px;font-size:64px;line-height:1;font-weight:800}
      #connection{position:absolute;bottom:33px;left:50%;transform:translateX(-50%);background:var(--ink);border-radius:40px;color:var(--paper);font-size:26px;padding:10px 24px;display:flex;align-items:center;gap:12px;font-weight:630}
      #demo{width:614px;position:absolute;top:365px;left:50%;transform:translate(-50%,-50%) scale(1.39)}
      .lookup{padding:24px 29px}
      .base{font-size:21px}
      .field{margin:14px 0}
      #point{font-size:24px;padding:14px 16px}
      .examples{font-size:18px;gap:21px}
      #result{padding-top:15px;margin-top:17px}
      #point:focus-visible{outline:none}
      .field:focus-within{box-shadow:0 0 0 3px #38a491}
      #result strong{font-size:30px;line-height:1.12}
      #result{transform-origin:left center}
      #result div{min-width:0}
      #result img{flex:none}
      #result small{font-size:21px}
      #cursor{position:absolute;transform-origin:0 0}
      #wipe{background:var(--orange)}
      nav,.pip,.route,h1 div,#tag,#call,#stage{will-change:transform}
    </style>`)
    await Promise.all(["alps.webp","world.png","pin.svg"].map(src => {
      const img = new Image()
      img.src = src
      return img.decode()
    }))
    document.getAnimations().forEach(a => a.pause())
    window.draw = (t, count) => {
      const ramp = (start, duration) => Math.max(0, Math.min(1, (t - start) / duration))
      const ease = x => x*x*(3-2*x)
      const smooth = (start,duration) => ease(ramp(start,duration))
      const pop = (start,duration) => {
        const x = ramp(start,duration)-1
        return 1 + 2.5*x*x*x + 1.5*x*x
      }
      const lift = (selector, start, travel=50) => {
        const n = $(selector)
        n.style.opacity = ramp(start,.24)
        n.style.transform = 'translateY(' + travel*(1-pop(start,.48)) + 'px)'
      }
      document.getAnimations().forEach(a => { a.currentTime = t*1000 })
      const end = t >= 19.5
      $("#stage").hidden = t < 3.25 || end
      $("#wipe").style.clipPath = 'circle(' + 90 * Math.max(
        smooth(2.89,.36)-smooth(3.25,.4), smooth(19.14,.36)-smooth(19.5,.4)
      ) + '% at 50% 50%)'
      if (t < 3.25 || end) {
        const start = end ? 19.45 : 0
        $(".pip").style.transform = 'translateY(' + (-35*Math.sin(Math.PI*ramp(start+.04,.55))) + 'px) rotate(' + 4*Math.sin((t-start)*3)*Math.exp(-(t-start)) + 'deg)'
        $(".route path").style.clipPath = 'inset(' + 100*(1-smooth(start+.28,.88)) + '% 0 0)'
        $(".route image").style.opacity = ramp(start+1,.2)
        $("h1").hidden = end
        $("nav").style.top = end ? '228px' : '130px'
        $(".brand").style.fontSize = end ? '77px' : '45px'
        $("#tag").textContent = end ? "Offline geocoding for JavaScript" : "From GPS to place names."
        $("#tag").style.top = end ? '337px' : '454px'
        $("#call").hidden = !end
        lift("h1 div:first-child", -.18)
        lift("h1 div:last-child", .12)
        lift("#tag", start+.45)
        lift("#call", start+.8)
        return
      }
      const offline = !navigator.onLine
      $("#slash").style.opacity = +offline
      $("#connection span").textContent = offline ? 'Browser offline  ·  ' + count + ' network requests' : 'Browser online'
      const scene = t < 6 ? [3.25,"Load the map once."] : t < 8 ? [6,"Disconnect."] :
        t < 11.4 ? [8,"Enter a GPS point."] : t < 14.6 ? [11.4,"Get the place and time zone."] :
        t < 16.6 ? [14.6,"Try another point."] : [16.6,"Still offline."]
      $("#headline").textContent = scene[1]
      lift("#headline",scene[0],22)
      const bump = Math.sin(Math.PI*ramp(6.6,.48))
      $("#connection").style.transform = 'translateX(-50%) scale(' + (1+.14*bump) + ')'
      const focus = (smooth(10.95,.6)-smooth(14.32,.42)) + smooth(16.05,.65)
      $("#demo").style.transform = 'translate(-50%,-50%) scale(' + (1.39+.075*focus) + ')'
      $("#result strong").style.fontSize = t < 16 ? "30px" : "25px"
      const reveal = Math.max(...[4.2,10.9,16].map(at => Math.sin(Math.PI*ramp(at,.42))))
      $("#result img").style.transform = 'translateY(' + -14*reveal + 'px) rotate(' + 9*reveal + 'deg)'
      const cursor = $("#cursor")
      cursor.style.display = t < 9.85 || (t > 11.45 && t < 14.6) || t > 16.65 ? "none" : "block"
      const target = $(t < 13 ? '.field button' : '[data-point^="37."]')
      const box = target.getBoundingClientRect()
      const hit = t < 13 ? 10.9 : 16
      const glide = smooth(hit-1,.82)
      cursor.style.left = (1120 + (box.left + box.width*.55 - 1120)*glide) + 'px'
      cursor.style.top = (570 + (box.top + box.height*.52 - 570)*glide) + 'px'
      cursor.style.transform = 'scale(' + (1-.25*Math.sin(Math.PI*ramp(hit-.1,.25))) + ')'
      cursor.style.opacity = 1-smooth(hit+.18,.32)
    }
  }, art)
  const encoder = preview ? null : spawn("ffmpeg", [
    "-y","-loglevel","error","-f","image2pipe","-vcodec","mjpeg","-framerate",String(FPS),"-i","-",
    "-i",process.argv[2] ?? "apps/web/launch.mp4","-map","0:v","-map","1:a","-c:v","libx264",
    "-crf","17","-preset","fast","-pix_fmt","yuv420p","-movflags","+faststart",...(process.argv[2] ? ["-c:a","aac","-b:a","192k"] : ["-c:a","copy"]),"-t","24",out+"/film.mp4",
  ], { stdio:["pipe","inherit","inherit"] })
  const done = encoder && once(encoder, "close")
  page.on("close", () => encoder?.stdin.end())
  const point = page.locator("#point")
  const query = "48.8566, 2.3522"
  for (let frame=0; frame<24*FPS; frame++) {
    if (frame === 126) {
      gate.resolve()
      await page.getByText("Asia/Tokyo").waitFor()
    }
    if (frame === 198) {
      await page.context().setOffline(true)
      await page.waitForFunction(() => !navigator.onLine)
      page.on("request", request => requests.push(request.url()))
    }
    if (frame >= 246 && frame < 246 + query.length*4 && (frame-246)%4 === 0)
      await point.fill(query.slice(0,1+(frame-246)/4))
    if (frame === 327) {
      await page.locator(".field button").click()
      await page.getByText("Europe/Paris").waitFor()
    }
    if (frame === 480) {
      await page.locator('[data-point^="37."]').click()
      await page.getByText("America/Los_Angeles").waitFor()
    }
    if (preview && ![62,111,150,210,300,354,470,530,648].includes(frame)) continue
    await page.evaluate(([t,count]) => window.draw(t,count), [frame/FPS, requests.length])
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
  console.log("Verified Paris and San Francisco in offline Chromium with zero requests")
} finally {
  await browser.close()
  server.close()
}
