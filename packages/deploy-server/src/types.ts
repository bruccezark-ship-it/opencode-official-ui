export type DeployMode = "subdomain" | "domain"

export type DeployPreviewRequest = {
  projectRoot: string
  mode: DeployMode
  target: string
  protocol?: "http" | "https"
  cdnHttps?: boolean
  certId?: string
  profileId?: string
}

export type DeployStartRequest = DeployPreviewRequest & {
  noClean?: boolean
  /** 仅构建并上传 COS，跳过 CDN / DNS */
  cosUploadOnly?: boolean
}

export type DeployVerifyRequest = {
  sessionId: string
  action: "verify" | "refresh" | "cancel"
}

export type RouteDiscoveryOptionSummary = {
  id: string
  label: string
  routeCount: number
  routePreview: string
}

export type SseEvent =
  | { type: "step-start"; step: number; total: number; name: string }
  | { type: "step-complete"; step: number; total: number; name: string; message: string }
  | { type: "status"; message: string }
  | {
      type: "route-discovery"
      sessionId: string
      options: RouteDiscoveryOptionSummary[]
    }
  | {
      type: "cdn-verification"
      sessionId: string
      record: {
        domain: string
        rootDomain: string
        host: string
        recordType: string
        value: string
        fqdn: string
      }
    }
  | {
      type: "complete"
      result:
        | {
            url: string
            urls: string[]
            cosPath: string
            cdnEntries: Array<{ domain: string; cname: string; created: boolean }>
          }
        | {
            domain: string
            cdnStatus: "removed" | "not_found"
            dnsStatus: "deleted" | "not_found" | "skipped"
            dnsSkipReason?: string
            cosPrefix: string
            cosDeleted: number
            cosSkipped: boolean
            cosSkipReason?: string
          }
        | {
            domain: string
            cdnStatus: "suspended"
            suspendPrefix: string
            suspendPageUploaded: boolean
            retryAfterSeconds: number
          }
        | {
            domain: string
            cdnStatus: "resumed"
            cosPrefix: string
            originHost?: string
            indexExists?: boolean
            indexKey?: string
          }
        | {
            host: string
            remotePath: string
            uploaded: number
            skipped?: number
            deleted?: number
            totalBytes: number
            url: string
            domain: string
            protocol: "http" | "https"
          }
    }
  | { type: "error"; message: string; record?: SseEvent extends { type: "cdn-verification" } ? never : unknown }
