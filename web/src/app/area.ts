import type { ComponentType } from 'react'
import type { TextRef } from '@/i18n/core'
import type { RouteParams } from '@/lib/router'

export const GROUPS = ['branch', 'products', 'books', 'operations', 'engineering', 'guide'] as const
export type Group = (typeof GROUPS)[number]

export interface PageProps {
  params: RouteParams
}

export interface PageRoute {
  /** Hash path. Parts that start with a colon are passed as params. */
  path: string
  /** Screen code, the same in the web page, the 5250 display file and the Go to field. */
  code: string
  title: TextRef
  /** Any one of these permissions opens the page. */
  permissions: readonly string[]
  /** Option number in the menu. Detail pages have none. Numbers never change, as on an IBM i menu. */
  option?: number
  load: () => Promise<{ default: ComponentType<PageProps> }>
}

/** One feature area. Its folder owns this entry, so two areas can be built at the same time. */
export interface Area {
  group: Group
  /** Only finished areas appear in the menu and in Go to. */
  ready: boolean
  routes: readonly PageRoute[]
}

export const area = (definition: Area): Area => definition

export const planned = (): Promise<{ default: ComponentType<PageProps> }> => import('./PlannedPage')

/** One of the permissions is enough. A page without any is open to everyone who is signed in. */
export const isAllowed = ({ permissions }: PageRoute, can: (permission: string) => boolean): boolean => permissions.length === 0 || permissions.some(can)
