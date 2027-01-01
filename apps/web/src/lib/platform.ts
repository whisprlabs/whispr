/** True inside the installed desktop and Android apps, which ship this same code. */
export const isApp = "__TAURI_INTERNALS__" in window
/** True on the address that shows only mail. It runs this same code. */
export const isMail = document.documentElement.dataset.site === "mail"
/** The apps are built for one server. A page always talks to the one it came from. */
export const SERVER = isApp ? import.meta.env.VITE_SERVER : location.origin

export const isAndroid = /Android/.test(navigator.userAgent)
/** The kind of app we could offer this device, if any. */
export const appFor = isAndroid ? "android" : /Windows/.test(navigator.userAgent) ? "windows" : null

/** Where a page of the website is. The apps only contain Whispr itself, so there it opens outside. */
export const site = (path: string) =>
  isApp ? { href: SERVER + path, target: "_blank", rel: "noreferrer" } : { href: path }

/** "Chrome on Windows": enough to recognise a device in a list, and nothing more exact. */
export function deviceName(): string {
  const agent = navigator.userAgent
  if (isApp) return isAndroid ? "Android app" : "Windows app"
  const find = (pairs: [RegExp, string][]) => pairs.find(([test]) => test.test(agent))?.[1]
  const browser = find([
    [/Edg\//, "Edge"],
    [/Firefox\//, "Firefox"],
    [/Chrome\//, "Chrome"],
    [/Safari\//, "Safari"],
  ])
  const system = find([
    [/Android/, "Android"],
    [/iPhone|iPad/, "iOS"],
    [/Windows/, "Windows"],
    [/Mac/, "Mac"],
    [/Linux/, "Linux"],
  ])
  return `${isMail ? "Whispr Mail, " : ""}${browser ?? "Browser"} on ${system ?? "unknown system"}`
}
