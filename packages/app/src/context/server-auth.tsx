import { createContext, createMemo, useContext, type Accessor, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"

const STORAGE_KEY = "opencode.server.sessionConnected"

function readConnected(): boolean {
  if (typeof sessionStorage === "undefined") return false
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function writeConnected(value: boolean) {
  if (typeof sessionStorage === "undefined") return
  try {
    if (value) sessionStorage.setItem(STORAGE_KEY, "1")
    else sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    return
  }
}

type ServerAuthValue = {
  connected: Accessor<boolean>
  /** Increments on each successful connect so home can remount cleanly. */
  generation: Accessor<number>
  connect: () => void
  disconnect: () => void
}

const ServerAuthContext = createContext<ServerAuthValue>()

/**
 * Session-scoped gate: home starts disconnected (no health check / bootstrap /
 * project list) until the user signs in via the connect dialog.
 */
export function ServerAuthProvider(props: ParentProps) {
  const [store, setStore] = createStore({
    connected: readConnected(),
    generation: readConnected() ? 1 : 0,
  })

  const connected = createMemo(() => store.connected)
  const generation = createMemo(() => store.generation)

  const value: ServerAuthValue = {
    connected,
    generation,
    connect() {
      writeConnected(true)
      setStore({
        connected: true,
        generation: store.generation + 1,
      })
    },
    disconnect() {
      writeConnected(false)
      setStore({ connected: false })
    },
  }

  return <ServerAuthContext.Provider value={value}>{props.children}</ServerAuthContext.Provider>
}

export function useServerAuth() {
  const value = useContext(ServerAuthContext)
  if (!value) throw new Error("ServerAuth context must be used within a context provider")
  return value
}

/** Defaults to connected when the auth gate is not mounted (tests / stories). */
export function useServerAuthConnected(): Accessor<boolean> {
  const value = useContext(ServerAuthContext)
  if (!value) return () => true
  return value.connected
}
