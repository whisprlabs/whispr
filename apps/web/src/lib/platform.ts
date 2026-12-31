/** True inside the installed desktop and Android apps, which ship this same code. */
export const isApp = "__TAURI_INTERNALS__" in window
/** The apps are built for one server. A page always talks to the one it came from. */
export const SERVER = isApp ? import.meta.env.VITE_SERVER : location.origin

export const isAndroid = /Android/.test(navigator.userAgent)
/** The kind of app we could offer this device, if any. */
export const appFor = isAndroid ? "android" : /Windows/.test(navigator.userAgent) ? "windows" : null

/** Where a page of the website is. The apps only contain Whispr itself, so there it opens outside. */
export const site = (path: string) =>
  isApp ? { href: SERVER + path, target: "_blank", rel: "noreferrer" } : { href: path }
