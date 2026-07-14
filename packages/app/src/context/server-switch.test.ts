import { describe, expect, test } from "bun:test"
import { base64Encode } from "@opencode-ai/core/util/encode"
import type { ServerConnection } from "./server"
import {
  hrefBelongsToServer,
  locationHref,
  planServerSwitchNavigation,
  rememberServerRoute,
  resolveServerSwitchTarget,
  routeServerKey,
} from "./server-switch"
import type { Tab } from "./tabs"
import { sessionHref } from "@/utils/session-route"

const local = "local" as ServerConnection.Key
const remote = "https://remote.example" as ServerConnection.Key

describe("server switch route helpers", () => {
  test("locationHref joins pathname and search", () => {
    expect(locationHref("/", "")).toBe("/")
    expect(locationHref("/", "?draftId=d1")).toBe("/?draftId=d1")
  })

  test("routeServerKey reads server from /server/:key routes", () => {
    const key = base64Encode(remote)
    expect(
      routeServerKey({
        pathname: `/server/${key}/session/sess-1`,
        search: "",
        active: local,
        tabs: [],
      }),
    ).toBe(remote)
  })

  test("routeServerKey prefers session tab ownership for legacy routes", () => {
    const tabs: Tab[] = [{ type: "session", server: remote, sessionId: "sess-1" }]
    expect(
      routeServerKey({
        pathname: `/${base64Encode("/repo")}/session/sess-1`,
        search: "",
        active: local,
        tabs,
      }),
    ).toBe(remote)
  })

  test("routeServerKey ignores legacy sessions without a matching tab", () => {
    expect(
      routeServerKey({
        pathname: `/${base64Encode("/repo")}/session/sess-1`,
        search: "",
        active: local,
        tabs: [],
      }),
    ).toBeUndefined()
  })

  test("routeServerKey uses draft tab server", () => {
    const tabs: Tab[] = [{ type: "draft", draftID: "d1", server: remote, directory: "/repo" }]
    expect(
      routeServerKey({
        pathname: "/",
        search: "?draftId=d1",
        active: local,
        tabs,
      }),
    ).toBe(remote)
  })

  test("routeServerKey falls back to active server only for home", () => {
    expect(
      routeServerKey({
        pathname: "/",
        search: "",
        active: local,
        tabs: [],
      }),
    ).toBe(local)
  })

  test("resolveServerSwitchTarget rejects another server's session href", () => {
    const foreign = sessionHref(local, "ses_foreign")
    expect(
      resolveServerSwitchTarget({ [remote]: foreign }, remote, [
        { type: "session", server: remote, sessionId: "ses_ok" },
      ]),
    ).toBe(sessionHref(remote, "ses_ok"))
  })

  test("resolveServerSwitchTarget accepts matching server session href", () => {
    const href = sessionHref(remote, "ses_ok")
    expect(resolveServerSwitchTarget({ [remote]: href }, remote, [])).toBe(href)
  })

  test("resolveServerSwitchTarget restores saved route or home", () => {
    expect(resolveServerSwitchTarget(undefined, remote)).toBe("/")
    expect(resolveServerSwitchTarget({}, remote)).toBe("/")
    expect(hrefBelongsToServer("/", remote, [])).toBe(true)
  })

  test("rememberServerRoute updates only when href changes", () => {
    const first = rememberServerRoute(undefined, local, "/a")
    expect(first).toEqual({ [local]: "/a" })
    expect(rememberServerRoute(first, local, "/a")).toBe(first)
    expect(rememberServerRoute(first, local, "/b")).toEqual({ [local]: "/b" })
  })

  test("planServerSwitchNavigation stages legacy workspace through home", () => {
    expect(planServerSwitchNavigation("/")).toEqual({ exitHref: "/", finalHref: "/" })
    expect(planServerSwitchNavigation("/?draftId=d1")).toEqual({
      exitHref: "/?draftId=d1",
      finalHref: "/?draftId=d1",
    })
    const scoped = sessionHref(remote, "ses_ok")
    expect(planServerSwitchNavigation(scoped)).toEqual({ exitHref: scoped, finalHref: scoped })
    expect(planServerSwitchNavigation(`/${base64Encode("/repo")}/session/ses_1`)).toEqual({
      exitHref: "/",
      finalHref: `/${base64Encode("/repo")}/session/ses_1`,
    })
  })
})
