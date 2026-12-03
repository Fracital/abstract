const BASE = 'http://localhost'

// Parses an incoming request target. Returns null for anything that is not a plain
// origin-form path ("/..."): "//", "/\\host", "*", absolute URLs and similar.
// new URL() throws on some of these and treats others ("//host/path") as a different host,
// so callers must reject them before routing.
export function parseRequestUrl(raw: string | undefined): URL | null {
  const target = raw ?? '/'
  if (!target.startsWith('/') || /^[/\\]{2}/.test(target)) return null
  try {
    const url = new URL(target, BASE)
    return url.origin === BASE ? url : null
  } catch {
    return null
  }
}
