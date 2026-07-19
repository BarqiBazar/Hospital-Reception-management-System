import { Reconciliation } from "../../features/reports/components/Reconciliation";

const ReconciliationPage = () => {
  return (
    <div className="max-w-7xl mx-auto">
      <div className="text-2xl font-bold mb-1">Daily Closing</div>
      <p className="text-gray-500 text-sm mb-3">End-of-day cash reconciliation — pick a day, enter counted cash, and check the variance per receptionist.</p>
      <Reconciliation />
    </div>
  );
};

export default ReconciliationPage;
