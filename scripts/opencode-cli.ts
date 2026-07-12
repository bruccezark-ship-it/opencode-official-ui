#!/usr/bin/env bun
/**
 * OpenCode SDK CLI — control opencode serve via @opencode-ai/sdk
 * Docs: https://opencode.ai/docs/zh-cn/sdk/
 *
 * Usage:
 *   bun run opencode health
 *   bun run opencode projects
 *   bun run opencode path <directory>
 *   bun run opencode open <directory>
 */

import { createOpencodeClient } from "@opencode-ai/sdk/v2/client"

const DEFAULT_URL = process.env.OPENCODE_URL ?? "http://127.0.0.1:4096"

function parseArgs(argv: string[]) {
  let url = DEFAULT_URL
  let directory: string | undefined
  const positional: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--url" || arg === "-u") {
      url = argv[++i] ?? DEFAULT_URL
      continue
    }
    if (arg === "--directory" || arg === "-d") {
      directory = argv[++i]
      continue
    }
    if (arg.startsWith("-")) {
      console.error(`Unknown flag: ${arg}`)
      process.exit(1)
    }
    positional.push(arg)
  }

  return { url, directory, command: positional[0], args: positional.slice(1) }
}

function createClient(url: string, directory?: string) {
  return createOpencodeClient({ baseUrl: url, directory })
}

function printHelp() {
  console.log(`OpenCode SDK CLI

Commands:
  health                     Check server health (global.health)
  projects                   List projects (project.list)
  path [directory]           Get path info (path.get), scoped to directory if given
  open <directory>           Verify directory via path.get + list projects
  files <directory>          List files in directory (file.list)

Options:
  --url, -u <url>            Server URL (default: ${DEFAULT_URL})
  --directory, -d <path>     Scope SDK calls to directory

Examples:
  bun run opencode health
  bun run opencode projects --url http://192.168.1.10:4096
  bun run opencode open D:/nginx-1.26.3/nginx-1.26.3/html
  bun run opencode path D:/nginx-1.26.3/nginx-1.26.3/html
`)
}

async function main() {
  const { url, directory: flagDir, command, args } = parseArgs(process.argv.slice(2))

  if (!command || command === "help" || command === "--help") {
    printHelp()
    return
  }

  try {
    switch (command) {
      case "health": {
        const client = createClient(url)
        const health = await client.global.health()
        console.log(JSON.stringify(health.data, null, 2))
        break
      }

      case "projects": {
        const client = createClient(url)
        const projects = await client.project.list(flagDir ? { directory: flagDir } : undefined)
        console.log(JSON.stringify(projects.data, null, 2))
        break
      }

      case "path": {
        const dir = flagDir ?? args[0]
        const client = createClient(url, dir)
        const path = await client.path.get()
        console.log(JSON.stringify(path.data, null, 2))
        break
      }

      case "open": {
        const dir = flagDir ?? args[0]
        if (!dir) {
          console.error("Usage: bun run opencode open <directory>")
          process.exit(1)
        }
        const scoped = createClient(url, dir)
        const path = await scoped.path.get()
        const global = createClient(url)
        const projects = await global.project.list()
        console.log(
          JSON.stringify(
            {
              directory: dir,
              path: path.data,
              projects: projects.data,
              ready: !!(path.data?.directory || path.data?.worktree),
            },
            null,
            2,
          ),
        )
        if (!path.data?.directory && !path.data?.worktree) {
          process.exit(1)
        }
        break
      }

      case "files": {
        const dir = flagDir ?? args[0]
        if (!dir) {
          console.error("Usage: bun run opencode files <directory>")
          process.exit(1)
        }
        const client = createClient(url, dir)
        const files = await client.file.list({ directory: dir, path: "" })
        console.log(JSON.stringify(files.data, null, 2))
        break
      }

      default:
        console.error(`Unknown command: ${command}`)
        printHelp()
        process.exit(1)
    }
  } catch (error) {
    console.error("Error:", error instanceof Error ? error.message : error)
    process.exit(1)
  }
}

void main()
