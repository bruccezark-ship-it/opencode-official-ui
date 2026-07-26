import { createContext, createMemo, useContext, type Accessor, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"

const STORAGE_KEY = "opencode.server.sessionConnected"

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
  /** True while the initial auto-connect health probe is in flight. */
  booting: Accessor<boolean>
  /** Increments on each successful connect so home can remount cleanly. */
  generation: Accessor<number>
  connect: () => void
  disconnect: () => void
  finishBoot: () => void
}

const ServerAuthContext = createContext<ServerAuthValue>()

/**
 * Session-scoped gate. Starts disconnected; the home route probes the configured
 * serve URL and calls connect() only when healthy, so we never Splash-deadlock
 * waiting for path/bootstrap against a down or unauthorized backend.
 */
export function ServerAuthProvider(props: ParentProps) {
  const [store, setStore] = createStore({
    connected: false,
    booting: true,
    generation: 0,
  })

  const connected = createMemo(() => store.connected)
  const booting = createMemo(() => store.booting)
  const generation = createMemo(() => store.generation)

  const value: ServerAuthValue = {
    connected,
    booting,
    generation,
    connect() {
      writeConnected(true)
      setStore({
        connected: true,
        booting: false,
        generation: store.generation + 1,
      })
    },
    disconnect() {
      writeConnected(false)
      setStore({ connected: false, booting: false })
    },
    finishBoot() {
      if (store.booting) setStore("booting", false)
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
