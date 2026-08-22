import { PrinterSelector } from "@/features/system/components/PrinterSelector";

const PrinterPage = () => (
  <div className="max-w-5xl mx-auto">
    <div className="flex items-center gap-2 mb-1">
      <i className="pi pi-print" style={{ color: "#2563eb", fontSize: "1.3rem" }} />
      <span className="text-2xl font-bold">Printer</span>
    </div>
    <p className="text-gray-500 text-sm mb-4">This desk's assigned doc type (Thermal 80mm / A5 / A4), the printer that prints it, and one-click tests for every detected printer.</p>
    <div className="card p-5">
      <PrinterSelector />
    </div>
  </div>
);

export default PrinterPage;
