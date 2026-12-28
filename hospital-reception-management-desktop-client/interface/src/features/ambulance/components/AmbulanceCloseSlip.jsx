import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SlipShell, SlipHeader, SerialRow, KV, KVPair, Rule, scale } from "@/components/common/thermalSlip";

const fmtDateTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" })} ${d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}`;
};

/**
 * AMBULANCE TRIP RECEIPT — printed once the trip is closed (return odometer verified, charges
 * recorded). No QR: the trip is finished, there is nothing left to scan it back in for. States both
 * ends of the trip and the full mileage/charge summary, so it stands alone as the record of the run.
 */
export const AmbulanceCloseSlip = ({ trip, settings: settingsOverride, compact = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!trip) return null;
  const s = scale(compact);

  const isDrop = trip.direction === "dropoff";
  const place = isDrop
    ? (trip.destinationLocation?.unionCouncil
        ? `${trip.destinationLocation.village ? `${trip.destinationLocation.village}, ` : ""}${trip.destinationLocation.unionCouncil}`
        : trip.destination || "—")
    : (trip.location?.unionCouncil
        ? `${trip.location.village ? `${trip.location.village}, ` : ""}${trip.location.unionCouncil}`
        : trip.pickupLocation || "—");

  return (
    <SlipShell compact={compact}>
      <SlipHeader settings={settings} badge="AMBULANCE TRIP RECEIPT" sub={trip.status === "cancelled" ? "CANCELLED" : "CLOSED"} s={s} />

      <SerialRow label="Token #:" value={trip.tokenNumber != null ? `${trip.tokenNumber}` : null} s={s}
        right={<KV label="Purpose:" value={trip.purpose} s={s} />} />

      <KVPair s={s}
        left={<KV label="Vehicle:" value={trip.vehicle?.vehicleNumber} s={s} />}
        right={<KV label="Driver:" value={trip.driver?.name} s={s} />} />
      <KV label={isDrop ? "Dropped off at:" : "Picked up from:"} value={place} s={s} />
      <KV label="Patient:" value={trip.patientName || trip.callerName || "—"} s={s} />

      <Rule space={3} />

      <KVPair s={s}
        left={<KV label="Departed:" value={fmtDateTime(trip.startTime)} s={s} />}
        right={<KV label="Returned:" value={fmtDateTime(trip.endTime)} s={s} />} />
      <KVPair s={s}
        left={<KV label="Start Odo:" value={trip.startOdometer != null ? `${trip.startOdometer} km` : "—"} s={s} />}
        right={<KV label="End Odo:" value={trip.endOdometer != null ? `${trip.endOdometer} km` : "—"} s={s} />} />

      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        border: "2px solid #000", padding: "3px 8px", margin: "4px 0",
      }}>
        <span style={{ fontSize: s.base, fontWeight: 800 }}>Distance Traveled</span>
        <span style={{ fontSize: s.lg, fontWeight: 800 }}>{trip.distanceKm != null ? `${trip.distanceKm} km` : "—"}</span>
      </div>

      <KV label="Charges Collected:" value={trip.charges != null ? `PKR ${Number(trip.charges).toLocaleString("en-PK")}` : "PKR 0"} s={s} />
      {trip.notes ? <KV label="Notes:" value={trip.notes} s={s} strong={false} /> : null}

      <SlipBrandFooter mono compact={compact} oneLine />
    </SlipShell>
  );
};
