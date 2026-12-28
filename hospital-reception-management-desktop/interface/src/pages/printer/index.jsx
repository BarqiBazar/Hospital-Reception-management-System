import { PrinterSelector } from "@/features/system/components/PrinterSelector";
import { LabPage, LabPageHeader } from "@/features/lm/components/LabPage";

const PrinterPage = () => (
  <LabPage>
    <LabPageHeader icon="pi-print" title="Printer" subtitle="This desk's assigned doc type (Thermal 80mm / A5 / A4), the printer that prints it, and one-click tests for every detected printer." />
    <div className="card p-5">
      <PrinterSelector />
    </div>
  </LabPage>
);

export default PrinterPage;
