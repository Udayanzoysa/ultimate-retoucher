/* Sets data-theme on <html> before the first paint. Classic script, no imports. Never throws.
   Usage: <script src="theme-init.js" data-key="my-app-appearance"></script> */
(function () {
  var theme = "light";
  try {
    var saved = null;
    try {
      var key = document.currentScript && document.currentScript.getAttribute("data-key");
      if (key) saved = localStorage.getItem(key);
    } catch (e) {
      saved = null;
    }
    var dark = false;
    try {
      dark = !!matchMedia("(prefers-color-scheme: dark)").matches;
    } catch (e) {
      dark = false;
    }
    theme = saved === "dark" || (saved !== "light" && dark) ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
  } catch (e) {
    /* leave the page on the default theme */
  }
})();
