// Admin dashboard tabs that only owners may see. The server enforces the same rule; this only
// keeps the UI from offering sections a non-owner cannot use.
export const OWNER_ONLY_TABS: ReadonlySet<string> = new Set(['system', 'wisp', 'cloudflare', 'spaceship', 'ai'])

export const visibleAdminTabs = <T extends { id: string }>(tabs: readonly T[], role: string | undefined): T[] =>
  tabs.filter((tab) => role === 'owner' || !OWNER_ONLY_TABS.has(tab.id))

// The tab to show: the requested one if still visible for this role, otherwise the first visible one.
export const resolveAdminTab = <T extends { id: string }>(tabs: readonly T[], role: string | undefined, requested: string) => {
  const visible = visibleAdminTabs(tabs, role)
  return visible.find((tab) => tab.id === requested)?.id ?? visible[0]?.id
}
