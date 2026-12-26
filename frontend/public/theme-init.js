// Pre-paint theme: mirrors themeService.applyToDocument() so the first paint has the right theme.
// A file, not an inline script, because the Content-Security-Policy forbids inline scripts.
;(function () {
  var root = document.documentElement
  var mode = "light"
  var accent = "orange"
  try {
    var m = localStorage.getItem("app_theme_mode")
    if (m === "light" || m === "dark" || m === "system") mode = m
    var a = localStorage.getItem("app_theme_accent")
    if (a === "violet" || a === "blue" || a === "orange" || a === "emerald" || a === "amber") accent = a
  } catch (e) {}
  var dark = mode === "system" ? window.matchMedia("(prefers-color-scheme: dark)").matches : mode === "dark"
  root.classList.toggle("dark", dark)
  root.setAttribute("data-accent", accent)
  root.style.colorScheme = dark ? "dark" : "light"
  var meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute("content", dark ? "#000000" : "#fafafa")
})()
