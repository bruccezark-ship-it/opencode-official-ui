import { type JSX, Show } from "solid-js"
import { NEW_SESSION_CONTENT_WIDTH } from "@/pages/session/new-session-layout"

export function HomeComposerView(props: { title: string; subtitle: string; children: JSX.Element; footer?: JSX.Element }) {
  return (
    <div
      data-component="home-composer"
      class="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
    >
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{
          "background-image": "url(/saas-tech-background.png)",
        }}
      />
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(to bottom, color-mix(in srgb, var(--v2-background-bg-base) 55%, transparent), color-mix(in srgb, var(--v2-background-bg-base) 78%, transparent) 55%, var(--v2-background-bg-base))",
        }}
      />
      <div class="relative mx-auto flex w-full max-w-[1080px] flex-col px-6 pb-12 pt-[min(12vh,96px)]">
        <div class={`mx-auto w-full ${NEW_SESSION_CONTENT_WIDTH}`}>
          <div class="w-full text-center">
            <h1 class="text-[28px] leading-tight tracking-[-0.02em] text-v2-text-text-base [font-weight:530]">
              {props.title}
            </h1>
            <p class="mt-2 text-[14px] leading-normal text-v2-text-text-muted [font-weight:440]">{props.subtitle}</p>
          </div>
          <div class="mt-8 w-full">{props.children}</div>
        </div>
        <Show when={props.footer}>
          <div class="mt-10 w-full">{props.footer}</div>
        </Show>
      </div>
    </div>
  )
}
