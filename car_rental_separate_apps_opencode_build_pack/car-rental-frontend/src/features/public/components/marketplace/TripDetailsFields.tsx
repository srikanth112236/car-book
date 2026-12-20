/** Class-specific trip details shown in the public marketplace booking form. */
export function TripDetailsFields({
  assetClass,
  customerName,
  customerPhone,
  siteDefault,
  details,
  onChange,
}: {
  assetClass: string;
  customerName: string;
  customerPhone: string;
  siteDefault: string;
  details: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
}) {
  const needsTruckTrip = assetClass === 'truck';
  const needsBusManifest = assetClass === 'bus';
  const needsSiteDetails = ['jcb', 'crane', 'equipment'].includes(assetClass);
  if (!needsTruckTrip && !needsBusManifest && !needsSiteDetails) return null;
  const inputClass =
    'w-full rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-sm text-[#12201c] outline-none placeholder:text-[#9aa39f] focus:border-[#0f5e4f]';
  return (
    <>
      {needsTruckTrip && (
        <div className="space-y-2 rounded-xl border border-[#ebe5da] bg-[#fbf9f4] p-3" data-testid="trip-details-truck">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Truck trip details</div>
          <input
            aria-label="Consignor name"
            placeholder="Consignor name"
            className={inputClass}
            value={String(details.consignor ?? customerName)}
            onChange={(e) => onChange({ ...details, consignor: e.target.value })}
          />
          <input
            aria-label="Consignee name"
            placeholder="Consignee name"
            className={inputClass}
            value={String(details.consignee ?? customerName)}
            onChange={(e) => onChange({ ...details, consignee: e.target.value })}
          />
          <input
            aria-label="Load type"
            placeholder="Load type (e.g. FMCG, machinery)"
            className={inputClass}
            value={String(details.loadType ?? 'General goods')}
            onChange={(e) => onChange({ ...details, loadType: e.target.value })}
          />
        </div>
      )}
      {needsBusManifest && (
        <div className="space-y-2 rounded-xl border border-[#ebe5da] bg-[#fbf9f4] p-3" data-testid="trip-details-bus">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Passenger manifest</div>
          <textarea
            aria-label="Passenger names (one per line)"
            rows={2}
            placeholder="Passenger names (one per line)"
            className={inputClass}
            value={String(details.manifestText ?? customerName)}
            onChange={(e) => onChange({ ...details, manifestText: e.target.value })}
          />
          <div className="text-[10px] text-[#77807b]">
            One passenger per line. You can add more names after confirmation.
          </div>
        </div>
      )}
      {needsSiteDetails && (
        <div className="space-y-2 rounded-xl border border-[#ebe5da] bg-[#fbf9f4] p-3" data-testid="trip-details-site">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Site details</div>
          <input
            aria-label="Project site"
            placeholder="Project site / deployment location"
            className={inputClass}
            value={String(details.site ?? siteDefault)}
            onChange={(e) => onChange({ ...details, site: e.target.value })}
          />
        </div>
      )}
    </>
  );
}
