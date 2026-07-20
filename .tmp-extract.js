const fs = require("fs")
function extract(path, startRe, endRe) {
  const lines = fs.readFileSync(path, "utf8").split(/\r?\n/)
  let start = -1, end = -1
  for (let i = 0; i < lines.length; i++) {
    if (start < 0 && startRe.test(lines[i])) start = i
    if (start >= 0 && endRe.test(lines[i]) && i > start + 5) { end = i; break }
  }
  return start >= 0 ? lines.slice(start, end >= 0 ? end : undefined).join("\n") : ""
}
const cur = "D:/opencodeofficial_UI/packages/app/src/pages/session/workspace-preview-content.tsx"
const ref = "D:/shangwang_ui/packages/app/src/pages/session/workspace-preview-content.tsx"
const a = extract(cur, /const enterSelectMode/, /const applyElementSelection|const chooseLayer|const jumpTo/)
const b = extract(ref, /const enterSelectMode/, /const applyElementSelection|const chooseLayer|const jumpTo/)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-enter-cur.txt", a)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-enter-ref.txt", b)
const c = extract(cur, /const applyElementSelection/, /const chooseLayer/)
const d = extract(ref, /const applyElementSelection/, /const chooseLayer/)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-apply-cur.txt", c)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-apply-ref.txt", d)
console.log("enter equal", a === b, "len", a.length, b.length)
console.log("apply equal", c === d, "len", c.length, d.length)
