# Cashier receipts and shared office navigation — stage 14

Payments, refunds and correction slips now start a PDF download automatically. The normal payment confirmation shows the amount, change and remaining balance without a reprint action. Receipt history offers explicit PDF downloads and printed copies. On a desk configured for a receipt printer, CareHub additionally requests printing and keeps the PDF backup. See [desk setup](../../receipt-printer-setup.md).

A walk-in sale with any positive original payment stays closed to additional items, including after a refund or correction. Search, barcode additions, stale draft saves, local transactions and the server enforce the rule. Identifying the buyer allows continued care on an ordinary patient bill. Financial corrections and refunds remain available.

Every office navigation group respects the user's toggle, including the group containing the current page. Administration, Cash and money, and Stock and control/Control share click, Enter and Space behavior. Choices remain saved per staff member and hospital on this computer, including after signing back in.

## Implementation

- Existing translated receipt DOM → presentation document → PDF worker → browser download. Embedded static Inter regular/bold fonts support accented names and avoid variable-font rendering defects. Fonts and worker assets are included in PWA precaching.
- `src/lib/paperDocument.ts`, `paperPdf.ts` and `paperPdfClient.ts` handle presentation and output without reading hospital data. `src/sync/receiptOutput.ts` owns font requests and the computer preference; `src/db/receiptOutput.ts` reads that preference.
- `PrintPortal` retains its default printing behavior for bills, shift summaries and other papers. Automatic receipts opt into download or printer plus download. Stale asynchronous failures cannot affect the next receipt.
- `src/rules/cashier.ts` defines the walk-in lock. Local apply and migration `20261229000100_cashier_paid_walk_in.sql` enforce it without changing recorded payments. Apply the migration before using the new build with a remote database.
- `SideMenu` respects the supplied collapsed state for every group. No permissions, menu items or role defaults change.

## Validation

The isolated stage source passed all 413 unit tests, formatting, lint, TypeScript and design checks. The paid-walk-in database suite and existing security/isolation suites passed (138 pgTAP assertions). Sixteen distinct browser tests passed across the targeted runs: automatic PDF downloads, download failure/recovery with no extra payment, paid/refunded walk-in lock, online/offline printer requests, saved navigation toggles for Director, Treasurer and Accountant, and existing cashier money-safety/office workflows. The final font changes were rechecked through the five receipt/navigation browser flows and the independent PDF renders.

The production entry JavaScript is **298.13 kB gzip**, below the specification's **300 kB** limit. PDF creation stays outside that entry bundle. The source snapshot was checked independently of unrelated in-progress sign-in changes in the local workspace.

PDFs were independently rendered with Poppler and checked visually. Alphabet, digits, accented names, embedded glyph outlines, long-receipt pagination and receipt lifecycle have automated coverage. Physical paper output still requires a test on the actual cashier printer; a browser cannot confirm printer connectivity or paper delivery.

All review data is synthetic. Screenshots use 1366 × 768. The PDF preview shows the same downloaded sample receipt.

## Review images

- [Payment confirmation](payment-saved.png)
- [Closed walk-in and refund history](paid-walk-in-locked.png), [French](paid-walk-in-fr.png)
- [This computer's receipt setting](printer-setting.png)
- Navigation: [Director](admin-expanded.png), [Treasurer](treasurer-expanded.png), [Accountant](accountant-expanded.png)
- [Downloaded sample PDF](sample-receipt.pdf), [rendered receipt](sample-receipt.png), [accented text](accented-text.png), [complete alphabet and digits in both weights](alphabet.png)

## Limits

Silent printing needs browser/default-printer configuration; merely connecting a printer cannot enable it. The browser controls the download directory and permissions. The app describes printing as requested, and starts a PDF backup even in printer mode. A receipt failure never rolls back or repeats a saved payment.

The PDF libraries are loaded in a worker only when output is needed. The existing speed smoke check measured a 40-row bill selection at 103 ms and opening New bill at 364 ms; these are end-to-end visibility measurements rather than the specification's button-feedback measurement. The test is unchanged.
