// node reverse/final/build/spots.mjs <package folder>...   Places that were wrong once, and small countries, to read by eye.
import { resolve } from "node:path"

const spots = {
  "Perth, centre": [-31.9523, 115.8613], "Sydney, centre": [-33.8688, 151.2093], "Kyoto, Arashiyama": [35.0094, 135.6668], "Kyoto, Nishikyo": [34.985, 135.69],
  "Tokyo, Shibuya": [35.6595, 139.7005], "Shanghai, Pudong": [31.2304, 121.5], "Toronto": [43.6532, -79.3832], "Yellowknife": [62.454, -114.3718],
  "Vatican, St Peter's": [41.9022, 12.4533], "Monaco": [43.7384, 7.4246], "San Marino": [43.9367, 12.4464], "Vaduz": [47.141, 9.5215], "Gibraltar": [36.1408, -5.3536],
  "Andorra la Vella": [42.5063, 1.5218], "Valletta": [35.8989, 14.5146], "Macau": [22.1987, 113.5439], "Nauru": [-0.5477, 166.9209], "Funafuti": [-8.5211, 179.1983],
  "Dublin, centre": [53.3498, -6.2603], "Outback, WA": [-25.0, 125.0], "Lake Baikal": [53.5, 108.0], "Sahara": [23.0, 10.0],
  "Bogotá": [4.6097, -74.0817], "Mexico City, Coyoacán": [19.3467, -99.1617], "Port-au-Prince": [18.5392, -72.335], "Karachi": [24.8607, 67.0011], "Greenland, ice": [76.5, -40.0], "Hudson Bay, Quebec shore": [55.1, -77.4],
}
for (const dir of process.argv.slice(2)) {
  const { reverse } = await (await import(resolve(dir, "dist/index.js"))).open()
  console.log(`\n${dir}`)
  for (const [name, [lat, lng]] of Object.entries(spots)) {
    const hit = reverse(lat, lng)
    console.log(`  ${name.padEnd(22)}${hit ? `${hit.name}, ${hit.region}, ${hit.country} (${hit.match})` : "nothing"}`)
  }
}
