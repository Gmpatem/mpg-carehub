/** Staff directories are small; identity and authorization checks always retain the complete list. */
export function filteredOfficeStaff<
  T extends { full_name: string; username: string; roles: readonly string[] },
>(rows: readonly T[], query: string, role: string): T[] {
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
      (!text ||
        `${row.full_name} ${row.username}`.toLocaleLowerCase().includes(text))
    )
  })
}
