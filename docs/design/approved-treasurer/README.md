# Approved Treasurer workspace V1

The 27 PNGs in this folder are the user-supplied visual references. Their names below omit the shared `MPG-CareHub-Treasurer-` prefix and `.png` extension. Sample values belong to the pictures and tests only; production screens use local hospital data.

## Review stage 9: Home and price approval

Branch: `stage-9-treasurer-home`, based on `claude/project-thread-ykf75n` at `fc5ddc8`.

This stage implements the Home dashboard and its proposed-price review popup. Other pages keep their existing operational implementations and will be brought to their approved layouts in later review stages. `AGENTS.md` requires one stage, one branch and one pull request, followed by a review stop.

Home uses `TreasurerHomeView` and the presentation-only `OfficeDashboard`. The existing overview query supplies gross collections, net collections, refunds, debts and seven daily figures. The pending cash figure excludes own closings and applies the existing receiver/fallback rules to the cashier’s physical count. Payment methods come from clinic settings. Attention rows open their existing workflows; proposed prices open `PriceApprovalPopup`, which uses the existing confirm/refuse ops, requires a refusal reason, and locks duplicate submissions. No payment collection action is added.

The Home preview reads at most 50 payment records and 20 pharmacy shift records through date indexes, then resolves at most three devices/staff through bulk reads. A payment or pharmacy shift can name its computer because those records carry a device id. Stock movements and dispenses do not provide reliable individual-computer attribution; they are not guessed from a department. The preview says that unsynced work can be missing and does not claim connection or presence.

Accountant and Director keep their existing Home rendering and role priority, including when a person also has Treasurer. No Store feature files, package dependencies, migrations or financial formulas change.

## Design-to-route map

| Approved picture | Route | Existing or implemented owner | This stage |
| --- | --- | --- | --- |
| Home-V1 | `/reports/overview` (also `/reports`) | `reports/TreasurerHomeView.tsx`, shared `OfficeDashboard.tsx` | Implemented |
| Price-Approval-Modal | Home attention row | `reports/PriceApprovalPopup.tsx`; existing `sync/officeDecisionsOps.ts` | Implemented |
| Live-Computers | `/reports/live` | `reports/LiveSection.tsx`, `db/live.ts` | Later layout stage |
| Live-Computer-Activity-Modal | `/reports/live` selection | `reports/LiveSection.tsx`; reliable device attribution needs extension | Later stage |
| To-Receive-Workspace | `/reports/to-receive` | `reports/ToReceiveSection.tsx` | Later layout stage |
| Receive-Cash-Matched | To receive selection | `reports/ReceiveCashPopup.tsx` | Later visual verification |
| Receive-Cash-Difference | To receive selection | `reports/ReceiveCashPopup.tsx` | Later visual verification |
| Handover-Receipt | To receive confirmation | `reports/CashReceivedPopup.tsx` | Later visual verification |
| Handover-Correction | `/reports/closings` selection | `reports/ReceiveCashPopup.tsx` | Later visual verification |
| Shift-Reports-By-Day | `/reports/closings` | `reports/ClosingsSection.tsx` | Later grouping stage |
| Shift-Reports-Day-Detail | Closing-date selection | `reports/ClosingsSection.tsx` | Later stage |
| Shift-Report-Cashier-Detail | Closing selection | `reports/ClosingsSection.tsx` | Later stage |
| Shift-Report-Pharmacy-Detail | Pharmacy shift selection | `reports/ClosingsSection.tsx` | Later stage |
| Day-Reports | `/reports/money` (day/month) | `reports/MoneySection.tsx` | Later layout stage |
| Debts | `/reports/debts` | `reports/DebtsSection.tsx` | Later layout stage |
| Debt-Detail-Modal | Debt selection | `reports/DebtsSection.tsx` | Later layout stage |
| To-Check | `/reports/issues` | `reports/IssuesSection.tsx` | Later layout stage |
| To-Check-Review-Modal | Issue selection | `reports/IssuesSection.tsx` | Later stage |
| Missing-Price-Modal | `/reports/missing-prices` selection | `reports/MissingPricesSection.tsx` | Later layout stage |
| Staff-Administration | `/settings/staff` | `settings/sections/StaffSection.tsx` | Later layout stage |
| Staff-Add-Modal | Staff Add | `settings/sections/StaffSection.tsx` | Later layout stage |
| Staff-Edit-Modal | Staff selection | `settings/sections/StaffSection.tsx` | Later layout stage |
| Staff-Shift-Configuration | Staff planned schedule tab | No persistence model exists | Proposal below |
| Staff-Shift-Edit-Modal | Planned schedule selection | No persistence model exists | Proposal below |
| Computers-Administration | `/settings/computers` | `settings/sections/ComputersSection.tsx` | Later layout stage |
| Computer-Change-Modal | Computer selection | `settings/sections/ComputersSection.tsx` | Later layout stage |
| Computer-Scanner-Test | This computer, Test scanner | `settings/sections/ComputersSection.tsx` | Later layout stage |

Paths in the owner column are relative to `src/features/` unless another root is shown. Every application route remains under `/h/<hospital-code>/`.

## Minimal planned-schedule proposal: review before implementation

There is no planned-shift table, local store, operation or backend policy in the current repository. The existing `cash_closings` and `pharmacy_shifts` are immutable operational facts and must not store a schedule.

Proposed smallest addition:

- One synced `staff_shift_schedules` table: id, clinic_id, staff_id, operational role, weekdays, start time, end time, effective date, active/superseded state and the standard audit/sequence fields. Index server queries by `(clinic_id, staff_id, effective_from)` and local week/role reads by equivalent compound indexes.
- One `staff_schedule.save` op with matching pure validation and unit tests, one local transaction and one server function. It verifies active staff and limits roles to cashier, pharmacist and storekeeper. Office-role permissions must be explicitly reviewed on both sides.
- Preserve previous assignments for effective-date history. Check overlaps on the server and locally, including shifts crossing midnight. The policy for overlapping effective ranges and overnight times needs agreement before schema/code is added.
- Add the table to the existing sync protocol and Dexie schema. Do not add another timer, channel, network call from a screen or React data store.
- The weekly view expands recurring planned assignments only. Saving a schedule never opens/closes an actual shift, submits a report, changes payments or stock, or creates attendance/payroll records.

No schedule schema or placeholder Save action is included in this stage.

## Review evidence and limits

Review screenshots live in `docs/review/treasurer-home/`. The browser test uses a temporary invented hospital and deletes it afterwards. Validation results and remaining gaps are recorded in `docs/review/treasurer-home/README.md`.

The Home chart uses full amounts in focus/hover labels while abbreviating visible column labels. Activity omits unsupported attribution instead of repeating a department’s activity on each computer. Broader Live monitoring, schedule persistence and the other 25 designs remain separate review work.
