import qrcode from "qrcode-generator"

export function Qr({
  text,
  label,
  width = "w-60",
}: {
  text: string
  label: string
  width?: string
}) {
  const code = qrcode(0, "M")
  code.addData(text)
  code.make()
  const size = code.getModuleCount()
  let path = ""
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
  }
  return (
    <svg
      viewBox={`-3 -3 ${size + 6} ${size + 6}`}
      role="img"
      aria-label={label}
      className={`mx-auto ${width} rounded-lg bg-white`}
      shapeRendering="crispEdges"
    >
      <path d={path} fill="#09090b" />
    </svg>
  )
}
