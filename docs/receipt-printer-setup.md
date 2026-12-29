# Cashier receipt setup

After a payment, refund or correction, CareHub prepares a receipt PDF automatically. Payment confirmation shows the saved amount, change and balance. It has no routine reprint prompt. Receipt history still offers deliberate printing and PDF downloads, marked as copies.

In **Administration → Computers → This computer**, choose the receipt output:

- **Download PDF automatically** is the default. It starts a browser download without opening print preview.
- **Receipt printer and PDF backup** downloads the PDF and then requests printing through this computer's browser and default printer.

This choice belongs to the current computer and hospital. It does not alter another computer's setup. PDFs use 80 mm receipt width, embedded Inter fonts for English and French names, and additional pages for long receipts. The font and worker are cached with the installed app for offline use.

## Configure a cashier desk

1. Install and test the printer in Windows. Select it as the default printer and configure its receipt paper size.
2. Select **Receipt printer and PDF backup** in CareHub on that desk.
3. For unattended printing, have the desk administrator configure the browser. Chrome supports the managed [SilentPrintingEnabled policy](https://chromeenterprise.google/policies/silent-printing-enabled/). A dedicated Chrome cashier shortcut can alternatively use `--kiosk-printing`; use a dedicated profile with its default printer already selected. These settings affect other printing from that profile too. CareHub does not change Windows or browser policies.
4. Check the browser's download location. Use Downloads and turn off **Ask where to save each file** if automatic saving is required. The browser controls the location and may require permission for multiple automatic downloads. CareHub cannot force a directory.
5. In the sample hospital, make one test payment and confirm that a readable PDF is saved and one paper receipt prints. Test offline and with the printer disconnected before using a real cashier desk.

An ordinary browser's [`window.print()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/print) opens print preview unless the browser has been configured for silent printing. A connected printer alone does not enable silent output.

## Receipt recovery

The browser does not report whether paper actually printed or a printer is disconnected. CareHub therefore retains the automatic PDF backup even in printer mode. The status describes a download starting or printing being requested, never physical delivery.

If receipt generation fails, the payment stays saved. Use **Retry receipt** to regenerate the PDF; this never creates another payment. If the confirmation has been closed, open the payment in receipt history and download or print its copy. Do not take the payment again to obtain a receipt.

PDF creation runs in a worker so that font parsing and long-receipt layout do not block typing. Receipt content is taken from the existing translated paper snapshot; it does not recalculate bill amounts.
