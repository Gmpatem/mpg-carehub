import type { OpReasonCode } from '@/sync/ops/reasons'
import type { AppLanguage } from '@/i18n'

interface ReasonContext {
  adminName?: string
  detail?: string | null
}

const MESSAGES: Record<
  OpReasonCode,
  { en: (ctx: ReasonContext) => string; fr: (ctx: ReasonContext) => string }
> = {
  forbidden_role: {
    en: ({ adminName }) =>
      adminName
        ? `This login does not have permission for this change. Ask your hospital's Admin: ${adminName}.`
        : "This login does not have permission for this change. Ask your hospital's Admin.",
    fr: ({ adminName }) =>
      adminName
        ? `Ce compte n'a pas l'autorisation pour cette modification. Demandez à l'administrateur : ${adminName}.`
        : "Ce compte n'a pas l'autorisation pour cette modification. Demandez à l'administrateur de votre hôpital.",
  },
  module_disabled: {
    en: () => 'This section is switched off for this hospital.',
    fr: () => 'Cette section est désactivée pour cet hôpital.',
  },
  unsupported_op: {
    en: () =>
      'This version of the app does not support this change yet. Check for an app update.',
    fr: () =>
      "Cette version de l'application ne prend pas encore en charge cette modification. Vérifiez les mises à jour.",
  },
  invalid_envelope: {
    en: () => 'This change was missing required details and could not be sent.',
    fr: () =>
      "Il manquait des informations obligatoires à cette modification et elle n'a pas pu être envoyée.",
  },
  invalid_content: {
    en: () =>
      'Some details in this change are not valid. Review them and enter the change again.',
    fr: () =>
      'Certains détails de cette modification ne sont pas valides. Vérifiez-les et saisissez à nouveau la modification.',
  },
  missing_device: {
    en: () =>
      'This computer is not registered yet. Reopen this hospital on a live connection to set it up.',
    fr: () =>
      "Cet ordinateur n'est pas encore enregistré. Ouvrez l'hôpital avec internet pour le configurer.",
  },
  number_in_use: {
    en: () => 'Another record already uses this number.',
    fr: () => 'Un autre dossier utilise déjà ce numéro.',
  },
  barcode_in_use: {
    en: ({ detail }) =>
      detail && detail !== 'product_barcodes' && detail !== 'barcode.link'
        ? `${detail} already uses this barcode.`
        : 'Another product already uses this barcode.',
    fr: ({ detail }) =>
      detail && detail !== 'product_barcodes' && detail !== 'barcode.link'
        ? `${detail} utilise déjà ce code-barres.`
        : 'Un autre produit utilise déjà ce code-barres.',
  },
  op_id_in_use: {
    en: () =>
      'This change could not be saved because its reference was already used elsewhere.',
    fr: () =>
      "Cette modification n'a pas pu être enregistrée car sa référence a déjà été utilisée ailleurs.",
  },
  barcode_move_requires_admin: {
    en: ({ adminName }) =>
      adminName
        ? `Only an Admin can move or remove a barcode. Ask your hospital's Admin: ${adminName}.`
        : 'Only an Admin can move or remove a barcode.',
    fr: ({ adminName }) =>
      adminName
        ? `Seul un administrateur peut déplacer ou retirer un code-barres. Demandez à l'administrateur : ${adminName}.`
        : 'Seul un administrateur peut déplacer ou retirer un code-barres.',
  },
  clinic_conflict: {
    en: () => 'This record belongs to another hospital and was not changed.',
    fr: () =>
      "Ce dossier appartient à un autre hôpital et n'a pas été modifié.",
  },
  patient_not_found: {
    en: () =>
      'This patient record has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Le dossier de ce patient n'est pas encore arrivé sur le serveur. En attente de la prochaine mise à jour.",
  },
  product_or_unit_not_found: {
    en: () =>
      'This product has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Ce produit n'est pas encore arrivé sur le serveur. En attente de la prochaine mise à jour.",
  },
  unknown_device: {
    en: () =>
      'This computer is not recognised by the server yet. Reconnecting now.',
    fr: () =>
      "Cet ordinateur n'est pas encore reconnu par le serveur. Reconnexion en cours.",
  },
  op_already_saved: {
    en: () =>
      'This change was already saved on the server and cannot be set aside.',
    fr: () =>
      'Cette modification a déjà été enregistrée sur le serveur et ne peut pas être écartée.',
  },
  op_set_aside: {
    en: () => 'An Admin already set this change aside.',
    fr: () => 'Un administrateur a déjà écarté cette modification.',
  },
}

export function describeOpReason(
  reason: string | null | undefined,
  lang: AppLanguage,
  ctx: ReasonContext = {},
): string {
  if (reason && reason in MESSAGES) {
    return MESSAGES[reason as OpReasonCode][lang](ctx)
  }
  return lang === 'fr'
    ? "Cette modification n'a pas été acceptée. Demandez à l'administrateur de votre hôpital."
    : "This change was not accepted. Ask your hospital's Admin."
}

export function hasTechnicalJargon(text: string): boolean {
  return /\b(?:op|uuid|database|sql|rpc|jwt|sync|payload|envelope)\b|_/i.test(
    text,
  )
}
