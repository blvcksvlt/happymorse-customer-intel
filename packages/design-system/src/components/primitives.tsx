import type {
  ButtonHTMLAttributes,
  CSSProperties,
  ComponentProps,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { useId } from "react";
import {
  Button as CarbonButton,
  IconButton as CarbonIconButton,
  MultiSelect as CarbonMultiSelect,
  Select as CarbonSelect,
  TextArea as CarbonTextArea,
  TextInput as CarbonTextInput,
  Toggle as CarbonToggle,
} from "@carbon/react";

function classes(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

const loadingMorse = [
  ["L", ".-.."],
  ["O", "---"],
  ["A", ".-"],
  ["D", "-.."],
  ["I", ".."],
  ["N", "-."],
  ["G", "--."],
] as const;

export function MorseLoader({ label = "Loading…", compact = false, className }: { label?: string; compact?: boolean; className?: string }) {
  let signalIndex = 0;
  return (
    <div className={classes("morse-loader", compact && "compact", className)} role="status" aria-live="polite" aria-label={label}>
      <div className="morse-loader-track" aria-hidden="true">
        {loadingMorse.map(([letter, code]) => {
          const letterStart = signalIndex;
          signalIndex += code.length + 2;
          return (
            <span className="morse-letter" key={letter}>
              {[...code].map((signal, index) => <i className={signal === "." ? "morse-dot" : "morse-dash"} style={{ "--morse-step": letterStart + index } as CSSProperties} key={`${letter}-${index}`} />)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function carbonValue(value: string | number | readonly string[] | undefined) {
  return Array.isArray(value) ? value.join("\n") : value as string | number | undefined;
}

export type BadgeTone = "neutral" | "coral" | "blue" | "purple" | "gold" | "new" | "progress" | "decided";

const tagTypes = {
  neutral: "cool-gray",
  coral: "red",
  blue: "blue",
  purple: "purple",
  gold: "warm-gray",
  new: "cyan",
  progress: "green",
  decided: "teal",
} as const;

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: BadgeTone | string; className?: string }) {
  const type = tagTypes[tone as BadgeTone] ?? "cool-gray";
  // Carbon's JavaScript Tag adds a button-based overflow tooltip after measuring text.
  // Status tags frequently sit inside clickable records, where that creates invalid nested buttons.
  // This is the non-interactive Carbon Tag structure and intentionally never becomes a control.
  return <span className={classes("cds--tag", "cds--tag--sm", "cds--layout--size-sm", `cds--tag--${type}`, "ui-pill", tone, className)}><span className="cds--tag__label">{children}</span></span>;
}

export function PageHeader({ title, description, children, className }: { title: string; description: string; children?: ReactNode; className?: string }) {
  return (
    <header className={classes("workspace-section-header", className)}>
      <div><h1>{title}</h1><p>{description}</p></div>
      {children && <div className="section-actions">{children}</div>}
    </header>
  );
}

export type ButtonVariant = "primary" | "secondary" | "danger" | "review" | "filter" | "quiet";

const buttonClasses: Record<ButtonVariant, string> = {
  primary: "teal-action",
  secondary: "secondary-action",
  danger: "danger-action",
  review: "primary-review",
  filter: "filter-button",
  quiet: "changes-link",
};

const buttonKinds = {
  primary: "primary",
  secondary: "tertiary",
  danger: "danger",
  review: "primary",
  filter: "ghost",
  quiet: "ghost",
} as const;

export function Button({ variant = "secondary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <CarbonButton kind={buttonKinds[variant]} size="md" className={classes(buttonClasses[variant], className)} {...props} />;
}

export function IconButton({ label, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <CarbonIconButton label={label} kind="ghost" size="md" className={classes("hm-icon-button", className)} {...props} />;
}

export function Panel({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={classes("cds--tile", "hm-panel", className)} {...props} />;
}

export function TextField({ label, className, id, size: _nativeSize, defaultValue, value, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const generatedId = useId();
  const carbonProps = props as unknown as ComponentProps<typeof CarbonTextInput>;
  return <CarbonTextInput {...carbonProps} id={id ?? generatedId} labelText={label} size="md" defaultValue={carbonValue(defaultValue)} value={carbonValue(value)} className={classes("hm-field", className)} />;
}

export function TextAreaField({ label, className, id, defaultValue, value, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const generatedId = useId();
  const carbonProps = props as unknown as ComponentProps<typeof CarbonTextArea>;
  return <CarbonTextArea {...carbonProps} id={id ?? generatedId} labelText={label} defaultValue={carbonValue(defaultValue)} value={carbonValue(value)} className={classes("hm-field", className)} />;
}

export function SelectField({ label, className, children, id, size: _nativeSize, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  const generatedId = useId();
  return <CarbonSelect id={id ?? generatedId} labelText={label} size="md" className={classes("hm-field", className)} {...props}>{children}</CarbonSelect>;
}

export type MultiSelectOption<Value extends string = string> = { id: Value; label: string };

export function MultiSelectFilter<Value extends string>({ label, allLabel, options, selected, onChange, className }: {
  label: string;
  allLabel: string;
  options: MultiSelectOption<Value>[];
  selected: readonly Value[];
  onChange: (selected: Value[]) => void;
  className?: string;
}) {
  const id = useId();
  const selectedItems = options.filter((option) => selected.includes(option.id));
  return <CarbonMultiSelect
    id={id}
    className={classes("collection-filter", "hm-multi-filter", className)}
    titleText={label}
    label={allLabel}
    items={options}
    itemToString={(item) => item.label}
    selectedItems={selectedItems}
    selectionFeedback="fixed"
    size="md"
    onChange={({ selectedItems: next }) => onChange((next ?? []).map((item) => item.id))}
  />;
}

export function Toggle({ enabled, onClick, label, disabled = false }: { enabled: boolean; onClick: () => void; label?: string; disabled?: boolean }) {
  const id = useId();
  return <CarbonToggle id={id} size="sm" toggled={enabled} disabled={disabled} hideLabel labelText={label || (enabled ? "Disable setting" : "Enable setting")} onToggle={onClick} className={classes("setting-toggle", enabled && "enabled")} />;
}
