/// <reference types="vite/client" />
declare const __APP_VERSION__: string
interface ImportMetaEnv {
  /** The server an installed app talks to. Only set while building one. */
  readonly VITE_SERVER: string
}
