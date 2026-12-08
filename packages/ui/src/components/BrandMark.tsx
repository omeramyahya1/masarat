import { useTranslation } from 'react-i18next'
import mark from '../assets/brand/mark.svg'
import lockup from '../assets/brand/logo-horizontal.svg'

// The AMD logo (brand/README.md). The mark reads "AMD" and stands for the name in the headers,
// so it carries the translated name for screen readers.
export function BrandMark({ className = 'h-8 w-auto' }: { className?: string }): React.JSX.Element {
  const { t } = useTranslation()
  return <img src={mark} alt={t('app.name')} width={1514} height={464} className={className} />
}

// The full logo: the mark, a divider and the Arabic name (إعلان المانفيست المُسبق)
export function BrandLockup({
  className = 'h-16 w-auto'
}: {
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return <img src={lockup} alt={t('app.name')} width={3571} height={464} className={className} />
}
