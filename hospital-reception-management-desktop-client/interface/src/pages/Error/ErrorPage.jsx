import { useRouteError, isRouteErrorResponse, useNavigate } from "react-router-dom";

export default function ErrorPage({ error: boundaryError }) {
  const routeError = useRouteError();
  const navigate = useNavigate();

  // Use router error OR error boundary fallback
  const error = routeError || boundaryError || null;

  console.error("ErrorPage caught:", error);

  let status = "Unknown";
  let statusText = "";
  let message = "";

  if (isRouteErrorResponse(error)) {
    // ✅ Route error: `throw json`
    status = error.status;
    statusText = error.statusText || "Unknown";
    if (typeof error.data === "object" && error.data?.message) {
      message = error.data.message;
    } else {
      message = error.statusText || "Something went wrong.";
    }

  } else if (error instanceof Error) {
    // ✅ React error boundary: normal `Error` with possible custom fields
    status = error.status ?? "Unknown";     // Use custom `status` if present
    statusText = error.statusText ?? "";    // Use custom `statusText` if present
    message = error.message ?? "Something went wrong.";

  } else if (typeof error === "object" && error !== null) {
    // ✅ Some custom thrown object (rare)
    status = error.status ?? "Unknown";
    statusText = error.statusText ?? "";
    message = error.message || JSON.stringify(error);

  } else {
    // ✅ Fallback: unexpected non-object
    message = String(error);
  }

  return (
    <div className="flex flex-col items-center justify-center h-screen bg-gray-100 text-gray-800 px-4">
      <div className="flex items-center mb-6">
        <span className="text-8xl mr-4">⚠️</span>
        {status !== "Unknown" && (
          <span className="text-9xl font-bold text-gray-600">{status}</span>
        )}
      </div>
      {statusText && (
        <h1 className="text-4xl font-semibold mb-4 text-center">{statusText}</h1>
      )}
      <p className="text-lg text-center text-gray-600 mb-8 max-w-md">{message}</p>
      <button
        onClick={() => navigate(-1)}
        className="px-6 py-3 bg-gray-600 text-white rounded hover:bg-gray-700 transition-colors border border-1"
      >
        Go Back
      </button>
    </div>
  );
}
