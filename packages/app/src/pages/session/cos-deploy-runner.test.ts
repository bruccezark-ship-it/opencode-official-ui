import { describe, expect, test } from "bun:test"
import {
  buildDeployPtyLaunch,
  consumeDeployBuffer,
  deployBrowserEnv,
  formatDeployShellCommand,
  resolveDeployBrowsersPath,
  resolveDeployCliScript,
} from "./cos-deploy-runner"

const CLI = "D:/opencodeofficial_UI/packages/deploy-server/src/cli.ts"
const MARKER = "@@DEPLOY@@"

describe("buildDeployPtyLaunch", () => {
  test("launches node directly for stdin and file fallback support", () => {
    Object.defineProperty(globalThis.navigator, "userAgent", {
      value: "Windows NT 10.0",
      configurable: true,
    })

    const launch = buildDeployPtyLaunch(
      {
        subcommand: "deploy",
        args: ["--project-root", "D:/projects/my-app", "--mode", "domain", "--target", "example.com"],
      },
      "D:/projects/my-app",
      "http://localhost:4096",
    )

    expect(launch.command).toBe("node")
    expect(launch.cwd).toBe("D:/projects/my-app")
    expect(launch.args[0]).toContain("/dist/cli.js")
    expect(launch.args).toContain("deploy")
    expect(launch.args).toContain("--mode")
    expect(launch.args).toContain("domain")
  })

  test("formats shell command with normalized paths", () => {
    const formatted = formatDeployShellCommand(
      {
        subcommand: "status",
        args: ["--project-root", "D:\\projects\\my-app"],
      },
      "D:\\projects\\my-app",
      CLI,
    )

    expect(formatted.run).toContain("D:/opencodeofficial_UI/packages/deploy-server/dist/cli.js")
    expect(formatted.run).toContain("node")
    expect(formatted.run).toContain("status")
    expect(formatted.cwd).toBe("D:/projects/my-app")
  })

  test("formats suspend and resume subcommands", () => {
    const suspend = formatDeployShellCommand(
      {
        subcommand: "suspend",
        args: ["--project-root", "D:/projects/my-app", "--domain", "app.example.com"],
      },
      "D:/projects/my-app",
      CLI,
    )
    expect(suspend.run).toContain("suspend")
    expect(suspend.run).toContain("--domain")
    expect(suspend.run).toContain("app.example.com")

    const resume = formatDeployShellCommand(
      {
        subcommand: "resume",
        args: ["--project-root", "D:/projects/my-app", "--domain", "app.example.com"],
      },
      "D:/projects/my-app",
      CLI,
    )
    expect(resume.run).toContain("resume")
  })
})

describe("resolveDeployBrowsersPath", () => {
  test("derives browsers path from cli script", () => {
    expect(resolveDeployBrowsersPath(CLI)).toBe(
      "D:/opencodeofficial_UI/packages/deploy-server/browsers",
    )
    expect(resolveDeployCliScript(CLI)).toBe(
      "D:/opencodeofficial_UI/packages/deploy-server/dist/cli.js",
    )
  })

  test("builds pty env with local browsers path", () => {
    expect(deployBrowserEnv(CLI)).toEqual({
      PLAYWRIGHT_BROWSERS_PATH: "D:/opencodeofficial_UI/packages/deploy-server/browsers",
      OPENCODE_DEPLOY_SKIP_BROWSER_INSTALL: "1",
    })
  })

  test("allows runtime browser install for remote bootstrapped CLI", () => {
    const remote = "/home/ubuntu/.opencode-deploy/cli/cli.mjs"
    expect(resolveDeployBrowsersPath(remote)).toBe("/home/ubuntu/.opencode-deploy/browsers")
    expect(deployBrowserEnv(remote)).toEqual({
      PLAYWRIGHT_BROWSERS_PATH: "/home/ubuntu/.opencode-deploy/browsers",
    })
  })

  test("launches home-relative bootstrap CLI via homedir resolver", () => {
    const launch = buildDeployPtyLaunch(
      { subcommand: "status", args: ["--project-root", "/home/ubuntu/app"] },
      "/home/ubuntu/app",
      "http://localhost:4096",
      "~/.opencode-deploy/cli/cli.mjs",
    )
    expect(launch.command).toBe("node")
    expect(launch.args[0]).toBe("-e")
    expect(launch.args[1]).toContain(".opencode-deploy")
    expect(launch.args[1]).toContain("os.homedir")
    expect(launch.args[1]).toContain("status")
    expect(launch.cwd).toBe("/home/ubuntu/app")
    expect(launch.args[1]).toContain("--project-root")
    expect(resolveDeployBrowsersPath("~/.opencode-deploy/cli/cli.mjs")).toBe("~/.opencode-deploy/browsers")
  })

  test("rejects filesystem-root projectRoot", () => {
    expect(() =>
      buildDeployPtyLaunch(
        { subcommand: "status", args: ["--project-root", "/"] },
        "/",
        "http://localhost:4096",
        "~/.opencode-deploy/cli/cli.mjs",
      ),
    ).toThrow(/无效的项目根目录/)
  })
})

describe("consumeDeployBuffer", () => {
  test("parses result marker without trailing newline", () => {
    const sample = `${MARKER}{"type":"result","data":{"configured":true}}`
    const parsed = consumeDeployBuffer(sample)
    expect(parsed.events).toHaveLength(1)
    expect(parsed.events[0]).toEqual({ type: "result", data: { configured: true } })
  })

  test("parses wrapped terminal output with ansi and line breaks", () => {
    const sample =
      "\u001b[2J\u001b[H\u001b]0;C:\\Windows\\system32\\cmd.exe\u0007\u001b[?25h" +
      `${MARKER}{"type":"result","data":{"configured":true,"baseDomain":"aigo1.cloud",\n` +
      `"cosPrefix":"sites","protocol":"https","cdnHttps":false,"project":{"name":"miaod\n` +
      `a-react-admin","version":"0.0.1"}}}\u001b[K`

    const parsed = consumeDeployBuffer(sample)
    expect(parsed.events).toHaveLength(1)
    expect(parsed.events[0]).toEqual({
      type: "result",
      data: {
        configured: true,
        baseDomain: "aigo1.cloud",
        cosPrefix: "sites",
        protocol: "https",
        cdnHttps: false,
        project: { name: "miaoda-react-admin", version: "0.0.1" },
      },
    })
  })

  test("parses user-reported wrapped output snippet", () => {
    const sample =
      `${MARKER}{"type":"result","data":{"configured":true,"baseDomain":"aigo1.cloud",\n` +
      `"cosPrefix":"sites","protocol":"https","cdnHttps":false,"project":{"name":"miaod\n` +
      `a-react-admin","version":"0.0.1"}}}`

    const parsed = consumeDeployBuffer(sample)
    expect(parsed.events).toHaveLength(1)
    expect((parsed.events[0] as { data: { project: { name: string } } }).data.project.name).toBe(
      "miaoda-react-admin",
    )
  })

  test("parses cdn-domains result payload", () => {
    const sample = `${MARKER}${JSON.stringify({
      type: "result",
      data: {
        domains: [
          {
            domain: "po.aigo1.cloud",
            url: "http://po.aigo1.cloud",
            status: "active",
            cdnStatus: "online",
            cdnExists: true,
            inCurrentProject: false,
          },
        ],
      },
    })}`
    const parsed = consumeDeployBuffer(sample)
    expect(parsed.events).toHaveLength(1)
    expect(parsed.events[0]).toEqual({
      type: "result",
      data: {
        domains: [
          {
            domain: "po.aigo1.cloud",
            url: "http://po.aigo1.cloud",
            status: "active",
            cdnStatus: "online",
            cdnExists: true,
            inCurrentProject: false,
          },
        ],
      },
    })
  })

  test("parses Windows PTY soft-wrap backspace corruption", () => {
    // Soft-wrap inserts \b + spaces mid-token (user-reported cdn-domains failure).
    const sample =
      `${MARKER}{"type":"result","data":{"domains":[{"domain":"po8.aigo1\u0008 .cloud",` +
      `"url":"http://po8.aigo1.cloud","status":"active","cdnStat\u0008 us":"online",` +
      `"c\u0008 dnExists":true,"inCurrentProject":false}]}}`

    const parsed = consumeDeployBuffer(sample)
    expect(parsed.events).toHaveLength(1)
    expect(parsed.events[0]).toEqual({
      type: "result",
      data: {
        domains: [
          {
            domain: "po8.aigo1.cloud",
            url: "http://po8.aigo1.cloud",
            status: "active",
            cdnStatus: "online",
            cdnExists: true,
            inCurrentProject: false,
          },
        ],
      },
    })
  })

  test("formats cdn-domains subcommand", () => {
    const formatted = formatDeployShellCommand(
      {
        subcommand: "cdn-domains",
        args: ["--project-root", "D:/projects/my-app"],
      },
      "D:/projects/my-app",
      CLI,
    )
    expect(formatted.run).toContain("cdn-domains")
    expect(formatted.run).toContain("--project-root")
  })
})
