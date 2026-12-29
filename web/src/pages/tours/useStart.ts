import { useState } from 'react'
import { useBank } from '@/data/context'
import { useStore } from '@/lib/store'
import { tourStore, type TourId } from './progress'

export interface TourControls {
  /** The tour of this tab, under way or paused. */
  open: TourId | undefined
  status: 'NEW' | 'OPEN' | 'FINISHED'
  busy: boolean
  begin: () => Promise<void>
  resume: () => Promise<void>
}

/** Starts a tour or goes on with it. The steps and the desks they look at load with the first press. */
export function useStart(): (tour: TourId) => TourControls {
  const { client } = useBank()
  const progress = useStore(tourStore)
  const [busy, setBusy] = useState(false)
  const during = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }
  const open = progress && progress.status !== 'FINISHED' ? progress.tour : undefined
  return (tour) => ({
    open,
    status: progress?.tour !== tour ? 'NEW' : open ? 'OPEN' : 'FINISHED',
    busy,
    begin: () => during(async () => (await import('./begin')).begin(client, tour)),
    resume: () => during(async () => (await import('./begin')).resume(client)),
  })
}
