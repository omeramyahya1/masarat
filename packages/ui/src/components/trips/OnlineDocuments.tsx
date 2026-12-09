import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TripReferenceData } from '@amd/shared/fleet'
import type { TripDetails } from '@amd/shared/billing'
import { createFormatters } from '../../lib/format'
import ManifestPage from './ManifestPage'
import PassengerManifestPage from './PassengerManifestPage'
import ReceiptPage from './ReceiptPage'

// An A4 sheet's width in CSS pixels (190 mm at 96 dpi), with a little room
const SHEET_PX = 190 * (96 / 25.4) + 8

// The receipt and the authorized manifest online, as printed (always in Arabic), scaled down to
// the width there is: a checkpoint officer reads them on a phone. The same sheets as
// CertificateModal, in the page instead of a dialog.
function OnlineDocuments({
  details,
  reference
}: {
  details: TripDetails
  reference: TripReferenceData
}): React.JSX.Element | null {
  const { i18n } = useTranslation()
  const ar = useMemo(() => i18n.getFixedT('ar'), [i18n])
  const fa = useMemo(() => createFormatters(true, ar), [ar])
  const box = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const fit = (): void => setZoom(Math.min(1, element.clientWidth / SHEET_PX))
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const { payment, certificate } = details
  if (!payment || !certificate) return null
  return (
    <div ref={box} className="w-full overflow-x-auto">
      <div className="flex flex-col items-center gap-6" style={{ zoom }}>
        <ReceiptPage
          details={details}
          payment={payment}
          certificate={certificate}
          reference={reference}
          ar={ar}
          fa={fa}
        />
        {details.trip.category === 'passenger' ? (
          <PassengerManifestPage
            details={details}
            certificate={certificate}
            reference={reference}
            ar={ar}
            fa={fa}
          />
        ) : (
          <ManifestPage
            details={details}
            certificate={certificate}
            reference={reference}
            ar={ar}
            fa={fa}
          />
        )}
      </div>
    </div>
  )
}

export default OnlineDocuments
