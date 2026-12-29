import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { SideMenu } from '@/components/shared/SideMenu'
import { buildOfficeMenuEntries } from '@/app/officeMenu'

afterEach(cleanup)

function OfficeMenu({
  role,
  activePath,
}: {
  role: string
  activePath: string
}) {
  const [collapsedGroups, setCollapsed] = useState<Record<string, boolean>>({})
  return (
    <SideMenu
      brand="Test hospital"
      entries={buildOfficeMenuEntries({
        roles: [role],
        hasPharmacy: true,
        cashHandoverEnabled: true,
        cashHandoverReceiver: 'both',
        hasActiveAccountant: true,
        hasActiveTreasurer: true,
        waitingCashCount: 2,
        openIssuesCount: 3,
        collapsedGroups,
        onToggleGroup: (id) =>
          setCollapsed((prev) => ({ ...prev, [id]: !prev[id] })),
        currentPath: activePath,
        toHref: (path) => `/${path}`,
        onNavigate: vi.fn(),
        t: (key) => key,
      })}
      ariaLabel="Menu"
      connectionLabel="Online"
      connectionOk
      onConnectionClick={vi.fn()}
      personInitials="TT"
      personName="Test staff"
      personDetail={role}
      onPersonClick={vi.fn()}
      signOutLabel="Sign out"
      onSignOut={vi.fn()}
    />
  )
}

describe.each(['admin', 'treasurer', 'accountant'])(
  '%s office navigation',
  (role) => {
    it.each([
      ['groupCash', '/reports/closings', 'shiftReports'],
      ['groupAdmin', '/settings/staff', 'staff'],
      [
        role === 'treasurer' ? 'groupControl' : 'groupStockAndControl',
        '/reports/issues',
        'toCheck',
      ],
    ])(
      'toggles %s with both click and keyboard while its current page is open',
      async (group, path, item) => {
        const user = userEvent.setup()
        render(<OfficeMenu role={role} activePath={path} />)
        const heading = screen.getByRole('button', {
          name: `common:menu.${group}`,
        })
        expect(heading).toHaveAttribute('aria-expanded', 'true')
        expect(
          screen.getByRole('link', { name: new RegExp(`common:menu.${item}`) }),
        ).toHaveAttribute('aria-current', 'page')
        await user.click(heading)
        expect(heading).toHaveAttribute('aria-expanded', 'false')
        expect(
          screen.queryByRole('link', {
            name: new RegExp(`common:menu.${item}`),
          }),
        ).not.toBeInTheDocument()
        await user.keyboard('{Enter}')
        expect(heading).toHaveAttribute('aria-expanded', 'true')
        expect(
          screen.getByRole('link', { name: new RegExp(`common:menu.${item}`) }),
        ).toHaveAttribute('aria-current', 'page')
        await user.keyboard(' ')
        expect(heading).toHaveAttribute('aria-expanded', 'false')
      },
    )
  },
)
