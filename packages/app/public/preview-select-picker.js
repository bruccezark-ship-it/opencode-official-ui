(function () {
  var ENABLE = "preview-select-enable"
  var DISABLE = "preview-select-disable"
  var ELEMENT = "preview-select-element"
  var LAYERS = "preview-select-layers"
  var CHOOSE_LAYER = "preview-select-choose-layer"
  var TARGET_ATTR = "data-opencode-preview-target"
  var SOURCE_ATTR = "data-opencode-source"
  var LOC_ATTR = "data-opencode-loc"
  var PING = "preview-select-ping"
  var READY = "preview-select-ready"
  var PICKER_VERSION = "13"

  var active = false
  var pickFromLayers = false
  var highlight = null
  var overlay = null
  var targetId = 0

  var SKIP_TAGS = {
    html: 1,
    body: 1,
    head: 1,
    script: 1,
    style: 1,
    link: 1,
    meta: 1,
    noscript: 1,
    svg: 1,
    path: 1,
    g: 1,
    defs: 1,
    clippath: 1,
  }

  var MEDIA_TAGS = {
    img: 1,
    video: 1,
    source: 1,
    picture: 1,
  }

  var LEAF_MEDIA_TAGS = {
    img: 1,
    video: 1,
    source: 1,
  }

  var TEXT_TAGS = {
    h1: 1,
    h2: 1,
    h3: 1,
    h4: 1,
    h5: 1,
    h6: 1,
    p: 1,
    span: 1,
    li: 1,
    td: 1,
    th: 1,
    figcaption: 1,
    blockquote: 1,
  }

  var LANDMARK_TAGS = {
    section: 1,
    article: 1,
    nav: 1,
    header: 1,
    footer: 1,
    main: 1,
    aside: 1,
    form: 1,
  }

  var INTERACTIVE_TAGS = {
    button: 1,
    a: 1,
    input: 1,
    textarea: 1,
    select: 1,
    label: 1,
    img: 1,
    video: 1,
    canvas: 1,
  }

  function hasBackgroundImage(el) {
    if (!el || !el.getBoundingClientRect) return false
    var style = window.getComputedStyle(el)
    var bg = style.backgroundImage || ""
    return bg !== "none" && bg.indexOf("url(") >= 0
  }

  function isMediaElement(el) {
    if (!el || !el.tagName) return false
    var tag = el.tagName.toLowerCase()
    if (MEDIA_TAGS[tag]) return true
    return hasBackgroundImage(el)
  }

  function extractBackgroundUrl(backgroundImage) {
    if (!backgroundImage) return ""
    var match = backgroundImage.match(/url\(["']?([^"')]+)["']?\)/)
    return match ? match[1] : ""
  }

  function resolveImgSrc(el) {
    if (!el || el.tagName.toLowerCase() !== "img") return ""
    var src = el.currentSrc || el.src || el.getAttribute("data-src") || ""
    if (src) return src
    var srcset = el.getAttribute("srcset") || ""
    if (!srcset) return ""
    var first = srcset.split(",")[0]
    return first ? first.trim().split(/\s+/)[0] : ""
  }

  function sameTagSiblings(el) {
    var parent = el.parentElement
    if (!parent) return [el]
    return [].slice.call(parent.children).filter(function (child) {
      return child.tagName === el.tagName
    })
  }

  function siblingOrdinal(el) {
    var siblings = sameTagSiblings(el)
    var index = siblings.indexOf(el)
    return {
      index: index >= 0 ? index + 1 : 1,
      total: Math.max(1, siblings.length),
    }
  }

  function findSectionAncestor(el) {
    var node = el.parentElement
    while (node && node !== document.body && node !== document.documentElement) {
      var tag = node.tagName.toLowerCase()
      if (LANDMARK_TAGS[tag]) return node
      node = node.parentElement
    }
    return el.parentElement
  }

  function imgOrdinalInSection(el) {
    var section = findSectionAncestor(el)
    if (!section) return { index: 1, total: 1 }
    var imgs = [].slice.call(section.querySelectorAll("img"))
    var index = imgs.indexOf(el)
    return {
      index: index >= 0 ? index + 1 : 1,
      total: Math.max(1, imgs.length),
    }
  }

  function collectSectionImageSrcs(el) {
    var section = findSectionAncestor(el)
    if (!section) return []
    var selectedSrc = resolveImgSrc(el)
    return [].slice
      .call(section.querySelectorAll("img"))
      .map(resolveImgSrc)
      .filter(function (src) {
        return src && src !== selectedSrc
      })
  }

  function instanceIdFrom(el) {
    var id = el.getAttribute && el.getAttribute(TARGET_ATTR)
    return id || ""
  }

  function buildDomPath(el) {
    var parts = []
    var node = el
    while (node && node !== document.body && node !== document.documentElement) {
      var tag = node.tagName.toLowerCase()
      var part = tag
      if (node.id) {
        part += "#" + node.id
      } else {
        if (node.className && typeof node.className === "string") {
          var classes = node.className.trim().split(/\s+/).filter(Boolean)
          if (classes.length) part += "." + classes.join(".")
        }
        var siblings = sameTagSiblings(node)
        if (siblings.length > 1) {
          part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")"
        }
      }
      parts.unshift(part)
      node = node.parentElement
    }
    return parts.length ? "body > " + parts.join(" > ") : "body"
  }

  function buildAncestorPath(el) {
    var parts = []
    var node = el
    while (node && node !== document.body && node !== document.documentElement) {
      var tag = node.tagName.toLowerCase()
      var part = tag
      if (node.id) part += "#" + node.id
      else if (node.className && typeof node.className === "string") {
        var classes = node.className.trim().split(/\s+/).filter(Boolean)
        if (classes.length) part += "." + classes.slice(0, 3).join(".")
      }
      if (!node.id) {
        var siblings = sameTagSiblings(node)
        if (siblings.length > 1) {
          part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")"
        }
      }
      if (tag === "img") {
        var src = resolveImgSrc(node)
        if (src) {
          var filename = src.split("/").pop().split("?")[0]
          if (filename) part += '[src="' + filename + '"]'
        }
        if (node === el) {
          var inst = instanceIdFrom(node)
          if (inst) part += "[" + TARGET_ATTR + '="' + inst + '"]'
        }
      }
      var fiber = getReactFiber(node)
      var react = resolveReactSource(fiber)
      if (react && react.component) part += "@" + react.component
      parts.unshift(part)
      node = node.parentElement
      if (parts.length >= 10) break
    }
    return parts.join(" > ")
  }

  function buildParentComponentHint(el) {
    var node = el.parentElement
    var depth = 0
    while (node && node !== document.body && depth < 16) {
      var fiber = getReactFiber(node)
      var react = resolveReactSource(fiber)
      if (react && react.component) {
        var hint = react.component
        if (react.file) hint += " (" + react.file.split("/").pop() + ")"
        return hint
      }
      if (node.id) return node.tagName.toLowerCase() + "#" + node.id
      var dataComp =
        (node.getAttribute && node.getAttribute("data-component")) ||
        (node.getAttribute && node.getAttribute("data-testid"))
      if (dataComp) return node.tagName.toLowerCase() + "[" + dataComp + "]"
      if (node.className && typeof node.className === "string") {
        var cls = node.className.trim().split(/\s+/).filter(Boolean)[0]
        if (cls) return node.tagName.toLowerCase() + "." + cls
      }
      node = node.parentElement
      depth++
    }
    return ""
  }

  function collectNearbyText(el) {
    var container = findSectionAncestor(el)
    if (!container) container = el.parentElement
    if (!container) return ""
    var text = trim(container.textContent, 200)
    var selfText = trim(el.textContent || el.alt || "", 200)
    if (text && selfText && text === selfText) {
      var parent = container.parentElement
      if (parent && parent !== document.body) text = trim(parent.textContent, 200)
    }
    return text
  }

  function buildElementPath(el) {
    var parts = []
    var node = el
    while (node && node !== document.body && node !== document.documentElement) {
      var tag = node.tagName.toLowerCase()
      var part = tag
      if (node.id) part += "#" + node.id
      else if (node.className && typeof node.className === "string") {
        var cls = node.className.trim().split(/\s+/).filter(Boolean)[0]
        if (cls) part += "." + cls
      }
      if (!node.id) {
        var siblings = sameTagSiblings(node)
        if (siblings.length > 1) {
          part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")"
        }
      }
      if (tag === "img") {
        var src = resolveImgSrc(node)
        if (src) {
          var filename = src.split("/").pop().split("?")[0]
          if (filename) part += '[src="' + filename + '"]'
        }
      }
      parts.unshift(part)
      node = node.parentElement
      if (parts.length >= 6) break
    }
    return parts.join(" > ")
  }

  function collectMediaInfo(el) {
    var tag = el.tagName.toLowerCase()
    var assetSrc = ""
    var alt = ""
    var backgroundImage = ""
    var role

    if (tag === "img") {
      role = "img"
      assetSrc = resolveImgSrc(el)
      alt = el.alt || ""
    } else if (tag === "video") {
      role = "img"
      assetSrc = el.currentSrc || el.src || ""
    } else if (tag === "source") {
      role = "img"
      assetSrc = el.src || ""
    } else if (tag === "picture") {
      role = "picture"
      var img = el.querySelector("img")
      if (img) {
        assetSrc = resolveImgSrc(img)
        alt = img.alt || ""
      }
    } else if (hasBackgroundImage(el)) {
      role = "background"
      backgroundImage = window.getComputedStyle(el).backgroundImage || ""
      assetSrc = extractBackgroundUrl(backgroundImage)
    }

    return {
      role: role,
      assetSrc: assetSrc,
      alt: alt,
      backgroundImage: backgroundImage,
    }
  }

  function buildDisplayText(el, media) {
    var tag = el.tagName.toLowerCase()
    if (tag === "img") {
      var attrs = ['src="' + (media.assetSrc || "") + '"']
      if (media.alt) attrs.push('alt="' + media.alt + '"')
      if (el.id) attrs.push('id="' + el.id + '"')
      if (el.className && typeof el.className === "string" && el.className.trim()) {
        attrs.push('class="' + el.className.trim().split(/\s+/).join(" ") + '"')
      }
      return "<img " + attrs.join(" ") + " />"
    }
    if (tag === "video") {
      return '<video src="' + (media.assetSrc || "") + '" />'
    }
    if (tag === "picture") {
      var img = el.querySelector("img")
      if (img) {
        var imgMedia = collectMediaInfo(img)
        return "<picture>" + buildDisplayText(img, imgMedia) + "</picture>"
      }
      return "<picture />"
    }
    if (media.role === "background") {
      var bgAttrs = ['style="background-image:' + (media.backgroundImage || "") + '"']
      if (el.id) bgAttrs.push('id="' + el.id + '"')
      if (el.className && typeof el.className === "string" && el.className.trim()) {
        bgAttrs.push('class="' + el.className.trim().split(/\s+/).join(" ") + '"')
      }
      return "<div " + bgAttrs.join(" ") + " />"
    }

    var openAttrs = []
    if (el.id) openAttrs.push('id="' + el.id + '"')
    if (el.className && typeof el.className === "string" && el.className.trim()) {
      openAttrs.push('class="' + el.className.trim().split(/\s+/).filter(Boolean).join(" ") + '"')
    }
    if (tag === "a" && el.getAttribute("href")) {
      openAttrs.push('href="' + el.getAttribute("href") + '"')
    }
    if (tag === "button" && el.getAttribute("type")) {
      openAttrs.push('type="' + el.getAttribute("type") + '"')
    }
    var open = openAttrs.length ? "<" + tag + " " + openAttrs.join(" ") + ">" : "<" + tag + ">"
    var text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()
    if (text.length > 160) text = text.slice(0, 160) + "…"
    if (!text) return open + "</" + tag + ">"
    return open + "\n  " + text + "\n</" + tag + ">"
  }

  var PATH_MARKERS = ["/src/", "/app/", "/pages/", "/components/", "/layouts/", "/views/", "/lib/"]

  function trim(text, max) {
    var value = (text || "").replace(/\s+/g, " ").trim()
    return value.length > max ? value.slice(0, max) + "…" : value
  }

  function viewportArea() {
    return Math.max(1, window.innerWidth * window.innerHeight)
  }

  function elementArea(el) {
    var box = el.getBoundingClientRect()
    return Math.max(0, box.width) * Math.max(0, box.height)
  }

  function coverageRatio(el) {
    return elementArea(el) / viewportArea()
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false
    var style = window.getComputedStyle(el)
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false
    var rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function isLandmark(el) {
    if (!el || !el.tagName) return false
    return !!LANDMARK_TAGS[el.tagName.toLowerCase()]
  }

  function isPageShell(el) {
    if (!el || el === document.body || el === document.documentElement) return true
    if (isLandmark(el)) return false
    if (coverageRatio(el) > 0.82) return true
    var id = (el.id || "").toLowerCase()
    if (id === "root" || id === "app" || id === "__next") return coverageRatio(el) > 0.55
    return false
  }

  function isSelectable(el) {
    if (!el || !el.tagName || !isVisible(el)) return false
    if (el.getAttribute && el.getAttribute("data-preview-select-overlay") === "true") return false
    var tag = el.tagName.toLowerCase()
    if (SKIP_TAGS[tag]) return false
    return true
  }

  function normalizeProjectPath(file) {
    if (!file) return ""
    var path = String(file).replace(/\\/g, "/")
    path = path.replace(/^file:\/\//, "")
    path = path.split("?")[0].split("#")[0]
    if (path.indexOf("webpack://") === 0) path = path.replace(/^webpack:\/\/[^/]*\/?/, "")
    if (path.indexOf("vite://") === 0) path = path.replace(/^vite:\/\/[^/]*\/?/, "")
    var i
    for (i = 0; i < PATH_MARKERS.length; i++) {
      var idx = path.indexOf(PATH_MARKERS[i])
      if (idx >= 0) return path.slice(idx + 1)
    }
    return path.replace(/^\/+/, "")
  }

  function componentName(type) {
    if (!type) return ""
    if (typeof type === "string") return type
    return type.displayName || type.name || ""
  }

  function getReactFiber(dom) {
    if (!dom) return null
    var keys = Object.keys(dom)
    var i
    for (i = 0; i < keys.length; i++) {
      var key = keys[i]
      if (key.indexOf("__reactFiber$") === 0 || key.indexOf("__reactInternalInstance$") === 0) return dom[key]
    }
    return null
  }

  function resolveReactSource(fiber) {
    if (!fiber) return null
    var node = fiber
    var depth = 0
    while (node && depth < 48) {
      if (node._debugSource && node._debugSource.fileName) {
        return {
          file: normalizeProjectPath(node._debugSource.fileName),
          line: node._debugSource.lineNumber || 1,
          column: node._debugSource.columnNumber,
          framework: "react",
          component: componentName(node.type),
        }
      }
      if (node.type && node.type.__source && node.type.__source.fileName) {
        return {
          file: normalizeProjectPath(node.type.__source.fileName),
          line: node.type.__source.lineNumber || 1,
          column: node.type.__source.columnNumber,
          framework: "react",
          component: componentName(node.type),
        }
      }
      if (node._debugOwner && node._debugOwner._debugSource && node._debugOwner._debugSource.fileName) {
        return {
          file: normalizeProjectPath(node._debugOwner._debugSource.fileName),
          line: node._debugOwner._debugSource.lineNumber || 1,
          column: node._debugOwner._debugSource.columnNumber,
          framework: "react",
          component: componentName(node._debugOwner.type),
        }
      }
      node = node.return || node._debugOwner
      depth++
    }
    return null
  }

  function resolveVueSource(el) {
    var comp = el.__vueParentComponent || el.__vue__
    var depth = 0
    while (comp && depth < 32) {
      if (comp.type && comp.type.__file) {
        return {
          file: normalizeProjectPath(comp.type.__file),
          line: comp.type.__line || comp.type.__sourceLine || 1,
          framework: "vue",
          component: comp.type.__name || comp.type.name || comp.type.__file,
        }
      }
      if (comp.root && comp.root.type && comp.root.type.__file) {
        return {
          file: normalizeProjectPath(comp.root.type.__file),
          line: 1,
          framework: "vue",
          component: comp.root.type.__name || comp.root.type.name || "",
        }
      }
      comp = comp.parent
      depth++
    }
    return null
  }

  function resolveSvelteSource(el) {
    var node = el
    var depth = 0
    while (node && depth < 24) {
      if (node.__svelte_meta && node.__svelte_meta.loc) {
        var loc = node.__svelte_meta.loc
        return {
          file: normalizeProjectPath(loc.file || loc.source || ""),
          line: loc.line || 1,
          column: loc.column,
          framework: "svelte",
          component: node.__svelte_meta.component || "",
        }
      }
      if (node.__svelte_meta && node.__svelte_meta.file) {
        return {
          file: normalizeProjectPath(node.__svelte_meta.file),
          line: node.__svelte_meta.line || 1,
          framework: "svelte",
          component: "",
        }
      }
      node = node.parentElement
      depth++
    }
    return null
  }

  function resolveAngularSource(el) {
    if (typeof window.ng === "undefined" || typeof window.ng.getComponent !== "function") return null
    try {
      var cmp = window.ng.getComponent(el)
      if (!cmp || !cmp.constructor) return null
      var ref = cmp.constructor.ɵcmp || cmp.constructor.__annotations__ || cmp.constructor.__prop__metadata__
      var file = ""
      if (cmp.constructor.ngMetadataName) file = cmp.constructor.ngMetadataName
      if (cmp.constructor.name) file = cmp.constructor.name
      return file ? { file: file, line: 1, framework: "angular", component: cmp.constructor.name || "" } : null
    } catch (e) {
      return null
    }
  }

  function parseDataSource(value) {
    if (!value) return null
    var parts = value.split(":")
    if (parts.length < 2) return { file: normalizeProjectPath(value), line: 1, framework: "annotated" }
    var line = Number(parts[parts.length - 2])
    var column = Number(parts[parts.length - 1])
    var file = parts.slice(0, parts.length - 2).join(":")
    return {
      file: normalizeProjectPath(file),
      line: Number.isFinite(line) ? line : 1,
      column: Number.isFinite(column) ? column : undefined,
      framework: "annotated",
      confidence: "exact",
    }
  }

  /** Parse data-opencode-loc: file:startLine:startCol[:endLine:endCol] */
  function parseLocAttr(value) {
    if (!value) return null
    var raw = String(value).trim()
    if (!raw) return null
    var parts = raw.split(":")
    if (parts.length < 3) {
      if (parts.length === 2) {
        var onlyLine = Number(parts[1])
        if (!parts[0] || !Number.isFinite(onlyLine)) return null
        return {
          file: normalizeProjectPath(parts[0]),
          line: onlyLine,
          column: 1,
          framework: "annotated",
          confidence: "exact",
          loc: {
            file: normalizeProjectPath(parts[0]),
            startLine: onlyLine,
            startColumn: 1,
            confidence: "exact",
            framework: "annotated",
          },
        }
      }
      return null
    }

    var file
    var nums
    if (/^[A-Za-z]$/.test(parts[0]) && parts[1] && parts[1].charAt(0) === "/") {
      var drive = parts[0]
      var rest = parts.slice(1)
      var numericIdx = -1
      for (var i = 1; i < rest.length; i++) {
        var trail = rest.slice(i)
        if (trail.length >= 2 && trail.every(function (x) { return /^\d+$/.test(x) })) {
          numericIdx = i
          break
        }
      }
      if (numericIdx < 0) return null
      file = drive + ":" + rest.slice(0, numericIdx).join(":")
      nums = rest.slice(numericIdx).map(Number)
    } else {
      var splitAt = -1
      if (parts.length >= 5) {
        var last4 = parts.slice(-4)
        if (last4.every(function (p) { return /^\d+$/.test(p) })) splitAt = parts.length - 4
      }
      if (splitAt < 0 && parts.length >= 3) {
        var last2 = parts.slice(-2)
        if (last2.every(function (p) { return /^\d+$/.test(p) })) splitAt = parts.length - 2
      }
      if (splitAt < 1) return null
      file = parts.slice(0, splitAt).join(":")
      nums = parts.slice(splitAt).map(Number)
    }

    if (!file || nums.some(function (n) { return !Number.isFinite(n) })) return null
    var startLine = nums[0]
    var startColumn = nums[1] || 1
    var endLine = nums.length >= 4 ? nums[2] : undefined
    var endColumn = nums.length >= 4 ? nums[3] : undefined
    var normalized = normalizeProjectPath(file)
    return {
      file: normalized,
      line: startLine,
      column: startColumn,
      endLine: endLine,
      endColumn: endColumn,
      framework: "annotated",
      confidence: "exact",
      loc: {
        file: normalized,
        startLine: startLine,
        startColumn: startColumn,
        endLine: endLine,
        endColumn: endColumn,
        confidence: "exact",
        framework: "annotated",
      },
    }
  }

  function readDataSource(el) {
    if (!el || !el.getAttribute) return null
    var loc = el.getAttribute(LOC_ATTR)
    if (loc) {
      var parsedLoc = parseLocAttr(loc)
      if (parsedLoc && parsedLoc.file) return parsedLoc
    }
    var direct = el.getAttribute(SOURCE_ATTR)
    if (direct) return parseDataSource(direct)
    var file = el.getAttribute("data-source-file") || el.getAttribute("data-component-file")
    if (file) {
      var line = Number(el.getAttribute("data-source-line") || el.getAttribute("data-component-line") || 1)
      return {
        file: normalizeProjectPath(file),
        line: Number.isFinite(line) ? line : 1,
        framework: "annotated",
        confidence: "exact",
      }
    }
    return null
  }

  function resolveStaticHtmlSource() {
    var path = location.pathname || "/"
    if (path.endsWith("/")) path += "index.html"
    if (path.indexOf(".") === -1) path += ".html"
    return { file: path.replace(/^\//, ""), line: 1, framework: "html" }
  }

  function resolveSourceForElement(el) {
    var tag = el && el.tagName ? el.tagName.toLowerCase() : ""
    var maxDepth = LEAF_MEDIA_TAGS[tag] ? 2 : 32
    var node = el
    var depth = 0
    while (node && node !== document.documentElement && depth < maxDepth) {
      var annotated = readDataSource(node)
      if (annotated && annotated.file) return annotated

      var fiber = getReactFiber(node)
      var react = resolveReactSource(fiber)
      if (react && react.file) return react

      var vue = resolveVueSource(node)
      if (vue && vue.file) return vue

      var svelte = resolveSvelteSource(node)
      if (svelte && svelte.file) return svelte

      var angular = resolveAngularSource(node)
      if (angular && angular.file) return angular

      node = node.parentElement
      depth++
    }
    return resolveStaticHtmlSource()
  }

  function markElement(el) {
    var id = "ops-" + String(++targetId)
    el.setAttribute(TARGET_ATTR, id)
    return "[" + TARGET_ATTR + '="' + id + '"]'
  }

  function selector(el) {
    if (!el || !el.tagName) return ""
    var marked = el.getAttribute && el.getAttribute(TARGET_ATTR)
    if (marked) return "[" + TARGET_ATTR + '="' + marked + '"]'
    if (el.id) return "#" + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id)
    var tag = el.tagName.toLowerCase()
    var parent = el.parentElement
    if (!parent) return tag
    var siblings = [].slice.call(parent.children).filter(function (child) {
      return child.tagName === el.tagName
    })
    if (siblings.length === 1) return tag
    return tag + ":nth-of-type(" + (siblings.indexOf(el) + 1) + ")"
  }

  function describeElement(el, mark) {
    if (!el || !isVisible(el) || isPageShell(el)) return null
    var box = el.getBoundingClientRect()
    var markedSelector = mark ? markElement(el) : selector(el)
    var source = resolveSourceForElement(el)
    var media = collectMediaInfo(el)
    var info = {
      selector: markedSelector,
      tag: el.tagName.toLowerCase(),
      text: trim(el.textContent, 120),
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      source: source,
      elementPath: buildElementPath(el),
      domPath: buildDomPath(el),
      ancestorPath: buildAncestorPath(el),
      outerHtml: trim(el.outerHTML || "", 200),
    }
    var instId = instanceIdFrom(el)
    if (instId) info.instanceId = instId
    var parentHint = buildParentComponentHint(el)
    if (parentHint) info.parentComponentHint = parentHint
    var nearby = collectNearbyText(el)
    if (nearby) info.nearbyText = nearby
    if (media.role) info.role = media.role
    if (media.assetSrc) info.assetSrc = media.assetSrc
    if (media.alt) info.alt = media.alt
    if (media.backgroundImage) info.backgroundImage = media.backgroundImage
    info.displayText = buildDisplayText(el, media)
    if (el.className && typeof el.className === "string" && el.className.trim()) {
      info.className = el.className.trim().split(/\s+/).filter(Boolean).join(" ")
    }
    if (el.tagName.toLowerCase() === "img") {
      var sibling = siblingOrdinal(el)
      info.siblingIndex = sibling.index
      info.siblingCount = sibling.total
      var sectionImg = imgOrdinalInSection(el)
      info.imgIndexInSection = sectionImg.index
      info.imgCountInSection = sectionImg.total
      var otherSrcs = collectSectionImageSrcs(el)
      if (otherSrcs.length) info.sectionImageSrcs = otherSrcs
    }
    return info
  }

  function stackAt(x, y) {
    var raw = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)]
    var stack = []
    var seen = new Set()
    var i
    for (i = 0; i < raw.length; i++) {
      var el = raw[i]
      if (!isSelectable(el) || seen.has(el)) continue
      seen.add(el)
      stack.push(el)
    }
    return stack
  }

  function topTargetAt(x, y) {
    var stack = stackAt(x, y)
    var i
    for (i = 0; i < stack.length; i++) {
      if (!isPageShell(stack[i])) return stack[i]
    }
    return stack[0] || null
  }

  function hoverTargetAt(x, y) {
    return topTargetAt(x, y)
  }

  function ensureOverlay() {
    if (overlay) return overlay
    overlay = document.createElement("div")
    overlay.setAttribute("data-preview-select-overlay", "true")
    overlay.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "z-index:2147483646",
      "border:2px solid #0090FF",
      "background:rgba(0,144,255,0.12)",
      "border-radius:4px",
      "box-sizing:border-box",
      "display:none",
      "transition:left 60ms ease,top 60ms ease,width 60ms ease,height 60ms ease",
    ].join(";")
    document.documentElement.appendChild(overlay)
    return overlay
  }

  function showHighlight(el) {
    if (!el || !isVisible(el) || isPageShell(el)) {
      hideHighlight()
      return
    }
    var box = el.getBoundingClientRect()
    var node = ensureOverlay()
    node.style.display = "block"
    node.style.left = box.left + "px"
    node.style.top = box.top + "px"
    node.style.width = box.width + "px"
    node.style.height = box.height + "px"
    highlight = el
  }

  function hideHighlight() {
    if (overlay) overlay.style.display = "none"
    highlight = null
  }

  function layersAt(x, y) {
    var stack = stackAt(x, y)
    var layers = []
    var seen = new Set()
    var i

    function addLayer(el) {
      if (!el || isPageShell(el)) return
      var info = describeElement(el, true)
      if (!info || seen.has(info.selector)) return
      seen.add(info.selector)
      layers.push(info)
    }

    for (i = 0; i < stack.length && layers.length < 10; i++) {
      addLayer(stack[i])
    }

    return layers.slice(0, 10)
  }

  function post(payload) {
    try {
      var target = window.opener || window.parent
      if (!target || target === window) return
      target.postMessage(payload, "*")
    } catch (e) {}
  }

  function sendSelection(el) {
    if (!el || isPageShell(el)) return
    var info = describeElement(el, true)
    if (!info) return
    post({
      type: ELEMENT,
      url: location.href,
      pathname: location.pathname,
      element: info,
    })
  }

  function onMove(event) {
    if (!active) return
    showHighlight(hoverTargetAt(event.clientX, event.clientY))
  }

  function onClick(event) {
    if (!active) return
    event.preventDefault()
    event.stopPropagation()

    var useLayers = pickFromLayers || event.altKey
    var layers = layersAt(event.clientX, event.clientY)
    if (!layers.length) return

    if (useLayers && layers.length > 1) {
      post({
        type: LAYERS,
        url: location.href,
        pathname: location.pathname,
        layers: layers,
        point: { x: event.clientX, y: event.clientY },
      })
      return
    }

    var target = topTargetAt(event.clientX, event.clientY)
    if (target) sendSelection(target)
  }

  function setActive(next, options) {
    active = next
    pickFromLayers = !!(options && options.pickFromLayers)
    document.documentElement.style.cursor = active ? "crosshair" : ""
    if (!active) hideHighlight()
  }

  window.addEventListener("message", function (event) {
    var data = event.data
    if (!data || typeof data !== "object") return
    if (data.type === ENABLE) {
      setActive(true, data)
      return
    }
    if (data.type === DISABLE) {
      setActive(false)
      return
    }
    if (data.type === CHOOSE_LAYER && data.selector) {
      var chosen = document.querySelector(data.selector)
      if (chosen) sendSelection(chosen)
    }
    if (data.type === PING) {
      post({ type: READY, version: PICKER_VERSION })
    }
  })

  document.documentElement.setAttribute("data-opencode-preview-select-version", PICKER_VERSION)
  document.addEventListener("mousemove", onMove, true)
  document.addEventListener("click", onClick, true)
  post({ type: READY, version: PICKER_VERSION })
})()
