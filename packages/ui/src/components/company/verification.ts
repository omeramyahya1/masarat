// The verification form's state and its checks in the browser, shared by sign-up and the company's
// Verification card (VerificationInputs draws it)
import type { CompanyDocumentType } from '@amd/shared/companyReview'
import { DOCUMENT_EXTENSIONS, MAX_DOCUMENT_BYTES } from '@amd/shared/fleet'
import type { IdType } from '@amd/shared/passengers'

// What a company sends for its verification besides its TIN: the applicant's ID (its type and
// number) and the two documents
export interface VerificationDraft {
  idType: IdType
  idNumber: string
  files: Record<CompanyDocumentType, File | null>
}

export const EMPTY_VERIFICATION: VerificationDraft = {
  idType: 'national_id',
  idNumber: '',
  files: { owner_id: null, tax_certificate: null }
}

// A file the API would refuse by its name or size (its first bytes are checked there)
export function fileProblem(file: File): 'invalid_document' | 'document_too_large' | null {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(extension)) return 'invalid_document'
  if (file.size > MAX_DOCUMENT_BYTES) return 'document_too_large'
  return null
}
