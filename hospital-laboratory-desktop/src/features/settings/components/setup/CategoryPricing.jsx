import { useState, useEffect } from "react";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Box, Num, BoxFooter, RowSave } from "@/features/settings/components/setup/Box";
import {
  SERVICE_KEYS, ruleFor, ruleForItem, applyBilling, exceptionsOf, itemKey, isCardPays,
  normalizeItemRule,
} from "@/features/settings/utils/patientBilling";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

/**
 * ONE CATEGORY, IN THE SAME FOUR BOXES AS EVERY OTHER — General OPD, Emergency, Specialist, Laboratory.
 *
 * The boxes are the same ones Base Prices uses, in the same places, so moving between "what the
 * hospital charges" and "what a Civil patient pays" is the same screen with different numbers in it.
 * Nothing here opens a dialog: every field is edited where it is shown, and one Save at the top writes
 * the whole screen.
 *
 * Underneath, a typed price is the existing `fixed` rule and a cleared one is the inherited rule, so
 * the reception desks, receipts and reports price visits exactly as before.
 */

const RULE_STANDARD = { mode: "charge", value: 0 };
const RULE_FREE = { mode: "free", value: 0, method: "cash" };

/**
 * How the category is billed overall — read back from the rules rather than stored.
 *
 * HOW MUCH is due is the only question asked here. WHO settles it — the patient or a card scheme — is
 * a per-visit question answered at the registration desk, so it is not part of the verdict and a
 * Health Card category priced at full rate reads exactly as Civil does.
 *
 * While "everyone pays the OPD fee" is on, a category's own General OPD rule cannot fire, so it is not
 * evidence of anything and is left out.
 */
export const categoryModeOf = (type, opdUniversal = false) => {
  const keys = opdUniversal ? SERVICE_KEYS.filter((k) => k !== "general") : SERVICE_KEYS;
  const rules = keys.map((k) => ruleFor(type, k));
  const items = exceptionsOf(type);
  if (rules.every((r) => r.mode === "free") && items.every((x) => x.rule.mode === "free")) return "free";
  if (rules.every((r) => r.mode === "charge") && !items.length) return "standard";
  return "custom";
};

/**
 * A price field. Committed on blur or Enter rather than per keystroke — "0 means free" would otherwise
 * fire the moment the box is cleared to type a new number.
 */
export const PriceField = ({ value, own, disabled, onCommit, width = "8.5rem" }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const commit = () => { if (Number(draft) !== Number(value)) onCommit(Number(draft) || 0); };
  return (
    <InputNumber value={draft} onValueChange={(e) => setDraft(e.value ?? 0)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { const el = e.target || e.currentTarget; setTimeout(() => el.blur(), 0); } }}   /* one tick later: the box takes the typed value on Enter AFTER this handler, and the blur commits it */
      min={0} disabled={disabled} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
      minFractionDigits={0} maxFractionDigits={0}
      inputClassName="w-full text-right font-semibold"
      // A price this category set itself is tinted — no badge, so the row keeps its shape.
      inputStyle={own ? { borderColor: "#fcd34d", background: "#fffbeb" } : undefined}
      style={{ width }} />
  );
};

export const CategoryPricing = ({
  type, generalBase, generalLabel, opdUniversal, onUnlockOpd,
  specialtyTypes, onPatch, onRename, onDelete, canDelete,
  // Per-row saving: every price here can be committed on its own, without waiting for the whole screen.
  isRowDirty = () => false, onSaveRow = () => {}, savingKey = null,
}) => {
  const mode = categoryModeOf(type, opdUniversal);

  // ---- Writing rules. All local — nothing reaches the server until Save. ------------------------
  const writeService = (serviceKey, patch) => onPatch((t) => ({
    ...t,
    billing: { ...(t.billing || {}), [serviceKey]: { ...ruleFor(t, serviceKey), ...patch } },
  }));

  const writeItem = (serviceKey, item, patch) => onPatch((t) => {
    const svc = ruleFor(t, serviceKey);
    const items = { ...(svc.items || {}) };
    items[itemKey(item)] = normalizeItemRule({ ...ruleForItem(t, serviceKey, item), ...patch });
    return { ...t, billing: { ...(t.billing || {}), [serviceKey]: { ...svc, items } } };
  });

  const clearItem = (serviceKey, item) => onPatch((t) => {
    const svc = ruleFor(t, serviceKey);
    const items = { ...(svc.items || {}) };
    // Older data keyed a price by the item's bare name; clear both so "reset" always resets.
    delete items[itemKey(item)];
    delete items[item.name];
    return { ...t, billing: { ...(t.billing || {}), [serviceKey]: { ...svc, items } } };
  });

  /**
   * Set every price at once.
   *
   * "Full price" SPREADS OVER the existing rule, so whatever settles a category's lines (a card
   * scheme, for Health Card) survives a price change made here — this screen answers how much, never
   * who pays. "Free" is the exception, and correctly so: nothing due means nothing for a scheme to owe.
   */
  const setAll = (next) => onPatch((t) => ({
    ...t,
    billing: SERVICE_KEYS.reduce((acc, k) => ({
      ...acc,
      [k]: next === "free" ? { ...RULE_FREE, items: {} } : { ...ruleFor(t, k), ...RULE_STANDARD, items: {} },
    }), {}),
  }));

  const effRule = (service, item) => (item ? ruleForItem(type, service, item) : ruleFor(type, "general"));
  const isOwn = (service, item) => {
    // Amount only. A card-settled rule is not an "own price" — same money, different settler.
    if (!item) return ruleFor(type, "general").mode !== "charge";
    const items = ruleFor(type, service).items || {};
    return !!(items[itemKey(item)] || items[item.name]);
  };

  const commitPrice = (service, item, price, base) => {
    const p = Math.max(0, Math.round(Number(price) || 0));
    const cur = effRule(service, item);
    const method = isCardPays(cur.method) ? "health_card" : "cash";

    /*
     * TYPING THE PRICE IT ALREADY IS MEANS "FOLLOW THE STANDARD", NOT "PIN IT HERE".
     *
     * Storing an override of exactly the standard price looks harmless and is not: the row stops
     * following the hospital's price list, so the next time the standard fee is raised this one
     * category quietly keeps charging the old amount. Only write an override when the number actually
     * differs from what this row would inherit anyway.
     */
    const inherited = applyBilling(base, ruleFor(type, service));
    if (p === inherited) {
      if (item) clearItem(service, item);
      else writeService("general", { ...RULE_STANDARD });
      return;
    }

    // A price of nothing IS free — no separate control needed to waive one service.
    const next = p === 0 ? { ...RULE_FREE } : { mode: "fixed", value: p, method };
    if (item) writeItem(service, item, next); else writeService("general", next);
  };

  /**
   * One priced row inside the Specialist / Laboratory boxes.
   *
   * The standard price is shown ONLY when a row has its own override — right there, struck through,
   * so "was X, now Y" is a glance. At the standard price it would just repeat the number already in
   * the field beside it, so it is left out rather than printed twice.
   */
  const itemRow = (service, item, i, base) => {
    const rule = effRule(service, item);
    const due = applyBilling(base, rule);
    const own = isOwn(service, item);
    return (
      <div key={itemKey(item)} className="flex items-center gap-2.5 px-3 py-2"
        style={{ borderBottom: "1px solid #f8fafc", background: i % 2 ? "#fafbfc" : "transparent" }}>
        <Num n={i + 1} />
        <span className="flex-1 min-w-0 truncate text-sm" title={item.name}>{item.name}</span>
        <span className="shrink-0 text-right text-xs text-gray-400 line-through" style={{ width: "4.5rem" }}
          title={`Standard price: ${pkr(base)}`}>
          {own ? pkr(base) : ""}
        </span>
        <PriceField value={due} own={own} onCommit={(v) => commitPrice(service, item, v, base)} />
        <RowSave dirty={isRowDirty(service, item)}
          busy={savingKey === `cat:${type.name}:${service}:${itemKey(item)}`}
          onSave={() => onSaveRow(service, item, `${type.name} · ${item.name}`)}
          title={`Save what ${type.name} pays for ${item.name}`} />
        <span className="shrink-0 flex justify-center" style={{ width: "1.9rem" }}>
          {own && (
            <Button icon="pi pi-replay" rounded text style={{ width: "1.7rem", height: "1.7rem" }}
              tooltip="Back to the standard price" tooltipOptions={{ position: "left" }}
              onClick={() => clearItem(service, item)} />
          )}
        </span>
      </div>
    );
  };

  const listBox = (service, title, icon, list, priceKey, sub) => {
    const priced = list.filter((x) => (x.name || "").trim());
    const ownCount = priced.filter((x) => isOwn(service, x)).length;
    return (
      <Box icon={icon} title={title} count={priced.length} sub={sub}
        footer={(
          <BoxFooter>
            <span className="text-gray-500">
              {ownCount ? `${ownCount} own price${ownCount === 1 ? "" : "s"}` : "All at the standard price"}
            </span>
            <span className="text-gray-700">
              Total {pkr(priced.reduce((s, x) => s + applyBilling(Number(x[priceKey]) || 0, effRule(service, x)), 0))}
            </span>
          </BoxFooter>
        )}>
        {priced.length === 0
          ? <div className="p-4 text-sm text-gray-400">Nothing here yet — add it under Base Prices.</div>
          : priced.map((x, i) => itemRow(service, x, i, Number(x[priceKey]) || 0))}
      </Box>
    );
  };

  const generalRule = ruleFor(type, "general");
  const generalDue = applyBilling(generalBase, generalRule);

  return (
    <div className="h-full flex flex-col gap-3">

      {/* ===== Identity — the name is edited where it is shown, not in a dialog ===== */}
      <div className="flex items-center gap-2 shrink-0">
        <InputText value={type.name} onChange={(e) => onRename(e.target.value)}
          className="font-bold" style={{ width: "18rem", fontSize: "1rem", padding: "0.35rem 0.6rem" }} />
        {type.requiresCard && (
          <span className="text-[10px] font-semibold rounded-full px-1.5 py-0.5 shrink-0" style={{ background: "#dbeafe", color: "#1e40af" }}>
            {type.cardLabel || "card #"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] font-semibold text-gray-400 mr-1">Set every price:</span>
          <Button label="Full price" icon="pi pi-wallet" size="small" outlined={mode !== "standard"}
            severity={mode === "standard" ? undefined : "secondary"} onClick={() => setAll("standard")} />
          <Button label="All free" icon="pi pi-verified" size="small" outlined={mode !== "free"}
            severity={mode === "free" ? "success" : "secondary"} onClick={() => setAll("free")} />
          <Button icon="pi pi-trash" rounded text severity="danger" disabled={!canDelete}
            tooltip={canDelete ? "Remove this category" : "At least one patient category is required."}
            tooltipOptions={{ position: "left" }} onClick={onDelete} />
        </div>
      </div>

      {/* ===== The two single-number desks ===== */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 shrink-0 auto-rows-fr">
        <Box icon="pi pi-money-bill" title={generalLabel} sub={`Standard ${pkr(generalBase)}`}
          style={{ minHeight: "4.75rem" }}
          right={opdUniversal ? (
            // An editable box the desk would ignore is how a hospital ends up believing it waived a fee
            // it is still charging. The row says what is true and offers the switch.
            <button type="button" onClick={onUnlockOpd}
              className="text-[11px] font-semibold flex items-center gap-1 hover:underline shrink-0" style={{ color: "#64748b" }}
              title="Everyone pays the OPD fee. Click to let each category set its own.">
              <i className="pi pi-lock" style={{ fontSize: "0.6rem" }} /> {pkr(generalBase)} for all
            </button>
          ) : (
            <span className="flex items-center gap-1.5 shrink-0">
              <PriceField value={generalDue} own={isOwn("general", null)}
                onCommit={(v) => commitPrice("general", null, v, generalBase)} />
              <RowSave dirty={isRowDirty("general", null)}
                busy={savingKey === `cat:${type.name}:general:-`}
                onSave={() => onSaveRow("general", null, `${type.name} · ${generalLabel}`)}
                title={`Save what ${type.name} pays at ${generalLabel}`} />
            </span>
          )} />
        <Box icon="pi pi-bolt" tint="#fdf2f2" ink="#b4413c" title="Emergency OPD" sub="Free for every category"
          style={{ minHeight: "4.75rem" }}
          right={<span className="text-lg font-extrabold shrink-0" style={{ color: "#b4413c" }}>FREE</span>} />
      </div>

      {/* ===== The priced catalogue (laboratory prices live in Configuration > Laboratory) ===== */}
      <div className="flex-1 min-h-0 grid grid-cols-1 gap-3">
        {listBox("specialist", "Specialist OPD", "pi pi-user-plus", specialtyTypes, "fee", `What ${type.name} pays each specialist`)}
      </div>
    </div>
  );
};
