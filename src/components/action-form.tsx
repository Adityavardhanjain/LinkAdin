"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass, cn, type ButtonVariant } from "@/components/ui";

export interface ActionResult {
  ok: boolean;
  message: string;
}
// (Mirrors server/action-util.ts ActionResult; duplicated to keep this a client-only module.)

export type FormAction = (prev: ActionResult | null, formData: FormData) => Promise<ActionResult>;

export function SubmitButton({
  children,
  pendingText,
  variant = "secondary",
  size = "md",
  className,
  name,
  value,
  confirm,
  disabled,
}: {
  children: ReactNode;
  pendingText?: string;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  className?: string;
  name?: string;
  value?: string;
  confirm?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending || disabled}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className={buttonClass(variant, size, className)}
    >
      {pending && <Spinner />}
      {pending && pendingText ? pendingText : children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn("h-3.5 w-3.5 animate-spin", className)} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Form wrapper around a server action that shows the result inline.
 * Hidden inputs can be passed via `hidden`.
 */
export function ActionForm({
  action,
  children,
  hidden,
  className,
  resetOnSuccess,
  onSuccess,
  showMessage = true,
}: {
  action: FormAction;
  children: ReactNode;
  hidden?: Record<string, string | undefined | null>;
  className?: string;
  resetOnSuccess?: boolean;
  onSuccess?: () => void;
  showMessage?: boolean;
}) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  const onSuccessRef = useRef(onSuccess);
  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);
  useEffect(() => {
    if (state?.ok) {
      if (resetOnSuccess) ref.current?.reset();
      onSuccessRef.current?.();
    }
  }, [state, resetOnSuccess]);
  return (
    <form ref={ref} action={formAction} className={className}>
      {hidden &&
        Object.entries(hidden).map(([k, v]) => (v === undefined || v === null ? null : <input key={k} type="hidden" name={k} value={v} />))}
      {children}
      {showMessage && state?.message && (
        <p role="status" className={cn("mt-2 text-xs", state.ok ? "text-good" : "text-bad")}>
          {state.message}
        </p>
      )}
    </form>
  );
}
