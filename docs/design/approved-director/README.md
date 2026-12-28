# Approved Director workspace references

The user approved the supplied Director implementation brief and PNGs. Downloads contains 18 matching files, including two duplicate pairs (Deactivate Staff and One-Time Password), giving 16 distinct references. The brief mentions 25 distinct designs; the other nine were not present. The brief is archived as `implementation-brief.txt`. The two password reference PNGs remain in the user’s Downloads and attachments, outside Git, because they contain illustrative credentials; the other 16 files are archived here. The available PNGs govern presentation; existing application behavior governs authorization, calculations, provisioning and sync.

| Reference | Implementation |
| --- | --- |
| Price-Lists / Price-Lists-History | Settings → Prices → Price lists → Waiting / History, with stored entry/decision details |
| Enter-Price-List-Modal | Existing multi-item list operation; current/proposed prices, note, validation and single-person behavior |
| Own-Price-List-Modal | Review own waiting list, take back or request another authorized person's PIN |
| Price-List-After-3-Days-Modal | Existing three-day fallback, using the authoritative entry time |
| Second-Person-PIN-Modal | Existing authenticated local PIN mechanism, lockout and second-person operation ownership |
| Price-Refusal-Modal | Required refusal reason, preserved with the list history |
| Edit-Staff-Modal | Existing online account editor and compact role choices |
| Reset-Password-Modal / One-Time-Password-Modal | Existing generated password lifecycle; credentials remain in the open dialog only |
| Deactivate-Staff-Modal / Reactivate-Staff-Modal | Existing account access changes, with focused confirmation and preserved historical records |
| Last-Director-Guard | Existing client/server last-active-admin safeguard, labeled Director in the interface |
| Staff-Keep-Undo-Modal | Shared Home / Staff request decision popup and operation controller |
| Stock-Issue-Review-Modal / Issues-History | Issue review, recorded stock facts, corrective guidance, checker/time history and existing reopening |

The dashboard is also visible behind the Price Refusal reference. Its financial summary, seven-day chart, grouped decision queue, active staff and attention links use the existing reporting and Live queries. Cash configuration uses the same price-list decision operations and shows recorded current/proposed settings.

## Preserved constraints and discrepancies

- Director remains the existing `admin` role. No schema, role, permission-table, authentication or sync-engine changes are introduced.
- Staff schedules remain deferred by the user's earlier instruction. There is no existing schedule model or shared implementation to reuse, and this brief requires retaining the schema.
- Undo follows each existing action's consequence: undoing an addition/reactivation disables login; undoing a role change restores the previous roles; undoing a deactivation restores access. The notice reflects the action instead of applying the mockup's generic login warning to every request.
- The Prices route remains gated by Pharmacy. Without Pharmacy, the shared service-price list panel appears within Services, while drug choices remain hidden.
- Existing bills keep their recorded prices. First prices and a single active office person retain their established immediate-application rules; administrative role alone never bypasses second-person approval.
- The existing conditional Director To receive entry, receiver fallback, no-own-cash rule and patient-payment permissions are retained. The dashboard's handover attention link opens shared shift reports.
- Live status is based on the latest synced work; unsynced work cannot appear. No new polling loop is added.
- Operational details and totals are real records, so empty states, counts, row heights and dialog heights vary from the illustrative fixtures. Review screenshots use synthetic data, and the generated password is masked.
