/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** simulation (default, static demo) or reference (HTTP server, which may run the native engine) */
  readonly VITE_NEXUS_MODE?: 'simulation' | 'reference'
  readonly VITE_NEXUS_API?: string
}
