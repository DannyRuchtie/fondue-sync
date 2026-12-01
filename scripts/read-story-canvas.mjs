/** Runs in the published preview after Storybook has applied args and decorators. */
export function readStoryCanvas() {
  const root = document.getElementById("storybook-root");
  const round = (n) => Math.round(n * 100) / 100;
  const rect = ({ x, y, width, height }) =>
    [x + scrollX, y + scrollY, width, height].map(round);
  const paint = (color) => {
    if (!/^rgba?\(/.test(color)) return undefined;
    const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
    if (!a) return undefined;
    return [r, g, b, Math.round(a * 255)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("");
  };
  const visible = (box) => box[2] > 0.5 && box[3] > 0.5 && box[0] < innerWidth;
  const issues = new Set();
  let count = 0;
  const cardDescription = '[data-test-id="fondue-card-banner-description"]';
  function read(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const css = getComputedStyle(node.parentElement);
      const text = /^pre|break-spaces/.test(css.whiteSpace)
        ? node.data
        : node.data.replace(/\s+/g, " ").trim();
      if (!text.trim()) return null;
      const range = new Range();
      range.selectNode(node);
      const box = rect(range.getBoundingClientRect());
      const lines = range.getClientRects().length;
      const maxLines = Number(css.webkitLineClamp);
      const clamped =
        maxLines > 0 &&
        lines > maxLines &&
        node.parentElement.closest(cardDescription);
      if (clamped) box[2] = rect(node.parentElement.getBoundingClientRect())[2];
      const layer = textLayer(text, css, box, lines);
      return layer && clamped ? { ...layer, maxLines } : layer;
    }
    if (!(node instanceof Element)) return null;
    if (
      node.matches(
        "style, script, option, noscript, template, input[type=hidden]",
      )
    )
      return null;
    const css = getComputedStyle(node);
    if (
      css.display === "none" ||
      css.visibility !== "visible" ||
      css.opacity === "0"
    )
      return null;
    const box = rect(node.getBoundingClientRect());
    const tag = node.localName;
    const role = node.getAttribute("role");
    const label =
      node.getAttribute("data-test-id") ??
      node.getAttribute("aria-label") ??
      tag;
    if (++count > 3500) {
      issues.add("Large rendered tree truncated at 3,500 elements");
      return null;
    }
    if (tag === "svg" && visible(box)) {
      const copy = node.cloneNode(true);
      const originals = [node, ...node.querySelectorAll("*")];
      const copies = [copy, ...copy.querySelectorAll("*")];
      originals.forEach((original, i) => {
        const element = copies[i];
        const style = getComputedStyle(original);
        for (const attr of [...element.attributes])
          if (
            /^on|^style$|^(?:xlink:)?href$/i.test(attr.name) &&
            !(/^#/.test(attr.value) && /href$/i.test(attr.name))
          )
            element.removeAttribute(attr.name);
        element.removeAttribute("class");
        for (const field of [
          "fill",
          "stroke",
          "stroke-width",
          "fill-opacity",
          "stroke-opacity",
          "font-size",
          "font-weight",
          "text-anchor",
          "opacity",
        ])
          if (!style.getPropertyValue(field).includes("url("))
            element.setAttribute(field, style.getPropertyValue(field));
      });
      for (const element of copy.querySelectorAll(
        "script, foreignObject, style, image",
      ))
        element.remove();
      copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      copy.setAttribute("width", String(box[2]));
      copy.setAttribute("height", String(box[3]));
      return { tag, label, box, svg: copy.outerHTML };
    }
    const fill = paint(css.backgroundColor);
    // The Card paints its hover cover with a pseudo-element on the full banner overlay.
    const description = node.parentElement?.matches(
      '[data-test-id="fondue-card-banner"]',
    )
      ? node.querySelector(cardDescription)
      : null;
    const cover = description && getComputedStyle(description, "::before");
    const cardDescriptionCover =
      cover &&
      getComputedStyle(description).opacity !== "0" &&
      cover.content !== "none" &&
      cover.position === "absolute" &&
      [cover.top, cover.right, cover.bottom, cover.left].every(
        (inset) => inset === "0px",
      ) &&
      paint(cover.backgroundColor);
    const border = ["Top", "Right", "Bottom", "Left"].map((side) => ({
      width: parseFloat(css["border" + side + "Width"]) || 0,
      color: paint(css["border" + side + "Color"]),
    }));
    const radius = parseFloat(css.borderTopLeftRadius) || 0;
    const opacity = parseFloat(css.opacity);
    const children = [...node.childNodes].map(read).filter(Boolean);
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const value =
        tag === "select"
          ? node.selectedOptions[0]?.text
          : node.value || node.placeholder;
      if (
        value &&
        !(
          tag === "input" &&
          ["checkbox", "radio", "range", "color"].includes(node.type)
        )
      ) {
        const inset = +(parseFloat(css.paddingLeft) || 0).toFixed(2);
        const height =
          parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.25;
        const text = textLayer(
          value,
          css,
          [
            box[0] + inset,
            box[1] + (box[3] - height) / 2,
            Math.max(1, box[2] - 2 * inset),
            height,
          ],
          1,
        );
        if (text) children.push(text);
      }
    }
    const dividerPseudo = {
      "fondue-dialog-header": "::after",
      "fondue-dialog-footer": "::before",
    }[label];
    let dialogDivider;
    if (dividerPseudo && node.getAttribute("data-show-border") === "true") {
      const divider = getComputedStyle(node, dividerPseudo);
      const width = parseFloat(divider.borderTopWidth);
      const left = parseFloat(divider.left);
      const right = parseFloat(divider.right);
      const color = paint(divider.borderTopColor);
      if (width > 0 && color && left + right < box[2])
        dialogDivider = {
          width,
          left,
          right,
          color,
          bottom: dividerPseudo === "::after",
        };
    }
    let media;
    if (tag === "img" && visible(box)) {
      if (node.complete && node.naturalWidth)
        media = { url: node.currentSrc, fit: css.objectFit };
      else issues.add("An image did not load in the story");
    }
    if (tag === "canvas" && visible(box)) {
      try {
        const image = node.toDataURL("image/png");
        if (image.startsWith("data:image/png;base64,"))
          media = { url: image, fit: "fill" };
      } catch {
        issues.add("A canvas could not be captured");
      }
    }
    if (!(visible(box) || children.length)) return null;
    if (!(
      fill ||
      border.some((b) => b.width && b.color) ||
      children.length ||
      media
    ))
      return null;
    return {
      tag,
      label,
      box,
      ...(role ? { role } : {}),
      fill,
      ...(cardDescriptionCover ? { cardDescriptionCover } : {}),
      radius,
      ...(opacity < 1 ? { opacity } : {}),
      ...(border.some((b) => b.width && b.color) ? { border } : {}),
      ...(css.overflow === "hidden" || css.overflow === "clip"
        ? { clip: true }
        : {}),
      ...(media ? { media } : {}),
      ...(dialogDivider ? { dialogDivider } : {}),
      children,
    };
  }
  function textLayer(text, css, box, lines) {
    if (!visible(box)) return null;
    if (css.textTransform === "uppercase") text = text.toUpperCase();
    if (css.textTransform === "lowercase") text = text.toLowerCase();
    const fontSize = parseFloat(css.fontSize) || 14;
    const lineHeight = parseFloat(css.lineHeight) || fontSize * 1.2;
    return {
      tag: "#text",
      text,
      box,
      fontSize,
      lineHeight,
      fontWeight: Number(css.fontWeight) || 400,
      fontFamily: css.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
      letterSpacing: parseFloat(css.letterSpacing) || 0,
      fill: paint(css.color),
      decoration: css.textDecorationLine,
      lines,
    };
  }
  const regions = [
    ...root.children,
    ...[...document.body.children].filter(
      (node) =>
        node !== root &&
        !/^storybook-|^error-/.test(node.id) &&
        !node.matches(
          "script, style, link, .sb-errordisplay, .sb-nopreview, [hidden]",
        ),
    ),
  ]
    .map(read)
    .filter(Boolean);
  const lowest = Math.max(0, ...regions.map(({ box }) => box[1] + box[3]));
  return {
    width: innerWidth,
    height: Math.max(48, Math.ceil(lowest) + 8),
    regions,
    issues: [...issues],
  };
}
