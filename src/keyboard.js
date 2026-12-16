// Keep Tab within the open panel, including any visible controls it shares.
export function keepTabIn(event, ...panels) {
  const selector = 'button, a[href], input, select, textarea, video[controls], [tabindex]';
  const controls = panels.flatMap((panel) => [...panel.querySelectorAll(selector)])
    .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled')
      && !element.closest('[inert]') && element.getClientRects().length);
  const first = controls[0];
  const last = controls.at(-1);
  if (!first) return;
  const current = document.activeElement;
  if (!controls.includes(current) || current === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
