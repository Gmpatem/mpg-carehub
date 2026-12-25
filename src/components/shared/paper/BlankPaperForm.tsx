import { useTranslation } from 'react-i18next'

export function BlankPaperForm({
  hospitalName,
  address,
  phone,
  isTestData,
}: {
  hospitalName: string
  address?: string | null
  phone?: string | null
  isTestData?: boolean
}) {
  const { t } = useTranslation('cashier')
  const blankRows = Array.from({ length: 12 }, (_, idx) => idx)

  return (
    <div className="paper-a4" data-testid="blank-paper-form">
      {isTestData ? (
        <div className="paper-receipt-banner">{t('paper.testData')}</div>
      ) : null}
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="font-bold">{hospitalName}</div>
          {address ? <div>{address}</div> : null}
          {phone ? <div>{phone}</div> : null}
        </div>
        <div className="font-bold">{t('paper.blankFormTitle')}</div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <div className="paper-a4-field">{t('paper.blankPatientName')}</div>
        <div className="paper-a4-field">{t('paper.blankDate')}</div>
        <div className="paper-a4-field">{t('paper.blankPhone')}</div>
        <div className="paper-a4-field">{t('paper.blankAgeSex')}</div>
      </div>

      <div className="mt-3">{t('paper.blankEmergency')}</div>

      <table className="paper-a4-grid">
        <thead>
          <tr>
            <th>{t('paper.blankItem')}</th>
            <th>{t('paper.blankQty')}</th>
            <th>{t('paper.blankUnit')}</th>
            <th>{t('paper.blankPrice')}</th>
            <th>{t('paper.blankAmount')}</th>
          </tr>
        </thead>
        <tbody>
          {blankRows.map((rowIdx) => (
            <tr key={rowIdx}>
              <td />
              <td />
              <td />
              <td />
              <td />
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <div>{t('paper.blankMethod')}</div>
        <div className="paper-a4-field">{t('paper.blankRef')}</div>
        <div className="paper-a4-field">{t('paper.blankPaid')}</div>
        <div className="paper-a4-field">{t('paper.blankChange')}</div>
        <div className="paper-a4-field">{t('paper.blankCashierSig')}</div>
        <div className="paper-a4-field">{t('paper.signature')}</div>
      </div>
    </div>
  )
}
