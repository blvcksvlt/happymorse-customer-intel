export default function AuthLoadingState({
  title = "Completing secure sign-in",
  message = "This should only take a moment.",
}: {
  title?: string;
  message?: string;
}) {
  return (
    <section className="auth-status-card" aria-live="polite" aria-busy="true">
      <span className="auth-status-spinner" aria-hidden="true" />
      <div>
        <h1>{title}</h1>
        <p>{message}</p>
      </div>
    </section>
  );
}
