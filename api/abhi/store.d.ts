export function memoryStore(options?: { maxKeys?: number }): {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown, ttl: number): Promise<void>
  add(key: string, ttl: number): Promise<boolean>
  incr(key: string, ttl: number): Promise<number>
}
