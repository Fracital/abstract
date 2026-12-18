export type ChatUser = { id: string; username: string }
export type Channel = { id: string; name: string }
export type Contact = ChatUser & { status: 'friend' | 'incoming' | 'outgoing' | 'blocked'; online: boolean }
export type Message = { id: string; channelId: string; text: string; createdAt: string; user: ChatUser }

export class ChatError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
export async function chatApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/chat-api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin', cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new ChatError(503, 'Chat is temporarily unavailable.')
  const data = await response.json()
  if (!response.ok) throw new ChatError(response.status, data.error || 'Chat request failed.')
  return data as T
}
export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  return [...new Map([...current, ...incoming].map(m => [m.id, m])).values()]
    .sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0)
}
