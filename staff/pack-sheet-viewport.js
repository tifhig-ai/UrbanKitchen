/** Positions the pack-size overlay inside the visible visual viewport. */
function packSheetOverlayBox(appRect, viewport) {
  const viewTop = Number(viewport?.offsetTop) || 0;
  const viewLeft = Number(viewport?.offsetLeft) || 0;
  const rawHeight = Number(viewport?.height);
  const rawWidth = Number(viewport?.width);
  const viewHeight = Number.isFinite(rawHeight) ? rawHeight : Number(appRect.height) || 0;
  const viewWidth = Number.isFinite(rawWidth) ? rawWidth : Number(appRect.width) || 0;
  const visibleLeft = Math.max(appRect.left, viewLeft);
  const visibleTop = Math.max(appRect.top, viewTop);
  const visibleRight = Math.min(appRect.left + appRect.width, viewLeft + viewWidth);
  const visibleBottom = Math.min(appRect.top + appRect.height, viewTop + viewHeight);
  return {
    top: Math.max(0, visibleTop - appRect.top),
    left: Math.max(0, visibleLeft - appRect.left),
    width: Math.max(0, visibleRight - visibleLeft),
    height: Math.max(0, visibleBottom - visibleTop),
  };
}

function applyPackSheetOverlay(overlay, appRect, viewport) {
  if (!overlay) return null;
  const box = packSheetOverlayBox(appRect, viewport);
  overlay.style.position = "absolute";
  overlay.style.top = `${box.top}px`;
  overlay.style.left = `${box.left}px`;
  overlay.style.right = "auto";
  overlay.style.bottom = "auto";
  overlay.style.width = `${box.width}px`;
  overlay.style.height = `${box.height}px`;
  return box;
}

if (typeof window !== "undefined") {
  window.packSheetOverlayBox = packSheetOverlayBox;
  window.applyPackSheetOverlay = applyPackSheetOverlay;
}
