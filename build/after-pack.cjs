// electron-builder afterPack hook (macOS only).
//
// The packaged main executable is Electron's prebuilt binary, renamed, so it carries the same Mach-O
// LC_UUID as every other app built on this Electron version, including node_modules/electron's
// Electron.app used by `npm run dev`. macOS local network privacy keys apps by that UUID (Apple TN3179),
// so the two collide: granting "bs-sql" Local Network access doesn't take and connections fail with
// EHOSTUNREACH. Give the executable its own stable UUID (derived from the appId), then ad-hoc re-sign,
// since patching the binary invalidates its signature. A real signing identity, if configured,
// re-signs after this hook anyway.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const LC_UUID = 0x1b
const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe

function patchThin(buf, off, uuid) {
  if (buf.readUInt32LE(off) !== MH_MAGIC_64) throw new Error('not a 64-bit Mach-O slice')
  const ncmds = buf.readUInt32LE(off + 16)
  let p = off + 32 // sizeof(mach_header_64)
  for (let i = 0; i < ncmds; i++) {
    const cmd = buf.readUInt32LE(p)
    const size = buf.readUInt32LE(p + 4)
    if (cmd === LC_UUID) {
      uuid.copy(buf, p + 8)
      return
    }
    p += size
  }
  throw new Error('no LC_UUID load command found')
}

function patchUuid(file, seed) {
  const buf = fs.readFileSync(file)
  const base = crypto.createHash('sha256').update(seed).digest()
  if (buf.readUInt32BE(0) === FAT_MAGIC) {
    const n = buf.readUInt32BE(4)
    for (let i = 0; i < n; i++) {
      const cputype = buf.readUInt32BE(8 + i * 20)
      const offset = buf.readUInt32BE(8 + i * 20 + 8)
      patchThin(buf, offset, makeUuid(base, cputype))
    }
  } else {
    patchThin(buf, 0, makeUuid(base, 0))
  }
  fs.writeFileSync(file, buf)
}

/** Name-based (v5-style) UUID bytes, distinct per architecture slice. */
function makeUuid(base, salt) {
  const u = crypto.createHash('sha256').update(base).update(String(salt)).digest().subarray(0, 16)
  u[6] = (u[6] & 0x0f) | 0x50
  u[8] = (u[8] & 0x3f) | 0x80
  return Buffer.from(u)
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const name = context.packager.appInfo.productFilename
  const appPath = path.join(context.appOutDir, `${name}.app`)
  const exe = path.join(appPath, 'Contents', 'MacOS', name)
  patchUuid(exe, context.packager.appInfo.id)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  console.log(`  • afterPack: gave ${name} a unique Mach-O UUID and re-signed (ad-hoc)`)
}
