// The exact objects the page's two packages return.
const f = await (await import("../../forward/table/2mb/dist/index.js")).open(), r = await (await import("../../data/page/reverse/index.js")).open()
for (const q of ["San Fransisco CA", "Singapore", "Monaco", "Vatican City", ""]) console.log(q, JSON.stringify(f.forward(q)))
for (const [a, b] of [[35.6595, 139.7005], [1.29, 103.85], [43.7384, 7.4246], [0, -140], [23.4, 11.2]]) console.log(a, b, JSON.stringify(r.reverse(a, b)))
