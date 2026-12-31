import { useQuery } from "@tanstack/react-query"
import { SERVER } from "./platform.ts"

export interface Installer {
  file: string
  size: number
  sha256: string
}
interface Apps {
  version: string
  windows?: Installer
  android?: Installer
}

export const installerUrl = (installer: Installer) => `${SERVER}/files/${installer.file}`

/** What this server offers for download. Servers without any answer 404. */
export const useApps = () =>
  useQuery({
    queryKey: ["apps"],
    queryFn: async () => {
      const response = await fetch(`${SERVER}/files/apps.json`)
      return response.ok ? ((await response.json()) as Apps) : null
    },
    staleTime: 3_600_000,
    refetchInterval: 6 * 3_600_000,
  })

export const isNewer = (version: string) =>
  version.localeCompare(__APP_VERSION__, "en", { numeric: true }) > 0
