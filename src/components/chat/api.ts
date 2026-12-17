export type ChatUser = { id: string; username: string }
export type Channel = { id: string; name: string }
export type Message = { id: string; channelId: string; text: string; createdAt: string; user: ChatUser }
export async function chatApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/chat-api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({ error: 'Chat unavailable. Start the local Go service (services/chat/README.md).' }))
  if (!response.ok) throw new Error(data.error || 'Chat request failed')
  return data as T
}
export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  return [...new Map([...current, ...incoming].map(m => [m.id, m])).values()]
    .sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0)
}
