import {
  Application,
  Brainstorm,
  Catalog,
  Chat,
  Dashboard,
  DecisionTree,
  Document,
  DocumentMultiple_01,
  Flow,
  Home,
  Idea,
  Logout,
  MachineLearningModel,
  Plug,
  RecentlyViewed,
  Review,
  Settings,
  Security,
  Ticket,
  Tour,
  UserMultiple,
  type CarbonIconType,
} from "@carbon/icons-react";

export type ProductIconName = "home" | "inbox" | "feedback" | "opportunity" | "memory" | "artifacts" | "context" | "documents" | "integrations" | "walkthrough" | "settings";

const productIcons: Record<ProductIconName, CarbonIconType> = {
  home: Home,
  inbox: Review,
  feedback: Chat,
  opportunity: Idea,
  memory: Brainstorm,
  artifacts: DocumentMultiple_01,
  context: Catalog,
  documents: Document,
  integrations: Plug,
  walkthrough: Tour,
  settings: Settings,
};

export function ProductIcon({ name, className }: { name: ProductIconName; className?: string }) {
  const Icon = productIcons[name];
  return <Icon className={className} aria-hidden="true" />;
}

export type ConsoleIconName = "overview" | "users" | "invites" | "prompts" | "models" | "routing" | "playground" | "runs" | "policies" | "logout" | "secure";

const consoleIcons: Record<ConsoleIconName, CarbonIconType> = {
  overview: Dashboard,
  users: UserMultiple,
  invites: Ticket,
  prompts: Document,
  models: MachineLearningModel,
  routing: Flow,
  playground: Application,
  runs: RecentlyViewed,
  policies: DecisionTree,
  logout: Logout,
  secure: Security,
};

export function ConsoleIcon({ name, className }: { name: ConsoleIconName; className?: string }) {
  const Icon = consoleIcons[name];
  return <Icon className={className} aria-hidden="true" />;
}

export function BrandMark({ className }: { className?: string }) {
  return <span className={["brand-mark", className].filter(Boolean).join(" ")} aria-hidden="true"><i /><i /><i /></span>;
}

// Image-backed product branding is shared by the product, docs, auth, and console.
export function ProductBrandMark({ className }: { className?: string }) {
  return <img
    className={["product-brand-mark", className].filter(Boolean).join(" ")}
    src="/happy-morse-logo.png"
    alt=""
    aria-hidden="true"
  />;
}
