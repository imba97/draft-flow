export function safe(text: string) {
  return !/AKLT[A-Z0-9]{12,}|Bearer\s+[\w.-]{15,}|github_pat_|gh[pousr]_|sk-[\w-]{16}|-----BEGIN |(?:api[_-]?key|password|secret|token)\s*[:=]|https?:\/\/[^\s/]+@|https?:\/\/[^\s?]*\?\S*(?:key|token|sign|auth)=|\0/i.test(text)
}

export const publicLink = /^https:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+|imba97\.com\/post\/[\w-]+)\/?$/
