import JsBarcode from "jsbarcode";

/**
 * Code 128 barcodes for laboratory sample labels. The barcode value is the sample id `L123` (older samples: `L-YYMMDD-NNNN`).
 * `jsbarcode` is already a dependency of this interface (no new dependency).
 */
export const SAMPLE_ID_RE = /^L(?:-\d{6}-\d{4,}|\d{1,9})$/;

export const isSampleId = (value) => SAMPLE_ID_RE.test(String(value || ""));

/** SVG markup of the Code 128 barcode for a sample id. Throws for anything that is not a laboratory sample id. */
export const barcodeSvg = (value, { height = 40, width = 2, margin = 0 } = {}) => {
  if (!isSampleId(value)) throw new Error("Not a laboratory sample id.");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  JsBarcode(svg, value, { format: "CODE128", height, width, margin, displayValue: false, xmlDocument: document });
  svg.setAttribute("preserveAspectRatio", "none");
  return svg.outerHTML;
};

/** The bar/space pattern ("1" = bar module) the barcode is drawn from. Used to verify the encoding in tests. */
export const code128Modules = (value) => {
  if (!isSampleId(value)) throw new Error("Not a laboratory sample id.");
  const data = {};
  JsBarcode(data, value, { format: "CODE128" });
  return data.encodings.map((e) => e.data).join("");
};
