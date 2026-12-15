import { requireOwnerPage } from "@/lib/session";
import { ConsoleChrome } from "@/components/console-chrome";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  await requireOwnerPage();
  return <ConsoleChrome>{children}</ConsoleChrome>;
}
