# Approved Accountant workspace references

The user supplied the implementation brief and approved these 13 PNGs. The brief mentions 22 images. Downloads was checked again after the user confirmed that location; the other nine were not present. The supplied images govern their corresponding screens. The existing approved Treasurer office frame supplies the remaining shared presentation, and existing application behavior governs permissions, calculations and operations.

| Reference | Implementation |
| --- | --- |
| Stock-Monthly-Changes | Reports → Stock → Monthly changes; existing monthly reporting engine, recorded count lines and verification records |
| Stock-Department-Issues | Reports → Stock → Department issues; existing department gifts report |
| Product-Stock-History | Existing inventory product route, with an Accountant presentation variant; same batches, movements, filters and export |
| Stock-Check-Correct-Modal | Reports → Stock checks → Review; existing `recordStockCheckOp`, own-work restriction and required problem remark |
| Stock-Checks-History | Reports → Stock checks → Checked; stored verdict, reviewer, time and remark |
| Activity-Subject-Search / Activity-Patient-History | Existing read-only activity API, local subject suggestions and associated record history |
| Product-Detail / Edit-Product-Modal / Add-Barcode-Modal | Existing Settings product route, editing, approvals and scanner claim |
| Add-Service-Modal | Existing Services catalogue and `service.save` operation |
| Add-Drug-Modal | Existing combined Services and drugs module and product operation |
| Hospital-Rules | Existing Hospital editor split into Name and look / Rules; same draft, validation and save behavior |

Home, Stock overview, Prices, Services, Drugs and Hospital Name/look follow the requested content and the approved shared office components. Live, cash handovers, shift/day reports, debts, issues, missing prices, staff and computers reuse the Treasurer implementation. Planned staff schedules remain deferred under the user's earlier instruction.

No new schema, permission, package, network loop or calculation policy is introduced. Sample values from the images are not application data.
