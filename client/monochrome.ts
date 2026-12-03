export function monochromeColor(color: string): string {
  const match = /^#([a-f\d]{3}|[a-f\d]{6}|[a-f\d]{8})$/i.exec(color);
  if (!match) return color;
  const hex = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join("") : match[1];
  const gray = Math.round(0.2126 * parseInt(hex.slice(0, 2), 16) + 0.7152 * parseInt(hex.slice(2, 4), 16) + 0.0722 * parseInt(hex.slice(4, 6), 16)).toString(16).padStart(2, "0");
  return `#${gray}${gray}${gray}${hex.slice(6)}`;
}

export function monochromeSvg(svg: string): string {
  return svg.replace(/#[a-f\d]{6}\b|#[a-f\d]{3}\b/gi, monochromeColor);
}
