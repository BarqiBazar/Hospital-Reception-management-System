import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SlipShell, SlipHeader, SerialRow, KV, KVPair, QrRow, scale } from "@/components/common/thermalSlip";

const fmtDateTime = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" })} ${d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}`;
};

/**
 * AMBULANCE DISPATCH TOKEN — printed when the ambulance leaves the hospital.
 *
 * Carries everything the driver and reception need at a glance, plus a QR that encodes the trip's own
 * doc id: scanning it back in at the Trips tab opens this exact trip's Close dialog directly, with no
 * typing or searching. The QR sits beside the token row, right under the header, rather than as its
 * own block with a caption and the raw id printed out underneath.
 */
export const AmbulanceTokenSlip = ({ trip, settings: settingsOverride, compact = false }) => {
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
      <SlipHeader settings={settings} badge="AMBULANCE DISPATCH TOKEN" sub={isDrop ? "DROP OFF" : "PICK UP"} s={s} />

      <QrRow value={trip._id} s={s}>
        <SerialRow label="Token #:" value={trip.tokenNumber != null ? `${trip.tokenNumber}` : null} s={s} />
        <KV label="Departed:" value={fmtDateTime(trip.startTime)} s={s} />
        <KV label="Vehicle:" value={trip.vehicle?.vehicleNumber} s={s} />
        <KV label="Driver:" value={trip.driver?.name} s={s} />
      </QrRow>
      <KVPair s={s}
        left={<KV label="Purpose:" value={trip.purpose} s={s} />}
        right={<KV label="Start Odo:" value={trip.startOdometer != null ? `${trip.startOdometer} km` : ""} s={s} />} />

      <KV label={isDrop ? "Dropping off at:" : "Picking up from:"} value={place} s={s} />
      <KV label="Patient:" value={trip.patientName || "—"} s={s} />
      <KVPair s={s}
        left={<KV label="Caller:" value={trip.callerName} placeholder="—" s={s} />}
        right={<KV label="Phone:" value={trip.callerPhone} placeholder="—" s={s} />} />

      <SlipBrandFooter mono compact={compact} oneLine />
    </SlipShell>
  );
};
