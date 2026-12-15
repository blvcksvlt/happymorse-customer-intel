"use client";

import { OrganizationSwitcher } from "@clerk/nextjs";

export function WorkspaceOrganizationSwitcher() {
  return (
    <OrganizationSwitcher
      hidePersonal
      afterCreateOrganizationUrl="/home"
      afterSelectOrganizationUrl="/home"
      afterLeaveOrganizationUrl="/"
    />
  );
}
