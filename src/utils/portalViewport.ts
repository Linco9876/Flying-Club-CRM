/** Convert browser viewport pixels into the portal's CSS layout units. */
export function getPortalScale(): number {
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--portal-scale'));
  return Number.isFinite(value) && value > 0 ? value : 1;
}

export function getPortalLayoutRect(element: Element, scale = getPortalScale()): DOMRectReadOnly {
  const { x, y, width, height } = element.getBoundingClientRect();
  return new DOMRectReadOnly(x / scale, y / scale, width / scale, height / scale);
}
