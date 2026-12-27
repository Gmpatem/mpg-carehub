import { useEffect, useState } from 'react'

export type PanelLayout = 'phone' | 'tablet' | 'desktop'

function layoutNow(): PanelLayout {
  if (window.innerWidth < 900) return 'phone'
  if (window.innerWidth < 1100) return 'tablet'
  return 'desktop'
}

/** One panel on a phone, two on a tablet, all three beside each other else. */
export function usePanelLayout(): PanelLayout {
  const [layout, setLayout] = useState(layoutNow)
  useEffect(() => {
    const onResize = () => setLayout(layoutNow())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return layout
}
