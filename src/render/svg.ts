import process from 'node:process'

export const family = process.platform === 'win32'
  ? 'Microsoft YaHei'
  : process.platform === 'darwin'
    ? 'PingFang SC'
    : 'Noto Sans CJK SC'

export function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&#39;')
}

export function label(x: number, y: number, text: string, size: number, color: string, weight = 400) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${escapeText(text)}</text>`
}

export function svg(width: number, height: number, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="${family}">${body}</svg>`
}
