;(function () {
  var key = "opencode-theme-id"
  var themeId = localStorage.getItem(key) || "vesper"
  // Bump when the shipped default palette changes so stale cached CSS is dropped.
  var paletteRev = "bolt-3"
  if (localStorage.getItem("opencode-theme-palette-rev") !== paletteRev) {
    localStorage.setItem("opencode-theme-palette-rev", paletteRev)
    localStorage.removeItem("opencode-theme-css-light")
    localStorage.removeItem("opencode-theme-css-dark")
  }

  // Only one default theme ships; migrate any legacy / removed theme ID.
  if (themeId !== "vesper") {
    themeId = "vesper"
    localStorage.setItem(key, themeId)
    localStorage.removeItem("opencode-theme-css-light")
    localStorage.removeItem("opencode-theme-css-dark")
  }

  // Color scheme preference removed — always dark.
  localStorage.removeItem("opencode-color-scheme")
  var mode = "dark"

  document.documentElement.dataset.theme = themeId
  document.documentElement.dataset.colorScheme = mode
  document.documentElement.style.backgroundColor = "#111114"

  var metas = document.querySelectorAll("meta[name='theme-color']")
  if (metas.length > 0) metas[0].setAttribute("content", "#111114")

  var css = localStorage.getItem("opencode-theme-css-dark")
  if (css) {
    var style = document.createElement("style")
    style.id = "oc-theme-preload"
    style.textContent =
      ":root{color-scheme:dark;--text-mix-blend-mode:plus-lighter;" + css + "}"
    document.head.appendChild(style)
  }
})()
