export { SessionHeader } from "./session-header"
export { SessionContextTab } from "./session-context-tab"
export { SortableTab, FileVisual } from "./session-sortable-tab"
export { SortableTerminalTab } from "./session-sortable-terminal-tab"
// NewSessionView / NewSessionDesignView were removed from this fork; do not re-export
// missing modules or `@/components/session` barrel imports (incl. FileVisual) will fail.
