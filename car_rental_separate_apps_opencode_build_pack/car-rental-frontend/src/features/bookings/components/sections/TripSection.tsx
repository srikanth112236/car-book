import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';

const ASSET_CLASSES = [
  { value: 'car', label: 'Car' },
  { value: 'bike', label: 'Bike / scooter' },
  { value: 'threeWheeler', label: 'Auto / 3W' },
  { value: 'tempo', label: 'Tempo / traveller' },
  { value: 'bus', label: 'Bus / coach' },
  { value: 'truck', label: 'Truck / lorry' },
  { value: 'trailer', label: 'Trailer' },
  { value: 'jcb', label: 'JCB / excavator' },
  { value: 'crane', label: 'Crane' },
  { value: 'equipment', label: 'Other equipment' },
];

const CATEGORY_FOR_CLASS: Record<string, string> = {
  car: 'Sedan',
  bike: 'Bike',
  threeWheeler: 'Auto',
  tempo: 'Tempo',
  bus: 'Bus',
  truck: 'Truck',
  trailer: 'Trailer',
  jcb: 'JCB',
  crane: 'Crane',
  equipment: 'Equipment',
};

/**
 * Trip fields adapt to the booking type AND the asset class:
 * - one-way: pickup + drop + when
 * - round-trip / outstation / manual-custom: + return/end date
 * - airport transfer: + flight number
 * - local package / hourly: pickup + hours, drop optional
 * - bus: passenger manifest + stops
 * - truck: consignor, consignee, load type, tonnage
 * - JCB / crane / equipment: project site
 * - trailer: container number
 */
export function TripSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch } = wizard;
  const type = state.bookingType;
  const needsReturn = type === 'round-trip' || type === 'outstation';
  const needsEnd = needsReturn || type === 'manual/custom';
  const isAirport = type === 'airport transfer';
  const isLocal = type === 'local package' || type === 'hourly';
  const cls = state.assetClass;
  const isBus = cls === 'bus';
  const isTruck = cls === 'truck';
  const isTempo = cls === 'tempo';
  const isSite = ['jcb', 'crane', 'equipment'].includes(cls);
  const isTrailer = cls === 'trailer';
  const hasStops = isBus || isTruck || isTempo;
  const { activeBranchId } = useBranchStore();
  const { data: sites = [] } = useQuery({
    queryKey: ['project-sites', activeBranchId],
    queryFn: () =>
      api<any[]>(
        `/project-sites?active=true${activeBranchId && activeBranchId !== 'all' ? `&branchId=${encodeURIComponent(activeBranchId)}` : ''}`,
      ),
    enabled: isSite,
  });

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="bw-class" className="field-label">Asset class</label>
        <Select
          id="bw-class"
          value={cls}
          onChange={(v) =>
            patch({
              assetClass: v,
              vehicleCategory: CATEGORY_FOR_CLASS[v] || 'Sedan',
              vehicleId: '',
              packageId: '',
              rateCardId: '',
              rateUnit: '',
              units: '',
            })
          }
          options={ASSET_CLASSES}
        />
        <p className="mt-1 text-xs text-ink-mute">
          Drives the booking template, compliance checks, required documents and rate cards.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-pickup" className="field-label">Pickup *</label>
          <Input
            id="bw-pickup"
            value={state.pickup}
            onChange={(e) => patch({ pickup: e.target.value })}
            placeholder="Hyderabad Airport"
          />
        </div>
        <div>
          <label htmlFor="bw-drop" className="field-label">Drop{isLocal ? ' (optional for local)' : ' *'}</label>
          <Input
            id="bw-drop"
            value={state.drop}
            onChange={(e) => patch({ drop: e.target.value })}
            placeholder={isLocal ? 'Within city' : 'Vijayawada'}
          />
        </div>
        <div className={needsEnd || isAirport ? undefined : 'sm:col-span-2'}>
          <span className="field-label">{needsEnd && !needsReturn ? 'Start date & time' : 'Pickup date & time'}</span>
          <DateTimePicker id="bw-when" value={state.scheduledAt} onChange={(v) => patch({ scheduledAt: v })} />
        </div>
        {needsEnd && (
          <div>
            <span className="field-label">{needsReturn ? 'Return date & time *' : 'End date & time *'}</span>
            <DateTimePicker id="bw-return" value={state.returnAt} onChange={(v) => patch({ returnAt: v })} />
          </div>
        )}
        {isAirport && (
          <div>
            <label htmlFor="bw-flight" className="field-label">Flight number</label>
            <Input
              id="bw-flight"
              value={state.flightNumber}
              onChange={(e) => patch({ flightNumber: e.target.value })}
              placeholder="AI-202"
            />
          </div>
        )}
        {isBus && (
          <div>
            <label htmlFor="bw-passengers" className="field-label">Passengers *</label>
            <Input
              id="bw-passengers"
              type="number"
              min={1}
              value={state.passengers}
              onChange={(e) => patch({ passengers: e.target.value })}
              placeholder="e.g. 42"
            />
          </div>
        )}
        {isTempo && (
          <div>
            <label htmlFor="bw-passengers" className="field-label">Passengers (optional)</label>
            <Input
              id="bw-passengers"
              type="number"
              min={1}
              value={state.passengers}
              onChange={(e) => patch({ passengers: e.target.value })}
              placeholder="e.g. 12"
            />
          </div>
        )}
        {isTrailer && (
          <div>
            <label htmlFor="bw-container" className="field-label">Container / consignment no.</label>
            <Input
              id="bw-container"
              value={state.containerNumber}
              onChange={(e) => patch({ containerNumber: e.target.value })}
              placeholder="e.g. MSKU1234567"
            />
          </div>
        )}
        {isLocal && (
          <p className="rounded-md bg-brand-50 p-3 text-sm text-brand-700 sm:col-span-2">
            Local {type === 'hourly' ? 'hourly' : 'package'} ride — set hours in the next step; billing follows the chosen plan or rate card.
          </p>
        )}
        <div className="sm:col-span-2">
          <label htmlFor="bw-notes" className="field-label">Trip notes</label>
          <Input
            id="bw-notes"
            value={state.notes}
            onChange={(e) => patch({ notes: e.target.value })}
            placeholder="Landmarks, passengers, preferences…"
          />
        </div>
      </div>

      {isBus && (
        <div className="space-y-3 rounded-xl border border-line bg-[#f7f9f8] p-3">
          <div>
            <label htmlFor="bw-manifest" className="field-label">
              Passenger manifest * <span className="font-normal text-ink-mute">(one passenger per line: Name, Phone)</span>
            </label>
            <Textarea
              id="bw-manifest"
              rows={4}
              value={state.manifestText}
              onChange={(e) => patch({ manifestText: e.target.value })}
              placeholder={"Ravi Kumar, 9876543210\nAnita Rao, 9876501234"}
            />
            {state.manifestText.trim() && (
              <p className="mt-1 text-xs text-ink-mute">
                {state.manifestText.split(/\r?\n/).filter((l) => l.trim()).length} passenger(s) listed
              </p>
            )}
          </div>
          <div>
            <label htmlFor="bw-stops" className="field-label">
              Route stops <span className="font-normal text-ink-mute">(optional, one per line)</span>
            </label>
            <Textarea
              id="bw-stops"
              rows={3}
              value={state.stopsText}
              onChange={(e) => patch({ stopsText: e.target.value })}
              placeholder={"Miyapur\nKukatpally\nSecunderabad"}
            />
          </div>
        </div>
      )}

      {isTruck && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-[#f7f9f8] p-3 sm:grid-cols-2">
          <div>
            <label htmlFor="bw-consignor" className="field-label">Consignor *</label>
            <Input
              id="bw-consignor"
              value={state.consignor}
              onChange={(e) => patch({ consignor: e.target.value })}
              placeholder="Shipper / factory"
            />
          </div>
          <div>
            <label htmlFor="bw-consignee" className="field-label">Consignee *</label>
            <Input
              id="bw-consignee"
              value={state.consignee}
              onChange={(e) => patch({ consignee: e.target.value })}
              placeholder="Receiver / warehouse"
            />
          </div>
          <div>
            <label htmlFor="bw-loadtype" className="field-label">Load type *</label>
            <Input
              id="bw-loadtype"
              value={state.loadType}
              onChange={(e) => patch({ loadType: e.target.value })}
              placeholder="e.g. FMCG cartons, steel coils"
            />
          </div>
          <div>
            <label htmlFor="bw-tonnage" className="field-label">Tonnage</label>
            <Input
              id="bw-tonnage"
              type="number"
              min={0}
              value={state.tonnage}
              onChange={(e) => patch({ tonnage: e.target.value })}
              placeholder="e.g. 9"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="bw-stops" className="field-label">
              Route stops <span className="font-normal text-ink-mute">(optional, one per line)</span>
            </label>
            <Textarea
              id="bw-stops"
              rows={2}
              value={state.stopsText}
              onChange={(e) => patch({ stopsText: e.target.value })}
              placeholder={"Loading point\nCheckpost\nUnloading point"}
            />
          </div>
        </div>
      )}

      {isTempo && hasStops && (
        <div>
          <label htmlFor="bw-stops" className="field-label">
            Route stops <span className="font-normal text-ink-mute">(optional, one per line)</span>
          </label>
          <Textarea
            id="bw-stops"
            rows={2}
            value={state.stopsText}
            onChange={(e) => patch({ stopsText: e.target.value })}
            placeholder={"Stop 1\nStop 2"}
          />
        </div>
      )}

      {isSite && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-[#f7f9f8] p-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="bw-site-id" className="field-label">Registered project site</label>
            <Select
              id="bw-site-id"
              value={state.projectSiteId}
              onChange={(v) => {
                const picked = (sites as any[]).find((s) => String(s._id) === v);
                patch({
                  projectSiteId: v,
                  ...(picked ? { siteName: picked.name, siteAddress: picked.address ?? '' } : {}),
                });
              }}
              options={[
                { value: '', label: '— Use a free-text site below —' },
                ...(sites as any[]).map((s) => ({ value: String(s._id), label: s.name })),
              ]}
            />
            <p className="mt-1 text-xs text-ink-mute">
              Register project sites under Fleet → Project Sites for repeat deployments and reporting.
            </p>
          </div>
          <div>
            <label htmlFor="bw-site" className="field-label">Project site *</label>
            <Input
              id="bw-site"
              value={state.siteName}
              onChange={(e) => patch({ siteName: e.target.value })}
              placeholder="Site / project name"
            />
          </div>
          <div>
            <label htmlFor="bw-site-address" className="field-label">Site address</label>
            <Input
              id="bw-site-address"
              value={state.siteAddress}
              onChange={(e) => patch({ siteAddress: e.target.value })}
              placeholder="Plot / village / city"
            />
          </div>
          <p className="text-xs text-ink-mute sm:col-span-2">
            Equipment and crane bookings are dispatched to this site; compliance, operator certification and
            mobilisation charges apply.
          </p>
        </div>
      )}
    </div>
  );
}
