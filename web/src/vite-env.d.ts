/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** simulation (default, static demo) or reference (HTTP server, which may run the native engine) */
  readonly VITE_NEXUS_MODE?: 'simulation' | 'reference'
  readonly VITE_NEXUS_API?: string
  /** Set by the build of the static site, which keeps itself for visits without a network. */
  readonly VITE_NEXUS_OFFLINE?: '1'
}
