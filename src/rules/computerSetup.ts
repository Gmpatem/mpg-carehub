export type ComputerDepartment = 'cashier' | 'pharmacy' | 'store' | 'office'

const ALL_DEPARTMENTS: readonly ComputerDepartment[] = [
  'cashier',
  'pharmacy',
  'store',
  'office',
]

export function getAvailableDepartments(
  hasPharmacy: boolean,
): ComputerDepartment[] {
  if (hasPharmacy) {
    return [...ALL_DEPARTMENTS]
  }
  return ['cashier', 'office']
}

export function getDefaultDepartmentForRoles(
  roles: readonly string[],
  hasPharmacy: boolean,
): ComputerDepartment {
  if (roles.includes('cashier')) {
    return 'cashier'
  }
  if (roles.includes('pharmacist') && hasPharmacy) {
    return 'pharmacy'
  }
  if (roles.includes('storekeeper') && hasPharmacy) {
    return 'store'
  }
  if (roles.includes('admin')) {
    return 'office'
  }
  return 'cashier'
}

export function getNextFreeComputerName(
  departmentLabel: string,
  existingDevices: readonly { label: string }[],
): string {
  const base = departmentLabel.trim() || 'Computer'
  const usedNames = new Set(
    existingDevices.map((d) => d.label.trim().toLowerCase()),
  )
  let index = 1
  while (usedNames.has(`${base} ${index}`.toLowerCase())) {
    index += 1
  }
  return `${base} ${index}`
}

const DEPARTMENT_TO_MODULE: Record<ComputerDepartment, string> = {
  cashier: 'cashier',
  pharmacy: 'pharmacy',
  store: 'inventory',
  office: 'settings',
}

export function resolveLandingSubPath(
  department: ComputerDepartment | null | undefined,
  allowedMenuItems: readonly { module: string; path: string }[],
): string {
  if (department) {
    const targetModule = DEPARTMENT_TO_MODULE[department]
    const match = allowedMenuItems.find((item) => item.module === targetModule)
    if (match) {
      return match.path
    }
  }
  return allowedMenuItems[0]?.path ?? 'cashier'
}
