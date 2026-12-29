import type { OpReasonCode } from '@/sync/ops/reasons'
import type { AppLanguage } from '@/i18n'
import syncEn from '@/i18n/en/common.json'
import syncFr from '@/i18n/fr/common.json'

interface ReasonContext {
  adminName?: string
  detail?: string | null
}

const MESSAGES: Record<
  OpReasonCode,
  { en: (ctx: ReasonContext) => string; fr: (ctx: ReasonContext) => string }
> = {
  walk_in_sale_closed: {
    en: () => syncEn.walkInSaleClosed,
    fr: () => syncFr.walkInSaleClosed,
  },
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
  visit_not_found: {
    en: () =>
      'This bill has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Cette facture n'est pas encore arrivée sur le serveur. En attente de la prochaine mise à jour.",
  },
  payment_not_found: {
    en: () =>
      'This payment has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Ce paiement n'est pas encore arrivé sur le serveur. En attente de la prochaine mise à jour.",
  },
  bill_item_not_found: {
    en: () =>
      'This bill line has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Cette ligne de facture n'est pas encore arrivée sur le serveur. En attente de la prochaine mise à jour.",
  },
  service_not_found: {
    en: () =>
      'This service has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Ce service n'est pas encore arrivé sur le serveur. En attente de la prochaine mise à jour.",
  },
  batch_not_found: {
    en: () =>
      'This batch has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Ce lot n'est pas encore arrivé sur le serveur. En attente de la prochaine mise à jour.",
  },
  price_required: {
    en: ({ adminName }) =>
      adminName
        ? `A price is needed before adding this item to a regular bill. Ask your hospital's Admin: ${adminName}.`
        : 'A price is needed before adding this item to a regular bill.',
    fr: ({ adminName }) =>
      adminName
        ? `Un prix est nécessaire avant d'ajouter cet élément à une facture ordinaire. Demandez à l'administrateur : ${adminName}.`
        : "Un prix est nécessaire avant d'ajouter cet élément à une facture ordinaire.",
  },
  price_already_set: {
    en: () => 'A price was already set for this line.',
    fr: () => 'Un prix a déjà été défini pour cette ligne.',
  },
  item_cancelled: {
    en: () => 'This line was already cancelled.',
    fr: () => 'Cette ligne a déjà été annulée.',
  },
  item_already_dispensed: {
    en: () =>
      'This line cannot be cancelled because the pharmacy has already given it out.',
    fr: () =>
      "Cette ligne ne peut pas être annulée car la pharmacie l'a déjà délivrée.",
  },
  item_has_return_line: {
    en: () =>
      'This line cannot be cancelled because part of it was already taken off the bill.',
    fr: () =>
      'Cette ligne ne peut pas être annulée car une partie a déjà été retirée de la facture.',
  },
  bill_has_payments: {
    en: () =>
      'A pharmacist can only remove an item when nothing has been paid on the bill yet. Ask the cashier.',
    fr: () =>
      'Un pharmacien ne peut retirer un article que si rien n’a encore été payé sur la facture. Demandez à la caisse.',
  },
  products_only_for_pharmacist: {
    en: () =>
      'A pharmacist can only add or remove drugs and stock items. Ask the cashier for services.',
    fr: () =>
      'Un pharmacien ne peut ajouter ou retirer que des médicaments et articles en stock. Demandez à la caisse pour les actes.',
  },
  return_exceeds_left: {
    en: () => 'You cannot take off more than what is left on this bill line.',
    fr: () =>
      'Vous ne pouvez pas retirer plus que ce qui reste sur cette ligne de facture.',
  },
  invalid_payment_method: {
    en: () => 'This payment method is not enabled for this hospital.',
    fr: () => "Ce mode de paiement n'est pas activé pour cet hôpital.",
  },
  refund_exceeds_payment: {
    en: () => 'The refund cannot be higher than the payment itself.',
    fr: () =>
      'Le remboursement ne peut pas être supérieur au paiement initial.',
  },
  payment_already_closed: {
    en: () => 'One of the payments was already included in a cash closing.',
    fr: () =>
      "L'un des paiements a déjà été inclus dans une clôture de caisse.",
  },
  payment_not_owned: {
    en: () =>
      'Only the cashier and computer that took a payment can include it in a cash closing.',
    fr: () =>
      "Seul le caissier et l'ordinateur ayant encaissé un paiement peuvent l'inclure dans une clôture de caisse.",
  },
  nothing_to_close: {
    en: () => 'There are no open payments to close.',
    fr: () => "Il n'y a aucun paiement ouvert à clôturer.",
  },
  opening_already_exists: {
    en: () =>
      'A first count was already saved for this batch here. Use Count stock to correct it.',
    fr: () =>
      'Un premier comptage a déjà été enregistré pour ce lot ici. Utilisez Compter le stock pour le corriger.',
  },
  already_admitted: {
    en: () => 'This patient is already admitted on this visit.',
    fr: () => 'Ce patient est déjà hospitalisé sur cette visite.',
  },
  not_admitted: {
    en: () => 'This visit is not an admission.',
    fr: () => "Cette visite n'est pas une hospitalisation.",
  },
  already_discharged: {
    en: () => 'This patient was already discharged by another computer.',
    fr: () => 'Ce patient a déjà été sorti par un autre ordinateur.',
  },
  not_discharged: {
    en: () => 'This patient has not been discharged yet.',
    fr: () => "Ce patient n'est pas encore sorti.",
  },
  discharge_time_invalid: {
    en: () =>
      'The discharge time cannot be earlier than the current bed or in the future.',
    fr: () =>
      "L'heure de sortie ne peut pas être antérieure au lit actuel ni dans le futur.",
  },
  patient_already_admitted_elsewhere: {
    en: () => 'This patient is currently admitted on another visit.',
    fr: () => 'Ce patient est actuellement hospitalisé sur une autre visite.',
  },
  room_not_found: {
    en: () => 'This room was not found.',
    fr: () => 'Cette chambre est introuvable.',
  },
  room_price_required: {
    en: () => 'Set a price for this room before admitting a patient.',
    fr: () =>
      'Définissez un tarif pour cette chambre avant toute hospitalisation.',
  },
  issue_not_found: {
    en: () =>
      'This issue has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Cette anomalie n'est pas encore arrivée sur le serveur. En attente de la prochaine mise à jour.",
  },
  closing_not_found: {
    en: () =>
      'This cash closing has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Cette clôture de caisse n'est pas encore arrivée sur le serveur. En attente de la prochaine mise à jour.",
  },
  request_not_found: {
    en: () =>
      'This stock request has not arrived on the server yet. Waiting for the next update.',
    fr: () =>
      "Cette demande de stock n'est pas encore arrivée sur le serveur. En attente de la prochaine mise à jour.",
  },
  own_closing_forbidden: {
    en: () => 'Another person must confirm your own cash closing.',
    fr: () => 'Une autre personne doit confirmer votre propre clôture.',
  },
  own_transfer_forbidden: {
    en: () => 'Another person must confirm what you sent out.',
    fr: () => 'Une autre personne doit confirmer votre propre envoi.',
  },
  own_work_forbidden: {
    en: () => 'Another person must check your own work.',
    fr: () => 'Une autre personne doit contrôler votre propre travail.',
  },
  confirmed_payment_use_refund: {
    en: () => 'This payment was confirmed by the provider. Use Refund.',
    fr: () =>
      'Ce paiement a été confirmé par le fournisseur. Utilisez Rembourser.',
  },
  document_not_found: {
    en: () => 'This stock record has not reached the server yet.',
    fr: () => "Ce document de stock n'est pas encore arrivé sur le serveur.",
  },
  reason_required: {
    en: () => 'Please give a short reason before saving.',
    fr: () => "Veuillez indiquer une courte raison avant d'enregistrer.",
  },
  product_already_exists: {
    en: () =>
      'This product already exists. Open it in Settings to make changes.',
    fr: () =>
      'Ce produit existe déjà. Ouvrez-le dans les paramètres pour le modifier.',
  },
  already_decided: {
    en: () => 'Another person already answered this price list.',
    fr: () => 'Une autre personne a déjà répondu à cette liste de prix.',
  },
  not_owner: {
    en: () => 'Only the person who entered this list can do that.',
    fr: () => 'Seule la personne qui a saisi cette liste peut faire cela.',
  },
  too_early: {
    en: () => 'You can apply this after 3 days if nobody has answered.',
    fr: () => "Vous pourrez l'appliquer après 3 jours sans réponse.",
  },
  simple_roles_only: {
    en: () =>
      'Only Cashier, Pharmacist, Storekeeper and Viewer can be given this way.',
    fr: () =>
      'Seuls Caissier, Pharmacien, Magasinier et Lecteur peuvent être attribués ainsi.',
  },
  request_already_answered: {
    en: () => 'This request was already answered.',
    fr: () => 'Cette demande a déjà reçu une réponse.',
  },
  cannot_change_own_roles: {
    en: () => 'You cannot change your own roles.',
    fr: () => 'Vous ne pouvez pas changer vos propres rôles.',
  },
  cannot_reset_office_password: {
    en: () =>
      'Only the Director can reset the password of a Director, Accountant or Treasurer.',
    fr: () =>
      'Seul le Directeur peut réinitialiser le mot de passe d’un Directeur, Comptable ou Trésorier.',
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
