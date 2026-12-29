export class ChannelWithoutTurns {
  port1 = { onmessage: null as (() => void) | null, close() {} }
  port2 = { postMessage: () => { void Promise.resolve().then(() => this.port1.onmessage?.()) } }
}
