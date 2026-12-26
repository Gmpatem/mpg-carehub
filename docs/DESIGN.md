# CareHub design system: Clear desk

Version 1.15. Locked on 24 December 2026.

This file is the only source for how CareHub looks and is worded. `docs/SPEC.md` decides what the app does. If a screen is not described here, build it from the page layouts and components below. Do not invent a new look.

**Rules for the coding agent**

1. Use only the tokens and components named here. Values are written once, in `src/styles/tokens.css`. Section 13 says where everything lives.
2. Do not restyle, "improve" or modernise anything unless this file changes first.
3. If something is missing, use the closest existing component and list the gap in your report.
4. Drawings of the screens are in `docs/design/` when provided. Where a drawing and this file differ, this file wins.

## 1. Principles

- One screen, one job, one main button.
- The main button is always in the same place: at the bottom of the right panel on work pages, or at the top right on list pages.
- Money is the largest thing on the screen.
- Say it in words. Colour only supports the word.
- Only what changed moves. Everything else stays exactly where it was.
- Every action answers at once. Movement is short and always means something.
- Care comes first. No screen may force payment before help is given.

## 2. Tokens

Five finished files come with this document. Copy them as they are. If one is missing, stop and ask for it: do not write your own.

| File | Holds |
|---|---|
| `src/styles/tokens.css` | Every colour, size, corner, shadow, width and time. The only place values are written. |
| `src/styles/theme.css` | Connects the tokens to Tailwind and shadcn/ui names. It also removes Tailwind's own colours, text sizes, corners, shadows and animations, so a class such as `bg-red-500` does nothing. |
| `src/styles/motion.css` | All movement, using the times in `tokens.css` |
| `src/styles/states.css` | How open, checked and selected states of shadcn/ui parts are recognised, such as `data-open:` and `data-checked:`. Without it they silently lose their look. |
| `src/styles/index.css` | Loads the four files above and the font. The only stylesheet the app imports. |

Useful class names: `bg-main`, `text-ink-quiet`, `border-control`, `text-sm` (14), `text-base` (16), `text-lg` (18), `text-2xl` (24), `text-4xl` (40), `rounded-md` (6), `rounded-sm` (4), `shadow-lg`, `h-control` (48), `h-control-sm` (44), `h-control-lg` (56), `h-row` (52), `w-menu`, `w-panel`, `max-w-dialog`, `animate-page`, `animate-dialog`, `animate-glow`.

There is no dark mode.

### Where each colour goes

| Token | Use it for | Never for |
|---|---|---|
| `main` | The main button, search box edge, selected choice edge, progress bar | Decoration, large areas |
| `main-dark` | Main button when hovered or pressed, links, current menu text | |
| `main-soft` | Current menu item, selected choice, highlighted search result | |
| `ink-quiet` | Labels, table headings, second lines, placeholder text | Amounts owed, warnings |
| `control` | Edges of fields, buttons and quantity controls | Box edges |
| `line`, `line-soft`, `line-strong` | Box edges, row lines, line under table headings | Fields and buttons |
| `danger` | Edge of a field with an error, buttons that cannot be undone | Money owed |
| `focus` | Keyboard position only | Anything else |

### Hospital colours

Each hospital picks one main colour in Settings from this tested set. The hospital's record stores the code, never a colour value.

| Code | English | French |
|---|---|---|
| `teal` (standard) | Teal | Bleu-vert |
| `blue` | Blue | Bleu |
| `green` | Green | Vert |
| `purple` | Purple | Violet |
| `plum` | Plum | Prune |
| `slate` | Slate | Gris ardoise |

- `data-brand` on the `html` element switches the colour, such as `data-brand="blue"`. A missing or unknown code shows teal.
- Each set has the same five tokens in `tokens.css`: `main`, `main-dark` (hover), `main-soft` (tint), `main-glow` and `field-ring`. Nothing else changes with the hospital: text, backgrounds, status colours, keyboard focus, font, sizes and layout stay the same.
- In every set, text passes 4.5:1 and edges pass 3:1. `check:design` tests each set.
- There is no red, orange or yellow, because those mean errors, money owed and keyboard focus. A hospital with a red logo can use Plum or Slate. There is no free colour picker.
- Set the code before the first paint, so the standard colour never flashes. When it changes, update `data-brand` and the title-bar colour in place, without a reload or fade.

### Type

The font is Public Sans, saved inside the app (`public-sans-latin-wght-normal.woff2` from `@fontsource-variable/public-sans`, about 27 KB). Never load it from the internet.

| Role | Size / line | Weight |
|---|---|---|
| Balance and change | 40 / 48 | 700 |
| Page title, dialog title | 24 / 32 | 700 |
| Section title, totals, large button | 18 / 24 | 700 for titles and buttons, 600 for amounts |
| Normal text, fields, table cells | 16 / 24 | 400; 600 for labels and first table column |
| Table headings, help, status labels, top strip | 14 / 20 | 600 or 700; 400 for help |

Nothing is smaller than 14 px. No italics and no words in all capitals, except `TEST DATA` and `COPY`.

### Space, shape and size

- Spacing steps: 4, 8, 12, 16, 24, 32 px. Nothing between.
- Corners: 6 px for boxes, fields and buttons. 4 px for status labels and key hints.
- Boxes have a 1 px `line` edge and no shadow. Only things that float (dialogs, open search results, short confirmations) have one: `0 8px 24px rgba(20, 38, 43, 0.24)`.
- Fields and normal buttons: 48 px high. Large main button: 56 px. Small controls inside table rows: 44 px, the smallest allowed.
- Table rows: 52 px. Table heading: 40 px.
- Icons: 20 px outline icons from `lucide-react`, only in the menu and the remove button. Import them one by one.

### Motion

Motion shows what changed. It never makes anyone wait: the person can type or click while it plays.

| What moves | How | Time |
|---|---|---|
| Button hover and press | Background changes; the button moves down 1 px when pressed | 100 ms |
| New page | Content fades in. The menu and top strip never move. | 120 ms |
| Dialog opens | Backdrop fades, box fades in and rises 8 px | 160 ms |
| Dialog closes | At once | 0 |
| Item just added, or bill just changed | The row starts `main-glow` and fades to normal | 1.2 s |
| Success tick | Fades in and grows from 70% | 220 ms |
| Working ring inside a button | Turns | 0.8 s a turn |
| Placeholder bars | Fade gently between 100% and 50% | 1.4 s |

- Use only CSS, with `ease-out`. Animate only `opacity` and `transform`, except for the button and row colours above. These stay smooth on old computers.
- Never animate width, height, position, blur, shadows or money amounts. No sliding pages, bouncing or confetti.
- Replace the default shadcn/ui animations with these. Do not install an animation package.
- Under `prefers-reduced-motion: reduce`, turn all of it off. The words still tell the full story.

## 3. Page frame

Every screen after login uses this frame.

```
+-----------+--------------------------------------------------+
| [Logo]    | TEST DATA...                 Online. Last sync.. |  top strip
| Hospital  +--------------------------------------------------+
|           | Page title   details                    [Button] |
| Menu item |                                                  |
| Menu item |  page content                                    |
|           |                                                  |
| Name      |                                                  |
| Lock      |                                                  |
| EN | FR   |                                                  |
+-----------+--------------------------------------------------+
```

- **Menu top:** the hospital's logo, then its short name in 16 px bold `ink`, on up to two lines. The rules are in "Hospital identity" below.
- **Menu:** 208 px wide, white, 1 px `line` on the right. Items are 48 px high with an icon and a word. The current item has a `main-soft` background, `main-dark` bold text and `aria-current="page"`.
- **Menu items, in this order, showing only what the business uses and the person's roles allow:** Cashier, Patients, Admitted, Close shift, Pharmacy, Stock, Reports, Settings.
- **Menu bottom:** the person's name as a button, with the computer's name under it, then **Lock**, then the English and Français buttons.
- **Top strip:** 28 px, 14 px bold text. The test notice is on the left. The connection status is on the right and opens the sync details when clicked. In the test version the strip is `warn-bg`. In live use it is `surface`, and turns `warn-bg` when offline or when something needs attention.
- **Page content:** 24 px space at the sides and bottom, 16 px between parts.

### Hospital identity

The app looks like the hospital's own. The product name (`src/config/brand.ts`) appears only as one small line on the login page, on the hospital code page and in Settings. Each hospital has its own address, so its look is there from the first visit.

| Where | With a logo | Without a logo |
|---|---|---|
| Menu | Logo in a space 160 × 48 px, short name under it | Short name only, 18 px bold in `main` |
| Menu at 104 px (small tablet) | Logo in 80 × 40 px, no name | Short name, 14 px bold, up to three lines |
| Upright tablet, beside the menu button | Short name | Short name |
| Login | Logo in 240 × 72 px, full name under it at 24 px, product name at the bottom in 14 px `ink-quiet` | Full name at 24 px, product name at the bottom |
| Installed app: icon, window title and Start menu | Icon made from the logo, short name | Icon with initials, short name |
| Receipts and other papers | Full name, address and phone, without the logo | The same |

**Logo rules**

- PNG or JPG, any shape. The app makes it at most 400 px wide and 50 KB before saving. If it cannot, say "This picture is too detailed. Try a simpler one."
- It always fits inside its space whole: never cropped, stretched, enlarged beyond its own size, recoloured, rounded or framed. In the menu it lines up on the left. On login it is centred.
- It always sits on white. Transparent parts become white when it is saved.
- The space has a fixed height, so nothing moves when the logo appears.
- Its text for screen readers is empty where the name is beside it, and the short name where the name is not shown.
- With no logo, show the name only. Never show a grey box or a sample logo. Initials are only for the app icon.
- If the file cannot be read, keep the old logo and say "Choose a PNG or JPG picture."

**App icon**

The app makes the icon when the hospital's profile is saved, as PNG at 192 × 192 and 512 × 512 px. It uses the original picture, before it is made smaller, so the icon stays sharp. It reads the `main` colour from the page's CSS, never from a value in the code.

| The hospital has | The icon shows |
|---|---|
| A logo up to twice as wide as it is high | The whole logo, centred on white, in the middle 80% of the square |
| A wider logo | Initials, because a wide logo is too small to read as an icon. There is no separate icon picture to choose. |
| No logo | Initials |

- **Initials:** the first letters of the first two words of the short name, in white bold capitals on the hospital's `main`. The letters are 40% of the square's height. Skip small words such as "of", "the", "de", "la" and "du". One-word names use one letter. "Palm Valley Hospital" gives PV.
- **Phones and tablets that cut icons into a circle:** make one more 512 × 512 px icon marked `maskable`. The logo stays in the middle 56% of the square, so no corner is cut. Initials stay the same size.
- The square has no rounded corners, edge or shadow. The device adds its own.
- The preview in Settings shows the icon at 48 px, so the Admin sees it before saving.
- After a new icon, short name or colour is saved, one Notice in Settings says: "Computers that already have the app keep the old icon until someone opens the app's menu and chooses Review app update."

**Names:** the short name has at most 30 letters and is used on screen. The full name is used on login and paper, and wraps instead of being cut.

**Hospital code page**, at the plain address `/`: one centred white box, 400 px wide, in teal, without the menu.

- From the top: the product name as the title, the field "Hospital code" with the help text "Ask your hospital's Admin.", the main button **Continue**, then the English and Français buttons.
- The field has the focus. Enter does the same as Continue. Small and capital letters both work, and spaces at the ends are ignored.
- Continue opens the hospital's login page. While it is being looked up, the button says "Opening…".
- An unknown code shows "No hospital has this code. Check it and try again." under the field, and the typed code stays.
- With no internet: "No internet. Connect once to open your hospital on this computer."
- An unknown hospital address opens this same page, with the notice "This address is not correct. Enter your hospital code." above the field.
- It never lists or suggests hospitals.

**Settings, Hospital:** the Admin edits the full name, short name, logo, main colour, address, phone and receipt message on one page. The six colours are choice buttons, each with a dot of its colour and its name. A preview of the menu and the receipt on the right follows each change. The rest of the app changes only after **Save**. "Remove logo" can be undone from the short confirmation.

### Setting up a new hospital

The spec decides the steps and rules ("Setting up a new hospital"). The Admin fills in the normal Settings pages, in any order. There is no setup guide. Typing uses the `EntryTable` in section 4.

With one Admin only, a Notice on the Staff page says "Add a second Admin, so the hospital is never locked out."

**Settings, Hospital:** the preview follows each change at once, but the app itself changes only after **Save**. Above Save, one line says "Not saved yet." or "Everything is saved." Leaving the page with changes asks "Save your changes?", with **Do not save** and **Save**.

**Settings, Staff:** columns Name, Username, Roles, Status and an **Edit** button.

- The username fills itself in from the first name, and follows the name until someone types in it. If it is taken, the message offers a free one: "Daniel Ashu already uses this. Try daniel.l." It cannot be changed later, so Edit shows it as plain text.
- Under the role buttons, one line for each chosen role says what it allows, such as "Cashier: patients, bills and payments."
- A person who still has to use their one-time password has the label "First login needed".
- **Reset password** and **Deactivate** are inside Edit. Each changes the content of the same dialog to ask once, then Reset password shows the new one-time password. Edit on a deactivated person offers **Activate again**, which also gives a new one-time password.
- The last active Admin cannot lose the Admin role or be deactivated: "Helen Mbua is the only Admin. Make another person Admin first."
- Without internet, a Notice explains why, and the buttons are off.

**Setting a password:** the help text under Password, everywhere a password is set, is "At least 8 characters." If it is shorter, the same words turn into the error message. A Show button sits inside the field. The first Admin and new staff log in with a one-time password, then see "Set your own password", then choose a PIN.

**A new computer:** after someone logs in on a computer the app does not know yet and has chosen a PIN, one centred white box, 560 px wide, asks "What is this computer mainly for?"

- Four choice buttons, two in a row: Cashier, Pharmacy, Store, Office. Without a pharmacy, Pharmacy and Store are left out. The one that fits the person's roles is already chosen.
- Under them, the field "Name of this computer", already filled in with the next free name, such as "Cashier 2". It follows the choice until someone types in it.
- Help text: "Everyone can still log in here and do all their work. This only sets the computer's name and first screen."
- The main button is **Install**, as below. This page appears once on each computer. An Admin can change the choice later.

**Install the app:** on the same page, under the name.

- Above the button: the app icon at 64 px with the hospital's short name, as it will look on the desktop.
- The main button is **Install**. It opens Chrome's own question, so save the choice first or in the background: Chrome only opens it straight after a click.
- When Chrome does not offer it, the button is replaced by three numbered lines: "1. Press the three dots at the top right of Chrome. 2. Choose Cast, save and share, then Install page as app. 3. Press Install." In French, use the names that the French version of Chrome shows. In another browser: "Open this page in Chrome to install the app."
- If the person says no to Chrome's question, nothing is an error. The button stays.
- After installing: a tick and "Installed. Open Palm Valley Hospital from the desktop."
- **Continue without installing** is always there as an `other` button. The app also works in a normal Chrome tab.

**Settings, Computers:** a normal table.

- Above it, in one line: "On each computer, open this address in Chrome and log in.", then the address in 18 px bold with a **Copy** button.
- Columns: Computer, Department, Last sync, and a **Change** button, which opens a dialog with the name and department. Test scanner and the sound choice for this computer are on the same page.

**Services, drugs and stock by hand:** typing, and ticking from the ready drug list, are the only ways to enter them. They are three of the sections in Settings: Services, Drugs, Prices and stock. Without a pharmacy, only Services is there. An Admin finds them in Settings, and a Storekeeper finds Prices and stock under Stock, with the price as plain text.

- **Services:** a search box, then an `EntryTable` with Name, Category, Price and a **Stop using** button. Nothing is ever deleted: a stopped service leaves the list and cannot be added to a new bill, while old bills keep it. The confirmation offers Undo. A third filter, "Stopped", appears when there is at least one, and its rows have **Use again**.
- **Drugs:** a search box, then a list with a tick box, drug, strength and form. Rows are 52 px high and the whole row can be pressed. Two choice buttons filter it: "All" and "Chosen", with the number chosen. Each tick is saved at once. Taking a tick away stops the drug in the same way. If some are still counted in stock, the tick stays and a dialog says how many: "Use them up or remove them from stock first." When nothing matches, the last row is **Add "Coartem 20/120"**, which opens a dialog for name, strength and form.
- **Prices and stock:** a search box, then an `EntryTable` with one row for each chosen drug: Drug, Price, Pack of, In store, In pharmacy, Expiry, Batch (optional). The price is for one tablet, bottle or piece. **Add expiry**, at the end of the row, adds a row under the same drug, without repeating its price. That row has **Remove**. A count without a date shows "Expiry needed". The drug's name opens its product page, and this is how an Admin gets there.
- **What is built when:** Stage 3 builds Price and Pack of. The columns for counts and expiry, and the page under Stock for a Storekeeper, come with opening stock in Stage 5.
- One line above the table says what is left: "18 drugs still need a price. 22 still need a count." It counts down as rows are finished, and at the end says "All drugs have a price and a count." Choice buttons filter the rows: All, Price needed, Count needed. A finished row stays in view until the filter is pressed again, so nothing jumps while typing.

**About, in Settings:** product name, version, and this line in 14 px: "The drug list is based on the electronic WHO Model List of Essential Medicines (World Health Organization, CC BY 3.0 IGO) and was changed for this app. WHO does not endorse this product." The licence name is a link. Never show the WHO logo.

### Changing person: lock and PIN

Computers are shared. Any person can use any computer, and changing person takes a few seconds, also without internet.

**Lock:** a **Lock** button sits at the bottom of the menu, under the person's name. It locks at once, without a question. The app also locks after 10 minutes without use.

**Lock screen:** one centred white box, 560 px wide, with the hospital's logo and name as on the login page. It replaces the whole page, so no patient or amount can be read behind it.

1. **Names:** "Who is working?", then one button for each person who has logged in on this computer: 56 px high, two in a row, name in bold and roles in 14 px under it. The last person to use the computer comes first and has the focus. With more than 8 people, the list scrolls inside the box. The last button is **Someone else**, which opens the normal login page.
2. **PIN:** the person's name, then the PIN field (`PinField`). The app checks it when the fourth digit is typed, so there is no button. Links under it: **Forgot PIN?** and **Back to names**. `Esc` also goes back.

- **PIN field:** one field drawn as four boxes, 48 × 56 px, with a dot for each digit. It opens the number keyboard on a tablet. It is never saved by the browser.
- After the right PIN, the person's own page opens within the normal 120 ms fade. There is no welcome message.

| Problem | What the screen says |
|---|---|
| Wrong PIN | "Wrong PIN. 3 tries left." The boxes empty and keep the focus. No shaking. |
| 5 wrong tries | "Too many tries. Try again in 0:58, or use your password." The boxes are off and the time counts down. Other people can still unlock. |
| Forgot PIN | The login page with the username filled in. After the password, the person chooses a new PIN. |
| Password needed, no internet | "No internet. Your password needs a connection. Another person can still unlock with a PIN." |
| 30 days without use here | "You have not used this computer for 30 days. Log in with your password." |

**Choosing a PIN:** after the first login on a computer, and after a new staff member has set their own password. One centred white box, 400 px wide: "Choose a PIN for this computer", the help text "4 digits. You will use it each time you unlock.", a PIN field, then "Type it again". The second field appears in its reserved space after the first is full. If they differ: "The PINs are not the same. Type it again.", and both empty. It saves when they match.

**Unfinished work:** after unlocking, the person is exactly where they were: same page, open dialog, typed text, scroll and focus. If another person unlocks, they see their own page and never the first person's draft. A save that has started always finishes. The working state never blocks Lock.

**The person's name in the menu** is a button. It opens a dialog with **Change PIN**, **Change password** and **Sign out of this computer**. Sign out removes the person's name from the lock screen. If work has not been sent yet, the dialog says "2 changes are not sent yet. Connect to the internet before signing out. You can lock the computer now." with **Lock** as the main button.

**One menu for all roles:** a person with several roles sees one menu with everything their roles allow, each item once, in the usual order. There is no role switch. Buttons they may not use are not shown. The first page is the computer's department if their roles include it, or else the first item in their menu.

### Four page layouts. Every screen uses one of them.

| Layout | Structure | Screens |
|---|---|---|
| **Work page** | Left: search box, then the table or form. Right: a 304 px panel with the facts and, at its bottom, the main button and up to two other buttons. | Bill, New patient, Dispense, Admit, Discharge, Receive stock, Send out stock, Count stock, New list, Ask the store, Delivery, Stock check, Close shift |
| **List page** | Title with the main button at the top right, then the search box and filters, then one table across the page. | Cashier home, Patients, Admitted, Pharmacy waiting list, Stock, Staff, Services, Products, Debts, Closings |
| **Report page** | Title with Export to Excel, then date and report choice, then one row of key figures, then tables. No charts in the test version. | Overview, Money, Stock report |
| **Dialog** | One short task over the current page. | Take payment, Refund, Correct, Cancel item, Return, Add or edit staff, price or product |

- Detail pages (Patient, Product) use the work page layout, with the facts and buttons in the right panel.
- On a Work page, the right panel stays in place while a long table scrolls, so its main button is always there.
- The Admin's settings sections and the reports use one row of choice buttons (section 4), not extra menu items. Settings: Hospital, Staff, Services, Drugs, Prices and stock, Computers, About. Reports: To receive (only for who receives), Overview, Live, Money, Debts, Closings, Stock, Stock checks, Activity log, Issues. A date field comes after the row, so the buttons stay in the same place.
- Login, the hospital code page, setting a password and choosing a PIN use one centred white box, 400 px wide, without the menu. The lock screen and "What is this computer mainly for?" use the same box at 560 px.
- When a table is longer than the screen, the table area scrolls. The right panel, its buttons and the search box stay visible.

### Screen sizes

The first size to design and test is 1366 × 768. The space left inside the app window is about 1366 × 700.

| Width | What changes |
|---|---|
| 1200 px and more | As drawn |
| 900 to 1199 px (10-inch tablet, lying down) | The menu becomes 104 px wide, with the word under the icon. The name and Lock stay, and language moves into the person's dialog. The Bill table hides the Price column. The right panel stays. |
| 600 to 899 px (tablet, upright) | The menu becomes a button at the top left. The right panel moves under the content, and its main button stays fixed at the bottom with the balance. |
| Below 600 px (phone) | Reports and the Stock pages must work. Stock rows become cards, with buttons at least 44 px high, input text of at least 16 px and the main button always in view. The menu becomes a short bar at the top with the hospital, Reports, Settings for an Admin, and Lock. Key figures stand two in a row. Tables scroll sideways inside their box, and the first column stays in place. |

On screens wider than 1600 px, the page content stops growing at 1392 px and stays on the left.

## 4. Components

Build each once. Restyled shadcn/ui parts (button, dialog, select) live in `src/components/ui/`. Our own parts (Field, Choice, SearchBox, DataTable, Quantity, Money, SidePanel, Status, SyncStatus, Notice, Toast, HospitalMark, EntryTable, PinField, ScanResult) and the page layouts (WorkPage, ListPage, ReportPage) live in `src/components/shared/`. Screens may not restyle them.

### Button (`Button`)

| Kind | Look | Rule |
|---|---|---|
| `main` | `main` background, white 700 text | One per screen or dialog |
| `main`, large | As above, 56 px high, 18 px text | In the right panel and on login |
| `other` | White, 1 px `control` edge, 600 text | Everything else |
| `danger` | `danger` background, white 700 text | Only inside a confirming dialog |

- States: hover and pressed `main-dark` (or `page` for `other`). Not available: `info-bg` with `ink-quiet` text, and a line of text nearby that says why. Working: see section 5.
- A shortcut is shown inside the button in a small outlined box, for example **Take payment** `F4`.
- Labels are verbs that say what happens. Never "OK", "Submit" or "Yes" alone.
- Text must not wrap in English or French. If it does, stack the buttons at full width.

### Field (`Field`)

- The label is always above the field, 16 px, weight 600. Placeholder text never replaces a label.
- 48 px high, white, 1 px `control` edge, 12 px side space.
- Focused: 2 px `main` edge with a 3 px `field-ring` ring. With an error: `danger` edge with a 3 px `field-ring-bad` ring.
- Help text: 14 px `ink-quiet` below.
- Error: 2 px `danger` edge and 14 px bold `bad-ink` text below that says how to fix it. Connect it with `aria-describedby` and set `aria-invalid`.
- Check a field when the person leaves it, not while they type.
- Number fields hold plain whole numbers, open the number keyboard on tablets, and add thousands separators when the person leaves the field. No up and down arrows.
- Dates are day/month/year. Expiry is month/year.
- Mark optional fields in their help text. Do not use stars for required ones.

### Choice buttons (`Choice`)

For two to seven short options, such as sex, payment method, filters and report choice. 48 px buttons in a row, 8 px apart. Selected: 2 px `main` edge, `main-soft` background and bold text. Use a drop-down only for more than seven options. Payment methods come from the business's own list, never from the screen's code.

### Search box (`SearchBox`)

- A field with a 2 px `main` edge. It is focused when the page opens.
- Results open below it, at most 8 rows of 48 px: name (bold), then stock or type, then price.
- The first result is highlighted with `main-soft`. Up and Down move, Enter chooses, Escape clears.
- After an item is added, the box empties and keeps the focus.
- A drug that is out of stock stays visible and says "Out of stock". Choosing it opens a dialog: "Metronidazole 250 mg shows as out of stock. The count may be wrong." Buttons: Do not add, Add anyway.
- Nothing found: "Nothing matches. Check the spelling, or ask the Admin to add it to the price list."
- A scan works wherever the cursor is, so the box needs no scan button. See "Scanning a barcode" in section 5.

### Table (`DataTable`)

- White box with a 1 px `line` edge. Heading: 14 px, 600, `ink-quiet`, with a `line-strong` line below. Rows have a `line-soft` line below. No striped rows.
- Text columns are on the left, numbers on the right, quantity controls in the centre. The first column is bold.
- A list row opens with a click or Enter. The name is a real link with an underline.
- Totals are the last row, in bold.
- Show 50 rows, then a "Show more" button. No page numbers.

### Typing table (`EntryTable`)

For typing many rows: services, prices and opening stock. It looks like the normal table, but its cells are fields 44 px high.

- `Enter` or `Tab` goes to the next cell, and at the end of a row to the first cell of the next row. `Shift` and `Tab` goes back. The arrow keys up and down stay in the same column.
- There is always one empty row at the bottom for a new entry, where new rows are allowed.
- A row is saved when the person leaves it, if its needed cells are filled. A small tick and the word "Saved" appear in the last column. The row does not glow, because the person made the change.
- An unfinished row stays as typed, also after closing the page. Its last column shows "Price needed" or "Count needed". It is not an error.
- A wrong value has the error edge, with the message under that cell, such as "Enter a month from 01 to 12." The person can go on to other rows.
- With more than 100 rows, draw only the rows in view.

### Quantity control (`Quantity`)

Minus, number, plus, each 44 × 44 px. The number can also be typed. The lowest value is 1. On a bill, only items that are not saved yet have it. Saved items show the quantity as plain text.

### Money (`Money`)

- XAF amounts are whole numbers. English: `11,250`. French: `11 250`, with a narrow space that does not break.
- **"XAF" in this file stands for the business's own currency.** The currency comes from the business's record and is passed in to `Money`. Never write a currency in code or in a language file: translations use a placeholder for the whole amount.
- A currency with cents always shows two decimals, such as 1,250.50. XAF shows none.
- Show `XAF` after the balance, in messages, and on paper. In tables, leave it out and say "All amounts in XAF" once where needed.
- Refunds and corrections use a minus sign: `−2,000`. Never use red alone or brackets.

### Right panel (`SidePanel`)

White box, 16 px inside. From the top: title and status label, lines of facts at 18 px, a `line-strong` line, the large amount, warnings, then buttons at the bottom. The bill panel always shows Total, Paid and Balance to pay in that order. Older debt is on its own line in `warn-ink` and is never added to this bill's balance.

### Status label (`Status`)

14 px, 700, 4 px corners. The word is always there.

| Look | English | French |
|---|---|---|
| ok | Paid, Active, Complete, Received, Working, It is right | Payé, Actif, Complet, Reçu, Au travail, C'est exact |
| warn | Part-paid, Low, Expiring, Price needed, Count needed, Expiry needed, First login needed, Waiting for payment, Waiting for the cash, Waiting for the store, To check, Batch missing | Payé en partie, Stock bas, Expire bientôt, Prix à fixer, Quantité à saisir, Date à saisir, Première connexion à faire, En attente de paiement, En attente des espèces, En attente du magasin, À vérifier, Lot manquant |
| bad | Unpaid, Emergency, Expired, Out of stock, Not saved, Something is wrong | Impayé, Urgence, Périmé, Rupture de stock, Non enregistré, Il y a un problème |
| info | Credit, Admitted, Walk-in, Cancelled, Deactivated, COPY, 2 returned | Avoir, Hospitalisé, Vente directe, Annulé, Désactivé, COPIE, 2 retournés |

A cancelled bill item stays in the table with its words struck through and the label Cancelled.

### Connection status (`SyncStatus`)

| State | English | French |
|---|---|---|
| Online | Online. Last sync 10:42 | En ligne. Dernière synchro 10:42 |
| Sending | Sending 3 changes… | Envoi de 3 modifications… |
| Offline | Offline. Saved on this computer. 3 changes waiting | Hors ligne. Enregistré sur cet ordinateur. 3 modifications en attente |
| Problem | 1 change needs attention | 1 modification à vérifier |

Below 1200 px, leave out "Saved on this computer" and "Last sync".

Losing the internet never opens a dialog and never blocks work.

**Connection dialog**, opened from the status: Internet, Last sync, Waiting to be sent, then "Needs attention" with one `bad` Notice for each change the server did not accept. It says what the change was, who made it and why it was not accepted.

- The person who made it sees **Try again**. An Admin sees **Set aside**. An Admin who made the change sees both.
- Set aside changes the content of the same dialog: "Set this change aside?", the change, "It will not be saved, and leaves this computer. The activity log keeps it with your reason.", a Reason field, then **Go back** and **Set aside** (`danger`).
- Until it is cleared, the row on this computer shows the label Not saved in place of its usual status.

### Message (`Notice`)

A soft coloured box with a bold first line and one line that says what to do. It appears at the top of the page content and stays until the next action. Use it for anything the person must read or act on, including reopening a bill that was not finished.

- ok: "Payment saved. Receipt C1-00042 is ready to print."
- warn: "This bill is not fully paid. You can still give the drugs."
- bad: "The receipt did not print. Check that the printer is on, then press Print again."

### Short confirmation (`Toast`)

- A dark `ink` bar at the bottom centre, white 600 text, one line. One at a time. Announced with `role="status"`.
- Only for good news that needs no action, such as "Bill saved. 3,000 XAF still to pay." It leaves after 4 seconds.
- After an unsaved item is removed: "Injection removed." with an **Undo** button, for 6 seconds.
- Never for errors, payments or offline news.

### Scan result (`ScanResult`)

A large bar that answers every scan. The person is looking at the box in their hand, so it must be readable from the corner of the eye.

- It floats at the bottom left of the page content, 24 px from the edges: 64 px high, up to 720 px wide, 24 px bold text, with an icon in front and a second line in 16 px where needed. It never covers the right panel or its buttons, and it moves nothing.
- It appears at once and disappears at once. A new scan replaces it. It takes the place of a short confirmation, so the two never show together.
- It never takes the focus and needs no click.

| Kind | Look | Stays |
|---|---|---|
| Right | `ok-bg`, `ok-ink`, a tick | 3 seconds |
| Nothing to do, such as "Already complete" | `warn-bg`, `warn-ink`, an "i" | 4 seconds |
| Wrong | `danger` with white text, a cross | 8 seconds, or until the next scan |

- Announce Right and Nothing to do with `role="status"`, and Wrong with `role="alert"`.
- **Sound:** one short high tone (880 Hz, 80 ms) for Right, two low tones (220 Hz, 120 ms each) for the other two kinds. It is on at first, and each computer can turn it off in Settings, Computers. Make the tones in the browser, with no sound file. Sound is never the only sign.

### Dialog (`Dialog`)

- White, up to 560 px wide, 24 px inside, over `rgba(20, 38, 43, 0.6)`.
- Title says the task. Buttons are at the bottom right: the other button first, the main button last.
- Escape closes it. A click outside does nothing, so typed work is not lost. Focus stays inside and returns to the button that opened it.
- Never open a dialog from a dialog.
- Confirm only what cannot be undone or needs a reason: cancel an item, refund, correct, discharge, deactivate staff, remove from stock.

### Empty, loading and error

- **Empty:** a white box with one bold line, one line that says what to do, and the button to do it. "No bills yet today. Press New bill when the first patient arrives."
- **Loading:** see section 5.
- **Error:** say what happened and what to do. Never show codes alone, and never blame the person.

## 5. How the app answers

### Pressing a button

1. The button changes within 100 ms.
2. If the work takes longer than 300 ms, the button turns `main-dark`, shows the ring and says what it is doing: "Saving…", "Logging in…". It keeps its width. It cannot be pressed twice, and Cancel is off until it ends.
3. The result appears where the person is looking.

Saving happens on the computer, so step 2 is rare. Never add a false delay.

### What success looks like

| Action | Answer |
|---|---|
| Add an item | New row lights up, total changes at once, search box is empty and ready |
| Save a payment | Dialog with the tick, "Payment saved", receipt number, change to give in large numbers, and what is still owed |
| Save anything else | Return to the list, with the changed row lit up and a short confirmation |

After a payment, the receipt prints. The dialog offers Print again, New bill and Back to Cashier, which is the main button. If the person is also a pharmacist and the bill has drugs left to give, **Dispense now** becomes the main button and opens the Dispense page for that bill. New bill is then left out of the dialog, but `F2` still works.

### Loading

| Time | Show |
|---|---|
| Under 300 ms | Nothing |
| Data already on this computer | The page frame at once, then the rows as soon as they are read. Never a ring or placeholder rows. |
| Data that must come from the internet, over 300 ms, such as the activity log | The page frame and headings at once, with 4 placeholder rows in the shape of the table |
| First download, imports, online-only reports | A box that names the step and shows a progress bar with real numbers |
| Longer than 10 seconds without progress | "This is taking longer than usual. Check the internet." with Try again |

Never show a blank page or a ring in the middle of the screen.

### Only the changed thing changes

This applies to the person's own actions and to changes that arrive from another computer.

| When this happens | The screen does this | It never does this |
|---|---|---|
| The person adds, changes or saves something | That row, number or label updates in place, and a changed row glows once | Reload the page, rebuild the list or show loading |
| Another computer changes a row that is on screen | The new values appear in place, and the row glows once | Move the row, scroll, or take the focus |
| Another computer adds a row to a list | If the list is at its top and no row has the focus, the row appears and glows. Otherwise a button above the list says "3 new bills. Show". | Push down the row the person is about to click |
| A row leaves the list, such as a dispensed bill | It goes, and the focus moves to the next row | Slide or fold the other rows |
| More than 5 rows change at once, such as after an outage | Values update quietly, with no glow | Light up the whole list |
| The open bill gets a new item or payment from elsewhere | The row appears, the totals change, and the right panel says "Updated from another computer" | Close or reset the page |
| The balance changes while Take payment is open | The dialog says "The balance is now 7,250 XAF" with a **Use new balance** button. The typed amount stays. | Change the typed amount |
| The record in an open form changes elsewhere | The typed text stays, and the right panel says what changed | Overwrite what is being typed |
| Data is being sent or received | Only the connection status changes | Show a ring, a progress bar or placeholder rows |

Always keep:

- the text being typed, the cursor and the keyboard focus
- the scroll position of the page and of every table
- the search text and filter, also after opening an item and coming back
- the open dialog and its choices

To keep things still:

- Row heights are fixed, numbers have equal width, and right-panel messages use the empty space above the buttons. Nothing jumps when a value changes.
- The page fade plays only when the person opens another page, never when data changes.
- Placeholder rows are only for data that is not on this computer yet. Once a list has shown rows, it never goes back to placeholders.
- The order of a list does not change while the person is using it. New order applies the next time the page opens or when they press Show.
- The app never reloads itself. A new version waits for **Update now**.

### Scanning a barcode

The spec decides what a scan does ("Barcode scanner"). This table says what the person sees. Everything appears within 100 ms.

| Scan | Scan result | On the page |
|---|---|---|
| Bill or walk-in sale, new product | Right: "Paracetamol 500 mg, box of 100 added." | The row is added and glows once |
| The same product again | Right: "Paracetamol 500 mg, box of 100. Quantity 2." | The quantity rises in the same row, and the row glows once |
| Dispense, drug on the bill | Right: "Paracetamol 500 mg. 1 of 2 checked." | A label beside the drug's name says "1 of 2" (`info`), then "Complete" (`ok`). When one box is enough, the result says only "Paracetamol 500 mg checked." The row glows once. |
| Dispense, last drug checked | Right: "All drugs are checked." | All rows say Complete. Nothing is given out until the button is pressed. |
| Dispense, one too many | Nothing to do: "Already complete: Paracetamol 500 mg." | No change |
| Dispense, wrong drug on an ordinary bill | Wrong: "Not on this bill: Ibuprofen 400 mg." Second line: "Do not give it out. Nothing was changed." | No change |
| Dispense, emergency or admitted patient, drug not on the bill | Right: "Ibuprofen 400 mg added to the bill." | A new row is added and glows once |
| Receive stock | Right: "Paracetamol 500 mg, box of 100." | The row is added, and the cursor goes to its quantity, or to the batch when the code did not fill it. Scanning again adds one pack to that row. |
| Receive or send out, expired box | Wrong: "Expired. Do not accept it." or "Expired. Do not send it out." | No change |
| Pharmacy page | Right: the product | New list opens with that product |
| Count stock | Right: "Paracetamol 500 mg." | The page scrolls to the row, which glows once. The count does not change. |
| Stock list | None | The product page opens |
| Cashier home | None | A dialog: "Start a walk-in sale with Paracetamol 500 mg?" with **Cancel** and **Start sale** |
| Anywhere else, or while a dialog is open | Nothing to do: "Scanning works on Bill, Pharmacy and Stock pages." | No change |
| A code the app refuses, such as a web link | Nothing to do: "This is not a product barcode." | No change |

- **The cursor stays where it was**, and typed text is untouched. Only Receive stock moves the cursor, to the quantity. A scan never presses a button.
- Three dialogs do accept a scan: Test scanner, Add barcode, and the product search in "Which product is this?".
- **Not all drugs were scanned:** if at least one was, pressing Dispense opens one dialog: "Not scanned: Oral rehydration salts. Check the box yourself, then give it out." Buttons: **Go back** and **Dispense all**, which is the main button. It asks once for each bill. If nothing was scanned, it does not ask.
- **Unknown barcode, for a Pharmacist, Storekeeper or Admin:** a dialog, "Which product is this?", with the code, a product search box and the pack sizes as choice buttons. Buttons: **Cancel** and **Link barcode**. After linking, the scan counts at once, as if the code had been known. The focus then returns to where it was.
- **Unknown barcode, for a Cashier only:** Nothing to do: "No product has this barcode. Search by name."
- **Never say that a scanner is connected or missing.** The browser cannot know.

**Test scanner**, in Settings under Computers: a dialog that says "Scan any box."

| What was read | The dialog says |
|---|---|
| A good scan | A tick, "Your scanner works.", the code, and the product's name if it is known |
| Wrong characters | "The scanner sends wrong characters. Set its keyboard language to match this computer. The scanner's booklet has a page for this." |
| No Enter at the end | "The scanner works, but does not send Enter. Scan the Enter code in its booklet to make it faster." |
| Keys that come too slowly | "The scanner sends its code too slowly. Turn off the delay between characters, using its booklet." |

Below that, always in view as plain text: "Nothing happens?" and four lines.

1. Check that the light on the scanner is on.
2. Unplug it and use another USB port.
3. Open Notepad and scan a box. If digits appear, the scanner works: tell MPG. If not, the scanner or its cable is faulty.
4. You can always search by name instead.

It stays open for more scans until **Close**. The sound choice is on the same page: "Sound after a scan: On, Off".

### When something fails

Typed work always stays. The message says what happened and what to do, and the main button works again.

## 6. Keyboard

| Key | Does |
|---|---|
| F2 | New bill, and New patient on the Patients page |
| F4 | Take payment |
| Enter | Adds the highlighted item, or presses the main button in a dialog |
| Escape | Clears the search, closes the dialog, or goes back |
| Up, Down | Move in search results |
| Tab | Moves in reading order |

- Focus is always visible. Buttons, links and choices have a 3 px `focus` outline, 2 px away. Fields use the ring in section 4. Never remove it.
- Enter never saves a payment while focus is on Cancel, and holding it down never saves twice.
- Do not add other shortcuts.

## 7. Flow of the main tasks

The working drawing "Cashier flow, working" shows the first three. Build them to behave the same way.

**New patient with payment.** `F2`, type name, phone, sex and age, Enter, type an item, Enter, `F4`, type the cash given, Enter. The receipt prints and the cashier is back at the start.

**Emergency.** `F2`, then **Emergency, open bill now**. The bill opens at once, with a name or as "Unknown patient". Items can be added and drugs given straight away. **Add patient details** stays beside the name until it is filled in or matched to an existing record.

**After the emergency.** The pharmacist enters drugs and stock items from the nurse's paper on the Dispense page, with the search box and a "Given at" field. Items already recorded stay in view under "Given out". An emergency stays in the waiting list for 24 hours after it was opened, also when nothing is left to give, so the paper can be entered later. "Drugs to give" then says "All given", or "None yet". The cashier adds procedures and other services on the Bill page.

- If the cashier picks a drug on an emergency bill, a warn Notice says "The pharmacy records drugs for emergencies. Check that this one is not already on the bill." The item can still be added.
- Take payment and Discharge on an emergency visit show a warn Notice at the top of the dialog or page: "Check that all services are on the bill." It does not block.

**Walk-in sale.** `F2`, then **Walk-in sale**. The Bill page opens with the title "Walk-in sale" and a "Buyer's name (optional)" field above the search box, which finds only drugs and stock items. The panel has Take payment only: no Pay later and no Admit. In the payment dialog the amount is the full total and cannot be changed. **Add patient details** at the top turns it into a normal bill, and Pay later and Admit then appear. If the cashier leaves before payment, it stays unsaved and is offered again on Cashier home and on Close shift: "A sale was not finished", with **Open sale**. An empty sale is dropped without a word.

A paid walk-in sale stays in Today's bills as "Walk-in", with its receipt number in the Number column. Later, it is found by typing the receipt number. Its page shows the items and the Payments table, so it can be refunded, corrected or printed again. Nothing can be added to it.

**A drug without a price.** On an ordinary bill, the search result shows "Price needed" and cannot be added. Pressing it says "Amoxicillin 500 mg has no price yet. An Admin can set it: Helen Mbua." For an emergency or an admitted patient it is given out as normal, and care does not wait.

- The bill row shows the label **Price needed** in the Price column and leaves Amount empty. The panel says "Total so far", and a `warn` Notice says "1 price is still needed." Payment, deposit and printing still work, and the paper says "Price to follow" on that row.
- An Admin sees a **Set price** button in the row. It opens a dialog with one field. The amount and total then change in place on every computer, and the row glows once.

**Pay later.** Under Take payment there is always **Pay later**, except on a walk-in sale. It saves the bill and returns to the list, with the balance shown as Unpaid or Part-paid. Leaving a patient's bill in any other way does the same. Nobody is asked for a reason. When nothing is owed, the same button says **Done**.

**Payment request to the patient's phone.** Only for MTN MoMo or Orange Money, when the hospital has it and there is internet. Everything happens in the Take payment dialog, which changes its content and never opens a second dialog.

- **Form:** "Phone that pays" is filled in from the patient and can be changed. The main button is **Send request**. Below the field, a text link: "Paid already, type it by hand". It opens the form with Reference, and "Send a request instead" leads back.
- **No internet:** a warn Notice, "No internet. The request cannot be sent.", and the form with Reference.
- **Waiting:** the amount at 32 px, the method, the short number (6 77 .. .. 12), three quiet moving dots with "Waiting, 12 seconds", and "The patient confirms with their own PIN on their phone." One button, **Close**. There is no Cancel, because a sent request cannot be called back. Before that it can say "Sending the bill first", then "Sending the request".
- **Bill and Cashier home** show a `warn` line, "Waiting for the phone, 5,000 XAF", which opens the dialog again.
- **Paid:** an open dialog changes to "Payment saved" with "Confirmed by the provider" and the reference. A closed one gives a short confirmation, "Florence Mokube paid 5,000 XAF", with **Print receipt**, for 9 seconds.
- **Not paid:** a `bad` Notice with the reason and what to do: "The patient refused", "Not enough money on this phone. Take a smaller amount, or pay another way.", "This number has no MTN MoMo account. Choose Orange Money or another number." Buttons: Close, Pay another way, and **Try again** as the main one. On the bill and on Cashier home the line turns `bad`: "Refused on the phone", "Not enough money on the phone", "No account on this number" or "No answer on the phone". It opens the dialog again, and goes away with Close or when the bill is paid. A walk-in sale is paid in full, so with too little money it says only "Pay another way."
- **After 5 minutes:** the title is "No answer yet", with "The patient can still confirm." Buttons: Close, Stop waiting, and **Check again** as the main one.
- **Another payment while one waits:** cash shows a warn Notice, "A request for 5,000 XAF still waits. If it is paid too, the bill is paid too much." For another request in the first 10 minutes, an info Notice says "A request for 5,000 XAF still waits. Another one is possible after its answer, or 10 minutes after it was sent. Cash is possible now.", with **Open the request**. After 10 minutes there is one question: "The first request can still be paid. Send another one?"
- **Several ways to pay one bill:** after a part payment, the saved dialog shows "Still to pay" and its main button is **Take the rest**.
- In the sample hospital, the dialog, the receipt and the test phone page say TEST. The test phone page has no logo or look of MTN or Orange, and no PIN field.

**Older debt.** The line in the panel has a button under it, **Open that bill**. It saves the bill on screen and opens the older one, where Take payment works as usual. One payment never covers two bills. With several older bills, the line shows the oldest one, and the patient's page shows them all.

**Money taken earlier, on paper.** In the payment dialog, **Taken earlier, on paper** opens "Taken on" and "Time" in place, with today's date filled in. **Taken now** closes them. Reports use the time typed there. Close shift counts the payment when it is typed.

**Cancel an item.** Before saving, the cross removes the row at once, with Undo. After saving, it opens "Cancel Full blood count?" with a reason. The row stays, crossed out, with the label Cancelled and "Mercy Abanda: Test not done" under it. A drug the pharmacy already gave out cannot be cancelled here. The dialog says "The pharmacy records the return first. Then you can cancel it."

**Refund.** From the payment's row. The amount is filled in with what the bill has too much, or with what is left of this payment if the bill has no credit. The help line says what will be owed afterwards. More than what is left says "Only 5,000 XAF of this payment is left. Enter that or less." A reason is needed. The slip prints, and the refund becomes its own row under the payments: "Refund of C1-00041: Test cancelled".

**Correct.** For a payment that was typed wrongly. The dialog shows what was written, the right amount and the right way of paying. Typing 0 means no money was taken, or it belongs to another patient. The save button works once something is different. A payment that was partly refunded has no Correct button.

- Refund and Correct also work on a payment from a shift that is already closed. An info Notice then says "This payment is in a shift that is already closed.", and below it, for Refund: "The refund counts in your current shift." For Correct: "That closing does not change. The correction gets its own line in your next closing."

**Close shift.** Each cashier closes their own shift, at any hour. The page says "From 25/12/2026 18:02 to now". Type the cash counted, Enter. The difference appears while typing. A difference never stops the closing.

- Left: a table with Payments, Refunds and Expected for each payment method, with the number of payments in brackets, then Cash counted and Note (optional), then "Your last shifts" with their state.
- Help under the field: "Count the drawer, without the change you started with."
- Under the difference: "The cash is right.", or "There is 500 XAF less than expected. You can still close." in `warn-ink`.
- Before the cash is typed, Counted says "Not typed yet" and the main button is not available. No cash at all is typed as 0.
- The summary prints, and a dialog says "Your shift is closed" with the three amounts and "Your report is sent to the accountant or treasurer. Take the cash to them." Then Print again, Lock and **Close**. Close is the main button.
- Without internet it says: "Your shift is saved. The report is sent when the internet is back. Take the cash and the printed summary with you."
- The states are "Waiting for the cash" (`warn`), "Received" (`ok`) and "No cash to bring" (`info`). Waiting never blocks a new payment or the next closing.
- A correction of a payment from a closed shift has its own line under Expected: "Corrections of earlier closings", with "Not part of the cash expected now." below it. It never changes Expected or Difference. It is left out when there is none.
- A payment request that still waits shows an info Notice: "1 payment request still waits. If it is paid, it counts in your next shift."
- With no payment and no such correction since the last closing, the page says "Nothing to close".

**Shift report.** Work page, for reading. Left: the same money table, with two more rows for mobile money, "Confirmed by the provider" and "Typed by hand", then every payment with time, receipt, method and amount. Panel: Expected, Counted, Difference, the cashier's note, and who received the cash with any remark.

**Receiving the cash.** Reports opens on "To receive" for the person chosen in Settings, Hospital, "Who receives the cash and the reports?" (Accountant, Treasurer, Both).

- "Waiting for the cash" has one row for each shift: cashier, period, cash counted and a small main button **Receive cash**. The row opens the shift report. Under it, "Day reports" has the last 14 days, and "Pharmacy shifts" are for reading only.
- The dialog shows expected and counted, then "Amount received", empty at first, and "Remark (optional)". Only when the amount is not the cash counted, "Reason" appears and is needed. Mobile money is one line: "Not to receive, for information".
- Your own shift has no button, but the text "Another person must confirm this."

**Close shift for a pharmacist.** The same page without money: each product with Given out, Taken back and Removed, then "Note for the next pharmacist (optional)". The note stands at the top of the Pharmacy page for 24 hours. A person who is both sees both parts on one page, with one button.

**Admit.** Press **Admit** on the bill. The Admit page asks for the room and the bed, and Enter saves.

- No room is chosen at first, so nobody lands in the wrong ward by habit. Each room button shows its price per night. Without a room, the field says "Choose a room." Without a bed, it says "Type the bed, as written on the bed or door."
- Under Bed, the beds in use in that room are listed: "In use here: B2, B4." Typing one of them shows a warn Notice with the name of the patient in it. It does not block.
- "Admitted at" is now, and can be earlier, never later. The first night is on the bill from that moment, never 0.
- The panel shows Owed now, Room so far and After admitting, and says "No payment is needed now. You can take a deposit at any time."
- Two buttons: **Admit** `Enter`, and **Admit and take a deposit**, which opens Take payment on the bill afterwards.

**The bill of an admitted patient.** It is the same Bill page, with these additions:

- "Given at" with a date and a time stands before the search box, for items given earlier. An empty Time means now. It is also there on a closed bill.
- **By item** adds up the same item over the days. **Day by day** lists each day under its own heading, with the room at the end. Print bill prints the view on screen, and says "Not the final bill" at the top while the patient is admitted.
- The room is one line that is still counting: "21 to 24 December, still counting", "3 nights". When the hospital charges per day, the word is "days" everywhere.
- The cross on an item given on several days opens Day by day with the Notice "Which day? Press the cross beside the one to cancel."
- The panel says "Total so far". When the deposit is larger, Balance to pay becomes "Left from the deposit" and Take payment stays available. "To give back" is only for a patient who has left.
- A payment above the bill so far shows "16,500 XAF more than the bill so far. It is kept as a deposit." Nothing else changes, and it does not ask again.
- If the cashier picks a drug, a warn Notice says "The pharmacy records drugs for admitted patients and emergencies. Check that this one is not already on the bill." The item can still be added.
- The panel buttons are Take payment `F4`, **Change bed**, **Discharge** and **Done** `Esc`. This is the one page with three other buttons.

**Change bed.** A dialog with the bed now, the new room, the bed, and "When did they move?" with Now, From the start of this bed, or Another time.

- Now says "Tonight is charged at the new price. Nights already spent stay the same."
- From the start of this bed is for a bed typed wrongly. It says what it does before saving: "This replaces Shared ward, B4. All its nights are charged at the new price." Then the sum: "Room charges so far: 15,000 becomes 30,000 XAF."
- Another time cannot be later than now or earlier than the start of the current bed: "They came to this bed on 21 December, 16:05."

**Discharge.** The page shows what still needs a decision first, then the whole bill.

- Drugs on the bill that were not given are listed, each with **Take off bill**. That button takes off only what is still to give, and it is the same button and the same line with a minus as for a return. If nothing was given, it cancels the item in the usual way.
- "Left at" is now, and can be earlier, not later than now and not before the last bed began. An earlier time shows where the room charges stop: "Room charges stop on 23 December at 19:00, at 2 nights."
- **Discharge and print bill** asks once, with one sentence that fits the bill: "23,500 XAF stays as a debt.", "Everything is paid." or "9,000 XAF from the deposit must be given back." Then the final bill prints, and the patient is under **Discharged today**.
- If the deposit was larger, the closed bill opens with "To give back" and "Press Refund beside the payment to give it back."
- Nothing here blocks: a patient can leave with a debt, with drugs not given, or while the computer is offline. Each has its warn Notice.

**Undo discharge.** A button in the Notice "This visit is closed" on a discharged bill. The dialog says "The patient is admitted again in the same bed, and the nights count on as if they never left. Payments stay as they are." and needs a reason. The old room lines stay on the bill as cancelled. It is not possible when the patient has been admitted again on another visit: the button is then not shown.

**Admitted by mistake.** Discharge the patient, then cancel the room line with a reason. There is no separate button.

**New list.** The pharmacist takes the items from the shelf and makes the list. It is the main button of the Pharmacy page, `F2`, and looks like the Bill page.

- Left: "Scan a box or type a name", then rows with Item, Unit, Quantity, Price, Amount, In pharmacy and remove. Under the item: "Take PC1103, 04/2027". In pharmacy says "3 boxes + 4".
- **Piece or box:** each unsaved row has a choice of unit, such as Glove or Box of 10, each with its own price. A scan adds the pack if it has a price, otherwise one piece, and says which: "Gloves, 1 piece added. Type the quantity for more." A box without its own price can be chosen by hand and costs the price of its pieces. Price needed shows only when the piece has no price either. It works the same on Bill and Dispense.
- Panel: "Who is it for?" with Patient and Walk-in, none chosen at first. Then the total and **Send to cashier** as the main button. A person who is also a cashier has **Take payment** as the main button, with Send to cashier under it.
- After sending: "Sent to the cashier. Bill V-01873, 2,400 XAF." The cashier finds the bill in the list, marked "From the pharmacy", and types nothing again.
- An unpaid walk-in has the label "Waiting for payment" and cannot be given out: "Waiting for payment at the cashier." When the payment arrives, the page changes by itself.

**Another batch.** On Dispense, the batch opens a list of the batches in the pharmacy: number, expiry, pieces left. The first choice of the app is marked. Expired ones are shown and cannot be picked.

**Finding an older bill.** The search on Cashier home and in Pharmacy finds every bill, also months old and not paid, by receipt, bill number, patient number or name. The line under the field says "Search finds every bill, also months old or not paid." and then "2 bills found, all dates". A bill that nobody came for leaves the pharmacy list after 7 days. When it is opened later, an info Notice says "Nobody came for this in 18 days".

**Dispense.** Open the bill, check the quantities, Enter. The list returns with the row gone and a short confirmation. If something is left to give, the row stays and the confirmation says "1 still to give."

- The Batch column shows which box to take, earliest expiry first. If one batch is not enough, it shows each on its own line with its quantity: "PC1103, 12" and "PC1147, 8". The Expiry column has the matching lines.
- Expired batches are never offered. The row then says "An expired batch is left out" in `warn-ink`.
- For an emergency or an admitted patient, "Given at" and the search box "Add a drug" are above the table. New rows say "New" under Left to give, and the main button is **Save and give out**. An empty Time means now.
- Under the table, "Given out" lists what this visit already got, with **Take back** in each row. Find a bill also finds bills with everything given. The page then says "Everything is given out."

**None in date.** When the pharmacy has no batch in date, as far as the app knows, the Batch column shows the label **None in date** (`bad`). Giving it out is still possible, because care never waits. The "Count is lower" dialog opens with "Metronidazole 250 mg: 0 in date, 15 typed." and "The app knows no box that is in date. Continue only if the one in your hand is in date." The product page then shows a batch called "Not known", without expiry, with its count below zero and "Put right with a count". Nobody types an expiry here. Send out stock works the same way.

**Take back.** The dialog asks for the quantity, the reason, and "Can it be used again?", Yes or No. Nothing is chosen at first. Yes says "It goes back into batch CF3310." No says "It does not go back into stock. It is recorded as damaged." One press of **Take back 2** saves it all. The row then says "2 came back". The cashier sees it on the bill in both cases.

**Send out stock.** One button on the Stock page opens one page, for the pharmacy and for the departments.

- No place is chosen at first, so nothing goes to the wrong place by habit. Products can be added before or after choosing. A hospital without its own pharmacy does not have this page.
- The main button says what will happen: **Send to pharmacy** when Pharmacy is chosen, **Give to department** for any other place. Before a choice it says **Send out**, is not available, and the line above it says "Choose where it goes."
- The table shows In store and In pharmacy. Under each product, a line says which box to take: "Take GX1180: 400, then GX1204: 200".
- The last choice is **Back to main store**. It takes stock from the pharmacy. The title then has "From the pharmacy" beside it, and the main button says **Send back**.
- With a department chosen, a line under the choice buttons says "For supplies the staff use up. Drugs for a patient come from the pharmacy.", and the right panel has the field "Note (optional)". The line and the field have reserved space, so nothing moves.
- The right panel shows the place and the number of products. No prices.
- If the store count is lower than a quantity typed, the "Count is lower" dialog opens first (see below).
- After saving, the Stock list returns with the new store counts and a short confirmation: "Sent to the pharmacy. 3 products." or "Given to Laboratory. 3 products." Rows glow as in section 5.

**Count is lower.** The same dialog on Dispense and Send out stock. It opens when the main button is pressed and a count is lower than the quantity typed. Title: "The count is lower than what you typed". One line for each such product: "Gloves: 4 in stock, 10 typed." Then "The count may be wrong. Continue only if you have them in your hand." Buttons: Go back, Continue. Go back changes nothing and puts the cursor in the first such quantity.

**Asking the store.** **Ask the store** on the Pharmacy page opens a page like Send out stock. It first offers what is finished in the pharmacy but still in the store. The Stock page shows an info Notice, "The pharmacy asks for 3 products", with **Open**, which fills Send out stock. The Pharmacy page then says "Waiting for the store", and later "Sent by the store" or "Closed" with the reason.

**What arrived.** After a send-out, the Pharmacy page shows "From the store, 3 products" with **Open**. The pharmacist presses **All arrived**, or types what arrived in a row. The person who sent it cannot confirm it.

**Who takes it.** Giving to a department needs a name in "Who takes it?". The names used before for that department stand under the field as buttons.

**Putting a delivery right.** **Deliveries** on the Stock page lists them, newest first. A delivery opens for reading. **Put it right** makes the quantities fields, shows what changes in stock before saving, and needs a reason. Afterwards the row shows the right quantity, with "First typed: 20 boxes" under it.

**A new product in a delivery.** When nothing is found, Receive stock offers **Add a new product**: the ready drug list first, then "Type it myself". Similar names are shown with "Is it one of these?". The product has the label Price needed until an Admin sets it.

**Receive stock.** Supplier, invoice and Delivery date once, then the search box, then the rows.

- At the top, **Scan boxes** and **Type by hand** as choice buttons. They change only the box below: a help text of the same height, or the search box. Both fill the same rows, and a scan works in both.
- The same box again adds one to its row. A square code also fills batch and expiry, with "From the scan. Compare it with the box."

- Enter moves to the next field in the row, and from the last field to the search box. The same product added again is a new row, for a second batch.
- Delivery date is today at first. It can be earlier, for a delivery written on paper. A later day says "This day has not come yet."
- "Cost (optional)" is for the unit chosen in that row, and "for one box" stands under it. Show it later exactly as typed: "3,000 XAF for a box of 100". Never show it as a price for one tablet.
- The same supplier and invoice typed before gives a warn Notice: "This delivery may be saved already. FMS-2214 was received on 20/12/2026. Check before you save it again." It does not block.
- The empty fields turn red only after Save delivery is pressed. The panel then says "Complete the fields in red first." A wrong or passed expiry shows as soon as the person leaves the field.

**Scanning stock with a camera.** **Scan with camera** stands on Receive stock, Send out stock and Count stock. On a phone the camera is at the top and the result under it. On a computer the webcam is a panel in the page. A USB scanner works at the same time and gives the same answer.

- One box at a time. After a reading, a frame in the colour of the answer (`ok`, `warn`, `danger`) and a short vibration, and the camera rests. The result shows the product with its fields. **Next box** saves the row and starts the camera again. **Done** goes back to the list.
- Batch and expiry can wait: the list then shows the label "Batch missing", and Save is not available until it is typed.
- An expired box is refused with a wrong answer: "Expired. Do not accept it." or "Expired. Do not send it out." If another batch expires earlier, a warn answer says "AX6012 expires earlier. Send that one first." The person can go on.
- Refused camera: "The camera is blocked. Allow it in the settings of the browser, or search by name." Search is always there.
- Without internet: "Saved on this phone until the internet is back".

**Count stock.** Each batch is one row, with two fields, boxes and pieces, when the product has a pack. The app adds them up.

- "App says" and "Difference" are hidden until **Compare** is pressed. A row that is right says so. A row that differs shows both numbers, asks "Count it again, then choose a reason.", and needs one: Found after counting again, Given without a record, Broken or expired, Not known. Save count is available after that.
- **Count this week** at the top offers 10 products.

- Choice buttons filter the rows: All, Different (after Compare) and Not counted, each with its count.
- **Add batch**, a text link at the end of a product, is for a box on the shelf that the app does not list. It asks for the batch and expiry, and adds a row that the app expected to be 0.
- If another computer changes the number after a row was counted, that row shows no difference and says "2 were given out since you counted. Count it again." It is not saved until it is typed again.
- Saving says "Count saved. 2 differences."

**First counts.** While a chosen drug still needs its first count, the Stock page shows an info Notice above the table: "22 drugs still need a first count.", with **Enter counts**, which opens Prices and stock. It goes away by itself when none is left. For a wrong count later, use Count stock.

**Leaving before it is saved.** Receive stock, Send out stock and Count stock have **Back to Stock** `Esc`, not Cancel. What was typed is kept on this computer, for the person who typed it. When that person opens Stock again, the page shows a warn Notice, such as "A delivery was not finished. 2 products. Nothing is lost.", with **Discard** and **Open delivery**. Discard offers Undo.

**Remove from stock.** For stock that is expired, damaged or lost. Each batch on the product page has a **Remove from stock** button. It opens a dialog with the product and batch, then:

- "From": Main store and Pharmacy as choice buttons, each with its count. Main store is chosen first, or Pharmacy if the store has none of this batch. A place with none is still there, because the count may be wrong.
- "Quantity", in the smallest unit.
- "Reason": Expired, Damaged, Lost, Other. Nothing is chosen at first, except Expired when the batch has expired.
- "Note (optional)". With Lost, Damaged and Other the label is "Note", and an empty note says "Write a short reason."
- Another reason is "Sent back to the supplier". It has its own line in the Stock report, not with the losses.
- After saving Damaged or Expired: "Keep the boxes until someone has checked them."
- Buttons: Cancel and **Remove from stock** (`danger`).

If the count is lower, the same dialog changes to the "Count is lower" text and buttons. Its last line is then "The count may be wrong. Continue only if the quantity you typed is right.", because lost stock is not in anyone's hand. After saving, the batch row and the new movement glow, with a short confirmation.

**Reading the reports.** Overview answers "Is everything all right today?". Each figure and each row on it opens the report behind it, so nobody has to search.

- **Overview:** four figures with a second line to compare with: Received today, with yesterday; Received this month, with the month before; Owed by patients, with the number of patients; Admitted now, with what they owe so far. Below are "Needs a look", with only what needs one, and "Largest debts". When all is well, it says "Nothing needs a look".
- **Money:** **Day** or **Month**, with one arrow back and one forward. The forward arrow is off on the current day or month. Under the month, "Day by day" has one row per day, and a day opens on its own. A month is always the sum of its days.
- What counts when: an item on the day it was given, room charges on the day the patient left, a payment on the day it was taken, a refund on the day it was given back, and a correction on the day of the payment it corrects. One help line under the figures says so in short: "Billed is the care given in this time. Received is the money taken in this time, also for older bills. Something typed late counts on the day it happened, so a past day can still change. A closing never does."
- **Debts:** the largest first, with the phone number and the age of the oldest unpaid visit. Filters: All, Older than 30 days, Still admitted. A name opens a dialog with the unpaid visits, inside Reports, also for a Viewer.
- **Closings:** "Not closed yet" first, one row for each cashier and computer, with its last sync and the line "Money typed on a computer after its last sync is missing here." Then the closed ones, with the filter "With a difference". One opens as a dialog with the label COPY and **Print again**.
- **Stock report:** "Products to look at" is one table with filters, not four tables. A product is in it once, with its worst label: Expired, Out of stock, Expiring, then Low.
- **Activity log:** by day and person. "About" finds a patient, a receipt or a bill. The person first picks one from the list, and only then is the log read. The Notice "Bill V-01850" shows what was picked, with **Show everything**. This report alone needs the internet.
- **Issues:** each one says what happened and who does what now, because **Checked** repairs nothing by itself. Checked offers Undo, and the Checked list has **Open again**. A Viewer sees the list and "An Admin does the step and marks the issue as checked."
- Offline, every other report still opens, with one warn Notice: "The numbers are from 10:42. Work on other computers since then is missing."
- **Export to Excel** exports what is on screen: the same report, dates and filter.

- **Live:** three cards side by side, Cashier, Pharmacy and Store, for reading only. Each card has its people with "Working" (`ok`) or "Last action 09:10", its figures, the last 5 actions, and **Open**. A new action slides in at the top and glows once, and only its figure changes. A place without contact for 15 minutes shows a warn line: "Not connected since 14:10. Work done there appears later." Open leads to one place, and a name to one person, each with a day and the full list. A line opens what is behind it, for reading. On a phone the cards stand under each other. The Cashier card also shows mobile money confirmed and typed by hand, and the requests sent with their result.
- **Stock checks:** "To check" and "Checked" as choice buttons, each with its count. One row for each delivery, corrected delivery, send-out that differs, count with a difference, loss and return: What, Who, When, Value and a label. It opens as a Work page with the rows, and in the panel the value, the reason, what to compare, then **It is right** as the main button and **Something is wrong**, which asks for a remark. Own work has no button: "This is your own work. Another person must check this." A check never changes stock.
- **Product history,** from Reports, Stock: every product can be searched. Columns: Date, What, Store, Pharmacy, Left after for both places, Who. Filters by kind and by person. "Typed on 26/12/2026" stands under the date when it was typed more than a day later. No patient name, only the number of the bill or delivery.
- **Given to departments:** one month by department, product and person, beside the month before. More than 1.5 times the month before has the label Much more (`warn`). Nothing is marked when the month before has no gifts.
- **Prices that are missing:** Overview says "4 given items have no price" and "2 products have no price", only when there are some. The first opens a list with **Set price** in each row for an Admin. The field starts with the price the product has today, and the dialog says "This changes this bill only." Everyone else sees the label Price needed. The second opens Prices and stock with the filter Price needed.

**Items given earlier.** Adding to an older or discharged visit uses the same Bill page, with a notice "This visit is closed. Items you add will be marked as late." and a "Given at" date and time field above the search box.

After every task the person lands on their own main list, with the search box ready.

## 8. Key screens

| Screen | Must follow |
|---|---|
| Cashier home | List page. Main button New bill `F2`. Columns: Patient, Number, Total, Paid, Balance, Status. The search box is "Find a patient or bill", and finds every bill of any age. It opens today's bill if the patient has one, otherwise the patient's page. A receipt number opens its bill. Under the table: **Print blank forms**, with "For writing on paper when the power is out." The Pharmacy list has the same button. |
| New patient | Work page. Four fields only. At the top right, as `other` buttons: Walk-in sale, then Emergency, open bill now. A possible match appears in the right panel as "Is this the same person?", with "Yes, open this record" as the main button. Without a match, the main button is "Save and open bill". In Stage 3, before bills exist, the main button is **Save patient**, which opens the patient's page, and the two buttons at the top right are left out. |
| Patients | List page. Main button **New patient** `F2`. Columns: Patient, Number, Sex, Age, Phone, Last visit, Balance. When a search finds nobody, the box offers **Register "Grace Eyong"**, and the typed name goes into the form. Enter opens the patient when only one is left. |
| Bill | Work page. Title is the patient's name, followed by number, sex, age and phone. Columns: Item, Quantity, Price, Amount, remove. Print bill is at the top right. Panel: Payment, then Take payment `F4`, Pay later and Admit. An unfinished bill found when the app opens is offered in a Notice on Cashier home, with an Open bill button. |
| Take payment | Dialog. Amount to pay now, Paid with, Cash given, Change to give at 40 px. Main button "Save and print receipt". For mobile money, Cash given becomes "Phone that pays" with Send request, or "Reference (optional)" when it is typed by hand. Below, as a small `other` button: Taken earlier, on paper. |
| Pharmacy waiting list | List page. Main button **New list** `F2`. Emergency and Ask the store stand beside it as `other` buttons. A paid walk-in sale shows the name "Walk-in" and its receipt number in the Number column. Columns: Patient, Number, Drugs to give, Last change, Payment. The labels Admitted and Emergency stand before the payment label. |
| Dispense | Work page. Columns: Drug, Left to give, Batch, Expiry, Give now. Main button "Dispense all". It becomes "Dispense" when a quantity is lowered. After a scan, the drug shows how many are checked. "Given out" is under it. See section 7. |
| Stock | List page. Filters: All, Low, Expiring, Expired, Out of stock, each with its count. A stopped drug that still has stock stays in the list with the `info` label "Stopped". It can be counted, removed, sent out, or given if it is already on a bill. Low compares the store and the pharmacy together with the product's level. Buttons: Count stock, Send out stock and the main one, Receive stock. |
| Product | Work page. Shows batches, movements, pack sizes and barcodes. A movement line for a department shows the date, "Given to Ward", the quantity as a minus, who gave it, and the note if there is one. A removal shows "Removed, damaged" in the same way. Each batch has a **Remove from stock** button. Each barcode has its pack size and, for an Admin, a **Remove** button. **Add barcode** opens a dialog: "Scan the box, or type the code", then the pack size. A code in use says "This barcode belongs to Paracetamol 500 mg." Stage 3 builds it with packs, prices and barcodes, and Edit product for an Admin. Batches, movements and the stock buttons follow in Stage 5. |
| Receive stock | Work page. Supplier, Supplier invoice and Delivery date, then the search box, then rows with Unit, Quantity, Batch, Expiry and Cost (optional). See section 7. |
| Send out stock | Work page, one page for both Send to pharmacy and Give to department. Left: "Where to?" as choice buttons (Pharmacy, Ward, Laboratory, Theatre, Emergency, Other, Back to main store), then "Who takes it?" for a department, then the search box, then rows with Product, In store, In pharmacy, Unit, Quantity and remove. See "Send out stock" in section 7. |
| Overview | Report page. Received today, Received this month, Owed by patients, Admitted now. Then Needs a look and Largest debts. See "Reading the reports" in section 7. |
| Money | Report page, for one day or one month. Key figures: Billed, Received, Refunds, Received less refunds. Tables: Received by cashier, with a column for each payment method, Billed by type, Refunds, and for a month Day by day. |
| Patient | Work page. Left: Visits, then Payments. Panel: details, Total owed, then New bill `F2` and Edit details. While a visit is open, the main button is **Open bill** instead. An admitted patient has the label "Admitted" with the room and bed beside the name. Facts nobody gave say "Not given". In Edit details, a phone number that another patient has is only a remark, never an error, because families share phones. |
| Bill, payments | Under the items, a Payments table with **Print**, **Refund** and **Correct** in each row. Print gives the same receipt with COPY at the top. When the bill is in credit, the panel says "To give back" and Take payment is not available. When the pharmacy took back part of a drug, its row shows the label "2 returned" and a **Take off bill** button. Pressing it adds a line under the item with minus 2, and the first line does not change. |
| Close shift | Work page. Left: the money table, Cash counted, Note (optional), Your last shifts. Panel: Expected, Counted, Difference, then Close shift. A pharmacist sees products and no money. See section 7. |
| Shift report | Work page, for reading. See section 7. |
| To receive | List page inside Reports. Waiting for the cash, Day reports, Pharmacy shifts. See section 7. |
| Live | Report page with three cards. See "Reading the reports" in section 7. |
| New list | Work page like Bill. See section 7. |
| Ask the store | Work page like Send out stock, with the main button Send request. |
| Deliveries | List page. Columns: Date, Supplier, Invoice, Typed by, Products. A row opens the delivery, a Work page with Put it right. |
| Scan with camera | On a phone, the camera above and the product with its fields below. On a computer, a panel in the page. See section 7. |
| Stock checks | List page inside Reports, then a Work page for one check. See "Reading the reports". |
| Product history | Report page. See "Reading the reports". |
| Test phone | Only in the sample hospital. The newest requests as plain messages with Confirm, Refuse and Not enough money. Always says "TEST. No real money moves. Not a page of MTN or Orange." |
| Admitted | List page. Columns: Patient, Room and bed, Since, Nights, Total, Paid, Balance. Search by name, number or bed. Filters: All, one for each room with patients in it, and Discharged today, each with its count. A minus under Balance is money left from a deposit. A row opens the bill. A Pharmacist sees Drugs to give instead of the four last columns, and a row opens Dispense. |
| Admit | Work page. Room, Bed, Admitted at. Panel: Owed now, Room so far, After admitting. See section 7. |
| Discharge | Work page. Warnings first, then Left at, then every item with the room nights. Panel: the payment, then Discharge and print bill, which asks once, Take payment and Back to the bill. See section 7. |
| Count stock | Work page. "Main store" or "Pharmacy" as choice buttons, then rows with Boxes, Pieces and Add batch, one for each batch. Expected, Difference and Reason appear after Compare. Batches that are not counted stay as they are. See section 7. |
| Stock report | Report page. Key figures: Stock value, Products, Without a known cost, Expired. Tables: Products to look at, with filters; Count differences this month; Removed this month, with Reason, Products and Value, and a total. |
| Debts | List page inside Reports. Key figures: Owed by patients, Patients who owe, Older than 30 days. Columns: Patient, Number, Phone, Oldest unpaid visit, Owed. |
| Closings | List page inside Reports. Not closed yet, then Closed with Expected, Counted, Difference and Note. |
| Activity log | List page inside Reports. Date, Who and About, then Time, Who, Computer and What. No Export. |
| Issues | Report page. "To check" and "Checked" as choice buttons. Each row says what happened, what to do first, when and who, with a **Checked** button for an Admin. |

## 9. Words

Use the same word everywhere for the same thing. All text lives in the language files. A French-speaking hospital worker should check the French before live use.

Amounts and "XAF" below are examples. The app fills in the amount with the business's own currency (see Money in section 4).

| English | French |
|---|---|
| Cashier | Caisse |
| Patients | Patients |
| Admitted | Hospitalisés |
| Close shift | Clôturer la caisse (pour un pharmacien seul : Terminer mon service) |
| Pharmacy | Pharmacie |
| Stock | Stock |
| Reports | Rapports |
| Settings | Paramètres |
| New bill | Nouvelle facture |
| Bill | Facture |
| Receipt | Reçu |
| Add a service or drug | Ajouter un service ou un médicament |
| Item, Quantity, Price, Amount | Article, Quantité, Prix, Montant |
| Total, Paid | Total, Payé |
| Balance to pay | Reste à payer |
| Older debt | Dette antérieure |
| Take payment | Encaisser |
| Cash given | Montant reçu |
| Change to give | Monnaie à rendre |
| Save and print receipt | Enregistrer et imprimer |
| Print bill | Imprimer |
| Print again | Réimprimer |
| Dispense now | Délivrer maintenant |
| Back to Cashier | Retour à la caisse |
| Pay later | Payer plus tard |
| Done | Terminer |
| Open that bill | Ouvrir cette facture |
| Find a patient or receipt | Chercher un patient ou un reçu |
| Print blank forms | Imprimer des fiches vierges |
| For writing on paper when the power is out. | Pour écrire sur papier en cas de coupure de courant. |
| Taken earlier, on paper; Taken now | Reçu plus tôt, sur papier ; Reçu maintenant |
| Taken on, Time | Reçu le, Heure |
| A sale was not finished, Open sale | Une vente n'est pas terminée, Ouvrir la vente |
| Refund, Correct | Rembourser, Corriger |
| Amount to give back, Give back with | Montant à rendre, Rendre en |
| To give back | À rendre |
| Only 5,000 XAF of this payment is left. Enter that or less. | Il ne reste que 5 000 XAF de ce paiement. Entrez ce montant ou moins. |
| Right amount, Right way of paying | Bon montant, Bon mode de paiement |
| Type 0 if no money was taken, or if it belongs to another patient. | Tapez 0 si rien n'a été reçu, ou si l'argent est pour un autre patient. |
| Save and print slip | Enregistrer et imprimer |
| Refund of C1-00041, Correction of C1-00040 | Remboursement de C1-00041, Correction de C1-00040 |
| This payment is in a day that is already closed. | Ce paiement est dans une journée déjà clôturée. |
| The refund counts in your current shift. | Le remboursement compte dans votre caisse en cours. |
| That closing does not change. The correction gets its own line in your next closing. | Cette clôture ne change pas. La correction aura sa propre ligne dans votre prochaine clôture. |
| Corrections of earlier closings | Corrections de clôtures précédentes |
| Not part of the cash expected today | Ne compte pas dans les espèces attendues aujourd'hui |
| The pharmacy gave this out | La pharmacie l'a déjà délivré |
| The pharmacy records the return first. Then you can cancel it. | La pharmacie enregistre d'abord le retour. Ensuite, vous pouvez l'annuler. |
| Cash counted, Expected, Counted, Difference | Espèces comptées, Attendu, Compté, Écart |
| Count the notes and coins in the drawer, without the change you started with. | Comptez les billets et les pièces du tiroir, sans la monnaie du début. |
| Not typed yet | Pas encore saisi |
| The cash is right. | Le compte est bon. |
| There is 500 XAF less than expected. You can still close. | Il manque 500 XAF. Vous pouvez quand même clôturer. |
| There is 2,000 XAF more than expected. You can still close. | Il y a 2 000 XAF de trop. Vous pouvez quand même clôturer. |
| Your shift is closed | Votre caisse est clôturée |
| The summary is printing. Sign it and keep it with the cash. | Le résumé s'imprime. Signez-le et gardez-le avec les espèces. |
| Nothing to close | Rien à clôturer |
| Emergency | Urgence |
| Emergency, open bill now | Urgence, ouvrir la facture |
| Unknown patient | Patient inconnu |
| Walk-in sale, Walk-in | Vente directe |
| Buyer's name (optional) | Nom de l'acheteur (facultatif) |
| Check that all services are on the bill. | Vérifiez que tous les services sont sur la facture. |
| The pharmacy records drugs for emergencies. Check that this one is not already on the bill. | La pharmacie enregistre les médicaments des urgences. Vérifiez que celui-ci n'est pas déjà sur la facture. |
| Add patient details | Compléter le patient |
| Given at | Donné le |
| Hospital code | Code de l'hôpital |
| Continue | Continuer |
| This address is not correct. Enter your hospital code. | Cette adresse n'est pas correcte. Entrez le code de votre hôpital. |
| No hospital has this code. Check it and try again. | Aucun hôpital n'a ce code. Vérifiez-le et réessayez. |
| Install | Installer |
| What is this computer mainly for? | À quoi sert surtout cet ordinateur ? |
| Who is working? | Qui travaille ? |
| Lock | Verrouiller |
| Someone else | Quelqu'un d'autre |
| No product has this barcode. Search by name. | Aucun produit n'a ce code-barres. Cherchez par nom. |
| Not on this bill | Pas sur cette facture |
| Do not give it out. Nothing was changed. | Ne le donnez pas. Rien n'a été modifié. |
| Already complete | Déjà complet |
| 1 of 2, Complete | 1 sur 2, Complet |
| All drugs are checked. | Tous les médicaments sont vérifiés. |
| Not scanned | Non scanné |
| Which product is this? | Quel est ce produit ? |
| Link barcode | Associer le code-barres |
| Test scanner, Scan any box. | Tester le scanner, Scannez une boîte. |
| Forgot PIN? | Code oublié ? |
| Wrong PIN. 3 tries left. | Code incorrect. Encore 3 essais. |
| Choose a PIN for this computer | Choisissez un code pour cet ordinateur |
| Price needed | Prix à fixer |
| Expiry needed | Date à saisir |
| First login needed | Première connexion à faire |
| Stop using, Use again, Stopped (filter) | Ne plus utiliser, Réutiliser, Arrêtés |
| Stopped (label in the Stock list) | Arrêté |
| X-ray is no longer on offer. Old bills keep it. | Radiographie n'est plus proposé. Les anciennes factures le gardent. |
| Paracetamol 500 mg is still in stock | Il reste du Paracétamol 500 mg en stock |
| Use them up or remove them from stock first. | Utilisez-les ou retirez-les d'abord du stock. |
| Add expiry | Ajouter une date |
| Find a service, Find a drug | Chercher un service, Chercher un médicament |
| New patient, Save patient | Nouveau patient, Enregistrer le patient |
| Nobody matches "Grace Eyong" | Personne ne correspond à « Grace Eyong » |
| Register "Grace Eyong" | Enregistrer « Grace Eyong » |
| Open bill | Ouvrir la facture |
| Not given, Not set | Non indiqué, Non fixé |
| Activate again | Réactiver |
| Give a new password | Donner un nouveau mot de passe |
| Choose at least one role. | Choisissez au moins un rôle. |
| Not saved yet., Everything is saved. | Pas encore enregistré., Tout est enregistré. |
| Save your changes?, Do not save | Enregistrer les modifications ?, Ne pas enregistrer |
| Cashier: patients, bills and payments. | Caissier : patients, factures et paiements. |
| Pharmacist: gives out drugs. | Pharmacien : délivre les médicaments. |
| Storekeeper: receives, sends out and counts stock. | Magasinier : reçoit, envoie et compte le stock. |
| Viewer: sees the reports. | Observateur : voit les rapports. |
| Admin: reports and settings. | Administrateur : rapports et paramètres. |
| Pack of | Boîte de |
| Another expiry | Autre date d'expiration |
| Undo | Annuler |
| 3 new bills. Show | 3 nouvelles factures. Afficher |
| Updated from another computer | Mis à jour depuis un autre ordinateur |
| The balance is now 7,250 XAF | Le reste à payer est maintenant de 7 250 XAF |
| Use new balance | Utiliser ce montant |
| Saving… | Enregistrement… |
| Payment saved | Paiement enregistré |
| Admit | Hospitaliser |
| Discharge | Faire sortir |
| Dispense all | Tout délivrer |
| Receive stock | Recevoir du stock |
| Send out stock, Send out | Sortir du stock, Sortir |
| Where to? | Pour qui ? |
| Send to pharmacy | Envoyer à la pharmacie |
| Give to department | Donner au service |
| Ward, Laboratory, Theatre, Emergency, Other (departments) | Hospitalisation, Laboratoire, Bloc opératoire, Urgences, Autre |
| Choose where it goes. | Choisissez pour qui. |
| For supplies the staff use up. Drugs for a patient come from the pharmacy. | Pour le matériel utilisé par le personnel. Les médicaments d'un patient viennent de la pharmacie. |
| Note (optional) | Remarque (facultatif) |
| Sent to the pharmacy. 3 products. | Envoyé à la pharmacie. 3 produits. |
| Given to Laboratory. 3 products. | Donné : Laboratoire. 3 produits. |
| Given to Ward (product page) | Donné : Hospitalisation |
| The count is lower than what you typed | Le stock affiché est inférieur à la quantité saisie |
| Gloves: 4 in stock, 10 typed. | Gants : 4 en stock, 10 saisis. |
| The count may be wrong. Continue only if you have them in your hand. | Le stock affiché est peut-être faux. Continuez seulement si vous avez les articles en main. |
| The count may be wrong. Continue only if the quantity you typed is right. | Le stock affiché est peut-être faux. Continuez seulement si la quantité saisie est juste. |
| Go back | Retour |
| Remove from stock | Retirer du stock |
| From, Main store, Pharmacy | Depuis, Magasin principal, Pharmacie |
| Expired, Damaged, Lost, Other (reasons) | Périmé, Endommagé, Perdu, Autre |
| Note, Write a short reason. | Remarque, Écrivez un motif court. |
| Removed from stock: 100 Gloves. | Retiré du stock : 100 Gants. |
| Removed, damaged (product page) | Retiré, endommagé |
| Removed this month | Retiré ce mois-ci |
| Count stock | Compter le stock |
| Export to Excel | Exporter vers Excel |
| Save | Enregistrer |
| Cancel (close without saving) | Fermer |
| Cancel this item | Annuler cet article |
| 2 returned | 2 retournés |
| Take off bill | Retirer de la facture |
| All given, None yet | Tout délivré, Rien encore |
| Drugs given to Florence Mokube Enanga. 1 still to give. | Médicaments délivrés à Florence Mokube Enanga. Encore 1 à délivrer. |
| An expired batch is left out | Un lot périmé est écarté |
| None in date | Aucun lot valide |
| The app knows no box that is in date. Continue only if the one in your hand is in date. | L'application ne connaît aucune boîte valide. Continuez seulement si celle que vous avez en main n'est pas périmée. |
| Not known (batch), Put right with a count | Inconnu, À corriger par un comptage |
| Given out, Take back | Délivré, Reprendre |
| Everything is given out | Tout est délivré |
| Quantity coming back | Quantité rendue |
| Can it be used again?, Yes, No | Est-ce réutilisable ?, Oui, Non |
| It goes back into batch CF3310. | Retour dans le lot CF3310. |
| It does not go back into stock. It is recorded as damaged. | Pas de retour en stock. C'est noté comme endommagé. |
| Save and give out | Enregistrer et délivrer |
| Back to main store, Send back | Retour au magasin, Renvoyer |
| Take GX1180: 400, then GX1204: 200 | Prendre GX1180 : 400, puis GX1204 : 200 |
| Supplier, Supplier invoice, Delivery date | Fournisseur, Facture du fournisseur, Date de livraison |
| Cost (optional), for one box | Coût (facultatif), pour une boîte |
| This day has not come yet. | Ce jour n'est pas encore arrivé. |
| This delivery may be saved already | Cette livraison est peut-être déjà enregistrée |
| Complete the fields in red first. | Complétez d'abord les champs en rouge. |
| Save delivery, Save count | Enregistrer la livraison, Enregistrer le comptage |
| App says, Counted, Difference, Not counted | Selon l'application, Compté, Écart, Non compté |
| Add batch | Ajouter un lot |
| 2 were given out since you counted. Count it again. | 2 ont été délivrés depuis votre comptage. Recomptez. |
| A delivery was not finished, Open delivery | Une livraison n'est pas terminée, Ouvrir la livraison |
| Discard | Abandonner |
| Back to Stock | Retour au stock |
| 22 drugs still need a first count. | 22 médicaments attendent leur premier comptage. |
| Enter counts | Saisir les comptages |
| Taken off the bill: 2 Ceftriaxone 1 g. | Retiré de la facture : 2 Ceftriaxone 1 g. |
| Needs attention | À vérifier |
| Try again | Réessayer |
| Not saved | Non enregistré |
| A payment was not accepted | Un paiement n'a pas été accepté |
| After an Admin has fixed the cause, press Try again. | Quand un administrateur a corrigé la cause, appuyez sur Réessayer. |
| Set aside | Écarter |
| Set this change aside? | Écarter cette modification ? |
| It will not be saved, and leaves this computer. The activity log keeps it with your reason. | Elle ne sera pas enregistrée et sera retirée de cet ordinateur. Le journal d'activité la garde avec votre motif. |
| Reason | Motif |
| Room, Bed, Room and bed | Chambre, Lit, Chambre et lit |
| 5,000 XAF per night, per day | 5 000 XAF par nuit, par jour |
| Choose a room. | Choisissez une chambre. |
| Type the bed, as written on the bed or door. | Saisissez le lit, comme écrit sur le lit ou la porte. |
| In use here: B2, B4. | Occupés ici : B2, B4. |
| Peter Njoh Elangwe is in B4. Check the bed, or continue if it is right. | Peter Njoh Elangwe est au lit B4. Vérifiez le lit, ou continuez si c'est juste. |
| Admitted at, Left at, Since | Hospitalisé le, Sorti le, Depuis |
| Owed now, Room so far, After admitting | Dû maintenant, Chambre à ce jour, Après l'hospitalisation |
| No payment is needed now. You can take a deposit at any time. | Aucun paiement n'est nécessaire maintenant. Vous pouvez prendre un acompte à tout moment. |
| Admit and take a deposit | Hospitaliser et prendre un acompte |
| 16,500 XAF more than the bill so far. It is kept as a deposit. | 16 500 XAF de plus que la facture à ce jour. Gardé comme acompte. |
| Left from the deposit, To give back | Reste de l'acompte, À rendre |
| Total so far | Total à ce jour |
| By item, Day by day | Par article, Jour par jour |
| 3 nights, 3 days | 3 nuits, 3 jours |
| still counting | en cours |
| Not the final bill | Facture non définitive |
| Which day? Press the cross beside the one to cancel. | Quel jour ? Appuyez sur la croix à côté de l'article à annuler. |
| The pharmacy records drugs for admitted patients and emergencies | La pharmacie saisit les médicaments des patients hospitalisés et des urgences |
| Change bed | Changer de lit |
| When did they move? | Quand le patient a-t-il changé de lit ? |
| Now, From the start of this bed, Another time | Maintenant, Depuis le début de ce lit, Autre moment |
| Tonight is charged at the new price. Nights already spent stay the same. | Cette nuit est facturée au nouveau prix. Les nuits passées ne changent pas. |
| Room charges so far: 15,000 becomes 30,000 XAF. | Frais de chambre à ce jour : 15 000 devient 30 000 XAF. |
| Drugs on the bill that were not given | Médicaments facturés mais non délivrés |
| Ask the pharmacy, take them off, or discharge anyway. | Demandez à la pharmacie, retirez-les, ou faites sortir quand même. |
| Room charges stop now, at 3 nights. | Les frais de chambre s'arrêtent maintenant, à 3 nuits. |
| 23,500 XAF stays as a debt. | 23 500 XAF restent en dette. |
| Everything is paid. | Tout est payé. |
| 9,000 XAF from the deposit must be given back. | Il faut rendre 9 000 XAF de l'acompte. |
| Discharge and print bill, Back to the bill | Faire sortir et imprimer, Retour à la facture |
| Discharged today | Sortis aujourd'hui |
| Undo discharge | Annuler la sortie |
| Overview, Money, Debts, Closings, Activity log, Issues | Aperçu, Argent, Dettes, Clôtures, Journal d'activité, Problèmes |
| Day, Month | Jour, Mois |
| Billed, Received, Refunds, Received less refunds | Facturé, Encaissé, Remboursements, Encaissé moins remboursements |
| Received by cashier, Billed by type | Encaissé par caissier, Facturé par type |
| Owed by patients, Admitted now | Dû par les patients, Hospitalisés en ce moment |
| Needs a look, Nothing needs a look | À regarder, Rien à regarder |
| Largest debts, See all debts | Plus grandes dettes, Voir toutes les dettes |
| Oldest unpaid visit, Older than 30 days, Still admitted | Plus ancienne visite impayée, Plus de 30 jours, Encore hospitalisés |
| Not closed yet, Closed, With a difference | Pas encore clôturé, Clôturé, Avec un écart |
| Money typed on a computer after its last sync is missing here. | L'argent saisi sur un ordinateur après sa dernière synchronisation manque ici. |
| Products to look at | Produits à regarder |
| About: a patient, a receipt or a bill | Concerne : un patient, un reçu ou une facture |
| Show everything | Tout afficher |
| To check, Checked, Open again | À vérifier, Vérifié, Rouvrir |
| The numbers are from 10:42. Work on other computers since then is missing. | Les chiffres datent de 10:42. Le travail fait depuis sur les autres ordinateurs manque. |
| Take a payment first, then come back to close your shift. | Encaissez d'abord un paiement, puis revenez clôturer la caisse. |
| Your report is sent to the accountant or treasurer. Take the cash to them. | Votre rapport est envoyé au comptable ou au trésorier. Apportez-lui les espèces. |
| Your shift is saved. The report is sent when the internet is back. | Votre caisse est enregistrée. Le rapport part au retour d'internet. |
| No cash to bring | Pas d'espèces à remettre |
| To receive, Receive cash, Amount received | À recevoir, Recevoir les espèces, Montant reçu |
| Remark (optional) | Remarque (facultatif) |
| Another person must confirm this. | Une autre personne doit confirmer. |
| Accountant, Treasurer | Comptable, Trésorier |
| Who receives the cash and the reports? | Qui reçoit les espèces et les rapports ? |
| Note for the next pharmacist (optional) | Note pour le prochain pharmacien (facultatif) |
| Your last shifts, Shift report, Day reports, Pharmacy shifts | Vos dernières caisses, Rapport de caisse, Rapports du jour, Services de pharmacie |
| New list, Scan a box or type a name | Nouvelle liste, Scannez une boîte ou tapez un nom |
| Who is it for? Patient, Walk-in | Pour qui ? Patient, Vente directe |
| Send to cashier | Envoyer à la caisse |
| Sent to the cashier. Bill V-01873, 2,400 XAF. | Envoyé à la caisse. Facture V-01873, 2 400 XAF. |
| From the pharmacy | De la pharmacie |
| Waiting for payment at the cashier. | En attente de paiement à la caisse. |
| Search finds every bill, also months old or not paid. | La recherche trouve toutes les factures, même anciennes ou impayées. |
| Nobody came for this in 18 days | Personne n'est venu depuis 18 jours |
| Phone that pays, Send request | Téléphone qui paie, Envoyer la demande |
| Paid already, type it by hand | Déjà payé, saisir à la main |
| Send a request instead | Envoyer plutôt une demande |
| No internet. The request cannot be sent. | Pas d'internet. La demande ne peut pas être envoyée. |
| Sending the bill first | Envoi de la facture d'abord |
| Waiting for the phone, 5,000 XAF | En attente du téléphone, 5 000 XAF |
| The patient confirms with their own PIN on their phone. | Le patient confirme avec son propre code PIN sur son téléphone. |
| Confirmed by the provider, Typed by hand | Confirmé par l'opérateur, Saisi à la main |
| Florence Mokube paid 5,000 XAF | Florence Mokube a payé 5 000 XAF |
| The patient refused | Le patient a refusé |
| Not enough money on this phone | Solde insuffisant sur ce téléphone |
| This number has no MTN MoMo account. Choose Orange Money or another number. | Ce numéro n'a pas de compte MTN MoMo. Choisissez Orange Money ou un autre numéro. |
| Try again, Pay another way | Réessayer, Payer autrement |
| No answer yet. The patient can still confirm. | Pas encore de réponse. Le patient peut encore confirmer. |
| Refused on the phone, Not enough money on the phone, No account on this number, No answer on the phone | Refusé sur le téléphone, Solde insuffisant sur le téléphone, Pas de compte sur ce numéro, Pas de réponse sur le téléphone |
| Another one is possible after its answer, or 10 minutes after it was sent. Cash is possible now. Open the request | Une autre est possible après sa réponse, ou 10 minutes après son envoi. Les espèces sont possibles maintenant. Ouvrir la demande |
| Take a smaller amount, or pay another way. | Prenez un montant plus petit, ou payez autrement. |
| Check again, Stop waiting | Vérifier encore, Ne plus attendre |
| A request for 5,000 XAF still waits. If it is paid too, the bill is paid too much. | Une demande de 5 000 XAF attend encore. Si elle est payée aussi, la facture sera trop payée. |
| The first request can still be paid. Send another one? | La première demande peut encore être payée. En envoyer une autre ? |
| Still to pay, Take the rest | Reste à payer, Encaisser le reste |
| 1 payment request still waits. If it is paid, it counts in your next shift. | 1 demande de paiement attend encore. Si elle est payée, elle compte dans votre prochaine caisse. |
| Scan boxes, Type by hand | Scanner les boîtes, Saisir à la main |
| Scan with camera, Next box, Done | Scanner avec la caméra, Boîte suivante, Terminé |
| From the scan. Compare it with the box. | Lu par le scan. Comparez avec la boîte. |
| Expired. Do not accept it., Expired. Do not send it out. | Périmé. Ne l'acceptez pas., Périmé. Ne l'envoyez pas. |
| AX6012 expires earlier. Send that one first. | AX6012 périme plus tôt. Envoyez-le d'abord. |
| The camera is blocked. Allow it in the settings of the browser, or search by name. | La caméra est bloquée. Autorisez-la dans les réglages du navigateur, ou cherchez par nom. |
| Saved on this phone until the internet is back | Enregistré sur ce téléphone jusqu'au retour d'internet |
| Compare, Boxes, Pieces | Comparer, Boîtes, Pièces |
| Count it again, then choose a reason. | Recomptez, puis choisissez une raison. |
| Found after counting again, Given without a record, Broken or expired, Not known | Retrouvé au recomptage, Donné sans être noté, Cassé ou périmé, Inconnu |
| Count this week | À compter cette semaine |
| Counted by the person who keeps this stock | Compté par la personne qui garde ce stock |
| Ask the store, Send request | Demander au magasin, Envoyer la demande |
| The pharmacy asks for 3 products | La pharmacie demande 3 produits |
| Sent by the store, Closed | Envoyé par le magasin, Fermé |
| From the store, 3 products. All arrived | Du magasin, 3 produits. Tout est arrivé |
| Who takes it? | Qui le prend ? |
| Deliveries, Put it right, First typed: 20 boxes | Livraisons, Corriger, Saisi d'abord : 20 boîtes |
| Add a new product, Is it one of these?, Type it myself | Ajouter un nouveau produit, Est-ce l'un de ceux-ci ?, Le saisir moi-même |
| Sent back to the supplier | Retourné au fournisseur |
| Keep the boxes until someone has checked them. | Gardez les boîtes jusqu'à ce que quelqu'un les ait vérifiées. |
| Live, Working, Last action 09:10 | En direct, Au travail, Dernière action 09:10 |
| Not connected since 14:10. Work done there appears later. | Pas connecté depuis 14:10. Le travail fait là apparaîtra plus tard. |
| Nothing yet today | Rien encore aujourd'hui |
| Stock checks, It is right, Something is wrong | Contrôles du stock, C'est exact, Il y a un problème |
| This is your own work. Another person must check this. | C'est votre propre travail. Une autre personne doit le vérifier. |
| Compare each line with the paper of the supplier. | Comparez chaque ligne avec le papier du fournisseur. |
| At cost, At selling price | Au prix d'achat, Au prix de vente |
| Left after, Typed on 26/12/2026 | Reste après, Saisi le 26/12/2026 |
| Given to departments, Much more | Donné aux services, Beaucoup plus |
| 4 given items have no price, 2 products have no price | 4 articles donnés sans prix, 2 produits sans prix |
| This changes this bill only. | Ceci ne change que cette facture. |
| Sign out | Se déconnecter |
| TEST DATA. Do not enter real patients. | DONNÉES DE TEST. N'entrez pas de vrais patients. |

- Plain words, sentence case, short sentences. No exclamation marks.
- Never show technical words such as sync error, database, op or UUID.
- Leave room for French, which is often about 30% longer. Check every new screen in both languages.

## 10. Paper

- Black on white, no grey text and no colour. Thermal printers cannot print them well. The hospital's main colour never appears on paper.
- **No logo on paper.** The hospital's name, address and phone print as text.
- **One receipt layout.** Its width is one setting in `print.css`, set for the first hospital's printer, whose model is not known yet. Everything else follows from the width, so nothing is placed by fixed position. Do not build other sizes. The blank paper form is A4, in English and French together, in this order: date, time and emergency; the patient; 12 rows for services and drugs with the time given; the total; 3 rows for payments; staff name and signature; and a box to tick once it is typed into the app.
- Receipt text: 12 px, and 16 px bold for the total and balance, dashed lines between parts.
- Order: hospital name and contacts, document name and number, date and time, patient name and number, items, Total, Paid, Balance, staff name, the hospital's receipt message.
- Reprints say COPY at the top. Test version papers say TEST DATA.

## 11. Checklist for every screen

- [ ] Uses one of the four layouts and only components from section 4
- [ ] Has exactly one main button
- [ ] Fits 1366 × 700 without the page scrolling sideways, and works at 1024 × 700
- [ ] Can be used from start to finish without a mouse
- [ ] Has its empty, loading, saving, success, error and offline states, as in sections 4 and 5
- [ ] Lets care go on without payment, name or internet
- [ ] Works in every hospital colour, and never uses the main colour to mean good, bad or owed
- [ ] Passes the stillness test in section 13
- [ ] No text is cut off or wrapped inside a button in English or French
- [ ] Text contrast is at least 4.5:1, and control edges at least 3:1
- [ ] Every status has a word
- [ ] `pnpm check:design` passes, and the screenshots changed only where intended

## 12. When the design may change

The design is locked from 24 December 2026 until the hospital trial ends.

**Change now, only for one of these reasons**

1. Someone cannot read it, reach it or finish a task because of it.
2. Text does not fit in English or French.
3. The hospital's real computers, screens or printers cannot show it properly.
4. The spec gains a feature that no component here can handle.

Reasons 1 and 3 need evidence: at least two people stuck at the same step, or a photo of the real screen or paper.

**Everything else waits.** A new idea, another app's look, or "I would prefer another colour" goes on the Later list. Look at that list once, after the trial.

**After the first trial, do not build yet**

- A setup guide for a new hospital: invitation page, steps and computer checklist.
- Other paper sizes than the first hospital's.
- Notices and limits when a hospital stops paying.
- The logo on receipts and other papers.
- Importing services, drugs and stock from Excel. Exporting reports to Excel stays.

If a screen seems to need one of these, stop and ask.

**On the Later list now**

- A quiet label on the pages where scanning works, such as "Last scan worked at 10:42", with a "Scanner not working?" link to Test scanner. Dropped for now by Malcom on 24 December 2026.

**How to make a change**

1. Never in the middle of a build stage. Finish the stage first.
2. Change this file first, then the code.
3. Make the smallest change that fixes the problem, in the shared component and not on one screen.
4. Raise the version (1.1, 1.2) and add a line below.

| Version | Date | What changed | Reason |
|---|---|---|---|
| 1.0 | 24 December 2026 | First locked version, Clear desk | Chosen by Malcom |
| 1.1 | 24 December 2026 | Added motion, loading, button answers, short confirmations, task flows, Emergency, Pay later and Walk-in sale | Malcom asked for the full experience to be settled before building, and decided that payment must never hold up care |
| 1.2 | 24 December 2026 | Values moved to token files, one home for each thing, edit map, automatic design check and screenshots. No change to the look. | Malcom asked for a modular UI that is safe to change for years |
| 1.3 | 24 December 2026 | Only the changed thing changes: rules for updates, focus, scrolling and changes from other computers, with a stillness test. Currency, payment methods and menu items come from each business's settings. | Malcom's earlier system refreshed whole pages after each action, and Malcom hopes to sell abroad later |
| 1.4 | 24 December 2026 | Each hospital can have its own logo, name and one of six main colours, also on its login page and app icon. Teal stays the standard. The layout does not change. | Malcom wants hospitals that subscribe to make the app their own |
| 1.5 | 24 December 2026 | Screens for a hospital to set itself up: invitation, setup guide, install, join page and computer checklist. The look does not change. | Malcom wants a hospital to start from a private invitation, with no visit |
| 1.6 | 24 December 2026 | Simpler setup without join codes. Lock screen with a PIN, one menu for all roles, typing services, drugs and stock by hand, and the Price needed label. | Malcom wants any person to work on any computer, and most hospitals start from paper |
| 1.7 | 24 December 2026 | What every barcode scan shows, with an optional sound, the scanner test and the barcode list. | Malcom wants USB scanners in the first version |
| 1.8 | 24 December 2026 | Smaller first version. The setup guide, other paper sizes, stop-paying notices, the logo on papers and Excel import wait until after the first trial. | Agreed by Malcom |
| 1.9 | 24 December 2026 | Send out stock: one page for Send to pharmacy and the new Give to department, built in Stage 5. The Connection dialog and the label Not saved. Seven more screens in section 8, and one row of sections in Settings and Reports. One "Count is lower" dialog for Dispense and Send out stock. `states.css` added to the token files. The look does not change. | Follows the spec |
| 1.10 | 24 December 2026 | Remove from stock, a dialog from the product page, and its table in the Stock report, built in Stage 5. The look does not change. | Follows the spec |
| 1.11 | 25 December 2026 | Settings and Patients completed before Stage 3: stopping a service or drug, activating a person again, the way to the product page, New patient on the Patients page, and what Stage 3 builds of each. The look does not change. | Asked for by Malcom |
| 1.12 | 25 December 2026 | Cashier completed before Stage 4: older debt, money taken earlier on paper, printing a receipt again, finding a paid walk-in sale, refunds and corrections, closing the day, blank paper forms. A "Stopped" label in the Stock list. The look does not change. | Asked for by Malcom |
| 1.13 | 25 December 2026 | Pharmacy and Stock completed before Stage 5: which box to take, none in date, Take back, delivery date and cost, back to the main store, counting by batch, unfinished work kept. A correction follows the payment it corrects. The look does not change. | Asked for by Malcom |
| 1.14 | 25 December 2026 | Admission completed before Stage 6 and Reports before Stage 7: choosing a room and bed, the bill of an admitted patient, change bed, discharge and its undo. The Daily report is now Money, for a day or a month. Overview opens every report behind it, and Reports work on a phone. An emergency stays in the pharmacy's list for 24 hours, and unfinished stock work belongs to the person who started it. The look does not change. | Asked for by Malcom |
| 1.15 | 26 December 2026 | The missing flows: the pharmacist's own list, piece or box, another batch, older bills, Close shift with its report and receiver, a payment request to the patient's phone, asking the store, what arrived, putting a delivery right, a new product in a delivery, scanning stock with a camera, counting without seeing the app's number, Live, Stock checks, product history and missing prices. Stock pages work on a phone. The look does not change. | Asked for by Malcom |

## 13. Changing the UI safely

Everything has one home. Change it there and the whole app follows.

### To change this, edit here

| To change | Edit only | What follows |
|---|---|---|
| The main colour of one hospital | Settings in the app. No code. | That hospital only |
| A colour in the set, or a new one | Its block in `src/styles/tokens.css`, the `brandColours` list in `src/config/brand.ts` (same codes, same order), and its name in the language files | Every hospital that picked it |
| The standard colour | The teal block in `tokens.css`, and `themeColor` in `brand.ts` | Every hospital that has not picked another |
| Where the logo and name appear | `HospitalMark` in `src/components/shared/` | Menu, login and lock screen |
| Any other colour, text size, corner, height or width | `src/styles/tokens.css` | Everything that uses it |
| Font | `--font` in `tokens.css`, the font file in `public/fonts/`, and `@font-face` in `index.css` | All text on screen |
| Speed of a movement | The Times lines in `tokens.css` | Every place with that movement |
| How a movement looks | `src/styles/motion.css` | Every place with that movement |
| How a button, field, table, label or message looks | Its one file in `src/components/ui/` or `src/components/shared/` | Every screen that uses it |
| Where things sit on a type of page | `WorkPage`, `ListPage` or `ReportPage` in `src/components/shared/` | Every page of that type |
| Menu items and their order | The menu list in `src/app/` | The menu for every role |
| A word, in English or French | `src/i18n/en/` and `src/i18n/fr/`, in the file for that area | Every place with that word |
| Product name | `src/config/brand.ts` | Login, the hospital code page and Settings |
| Hospital name, logo or receipt message | Settings in the app. No code. | That hospital only |
| Receipts and other papers | `src/components/shared/paper/` and `src/styles/print.css` | Every printed paper |
| What one screen contains | Its file in `src/features/<area>/` | That screen only |

### Rules that keep it modular

1. **Values:** colours, sizes and times are written only in `tokens.css`. `motion.css` may hold how far something moves or fades. `print.css` may hold paper sizes, in black and white only.
2. **Screens arrange, components decorate:** files in `src/features/` may use layout classes (`flex`, `grid`, `gap`, `p`, `m`, `w`, `h`) but no classes for colour, type, edges, corners, shadows or motion, no `style`, and no raw `button`, `input`, `select`, `textarea`, `table` or `dialog`.
3. **Components know nothing about the hospital:** they receive data and words as props. They never read the database or import a screen.
4. **Variants, not copies:** if a screen needs a different button, add a named kind to `Button` and to this file. Never make a second button.
5. **Third use rule:** when the same arrangement appears on a third screen, move it to `src/components/shared/`.
6. **One component per file**, named after what it shows. Say what each prop does in its type.
7. **Imports go one way:** `app`, then `features`, then `components`, `db`, `sync` and `rules`, then `lib` and `config`. One feature area never imports another.

### Automatic checks

They run on every pull request, and nothing is merged until they pass.

- **`pnpm check:design`** runs `scripts/check-design.mjs`, which comes with this document and needs no package. Add it to `pnpm check`. It fails on:
  - a colour value or one-off size outside `tokens.css`
  - a screen that sets its own look or uses a raw control
  - an import in the wrong direction
  - words written in the code, or a word missing in English or French
  - a colour pair that is too hard to read, in any hospital colour
  - a hospital colour with a missing value, or a list of codes that does not match
- **Gallery page:** `/gallery` shows every shared component in every state, in both languages and in every hospital colour. It exists only in development and test builds. A new component or kind is not finished until it is there.
- **Stillness test:** a Playwright test for Cashier home, Bill, Waiting list and Stock. It scrolls the table, types half a word in the search box, then applies one change from "another computer". It passes only if:
  - the text, focus and scroll position are the same
  - the changed row shows the new value and is the only one that glows
  - the other rows are the same page elements as before, not rebuilt ones
  - no placeholder, ring or page fade appeared
- **Screenshots:** Playwright compares the gallery and the main screens (Cashier home, New patient, Bill, Take payment, Waiting list, Dispense, Stock, Money for one day) with saved pictures, at 1366 × 700 in English and French, the Bill at 1024 × 700, and the Bill in blue with a wide logo and with a square logo. Use invented data with fixed dates, and turn motion off.
  - Compare only in GitHub Actions, because Windows draws text slightly differently.
  - Saved pictures are updated only by a manually started GitHub Actions job, in the same pull request as a planned change. Show before and after in that pull request.
  - A picture that changed without a planned reason is a bug. Fix the code, not the picture.

### Steps for any UI change, for a person or an agent

1. Check section 12: is this change allowed now?
2. Find the row in the table above and open only that file.
3. Update this document if a rule, value name or component changes.
4. Make the change, then run `pnpm check`.
5. Look at every screenshot that changed. If a screen you did not mean to touch has moved, undo and find a smaller change.
6. Put one UI change in one pull request, so it can be undone alone.
