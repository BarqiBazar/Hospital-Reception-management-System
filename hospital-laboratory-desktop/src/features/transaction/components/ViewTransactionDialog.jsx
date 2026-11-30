import React, { useState, useEffect, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { calculateItemPrice } from "@/utils/priceCalculations";
import { ReportHeader } from "@/components/ReportHeader";
import { ReportFooter } from "@/components/ReportFooter";
import { Button } from "primereact/button";

import { printReceipt, getPagePrinter } from "../../../utils/printReceipt";
import { printPageDoc } from "@/utils/printDocument";
import { FIXED_SLIP_FORMATS, NO_PAGE_PRINTER } from "@/features/feecollection/printSlip";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { FeeReceipt } from "@/features/feecollection/components/FeeReceipt";
import { attachReportLink, isLabReceipt } from "@/utils/reportLink";
import { labQrMode } from "@/utils/labReceiptQr";
import { useSettings } from "@/hooks/useSettings";

export const ViewTransactionsDialog = ({ visible, transaction, onHide }) => {
  // A laboratory receipt printed from here carries the report QR too, so the link is fetched before Print is offered.
  const [linked, setLinked] = useState(null);   // { source, transaction, warning }
  const { settings } = useSettings();
  const qrMode = labQrMode(settings);
  useEffect(() => {
    setLinked(null);
    if (!visible || !transaction?._id) return undefined;
    let alive = true;
    attachReportLink(transaction, settings).then((r) => { if (alive) setLinked({ source: transaction, ...r }); });
    return () => { alive = false; };
  }, [visible, transaction, qrMode]);
  const ready = linked && linked.source === transaction ? linked : null;
  const waiting = !ready && qrMode === "report" && isLabReceipt(transaction);

  // General and Specialist OPD print only on A5 (see FIXED_SLIP_FORMATS): this fee receipt too. Others keep the roll.
  const { showGlobalToast } = useContext(GlobalToastContext) || {};
  const printFee = async () => {
    if (FIXED_SLIP_FORMATS[transaction?.category?.code] !== "a5") return printReceipt();
    const deviceName = await getPagePrinter();
    const r = deviceName ? await printPageDoc({ htmlEl: document.getElementById("recipt-content"), pageSize: "A5", deviceName }) : null;
    if (!r?.success) {
      showGlobalToast?.({ severity: "warn", summary: "Not printed", life: 8000,
        detail: deviceName ? `"${deviceName}" did not print the A5 receipt (${r?.reason || "page print failed"}).` : NO_PAGE_PRINTER });
    }
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "320px" }}
      header="Transaction Summary"
      onHide={onHide}
      modal
      draggable={false}
      className="animate-top"
    >
      {visible ? (
        transaction?.category ? (
          // Government-hospital fee receipt (Phase 6) — reprint path for fee-only transactions.
          <div className="receipt m-0 p-0 w-full">
            <div id="recipt-content">
              <FeeReceipt transaction={ready?.transaction || transaction} />
            </div>
            {ready?.warning ? <p className="text-xs mt-2" style={{ color: "#b45309" }}>{ready.warning}</p> : null}
            <Button
              label="Print Receipt"
              className="w-full mt-2"
              size="small"
              loading={waiting}
              disabled={waiting}
              onClick={printFee}
            />
          </div>
        ) : (
        <div className="receipt m-0 p-0 w-full">
          <div id="recipt-content" className="font-mono">
            <ReportHeader />

            <hr className="m-0 p-0" />

            <table className="w-full">
              <colgroup>
                <col width="70%" />
                <col width="30%" />
              </colgroup>
              <thead>
                <tr className="text-start m-0">
                  <th className="uppercase text-start text-sm font-semibold m-0 p-0">
                    Date
                  </th>
                  <th className="uppercase text-end text-sm font-semibold m-0 p-0">
                    Ref No.
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="text-xs m-0 p-0">
                    {transaction?.createdAt
                      ? new Date(transaction.createdAt).toLocaleString(
                        "en-PK",
                        {
                          timeZone: "Asia/Karachi",
                          day: "numeric",
                          month: "numeric",
                          year: "numeric",
                          hour: "numeric",
                          minute: "numeric",
                          hour12: true,
                        }
                      )
                      : "Date not available"}
                  </td>
                  <td className="text-end text-xs m-0 p-0">
                    {transaction?.orderNumber}
                  </td>
                </tr>
              </tbody>
            </table>

            <hr className="m-0 p-0" />

            <p className="text-xs m-0 p-0">
              Patient:{" "}
              {transaction?.patientId === "walk-in"
                ? "Walk-In"
                : (
                  <span className="font-semibold">
                    {transaction?.patient_ref || " (No ID)"}
                    {" - "}
                    {transaction?.patient_name || "Unknown Patient"}
                  </span>
                )}
            </p>

            <hr className="m-0 p-0" />

            {transaction?.refunds && transaction.refunds.length > 0 && (
              <fieldset className="p-1 border rounded-sm">
                <legend className="text-sm font-semibold">Refunds</legend>
                <ul className="text-xs space-y-1">
                  {transaction.refunds.map((r) => (
                    <li key={r.refundId}>
                      {new Date(r.createdAt).toLocaleString("en-PK")} –{" "}
                      {new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(r.refundTotal)}{" "}
                      ({r.items.length} items)
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}

            <hr className="m-0 p-0" />

            {/* Items List */}
            {transaction?.items && transaction?.items.length > 0 && (
              <fieldset className="p-1 border rounded-sm">
                <legend className="text-sm font-semibold">PURCHASED ITEMS</legend>
                <table className="w-full border-collapse">
                  <colgroup>
                    <col width="50%" />
                    <col width="15%" />
                    <col width="15%" />
                    <col width="20%" />
                  </colgroup>
                  <thead>
                    <tr className="text-start m-0">
                      <th className="uppercase text-start text-sm font-semibold m-0 border border-gray-300">
                        Item
                      </th>
                      <th className="uppercase text-start text-sm font-semibold m-0 border border-gray-300">
                        Price
                      </th>
                      <th className="uppercase text-end text-sm font-semibold m-0 border border-gray-300">
                        Qty
                      </th>
                      <th className="uppercase text-end text-sm font-semibold m-0 border border-gray-300">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {transaction?.items.map((item) => {
                      const itemTotal = calculateItemPrice(item);
                      return (
                        <tr key={item._cartId || item._id}>
                          <td className="text-xs m-0 border border-gray-300">
                            {item?.product_name}
                          </td>
                          <td className="text-xs m-0 border border-gray-300">
                            {item?.unitType === "subUnit"
                              ? `${new Intl.NumberFormat("en-PK", {
                                style: "currency",
                                currency: "PKR",
                              }).format(
                                item?.retailPrice / item?.product_packing
                              )}/PIECE`
                              : `${new Intl.NumberFormat("en-PK", {
                                style: "currency",
                                currency: "PKR",
                              }).format(item?.retailPrice || item?.price || 0)}`}
                          </td>
                          <td className="text-xs text-end m-0 border border-gray-300">
                            {item.unitType === "subUnit"
                              ? item.subUnitCount
                              : item.quantity}
                          </td>
                          <td className="text-xs text-end m-0 border border-gray-300">
                            {new Intl.NumberFormat("en-PK", {
                              style: "currency",
                              currency: "PKR",
                            }).format(Math.round(itemTotal))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </fieldset>
            )}

            <hr />

            {/* Procedures List */}
            {transaction?.procedures && transaction?.procedures.length > 0 && (
              <fieldset className="p-1 border rounded-sm">
                <legend className="text-sm font-semibold">PROCEDURES</legend>
                <table className="w-full">
                  <colgroup>
                    <col width="40%" />
                    <col width="40%" />
                    <col width="20%" />
                  </colgroup>
                  <thead>
                    <tr className="text-start m-0">
                      <th className="uppercase text-start text-sm font-semibold m-0 border border-gray-300">
                        Name
                      </th>
                      <th className="uppercase text-start text-sm font-semibold m-0 border border-gray-300">
                        Type
                      </th>
                      <th className="uppercase text-end text-sm font-semibold m-0 border border-gray-300">
                        Fee
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {transaction.procedures.map((procedure, index) => (
                      <tr key={procedure.id || index}>
                        <td className="text-xs m-0  border border-gray-300">
                          {procedure?.name}
                        </td>
                        <td className="text-xs m-0  border border-gray-300">
                          {procedure?.type}
                        </td>
                        <td className="text-xs text-end m-0  border border-gray-300">
                          {new Intl.NumberFormat("en-PK", {
                            style: "currency",
                            currency: "PKR",
                          }).format(procedure?.fee || 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </fieldset>
            )}

            <hr />

            {/* Transaction Summary */}
            <fieldset className="px-2 border rounded-sm w-full">
              <legend className="text-sm font-semibold">
                TRANSACTION SUMMARY
              </legend>
              <table className="w-full mb-2">
                <colgroup>
                  <col width="70%" />
                  <col width="30%" />
                </colgroup>
                <tbody>
                  <tr>
                    <td className="text-sm m-0 border border-gray-300 font-semibold">
                      SUBTOTAL
                    </td>
                    <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                      {new Intl.NumberFormat("en-PK", {
                        style: "currency",
                        currency: "PKR",
                      }).format(Math.ceil(transaction?.subTotal || 0))}
                    </td>
                  </tr>
                  {/* service fee */}
                  {transaction?.serviceFee > 0 && (
                    <tr>
                      <td className="text-sm m-0 border border-gray-300 font-semibold">
                        SERVICE FEE
                      </td>
                      <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                        {new Intl.NumberFormat("en-PK", {
                          style: "currency",
                          currency: "PKR",
                        }).format(Math.ceil(transaction?.serviceFee || 0))}
                      </td>
                    </tr>
                  )}

                  {/* Fee */}
                  {transaction?.fee > 0 && (
                    <tr>
                      <td className="text-sm m-0 border border-gray-300 font-semibold">
                        FEE
                      </td>
                      <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                        {new Intl.NumberFormat("en-PK", {
                          style: "currency",
                          currency: "PKR",
                        }).format(Math.ceil(transaction?.fee || 0))}
                      </td>
                    </tr>
                  )}

                  {/* Discount */}
                  {transaction?.discount > 0 && (
                    <tr>
                      <td className="text-sm m-0 border border-gray-300 font-semibold">
                        DISCOUNT
                      </td>
                      <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                        {new Intl.NumberFormat("en-PK", {
                          style: "currency",
                          currency: "PKR",
                        }).format(Math.ceil(transaction?.discount || 0))}
                      </td>
                    </tr>
                  )}

                  {/* Grand Total */}
                  <tr>
                    <td className="text-sm m-0 border border-gray-300 font-semibold">
                      GRAND TOTAL:
                    </td>
                    <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                      {new Intl.NumberFormat("en-PK", {
                        style: "currency",
                        currency: "PKR",
                      }).format(Math.ceil(transaction?.grandTotal || 0))}
                    </td>
                  </tr>

                  {/* paid amount */}
                  <tr>
                    <td className="text-sm m-0 border border-gray-300 font-semibold">
                      PAID AMOUNT:
                    </td>
                    <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                      {new Intl.NumberFormat("en-PK", {
                        style: "currency",
                        currency: "PKR",
                      }).format(transaction?.paidAmount || 0)}
                    </td>
                  </tr>

                  {/* change */}
                  {transaction?.paidAmount -
                    Math.ceil(transaction?.grandTotal) > 0 && (
                      <tr>
                        <td className="text-sm m-0 border border-gray-300 font-semibold">
                          CHANGE:
                        </td>
                        <td className="text-sm text-end m-0 border border-gray-300 font-semibold">
                          {new Intl.NumberFormat("en-PK", {
                            style: "currency",
                            currency: "PKR",
                          }).format(
                            (transaction?.paidAmount || 0) -
                            Math.ceil(transaction?.grandTotal || 0)
                          )}
                        </td>
                      </tr>
                    )}
                </tbody>
              </table>
            </fieldset>

            <hr className="m-0 p-0" />
            {transaction?.deletedByUser && (
              <p className="text-xs m-0 p-0 w-full text-red-600 text-center">
                <strong> Deleted By:</strong> {transaction?.deletedByUser?.name}
              </p>
            )}

            <ReportFooter />
          </div>
          <Button
            label="Print Receipt"
            className="w-full"
            size="small"
            onClick={printReceipt}
          />
        </div>
        )
      ) : (
        <p>Loading transaction...</p>
      )}
    </Dialog>
  );
};

export default ViewTransactionsDialog;