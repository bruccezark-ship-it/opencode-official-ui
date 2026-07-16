import { copyFileSync, mkdirSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { $ } from "bun"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const outfile = join(root, "bundle", "cli.mjs")
const publicOut = join(root, "..", "app", "public", "deploy-cli", "cli.mjs")

await $`bun build ${join(root, "src", "cli-bundle.ts")} --outfile ${outfile} --target node --format esm --minify --external playwright-core --external electron --external chromium-bidi --external ssh2 --external ssh2-sftp-client --external cpu-features --external typescript`

if (!existsSync(outfile)) {
  throw new Error(`bundle missing: ${outfile}`)
}

mkdirSync(dirname(publicOut), { recursive: true })
copyFileSync(outfile, publicOut)
console.log(`deploy CLI bundle → ${outfile}`)
console.log(`copied for UI → ${publicOut}`)
