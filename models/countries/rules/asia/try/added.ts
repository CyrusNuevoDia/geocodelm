// node models/countries/rules/asia/try/added.ts: how many Chinese tuning searches name a place that build/extra.ts got after tuning misses were read (16:20)? Totals only.
import { largeRows, tuningRows } from "./rows.ts"
const ADDED = "开州 彬州 华州 陵城 滦州 铜官 陕州 郧阳 梅县 横州 三沙 兰州新区 红寺堡 沈北新 浑江 新吴 梁溪 龙港 三元 蓟州 观山湖 贵安新区 龙泉驿 铜山 阿拉山口 霍尔果斯 阿拉尔 五家渠 石河子 图木舒克 敦煌".split(" ")
const rows = [...tuningRows(["CN"]).filter((r) => r.test === "regional"), ...largeRows()].filter((r) => r.country === "CN")
const named = rows.filter((r) => ADDED.some((n) => r.query.includes(n)))
console.log(`${named.length} of ${rows.length} searches, by test: ${JSON.stringify(Object.fromEntries(Map.groupBy(named, (r) => r.test).entries().map(([k, v]) => [k, v.length])))}`)
