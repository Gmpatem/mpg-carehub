# Try camera scanning on an Android phone

This guide lets you open your local MPG Care Hub server (`http://localhost:4173`) and local Supabase (`http://localhost:64321`) on an Android phone over a USB cable. Because Chrome treats `http://localhost` as a secure context, the camera works with no HTTPS certificate.

## 1. Start the app on your PC

1. Open Docker Desktop and wait until it is running.
2. In `"E:\projects\MPG  Carehub"`, run:

   ```powershell
   fnm use 24
   pnpm try
   ```

3. Confirm `http://localhost:4173` opens in Chrome on the PC and local Supabase answers on `http://127.0.0.1:64321`.

## 2. Connect the Android phone over USB

1. On the phone, open **Settings > About phone** and tap **Build number** 7 times to enable Developer options.
2. Open **Settings > Developer options** and turn on **USB debugging**.
3. Plug the phone into the PC with a USB data cable and tap **Allow** on the debugging prompt.

## 3. Forward ports in Chrome on the PC

1. Open `chrome://inspect/#devices` in Chrome on the PC.
2. Confirm your phone appears in the list.
3. Click **Port forwarding...**.
4. Add both rows:
   - Port `4173` -> `localhost:4173`
   - Port `64321` -> `localhost:64321`
5. Tick **Enable port forwarding** and click **Done**.

## 4. Open and test on the phone

1. In Chrome on the phone, open: `http://localhost:4173/h/palm-valley/`
2. Log in as `store1` with the password shown by `pnpm try`.
3. Choose **Phone for the store** during setup (only Stock is shown, and no receipt numbers are reserved).
4. Open **Stock > Receive stock** (or Send out stock, Count stock, First counts).
5. Tap **Scan with camera**, allow camera access when Chrome asks, and point the back camera at a barcode from `docs/test-barcodes.html` (or a medicine box).
6. Check:
   - One box pauses after scanning with vibration (where supported).
   - **Next box** saves the row in the draft and resumes scanning.
   - **Done** stops the camera and returns to the card list.
   - Offline after first camera use: turn on Airplane mode on the phone and confirm scanning still reads without requesting any external server.

## What was verified here vs. not tested

- **Verified on this PC:** local preview server (`localhost:4173`), local Supabase (`127.0.0.1:64321`), local `zxing_reader.wasm` served from `/wasm/zxing_reader.wasm` with Workbox runtime caching and zero external requests, and the responsive `360 x 740` card layout.
- **Not tested without a physical phone:** USB debugging pairing, `chrome://inspect` port forwarding, physical back-camera autofocus, torch/light toggle, and vibration feedback on Android hardware.
