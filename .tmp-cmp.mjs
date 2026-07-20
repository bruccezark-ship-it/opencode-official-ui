import fs from "fs"
function sliceBetween(path, startRe, endRe) {
  const lines = fs.readFileSync(path, "utf8").split(/\r?\n/)
  let start = -1, end = -1
  for (let i = 0; i < lines.length; i++) {
    if (start < 0 && startRe.test(lines[i])) start = i
    else if (start >= 0 && endRe.test(lines[i])) { end = i; break }
  }
  return { start, end, text: start>=0 ? lines.slice(start, end>=0?end:undefined).join("\n") : "" }
}
const cur = "D:/opencodeofficial_UI/packages/app/src/pages/session/workspace-preview-content.tsx"
const ref = "D:/shangwang_ui/packages/app/src/pages/session/workspace-preview-content.tsx"
for (const [name, s, e] of [
  ["waitReady", /function waitForPreviewSelectReady/, /^const PREVIEW_SELECT|^export function Workspace|^function /],
  ["deployFn", /const deployPreviewSelect =/, /const exitSelectMode|const reloadPreviewFrame|const enterSelectMode|const activatePicker|const waitForPickerReady/],
  ["activate", /const activatePicker/, /const notifyPicker|const exitSelectMode|const enterSelectMode|const waitForPickerReady|const deployPreviewSelect/],
  ["exit", /const exitSelectMode/, /const enterSelectMode|const deployPreviewSelect|const activatePicker|const waitForPickerReady/],
  ["waitPicker", /const waitForPickerReady/, /const enterSelectMode|const activatePicker|const exitSelectMode|const deployPreviewSelect/],
]) {
  // simpler: just find function and take 80 lines
  const cl = fs.readFileSync(cur,"utf8").split(/\r?\n/)
  const rl = fs.readFileSync(ref,"utf8").split(/\r?\n/)
  const ci = cl.findIndex(l => l.includes(name === "waitReady" ? "function waitForPreviewSelectReady" : name === "deployFn" ? "const deployPreviewSelect" : name === "activate" ? "const activatePicker" : name === "exit" ? "const exitSelectMode" : "const waitForPickerReady"))
  const ri = rl.findIndex(l => l.includes(name === "waitReady" ? "function waitForPreviewSelectReady" : name === "deployFn" ? "const deployPreviewSelect" : name === "activate" ? "const activatePicker" : name === "exit" ? "const exitSelectMode" : "const waitForPickerReady"))
  const ct = cl.slice(ci, ci+60).join("\n")
  const rt = rl.slice(ri, ri+60).join("\n")
  // normalize by stripping COS-only unrelated - just compare if edit helpers match by content after removing blank-heavy diffs
  console.log(name, "cur@"+ci, "ref@"+ri, "equal60", ct === rt)
}
