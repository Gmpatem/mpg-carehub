/** Staff directories are small; identity and authorization checks always retain the complete list. */
export function filteredOfficeStaff<
  T extends {
    full_name: string
    username: string
    roles: readonly string[]
    active?: boolean
    must_change_password?: boolean
  },
>(rows: readonly T[], query: string, role: string, status = 'all'): T[] {
  const text = query.trim().toLocaleLowerCase()
  return rows.filter((row) => {
    const roleMatches =
      role === 'all' ||
      (role === 'office'
        ? row.roles.some((value) =>
            ['admin', 'treasurer', 'accountant', 'viewer'].includes(value),
          )
        : row.roles.includes(role))
    return (
      roleMatches &&
      (status === 'all' ||
        (status === 'deactivated'
          ? row.active === false
          : status === 'first_login'
            ? row.active === true && row.must_change_password === true
            : row.active === true && row.must_change_password !== true)) &&
      (!text ||
        `${row.full_name} ${row.username}`.toLocaleLowerCase().includes(text))
    )
  })
}
