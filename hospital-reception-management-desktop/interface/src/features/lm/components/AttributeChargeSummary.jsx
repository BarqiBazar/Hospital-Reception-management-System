import { pkr } from "../utils/priceListHelpers";

/**
 * How the price of ONE attribute-priced test is made, for the receptionist (and the Administrator's order view):
 * the ticked attributes with their own prices, the selected total, the full test price, the Administrator's minimum percentage,
 * the minimum payable price and the final patient price. `charge` is the result of `chargeFor` (utils/labCharge.js, the mirror of
 * the server rule); the server bills with its own calculation. `attributes` = the lines to list (defaults to charge.chosen).
 *
 * props: charge, attributes (optional), showAttributes (default true)
 */
export const AttributeChargeSummary = ({ charge, attributes, showAttributes = true }) => {
  if (!charge || !charge.chosen || charge.chosen.length === 0) return null;
  const lines = attributes || charge.chosen;
  return (
    <div className="acs" data-testid="charge-summary" role="group" aria-label="How the price of this test is calculated">
      {showAttributes && (
        <ul className="acs-attrs" aria-label="Selected attributes">
          {lines.map((a) => <li key={a.id}><span>{a.name}</span><span className="acs-money">{pkr(a.price)}</span></li>)}
        </ul>
      )}
      <dl className="acs-sum">
        <div><dt>Selected attributes total</dt><dd data-testid="acs-selected">{pkr(charge.selectedTotal)}</dd></div>
        <div><dt>Full test price</dt><dd data-testid="acs-full">{pkr(charge.fullPrice)}</dd></div>
        <div><dt>Minimum percentage</dt><dd data-testid="acs-percent">{charge.minPercent}%</dd></div>
        <div><dt>Minimum payable price</dt><dd data-testid="acs-min">{pkr(charge.minPrice)}</dd></div>
        <div className="acs-final"><dt>Final patient price</dt><dd data-testid="acs-final">{pkr(charge.finalPrice)}</dd></div>
      </dl>
      {charge.minimumApplied && (
        <p className="acs-note" data-testid="acs-note" role="status">
          The selected attributes cost less than the minimum, so the minimum price ({charge.minPercent}% of the full test price) is charged automatically.
        </p>
      )}
    </div>
  );
};
