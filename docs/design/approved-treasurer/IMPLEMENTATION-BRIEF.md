
# MPG CareHub — Approved Treasurer UI Implementation

## 1. Objective

Implement the approved Treasurer workspace designs for MPG CareHub.

You have access to the folder containing our approved UI designs, PNG mockups, design references and workflow illustrations.

These designs have already undergone multiple refinement and approval stages. **Your responsibility is implementation, not redesign.**

Read the available design files before writing or modifying code.

## 2. Implementation scope

Implement the complete approved Treasurer workspace:

- Home dashboard
- Live computer monitoring
- Cash to receive
- Cash handover and confirmation
- Cash handover discrepancies and corrections
- Shift reports
- Day and monthly reports
- Outstanding patient debts
- Issues and checks
- Price approvals
- Missing prices
- Staff administration
- Staff shift configuration
- Computer administration
- All associated modals, dialogs and operational states

Use the approved Cashier, Pharmacy and Store designs as references for visual and component consistency.

Another agent is currently implementing Store. Do not interfere with its work, overwrite its changes or modify its workspace unnecessarily.

## 3. Repository and architecture preservation

Before implementation:

1. Read the repository and applicable AGENTS.md instructions.
2. Identify the existing application architecture, components, routes, permissions, database models, synchronization and business logic.
3. Inspect the current Git branch and working tree.
4. Isolate Treasurer implementation in a dedicated branch or worktree where practical.
5. Map each approved PNG to its corresponding existing route and component.

Do not rewrite the application architecture.

Preserve:

- Existing technology stack
- Existing database structure and synchronization architecture
- Authentication and role-based access control
- Existing routes and navigation
- Financial calculations
- Business rules
- Offline functionality
- Internationalization
- Existing printing and reporting infrastructure
- Existing operational relationships between workspaces

Do not introduce unrelated dependencies or refactor unrelated modules.

## 4. Design system

The approved PNGs are the visual source of truth.

Use the application's existing:

- Teal-green navigation
- Theme and color tokens
- Typography
- Buttons
- Inputs
- Tables
- Status indicators
- Modal components
- Spacing conventions
- Icons

Maintain the visual consistency established in Cashier, Pharmacy and Store.

Use existing reusable components wherever possible. Enhance or extend them only when necessary to reproduce the approved designs.

The application is primarily a desktop PWA. Optimize for desktop screen sizes, particularly 1366 × 768, 1600 × 900 and 1920 × 1080.

Do not add unnecessary cards, decorative elements, headings, text, navigation items or interaction steps.

## 5. Home dashboard

Implement the approved Treasurer dashboard.

The dashboard must dynamically respond to:

- User roles and permissions
- Enabled hospital modules
- Available operational data
- Pending cash handovers
- Financial transactions
- Outstanding balances
- Pending approvals
- Operational exceptions

The Treasurer dashboard should prioritize:

- Cash awaiting handover
- Gross collections
- Net collections
- Outstanding debts
- Recent financial performance
- Payment method distribution
- Items requiring attention
- Recent operational activity

Design the dashboard components for reuse by Accountant and Director, without implementing or redesigning those workspaces prematurely.

Use actual system data. Never hardcode the sample values displayed in the PNGs.

## 6. Live monitoring

Replace the existing long department-based activity displays with the approved compact computer-card layout.

Each registered operational computer should display relevant information such as:

- Computer name
- Department
- Assigned or recently active staff
- Last synchronization time
- Current known operational status
- Most recent attributable activity

Clicking a computer card must open its activity modal.

Use reliable device attribution from existing records. Do not incorrectly attribute department-wide activity to an individual computer.

Clearly distinguish stale synchronization from current activity. Do not represent synchronization as proof of a genuinely live connection.

## 7. Cash handover

Implement the approved handover flows using the existing cash-closing and cash-receipt logic.

The cashier is the only role that receives patient payments.

The Treasurer or authorized Accountant receives the physical cash handed over by the cashier.

The system must:

- Display awaiting cash handovers.
- Show the cashier's counted amount.
- Allow the authorized receiver to enter the actual physical amount received.
- Calculate the difference automatically.
- Require a reason for discrepancies.
- Record the receiver and confirmation time.
- Preserve correction history.
- Generate the existing printable handover slip.

Maintain existing receiver authorization rules, fallback rules and restrictions against confirming one's own closing.

Do not treat mobile money as physical cash.

## 8. Shift reports

Implement the approved date-grouped shift reporting layout.

The main page should show a concise summary of submitted shifts by closing date.

Clicking a date opens the detailed shift records. Selecting an individual shift opens its full report.

Distinguish:

- Open shifts
- Closed shifts
- Cash awaiting handover
- Received cash
- Cash discrepancies
- Pharmacy operational reports

Reports must continue to be generated automatically through existing shift-closing processes.

Pharmacy does not receive cash or perform financial handovers.

Preserve the distinction between financial reports grouped by payment date and operational shift reports grouped by closing date.

## 9. Financial reports, debts and checks

Implement the approved report layouts and associated details.

Preserve existing:

- Day and month filters
- Financial calculations
- Excel exports
- Payment method breakdowns
- Refund records
- Outstanding balances
- Issue review permissions
- Price approval workflows

Treasurer must not gain permission to receive patient payments or perform actions reserved for the Director or other roles.

## 10. Staff administration and shift configuration

Implement the approved staff administration interface.

Preserve the existing staff-registration, password-reset, role-management, deactivation and director-approval workflows.

The approved minimal shift configuration applies exclusively to:

- Cashier
- Pharmacy
- Store

Provide the approved weekly schedule layout and shift configuration modal, including staff selection, start and end times, working days and effective date.

Planned shifts must remain separate from actual operational shifts, cash closings and reports.

Do not introduce payroll, attendance tracking, automatic salary calculations or a complex HR system.

If persistent scheduling requires new database structures or backend functionality that does not exist, identify the missing requirements and present a minimal implementation proposal before making unapproved architectural changes.

## 11. Computer administration

Implement the approved computer management screens and modals.

Preserve existing:

- Registered computers
- Department assignment
- Computer naming
- Synchronization metadata
- Scanner testing
- Sound preferences
- Computer configuration permissions

Do not introduce unauthorized device-management capabilities.

## 12. Interaction and UX requirements

Follow the approved interaction patterns:

- Use modals for focused operations.
- Avoid unnecessary page navigation.
- Keep frequently used actions within one or two clicks.
- Preserve the current page context when a modal closes.
- Use clear loading, empty, validation and error states.
- Prevent duplicate financial submissions.
- Maintain accessible keyboard navigation.
- Keep forms and tables clean, compact and legible.

Do not nest modals unnecessarily.

## 13. Testing and visual verification

Do not consider implementation complete merely because the application builds.

For each approved design:

1. Implement the layout and interactions.
2. Connect the existing functional logic.
3. Verify role permissions.
4. Test normal, empty, loading, error and relevant offline states.
5. Render the implemented screen.
6. Compare the rendered screen against the approved PNG.
7. Correct unintended visual differences.
8. Test the corresponding modal and end-to-end workflow.

Run the repository's relevant type checks, lint checks, automated tests and production build.

Verify that existing Cashier, Pharmacy and Store functionality is not broken.

## 14. Final delivery

Provide:

- Implementation summary
- List of completed screens and modals
- Mapping between approved PNGs and implemented components
- Test and build results
- Screenshots of the implemented interfaces
- Any approved functionality that requires additional backend work
- Remaining limitations or deviations from the approved designs

Do not merge or deploy automatically unless explicitly instructed.

**Final governing instruction: Do not redesign MPG CareHub. Implement the approved designs faithfully using the existing system, theme, architecture and business rules. If something is unclear or cannot be implemented without changing business logic, ask for clarification rather than independently changing the design or functionality.**
