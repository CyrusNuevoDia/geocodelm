// The two lengths delimit the core and sights. Postcodes occupy the rest.
export function assemble(header, parts, tables, sights, postal) {
  const meta = { ...header, tables: tables.map(t => t[0]) }
  const core = Buffer.concat([Buffer.from(JSON.stringify(meta) + "\n"), ...parts, ...tables.map(t => t[1])])
  const lengths = Buffer.alloc(8)
  lengths.writeUInt32LE(core.length)
  lengths.writeUInt32LE(sights.length, 4)
  return Buffer.concat([lengths, core, sights, postal])
}
