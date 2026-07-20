import fs from "fs"
function extract(path, startRe, endRe) {
  const lines = fs.readFileSync(path, "utf8").split(/\r?\n/)
  let start = -1, end = -1
  for (let i = 0; i < lines.length; i++) {
    if (start < 0 && startRe.test(lines[i])) start = i
    if (start >= 0 && endRe.test(lines[i]) && i > start + 5) { end = i; break }
  }
  return start >= 0 ? lines.slice(start, end >= 0 ? end : undefined).join("\n") : "NOT FOUND"
}
const cur = "D:/opencodeofficial_UI/packages/app/src/pages/session/workspace-preview-content.tsx"
const ref = "D:/shangwang_ui/packages/app/src/pages/session/workspace-preview-content.tsx"
const a = extract(cur, /const enterSelectMode/, /const applyElementSelection|const chooseLayer/)
const b = extract(ref, /const enterSelectMode/, /const applyElementSelection|const chooseLayer/)
const c = extract(cur, /const applyElementSelection/, /const chooseLayer/)
const d = extract(ref, /const applyElementSelection/, /const chooseLayer/)
const e = extract(cur, /const showPreviewSelectError/, /const \[pickFromLayers/)
const f = extract(ref, /const showPreviewSelectError/, /const \[pickFromLayers/)
const g = extract(cur, /const deployPreviewSelect/, /const enterSelectMode|const exitSelectMode|const reloadPreviewFrame/)
const h = extract(ref, /const deployPreviewSelect/, /const enterSelectMode|const exitSelectMode|const reloadPreviewFrame/)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-enter-cur.txt", a)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-enter-ref.txt", b)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-apply-cur.txt", c)
fs.writeFileSync("D:/opencodeofficial_UI/.tmp-apply-ref.txt", d)
console.log("showError equal", e === f)
console.log("deploy equal", g === h, g.length, h.length)
console.log("enter equal", a === b, a.length, b.length)
console.log("apply equal", c === d, c.length, d.length)
if (a !== b) {
  const al = a.split("\n"), bl = b.split("\n")
  for (let i = 0; i < Math.max(al.length, bl.length); i++) {
    if (al[i] !== bl[i]) { console.log("enter diff at", i+1, "\nCUR:", al[i], "\nREF:", bl[i]); break }
  }
}
if (c !== d) {
  const al = c.split("\n"), bl = d.split("\n")
  for (let i = 0; i < Math.max(al.length, bl.length); i++) {
    if (al[i] !== bl[i]) { console.log("apply diff at", i+1, "\nCUR:", al[i], "\nREF:", bl[i]); break }
  }
}
if (g !== h) {
  const al = g.split("\n"), bl = h.split("\n")
  for (let i = 0; i < Math.max(al.length, bl.length); i++) {
    if (al[i] !== bl[i]) { console.log("deploy diff at", i+1, "\nCUR:", al[i], "\nREF:", bl[i]); break }
  }
}
