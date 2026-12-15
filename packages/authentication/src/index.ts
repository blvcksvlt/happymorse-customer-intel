export const organizationPermissions = {
  readMembers: "org:sys_memberships:read",
  manageMembers: "org:sys_memberships:manage",
  manageProfile: "org:sys_profile:manage",
  readDomains: "org:sys_domains:read",
  manageDomains: "org:sys_domains:manage",
  readBilling: "org:sys_billing:read",
  manageBilling: "org:sys_billing:manage",
} as const;

export type OrganizationPermission = typeof organizationPermissions[keyof typeof organizationPermissions];
