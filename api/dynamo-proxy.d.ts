declare module 'dynamo-proxy' {
  import type { IncomingMessage, ServerResponse } from 'node:http'
  import type { Duplex } from 'node:stream'

  export interface DynamoOptions {
    base?: string
    filter?: (url: URL, req?: IncomingMessage) => boolean
    allowPrivate?: boolean
    timeout?: number
    impersonate?: boolean
    turn?: false | { port?: number; bindHost?: string; externalIp?: string }
    dist?: string
    watch?: boolean
  }

  export interface DynamoServer {
    base: string
    handle: (req: IncomingMessage, res: ServerResponse) => boolean
    upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean
    middleware: (req: IncomingMessage, res: ServerResponse, next: () => void) => void
    close: () => void
  }

  export function dynamo(options?: DynamoOptions): DynamoServer
}
