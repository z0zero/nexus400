import { lazy, Suspense } from 'react'
import { useBank } from '@/data/context'
import { useStore } from '@/lib/store'
import { tourStore } from '@/pages/tours/progress'

const Guide = lazy(() => import('@/pages/tours/Guide'))

/** The step of a guided tour, on every page while a tour is under way. Its code loads with the first tour. */
export function TourGuide() {
  const { client } = useBank()
  const progress = useStore(tourStore)
  if (!client.demo || !progress || progress.status === 'FINISHED') return null
  return (
    <Suspense>
      <Guide progress={progress} />
    </Suspense>
  )
}
