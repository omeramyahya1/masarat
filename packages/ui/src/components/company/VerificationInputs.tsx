import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Paperclip, X } from 'lucide-react'
import { COMPANY_DOCUMENT_TYPES, type CompanyDocumentType } from '@amd/shared/companyReview'
import { DOCUMENT_EXTENSIONS } from '@amd/shared/fleet'
import { ID_TYPES, type IdType } from '@amd/shared/passengers'
import type { VerificationDraft } from './verification'
import { FieldError, SelectField, TextField } from '../form/fields'
import { useFormat } from '../../lib/format'

// The applicant's ID type and number, and a slot per document. Used by sign-up and by the
// company's Verification card (sending its documents again).
function VerificationInputs({
  value,
  onChange,
  idError,
  fileErrors
}: {
  value: VerificationDraft
  onChange: (next: VerificationDraft) => void
  idError?: string | null
  // A message per slot (missing, wrong type, too large)
  fileErrors?: Partial<Record<CompanyDocumentType, string | null>>
}): React.JSX.Element {
  const { t } = useTranslation()
  const format = useFormat()
  const input = useRef<HTMLInputElement>(null)
  const target = useRef<CompanyDocumentType | null>(null)

  const choose = (docType: CompanyDocumentType): void => {
    target.current = docType
    input.current?.click()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label={t('verification.idType')}
          options={ID_TYPES.map((type) => ({ value: type, label: t(`idTypes.${type}`) }))}
          value={value.idType}
          onChange={(e) => onChange({ ...value, idType: e.target.value as IdType })}
        />
        <TextField
          label={t('verification.idNumber')}
          hint={t(`verification.idNumberHint.${value.idType}`)}
          error={idError}
          ltr
          autoComplete="off"
          maxLength={40}
          value={value.idNumber}
          onChange={(e) => onChange({ ...value, idNumber: e.target.value })}
        />
      </div>
      <input
        ref={input}
        type="file"
        hidden
        accept={DOCUMENT_EXTENSIONS.map((e) => `.${e}`).join(',')}
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so choosing the same file again still fires
          e.target.value = ''
          if (file && target.current)
            onChange({ ...value, files: { ...value.files, [target.current]: file } })
        }}
      />
      <ul className="flex flex-col gap-2">
        {COMPANY_DOCUMENT_TYPES.map((docType) => {
          const file = value.files[docType]
          const error = fileErrors?.[docType]
          return (
            <li key={docType} className="flex flex-col gap-1">
              <div
                className={`flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2.5 ${
                  error ? 'border-red-300' : 'border-stone-200'
                }`}
              >
                <FileText size={18} className="shrink-0 text-stone-400" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium text-stone-800">
                    {t(`companyDocuments.${docType}`)}
                  </span>
                  {file ? (
                    <span className="truncate text-xs text-stone-500" dir="auto">
                      {file.name} · {format.fileSize(file.size)}
                    </span>
                  ) : (
                    <span className="text-xs text-stone-400">{t('verification.fileHint')}</span>
                  )}
                </div>
                {file ? (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('verification.removeOf', {
                      name: t(`companyDocuments.${docType}`)
                    })}
                    onClick={() =>
                      onChange({ ...value, files: { ...value.files, [docType]: null } })
                    }
                  >
                    <X size={16} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => choose(docType)}
                  >
                    <Paperclip size={16} />
                    {t('verification.choose')}
                  </button>
                )}
              </div>
              {error && <FieldError message={error} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default VerificationInputs
